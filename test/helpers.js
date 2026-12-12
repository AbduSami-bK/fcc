'use strict';
const fcc = require('../src/fcc');
const { buildDrawio } = require('../tools/drawio');

/*
 * Makes a flowchart and generates C++ from it.
 * nodes: [id, kind, text, col, row]   edges: [from, to, label]
 * Returns the FCC result; `body(result)` gives the lines inside main().
 */
function flow(nodes, edges, spec) {
  const xml = buildDrawio(Object.assign({
    name: 'test',
    nodes: nodes.map(([id, kind, text, col = 0, row = 0]) => ({ id, kind, text, x: 40 + col * 220, y: 40 + row * 120 })),
    edges: edges.map(([from, to, label]) => ({ from, to, label }))
  }, spec || {}));
  return fcc.generate(xml, { name: 'test' });
}

const body = (result) => result.code.split('\n').slice(5, -2).join('\n');

module.exports = { flow, body, buildDrawio, fcc };
