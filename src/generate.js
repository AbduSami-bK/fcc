/*
 * generate.js - put together: flow graph -> structured tree -> C++ text.
 *
 * generateFromModel(<mxGraphModel> element, options) returns
 *   ok           false when the diagram has an error; nothing is generated then
 *   code         the C++ source
 *   lines        one entry per line of `code`: { text, node } (node = shape id or null),
 *                so a compiler message on line N can point at the shape
 *   diagnostics  [{ severity: 'error'|'warning'|'note', message, node }]
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./labels'), require('./graph'), require('./structure'));
  } else {
    root.FCC = root.FCC || {};
    root.FCC.generate = factory(root.FCC.labels, root.FCC.graph, root.FCC.structure);
  }
}(typeof self !== 'undefined' ? self : this, function (labels, graphModule, structureModule) {
  'use strict';

  const INDENT = '    ';

  function statementOf(node, next) {
    if (node.kind === 'process') return { code: labels.processLines(node.lines), notes: [] };
    if (node.kind === 'io') {
      const nextIsInput = next !== undefined && next !== null && next.kind === 'io'
        && labels.ioMode(next.lines, next.ioHint) === 'input';
      return labels.ioLines(node.lines, node.ioHint, nextIsInput);
    }
    return { code: [], notes: [] }; // Start
  }

  function render(seq, depth, byId, out, diagnostics, ctx) {
    const pad = INDENT.repeat(depth);
    const push = (text, node) => out.push({ text: pad + text, node });
    const cond = (item) => {
      const text = labels.condition(item.node.lines);
      return item.negate ? labels.negate(text) : text;
    };
    for (const item of seq) {
      const node = item.node ? item.node.id : null;
      switch (item.t) {
        case 'stmt': {
          if (item.node.kind === 'start') break;
          const nextEdge = item.node.out[0];
          const { code, notes } = statementOf(item.node, nextEdge ? byId.get(nextEdge.to) : null);
          for (const note of notes) diagnostics.push({ severity: 'note', message: note, node });
          for (const text of code) push(text, node);
          break;
        }
        case 'return':
          push(returnStatement(item, ctx, diagnostics), node);
          break;
        case 'jump':
          push(`${item.kind};`, node);
          break;
        case 'while':
          push(item.node ? `while (${cond(item)}) {` : 'while (true) {', node);
          render(item.body, depth + 1, byId, out, diagnostics, ctx);
          push('}', null);
          break;
        case 'dowhile':
          push('do {', node);
          render(item.body, depth + 1, byId, out, diagnostics, ctx);
          push(`} while (${cond(item)});`, node);
          break;
        case 'for': {
          const one = (n) => labels.processLines(n.lines)[0].replace(/;$/, '');
          // A message on this line points at the shape that starts the loop.
          push(`for (${one(item.init)}; ${labels.condition(item.cond.lines)}; ${one(item.step)}) {`, item.init.id);
          render(item.body, depth + 1, byId, out, diagnostics, ctx);
          push('}', null);
          break;
        }
        case 'if': {
          let current = item;
          let keyword = 'if';
          for (;;) {
            push(`${keyword} (${cond(current)}) {`, current.node.id);
            render(current.then, depth + 1, byId, out, diagnostics, ctx);
            if (!current.else) { push('}', null); break; }
            if (current.else.length === 1 && current.else[0].t === 'if') {
              current = current.else[0];
              keyword = '} else if';
              continue;
            }
            push('} else {', null);
            render(current.else, depth + 1, byId, out, diagnostics, ctx);
            push('}', null);
            break;
          }
          break;
        }
        default:
          throw new Error(`FCC: unknown item ${item.t}`);
      }
    }
  }

  /*
   * A variable that an input shape reads but no statement declares would not compile.
   * It is declared at the top of main: as std::string when a statement compares it
   * with text, otherwise as int. A process box with "double price" chooses a type.
   */
  function declareInputs(seq, diagnostics, parameters) {
    const declared = new Set(parameters || []);
    const inputs = [];
    const statements = [];
    const walk = (items) => {
      for (const item of items) {
        if (item.t === 'stmt' && item.node) {
          if (item.node.kind === 'process') {
            for (const name of labels.declaredNames(item.node.lines)) declared.add(name);
            statements.push(...item.node.lines);
          } else if (item.node.kind === 'io') {
            for (const name of labels.inputVariables(item.node.lines, item.node.ioHint)) {
              if (!inputs.some((entry) => entry.name === name)) inputs.push({ name, node: item.node.id });
            }
          }
        } else if (item.t === 'if') {
          statements.push(labels.condition(item.node.lines));
          walk(item.then);
          if (item.else) walk(item.else);
        } else if (item.t === 'while' || item.t === 'dowhile') {
          if (item.node) statements.push(labels.condition(item.node.lines));
          walk(item.body);
        } else if (item.t === 'for') {
          statements.push(...item.init.lines, labels.condition(item.cond.lines), ...item.step.lines);
          walk(item.body);
        }
      }
    };
    walk(seq);
    return inputs.filter((entry) => !declared.has(entry.name)).map(({ name, node }) => {
      const text = labels.comparedWithString(name, statements);
      const type = text ? 'std::string' : 'int';
      diagnostics.push({
        severity: 'note', node,
        message: `"${name}" is read but no process box declares it, so it is declared as ${type}. `
          + `Put "${text ? 'int' : 'double'} ${name}" in a process box before it is read to choose a type.`
      });
      return { text: `${INDENT}${type} ${name}${text ? '' : ' = 0'};`, node };
    });
  }

  /*
   * The statement of an End shape (or of a path that ends without one, item.implicit).
   * ctx.signature is the function the page is, or null for main.
   */
  function returnStatement(item, ctx, diagnostics) {
    const node = item.node ? item.node.id : null;
    const value = item.node && item.node.kind === 'end' && !item.implicit ? labels.returnValue(item.node.lines) : null;
    const signature = ctx && ctx.signature;
    const fail = (message) => diagnostics.push({ severity: 'error', message, node });
    if (!signature) return value ? `return ${value};` : 'return 0;';
    if (signature.type === 'void') {
      if (value) fail(`${signature.name} is a void function and gives nothing back, so its End shape cannot say "return ${value}". Write End.`);
      return 'return;';
    }
    if (!value) {
      fail(item.implicit || !item.node || item.node.kind !== 'end'
        ? `${signature.name} gives back ${article(signature.type)}, but this path ends without an End shape. End it with an End shape that says return and the value.`
        : `${signature.name} gives back ${article(signature.type)}: write return and the value in the End shape (for example: return ${signature.names[0] || 'result'}).`);
      return 'return;';
    }
    return `return ${value};`;
  }

  const article = (type) => (/^[aeiou]/i.test(type) ? `an ${type}` : `a ${type}`);

  /*
   * The body of main, or of a function (ctx.signature), from the graph of a page:
   * { ok, body: [{ text, node }], declarations, tree }. Problems go into diagnostics.
   */
  function generateBody(graph, ctx, diagnostics) {
    if (graph.entry === null || diagnostics.some((d) => d.severity === 'error')) return { ok: false };
    let tree;
    try {
      tree = structureModule.structure(graph);
    } catch (e) {
      diagnostics.push({ severity: 'error', message: e.message, node: e.nodeId || null });
      return { ok: false };
    }
    for (const message of tree.warnings) diagnostics.push({ severity: 'warning', message, node: null });
    const errors = diagnostics.filter((d) => d.severity === 'error').length;
    const body = [];
    render(tree.body, 1, graph.nodes, body, diagnostics, ctx);
    const declarations = declareInputs(tree.body, diagnostics, ctx && ctx.signature ? ctx.signature.names : []);
    const lastItem = tree.body[tree.body.length - 1];
    const last = body[body.length - 1];
    const endless = lastItem && lastItem.t === 'while' && lastItem.node === null;
    if (!ctx || !ctx.signature) {
      // Nothing follows an endless loop, and an End shape already ended the program with a return.
      if (!endless && (!last || !/^ {4}return\b/.test(last.text))) body.push({ text: `${INDENT}return 0;`, node: null });
    } else if (ctx.signature.type === 'void' && last && last.text === `${INDENT}return;`) {
      body.pop(); // the end of a void function returns anyway
    }
    return { ok: diagnostics.filter((d) => d.severity === 'error').length === errors, body, declarations, tree };
  }

  const headComment = (name, more) => `// Generated by FCC (Flow-Chart-to-C++) from "${String(name || 'flowchart').replace(/[\r\n\u2028\u2029]+/g, ' ')}"`
    + `${more ? `, with the functions of ${more} more page${more === 1 ? '' : 's'}` : ''}.`;

  function generateFromModel(model, options) {
    const settings = options || {};
    const graph = graphModule.buildGraph(model);
    const diagnostics = graph.diagnostics.slice();
    const part = generateBody(graph, null, diagnostics);
    if (!part.ok) return { ok: false, code: null, lines: [], diagnostics, graph };
    const { body, declarations } = part;
    const usesString = declarations.concat(body).some((line) => /\bstd::string\b/.test(line.text));
    const head = [
      headComment(settings.name),
      '// Do not edit this file: change the flowchart and generate it again.',
      '#include <iostream>',
      ...(usesString ? ['#include <string>'] : []),
      '',
      'int main() {'
    ].map((text) => ({ text, node: null }));
    const lines = head.concat(declarations, body, [{ text: '}', node: null }]);
    return {
      ok: true,
      code: `${lines.map((line) => line.text).join('\n')}\n`,
      lines,
      declarations: declarations.map((line) => line.text),
      diagnostics,
      graph
    };
  }

  /*
   * One program from the pages of a file (docs/FUNCTIONS.md): a page whose Start
   * shape holds a signature is a function, and one other page is main.
   * pages: [{ key, name, model, error? }]   options: { main: key, fallback: key, name }
   * Without function pages it is generateFromModel of the main page.
   */
  function generateProgram(pages, options) {
    const settings = options || {};
    const parts = [];
    for (const page of pages) {
      if (page.error || !page.model) {
        parts.push({ page, graph: null, error: page.error || 'it could not be read' });
        continue;
      }
      const graph = graphModule.buildGraph(page.model);
      const start = graph.entry !== null ? graph.nodes.get(graph.entry) : null;
      const signature = start && start.kind === 'start' ? labels.signatureOf(start.lines) : null;
      parts.push({ page, graph, empty: graph.nodes.size === 0, signature: signature && !signature.reserved ? signature : null });
    }
    const functions = parts.filter((part) => part.signature);
    const candidates = parts.filter((part) => part.graph && !part.empty && !part.signature);
    const wanted = parts.find((part) => part.page.key === settings.main);
    if (functions.length === 0) {
      const chosen = wanted || parts.find((part) => part.graph && !part.empty) || parts[0];
      if (!chosen || !chosen.graph) throw new Error(`The page "${chosen ? chosen.page.name : ''}" could not be read: ${chosen ? chosen.error : 'there are no pages'}.`);
      return generateFromModel(chosen.page.model, { name: settings.name || chosen.page.name });
    }

    const graphs = new Map(parts.filter((part) => part.graph).map((part) => [part.page.key, part.graph]));
    const diagnostics = [];
    const tagged = (list, key) => list.map((d) => Object.assign({}, d, { page: key }));
    // The page asked for, when it can be main; else the one given as fallback (the panel's
    // last main page), else the first that can.
    const fallback = parts.find((part) => part.page.key === settings.fallback);
    const main = [wanted, fallback].find((part) => part && candidates.includes(part)) || candidates[0];
    for (const part of parts) {
      if (part.error) diagnostics.push({ severity: 'warning', message: `The page "${part.page.name}" could not be read, so it is left out: ${part.error}`, node: null, page: part.page.key });
    }
    const failed = (extra) => ({
      ok: false, code: null, lines: [], diagnostics: diagnostics.concat(extra || []), graph: main ? main.graph : null, graphs,
      functions: functions.map((f) => ({ page: f.page.key, name: f.signature.name, signature: f.signature.definition.slice(0, -2) })), main: main ? main.page.key : null
    });
    if (!main) {
      return failed([{ severity: 'error', node: null, page: null,
        message: 'No page of this file is the main program: add a page whose Start shape says Start. The pages whose Start shape holds a signature are functions.' }]);
    }

    // One name, one page; main is the program itself.
    const names = new Map();
    for (const part of functions) {
      const earlier = names.get(part.signature.name);
      if (earlier) {
        diagnostics.push({ severity: 'error', node: part.graph.entry, page: part.page.key,
          message: `The pages "${earlier.page.name}" and "${part.page.name}" both define ${part.signature.name}. Give one of them another name.` });
      } else names.set(part.signature.name, part);
      // Declared before main and defined after it, a function cannot have its return type
      // deduced: g++ refuses the call in main ("use of 'auto f()' before deduction of 'auto'").
      if (/\bauto\b/.test(part.signature.type)) {
        diagnostics.push({ severity: 'error', node: part.graph.entry, page: part.page.key,
          message: `${part.signature.name} has the return type ${part.signature.type}, which C++ cannot work out where main calls it: FCC declares each function before main and defines it after. Write the type it gives back, for example int, or void.` });
      }
    }

    // Each page's own body, with its diagnostics.
    const bodies = new Map();
    for (const part of [main, ...functions]) {
      const own = part.graph.diagnostics.slice();
      const body = generateBody(part.graph, { signature: part.signature }, own);
      // A call shape that calls none of the functions of the file.
      for (const node of part.graph.nodes.values()) {
        if (!node.call) continue;
        if (!labels.calledNames(node.lines).some((name) => names.has(name))) {
          own.push({ severity: 'warning', node: node.id,
            message: `"${node.title}" is a call shape, but it calls none of the functions of this file (${[...names.keys()].join(', ')}); its text is copied as C++.` });
        }
      }
      diagnostics.push(...tagged(own, part.page.key));
      bodies.set(part, body);
    }
    if (diagnostics.some((d) => d.severity === 'error') || [...bodies.values()].some((body) => !body.ok)) return failed();

    const key = (part) => part.page.key;
    const at = (part) => (line) => Object.assign({}, line, { page: key(part) });
    const block = (part, opening) => [{ text: opening, node: part.graph.entry, page: key(part) }]
      .concat(bodies.get(part).declarations.map(at(part)), bodies.get(part).body.map(at(part)), [{ text: '}', node: null, page: key(part) }]);
    const program = [];
    // A declaration points at its Start shape too, but a selected shape marks its definition (declaration: true).
    for (const part of functions) program.push({ text: part.signature.declaration, node: part.graph.entry, page: key(part), declaration: true });
    program.push({ text: '', node: null, page: null });
    program.push(...block(main, 'int main() {'));
    for (const part of functions) {
      program.push({ text: '', node: null, page: null });
      program.push(...block(part, part.signature.definition));
    }
    const usesString = program.some((line) => /\bstd::string\b/.test(line.text));
    const head = [
      headComment(settings.name || main.page.name, functions.length),
      '// Do not edit this file: change the flowchart and generate it again.',
      '#include <iostream>',
      ...(usesString ? ['#include <string>'] : []),
      ''
    ].map((text) => ({ text, node: null, page: null }));
    const lines = head.concat(program);
    return {
      ok: true,
      code: `${lines.map((line) => line.text).join('\n')}\n`,
      lines,
      declarations: [main, ...functions].flatMap((part) => bodies.get(part).declarations.map((line) => line.text)),
      diagnostics,
      graph: main.graph,
      graphs,
      functions: functions.map((f) => ({ page: f.page.key, name: f.signature.name, signature: f.signature.definition.slice(0, -2) })),
      main: main.page.key
    };
  }

  // The signature of a function page (its Start shape holds one), or null.
  function pageSignature(model) {
    const graph = graphModule.buildGraph(model);
    const start = graph.entry !== null ? graph.nodes.get(graph.entry) : null;
    const signature = start && start.kind === 'start' ? labels.signatureOf(start.lines) : null;
    return signature && !signature.reserved ? signature : null;
  }

  return { generateFromModel, generateProgram, pageSignature };
}));
