'use strict';
const fcc = require('../src/fcc');
const zlib = require('zlib');
const { crc32 } = require('../helper/zip');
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

/*
 * A small ZIP archive for the tests: one entry per { name, data, deflate?, crc?, attributes? }.
 */
function zipOf(entries) {
  const parts = [];
  const central = [];
  let at = 0;
  for (const entry of entries) {
    const raw = Buffer.from(entry.data);
    const data = entry.deflate ? zlib.deflateRawSync(raw) : raw;
    const crc = entry.crc !== undefined ? entry.crc : crc32(raw);
    const name = Buffer.from(entry.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(entry.deflate ? 8 : 0, 10);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(entry.attributes || 0, 38);
    head.writeUInt32LE(at, 42);
    central.push(head, name);
    at += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  const comment = Buffer.from('a comment'); // the reader must look for the end record before it
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...parts, directory, end, comment]);
}

module.exports = { flow, body, buildDrawio, fcc, zipOf };
