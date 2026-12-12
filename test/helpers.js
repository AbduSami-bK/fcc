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

/*
 * The lines inside main(), without the declarations FCC adds at its top:
 * tests want to see the code that comes from the shapes.
 */
function body(result) {
  const lines = result.code.split('\n');
  const start = lines.indexOf('int main() {') + 1;
  return lines.slice(start, -2).filter((line) => !result.declarations.includes(line)).join('\n');
}

module.exports = { flow, body, buildDrawio, fcc };
