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

  function render(seq, depth, byId, out, diagnostics) {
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
          push('return 0;', node);
          break;
        case 'jump':
          push(`${item.kind};`, node);
          break;
        case 'while':
          push(item.node ? `while (${cond(item)}) {` : 'while (true) {', node);
          render(item.body, depth + 1, byId, out, diagnostics);
          push('}', null);
          break;
        case 'dowhile':
          push('do {', node);
          render(item.body, depth + 1, byId, out, diagnostics);
          push(`} while (${cond(item)});`, node);
          break;
        case 'for': {
          const one = (n) => labels.processLines(n.lines)[0].replace(/;$/, '');
          // A message on this line points at the shape that starts the loop.
          push(`for (${one(item.init)}; ${labels.condition(item.cond.lines)}; ${one(item.step)}) {`, item.init.id);
          render(item.body, depth + 1, byId, out, diagnostics);
          push('}', null);
          break;
        }
        case 'if': {
          let current = item;
          let keyword = 'if';
          for (;;) {
            push(`${keyword} (${cond(current)}) {`, current.node.id);
            render(current.then, depth + 1, byId, out, diagnostics);
            if (!current.else) { push('}', null); break; }
            if (current.else.length === 1 && current.else[0].t === 'if') {
              current = current.else[0];
              keyword = '} else if';
              continue;
            }
            push('} else {', null);
            render(current.else, depth + 1, byId, out, diagnostics);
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
  function declareInputs(seq, diagnostics) {
    const declared = new Set();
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

  function generateFromModel(model, options) {
    const settings = options || {};
    const graph = graphModule.buildGraph(model);
    const diagnostics = graph.diagnostics.slice();
    if (graph.entry === null || diagnostics.some((d) => d.severity === 'error')) {
      return { ok: false, code: null, lines: [], diagnostics, graph };
    }
    let tree;
    try {
      tree = structureModule.structure(graph);
    } catch (e) {
      diagnostics.push({ severity: 'error', message: e.message, node: e.nodeId || null });
      return { ok: false, code: null, lines: [], diagnostics, graph };
    }
    for (const message of tree.warnings) diagnostics.push({ severity: 'warning', message, node: null });

    const body = [];
    render(tree.body, 1, graph.nodes, body, diagnostics);
    const declarations = declareInputs(tree.body, diagnostics);
    // Nothing follows an endless loop, and an End shape already ended the program with a return.
    const lastItem = tree.body[tree.body.length - 1];
    const last = body[body.length - 1];
    const endless = lastItem && lastItem.t === 'while' && lastItem.node === null;
    if (!endless && (!last || last.text !== `${INDENT}return 0;`)) body.push({ text: `${INDENT}return 0;`, node: null });
    const usesString = declarations.concat(body).some((line) => /\bstd::string\b/.test(line.text));
    const head = [
      `// Generated by FCC (Flow-Chart-to-C++) from "${String(settings.name || 'flowchart').replace(/[\r\n\u2028\u2029]+/g, ' ')}".`,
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

  return { generateFromModel };
}));
