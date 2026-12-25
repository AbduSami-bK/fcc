/*
 * graph.js - the shapes and connectors of one draw.io page, as a flow graph.
 *
 * Shapes are recognised by their draw.io style, so an ordinary flowchart drawn
 * with the General toolbar works without any FCC-specific palette:
 *   ellipse                      start / end
 *   rectangle                    process (its text is C++)
 *   rhombus                      decision (two connectors labelled Yes and No)
 *   parallelogram (Data)         input / output
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./labels'));
  } else {
    root.FCC = root.FCC || {};
    root.FCC.graph = factory(root.FCC.labels);
  }
}(typeof self !== 'undefined' ? self : this, function (labels) {
  'use strict';

  function parseStyle(style) {
    const map = Object.create(null);
    for (const part of String(style || '').split(';')) {
      const text = part.trim();
      if (text === '') continue;
      const eq = text.indexOf('=');
      if (eq < 0) map[text] = true;
      else map[text.slice(0, eq).trim()] = text.slice(eq + 1).trim();
    }
    return map;
  }

  // 'terminator' | 'decision' | 'io' | 'process' | 'decor' | 'unknown'
  function classify(style) {
    const map = parseStyle(style);
    const shape = typeof map.shape === 'string' ? map.shape.toLowerCase() : '';
    const first = String(style || '').split(';')[0].trim().toLowerCase();
    // draw.io names the same shape in several ways: manualInput, mxgraph.flowchart.manual_input,
    // loop_limit, start_1, document2, on-page_reference. Compare without case, '_', '-' or a digit suffix.
    const norm = (name) => name.replace(/[_\-]/g, '').replace(/\d+$/, '');
    const short = norm(shape.split('.').pop());
    const firstNorm = norm(first);
    const is = (...names) => names.includes(short) || names.includes(firstNorm);
    if (is('terminator', 'startstate', 'endstate', 'ellipse', 'start', 'end')) return 'terminator';
    if (is('rhombus', 'decision', 'hexagon', 'preparation', 'looplimit')) return 'decision';
    if (is('parallelogram', 'data', 'manualinput', 'display', 'storeddata', 'datastorage', 'inputoutput',
      'database', 'directdata', 'sequentialdata')) return 'io';
    if (is('text', 'note', 'label', 'swimlane', 'group', 'table', 'umlactor', 'actor', 'image', 'edgelabel')) return 'decor';
    if (is('process', 'document', 'multidocument', 'tape', 'internalstorage', 'card', 'punchedtape', 'delay', 'manualoperation',
      'predefinedprocess', 'subroutine', 'offpageconnector', 'onpagereference')) return 'process';
    if (shape !== '') return 'unknown';
    return 'process';
  }

  // The predefined-process shape, the one that calls a function (docs/FUNCTIONS.md):
  // shape=process (General and Flowchart palettes) or mxgraph.flowchart.predefined_process.
  function isCall(style) {
    const shape = String(parseStyle(style).shape || '').toLowerCase();
    const short = shape.split('.').pop().replace(/[_\-]/g, '');
    return shape === 'process' || short === 'predefinedprocess' || short === 'subroutine';
  }

  function ioHintOf(style) {
    const short = String(parseStyle(style).shape || '').toLowerCase().split('.').pop().replace(/[_\-]/g, '');
    if (short === 'manualinput') return 'input';
    if (short === 'display') return 'output';
    return null;
  }

  function labelOf(cell) {
    const own = cell.getAttribute('value');
    if (own && own.trim() !== '') return own;
    const parent = cell.parentNode;
    if (parent && parent.nodeType === 1 && /^(object|userobject)$/i.test(parent.nodeName)) {
      return parent.getAttribute('label') || '';
    }
    return own || '';
  }

  function title(node) {
    return node.lines.join(' ').slice(0, 60) || `shape ${node.id}`;
  }

  /*
   * Builds the flow graph from an <mxGraphModel> element (see load.js).
   * Returns { nodes: Map<id, node>, entry, edges, diagnostics }.
   * Problems are reported in diagnostics (severity 'error' stops generation);
   * nothing is thrown for diagram mistakes.
   */
  function buildGraph(model) {
    const diagnostics = [];
    const report = (severity, message, node) => diagnostics.push({ severity, message, node: node || null });
    const cells = model.getElementsByTagName('mxCell');
    // In an mxGraphModel every cell is a child of <root>; a label on a connector is a
    // separate vertex cell whose `parent` attribute names the edge.
    const cellById = new Map();
    for (const cell of cells) {
      const key = cell.getAttribute('id');
      if (key) cellById.set(key, cell);
    }
    const wrapperOf = (cell) => (cell.parentNode && cell.parentNode.nodeType === 1
      && /^(object|userobject)$/i.test(cell.parentNode.nodeName) ? cell.parentNode : null);
    const labelOf = (cell) => {
      const own = cell.getAttribute('value');
      if (own && own.trim() !== '') return own;
      const wrapper = wrapperOf(cell);
      return (wrapper && wrapper.getAttribute('label')) || own || '';
    };

    const nodes = new Map();
    const attached = new Map(); // id of an edge cell -> [label text]
    const pendingEdges = [];

    for (const cell of cells) {
      const parentId = cell.getAttribute('parent');
      const parentCell = parentId ? cellById.get(parentId) : null;
      const onEdge = parentCell && parentCell.getAttribute('edge') === '1';
      if (cell.getAttribute('vertex') === '1') {
        const value = labelOf(cell);
        if (onEdge) {
          if (value.trim() !== '') attached.set(parentId, (attached.get(parentId) || []).concat(value));
          continue;
        }
        // A shape with extra attributes is written as <object id="..."><mxCell .../></object>.
        const wrapper = wrapperOf(cell);
        const id = cell.getAttribute('id') || (wrapper && wrapper.getAttribute('id'));
        if (!id) { report('warning', 'A shape without an id was ignored.'); continue; }
        const style = cell.getAttribute('style') || '';
        const kind = classify(style);
        const node = {
          id, kind, style, label: value,
          ioHint: kind === 'io' ? ioHintOf(style) : null,
          call: kind === 'process' && isCall(style),
          lines: labels.plainLines(value, parseStyle(style).html === '1'),
          out: [], in: []
        };
        node.title = title(node);
        nodes.set(id, node);
      } else if (cell.getAttribute('edge') === '1') {
        pendingEdges.push(cell);
      }
    }

    const edges = [];
    for (const cell of pendingEdges) {
      const id = cell.getAttribute('id') || `edge ${edges.length + 1}`;
      const source = cell.getAttribute('source');
      const target = cell.getAttribute('target');
      const from = source && nodes.get(source);
      const to = target && nodes.get(target);
      if (!from || !to) {
        report('warning', 'A connector that is not attached to a shape at both ends was ignored.', from ? from.id : to ? to.id : null);
        continue;
      }
      const isHtml = parseStyle(cell.getAttribute('style')).html === '1';
      const text = [cell.getAttribute('value') || ''].concat(attached.get(cell.getAttribute('id')) || [])
        .map((part) => labels.plainLines(part, isHtml).join(' ')).filter((part) => part !== '').join(' ');
      const edge = { id, from: from.id, to: to.id, label: text, truth: labels.truthOf(labels.plainLines(text, false)) };
      from.out.push(edge);
      to.in.push(edge);
      edges.push(edge);
    }

    // Titles and notes have no connectors. A text shape that is connected is treated as a process.
    for (const [id, node] of [...nodes]) {
      if (node.kind === 'decor') {
        if (node.out.length || node.in.length) {
          node.kind = 'process';
          report('warning', `"${node.title}" is a text or note shape with connectors, so its text is copied into the code as C++.`, id);
        } else {
          nodes.delete(id);
        }
      } else if (node.kind === 'unknown') {
        node.kind = 'process';
        report('warning', `"${node.title}" uses a shape FCC does not know (${parseStyle(node.style).shape}); its text is copied into the code as C++.`, id);
      }
    }

    for (const [id, node] of [...nodes]) {
      if (node.kind !== 'terminator') continue;
      const word = labels.terminatorWord(node.lines);
      if (labels.START_WORDS.has(word)) node.kind = 'start';
      else if (labels.END_WORDS.has(word)) node.kind = 'end';
      else if (node.in.length === 0 && node.out.length > 0) node.kind = 'start';
      else if (node.out.length === 0 && node.in.length > 0) node.kind = 'end';
      else if (node.in.length === 0 && node.out.length === 0) {
        report('error', `"${node.title}" is a start/end shape that is not connected to anything.`, id);
        nodes.delete(id);
      } else {
        report('error', `"${node.title}" is a start/end shape, but it has connectors going in and out. Use a process box instead (or split it into an End and a Start).`, id);
      }
    }

    for (const [id, node] of nodes) {
      if (node.kind === 'decision') {
        if (node.out.length !== 2) {
          report('error', `"${node.title}" is a decision and needs exactly two outgoing connectors (it has ${node.out.length}).`, id);
          continue;
        }
        const [a, b] = node.out;
        let ta = a.truth;
        let tb = b.truth;
        if (ta === null && tb === null) {
          [ta, tb] = [true, false];
          report('note', `"${node.title}": its connectors are not labelled Yes and No, so the first one drawn counts as Yes.`, id);
        } else if (ta === null) ta = !tb;
        else if (tb === null) tb = !ta;
        if (ta === tb) {
          report('error', `"${node.title}": both outgoing connectors have the same label. Label one Yes and the other No.`, id);
        } else {
          node.out = ta ? [a, b] : [b, a]; // first the Yes side, then the No side
        }
        if (labels.condition(node.lines) === '') {
          report('error', `"${node.title}" is a decision with no condition. Write the condition in the shape (for example: i <= n).`, id);
        }
      } else if (node.kind === 'start') {
        if (node.out.length !== 1) report('error', 'Start needs exactly one outgoing connector.', id);
      } else if (node.kind !== 'end' && node.out.length > 1) {
        report('error', `"${node.title}" has ${node.out.length} outgoing connectors; only a decision can branch.`, id);
      }
    }

    const starts = [...nodes.values()].filter((node) => node.kind === 'start');
    let entry = null;
    if (starts.length > 1) {
      report('error', `There are ${starts.length} Start shapes; a flowchart needs exactly one.`);
    } else if (starts.length === 1) {
      entry = starts[0].id;
    } else {
      const roots = [...nodes.values()].filter((node) => node.kind !== 'end' && node.in.length === 0);
      if (roots.length === 1) {
        entry = roots[0].id;
        report('warning', `There is no Start shape, so FCC begins at "${roots[0].title}". Add an ellipse labelled Start to make it explicit.`);
      } else {
        report('error', roots.length === 0
          ? 'There is no Start shape and every shape has a connector coming in, so there is no place to begin. Add an ellipse labelled Start.'
          : `There is no Start shape and ${roots.length} shapes could come first. Add an ellipse labelled Start.`);
      }
    }

    if (entry !== null) {
      const seen = new Set([entry]);
      const stack = [entry];
      while (stack.length) {
        for (const edge of nodes.get(stack.pop()).out) {
          if (nodes.has(edge.to) && !seen.has(edge.to)) { seen.add(edge.to); stack.push(edge.to); }
        }
      }
      for (const [id, node] of [...nodes]) {
        if (!seen.has(id)) {
          report('warning', `"${node.title}" cannot be reached from Start, so it is left out of the code.`, id);
          nodes.delete(id);
        }
      }
    }

    return { nodes, entry, edges, diagnostics };
  }

  return { buildGraph, classify, parseStyle, isCall };
}));
