'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildDrawio } = require('./helpers');

const CLI = path.join(__dirname, '..', 'bin', 'fcc.js');
const SAMPLES = path.join(__dirname, '..', 'samples');
// The tests that compile need g++; the rest run everywhere.
const hasGxx = spawnSync('g++', ['--version']).status === 0;

// A temporary file for the diagrams a test builds; removed by name at the end of the test.
const scratch = (label) => path.join(os.tmpdir(), `fcc-cli-${process.pid}-${label}.drawio`);

// Runs the command line; returns { status, stdout, stderr } instead of throwing.
function fcc(args, input) {
  const run = spawnSync(process.execPath, [CLI, ...args], { input: input || '', encoding: 'utf8' });
  if (run.error) throw run.error;
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

test('usage text and version', () => {
  const help = fcc(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /usage: fcc <file\.drawio>/);
  assert.match(fcc(['--version']).stdout, /^fcc \d+\.\d+\.\d+\n$/);
});

test('wrong usage exits with 2 and names the problem', () => {
  assert.equal(fcc([]).status, 2);
  assert.match(fcc(['--bogus', 'x.drawio']).stderr, /unknown option --bogus/);
  assert.match(fcc(['-o']).stderr, /-o needs a value/);
  assert.match(fcc(['a.drawio', 'b.drawio']).stderr, /one \.drawio file/);
  assert.match(fcc(['/nonexistent/file.drawio']).stderr, /cannot read/);
});

test('the C++ of a sample goes to stdout, or into the file of -o', () => {
  const expected = fs.readFileSync(path.join(SAMPLES, 'hello.expected.cpp'), 'utf8');
  assert.equal(fcc(['samples/hello.drawio']).stdout, expected);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-cli-')), 'hello.cpp');
  try {
    assert.equal(fcc(['samples/hello.drawio', '-o', out]).stdout, '');
    assert.equal(fs.readFileSync(out, 'utf8'), expected);
  } finally {
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }
});

test('a diagram error names the shape and exits with 1; notes point at their shape too', () => {
  // A decision with three ways out is an error.
  const xml = buildDrawio({
    name: 'broken',
    nodes: [{ id: 's', kind: 'start', text: 'Start', x: 40, y: 40 }, { id: 'd', kind: 'decision', text: 'x > 1 ?', x: 40, y: 140 },
      { id: 'a', kind: 'process', text: 'int x = 1', x: 40, y: 240 }, { id: 'b', kind: 'process', text: 'x = 2', x: 240, y: 240 },
      { id: 'c', kind: 'process', text: 'x = 3', x: 440, y: 240 }, { id: 'e', kind: 'end', text: 'End', x: 140, y: 340 }],
    edges: [{ from: 's', to: 'd' }, { from: 'd', to: 'a' }, { from: 'd', to: 'b' }, { from: 'd', to: 'c' }, { from: 'a', to: 'e' }]
  });
  const file = scratch('broken');
  fs.writeFileSync(file, xml);
  try {
    const result = fcc([file]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^.*fcc-cli-\d+-broken\.drawio: error: .*\[shape "x > 1 \?"\]\n$/);
  } finally {
    fs.unlinkSync(file);
  }
  // Notes go to stderr and name the shape; -q silences them.
  const noted = fcc(['samples/adult.drawio']);
  assert.equal(noted.status, 0);
  assert.match(noted.stderr, /samples\/adult\.drawio: note: "age" is read but no process box declares it.*\[shape "input age"\]/);
  assert.equal(fcc(['samples/adult.drawio', '-q']).stderr, '');
});

test('--list prints the pages in order, and --page picks one', () => {
  const page = (name, x) => buildDrawio({ id: `page-${name}`, name, nodes: [{ id: 's', kind: 'start', text: 'Start', x: 40, y: 40 },
    { id: 'a', kind: 'process', text: `int x = ${x}`, x: 40, y: 140 }, { id: 'e', kind: 'end', text: 'End', x: 40, y: 240 }],
    edges: [{ from: 's', to: 'a' }, { from: 'a', to: 'e' }] });
  const inner = (xml) => xml.slice(xml.indexOf('<diagram'), xml.indexOf('</diagram>') + '</diagram>'.length);
  const file = scratch('pages');
  fs.writeFileSync(file, `<mxfile host="FCC">\n${inner(page('One', 1))}\n${inner(page('Two', 2))}\n</mxfile>\n`);
  try {
    assert.equal(fcc(['--list', file]).stdout, '0  One\n1  Two\n');
    assert.match(fcc([file]).stdout, /int x = 1;/);
    assert.match(fcc([file, '--page', 'Two']).stdout, /int x = 2;/);
    assert.match(fcc([file, '-p', '1']).stdout, /int x = 2;/);
    const missing = fcc([file, '-p', 'Three']);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /There is no page "Three". The pages are: One, Two\./);
  } finally {
    fs.unlinkSync(file);
  }
});

test('--compile and --run', { skip: hasGxx ? false : 'g++ is not installed' }, () => {
  assert.equal(fcc(['samples/hello.drawio', '--compile']).status, 0);
  const run = fcc(['samples/greet.drawio', '--run'], 'Grace\n');
  assert.equal(run.stdout, 'Hello, Grace\n');
  assert.equal(run.status, 0);

  // A process box that does not compile: the message names the box.
  const xml = buildDrawio({
    name: 'oops',
    nodes: [{ id: 's', kind: 'start', text: 'Start', x: 40, y: 40 }, { id: 'a', kind: 'process', text: 'total = n;', x: 40, y: 140 },
      { id: 'e', kind: 'end', text: 'End', x: 40, y: 240 }],
    edges: [{ from: 's', to: 'a' }, { from: 'a', to: 'e' }]
  });
  const file = scratch('oops');
  fs.writeFileSync(file, xml);
  try {
    const result = fcc([file, '--compile', '-q']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^.*fcc-cli-\d+-oops\.drawio:6:\d+: error: .*\[shape "total = n;"\]\n$/m);
  } finally {
    fs.unlinkSync(file);
  }
});
