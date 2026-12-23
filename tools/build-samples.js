/*
 * build-samples.js - writes the sample flowcharts into samples/<id>.drawio.
 *
 * Each sample is described once, here, and turned into a real draw.io file
 * with tools/drawio.js. The expected C++ next to it is checked by
 * test/check-samples.js, which also compiles and runs the programs.
 *
 * usage: node tools/build-samples.js [--print]
 *   --print also writes the generated C++ of every sample to stdout.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { buildDrawio, buildDrawioPages } = require('./drawio');
const fcc = require('../src/fcc');

const OUT = path.join(__dirname, '..', 'samples');

/*
 * Grid positions keep the charts readable: column 1 is the main path, the
 * branches go left and right and meet again at the bottom.
 * nodes: [id, kind, text, col, row]   edges: [from, to, label]
 */
const SAMPLES = [
  {
    id: 'hello',
    title: 'Hello: start, one output, end',
    nodes: [
      ['start', 'start', 'Start', 0, 0],
      ['say', 'io', 'print "Hello, world!"', 0, 1],
      ['end', 'end', 'End', 0, 2]
    ],
    edges: [['start', 'say'], ['say', 'end']]
  },
  {
    id: 'greet',
    title: 'Greet: a text variable is declared in a process box',
    nodes: [
      ['start', 'start', 'Start', 0, 0],
      ['declare', 'process', 'std::string name', 0, 1],
      ['ask', 'io', 'input name', 0, 2],
      ['hello', 'io', 'print "Hello, ", name', 0, 3],
      ['end', 'end', 'End', 0, 4]
    ],
    edges: [['start', 'declare'], ['declare', 'ask'], ['ask', 'hello'], ['hello', 'end']]
  },
  {
    id: 'adult',
    title: 'Adult or minor: a decision with two branches',
    nodes: [
      ['start', 'start', 'Start', 1, 0],
      ['ask', 'io', 'input age', 1, 1],
      ['check', 'decision', 'age >= 18 ?', 1, 2],
      ['adult', 'io', 'print "adult"', 0, 3],
      ['minor', 'io', 'print "minor"', 2, 3],
      ['end', 'end', 'End', 1, 4]
    ],
    edges: [
      ['start', 'ask'], ['ask', 'check'],
      ['check', 'adult', 'Yes'], ['check', 'minor', 'No'],
      ['adult', 'end'], ['minor', 'end']
    ]
  },
  {
    id: 'grade',
    title: 'Grades: else if chain',
    nodes: [
      ['start', 'start', 'Start', 1, 0],
      ['ask', 'io', 'input score', 1, 1],
      ['a', 'decision', 'score >= 90 ?', 1, 2],
      ['print-a', 'io', 'print "A"', 0, 3],
      ['b', 'decision', 'score >= 80 ?', 1, 3],
      ['print-b', 'io', 'print "B"', 0, 4],
      ['print-c', 'io', 'print "C"', 1, 4],
      ['end', 'end', 'End', 1, 5]
    ],
    edges: [
      ['start', 'ask'], ['ask', 'a'],
      ['a', 'print-a', 'Yes'], ['a', 'b', 'No'],
      ['b', 'print-b', 'Yes'], ['b', 'print-c', 'No'],
      ['print-a', 'end'], ['print-b', 'end'], ['print-c', 'end']
    ]
  },
  {
    id: 'even',
    title: 'Even or odd: a decision nested in a branch',
    nodes: [
      ['start', 'start', 'Start', 1, 0],
      ['ask', 'io', 'input n', 1, 1],
      ['even', 'decision', 'n % 2 == 0 ?', 1, 2],
      ['big', 'decision', 'n > 100 ?', 0, 3],
      ['big-even', 'io', 'print "big even"', 0, 4],
      ['small-even', 'io', 'print "small even"', 1, 4],
      ['odd', 'io', 'print "odd"', 2, 3],
      ['end', 'end', 'End', 1, 5]
    ],
    edges: [
      ['start', 'ask'], ['ask', 'even'],
      ['even', 'big', 'Yes'], ['even', 'odd', 'No'],
      ['big', 'big-even', 'Yes'], ['big', 'small-even', 'No'],
      ['big-even', 'end'], ['small-even', 'end'], ['odd', 'end']
    ]
  },
  {
    id: 'countdown',
    title: 'Countdown: a while loop',
    nodes: [
      ['start', 'start', 'Start', 1, 0],
      ['init', 'process', 'int n = 5', 1, 1],
      ['more', 'decision', 'n > 0 ?', 1, 2],
      ['say', 'io', 'print n', 1, 3],
      ['step', 'process', 'n--', 1, 4],
      ['end', 'end', 'End', 2, 2]
    ],
    edges: [
      ['start', 'init'], ['init', 'more'],
      ['more', 'say', 'Yes'], ['say', 'step'], ['step', 'more'],
      ['more', 'end', 'No']
    ]
  },
  {
    id: 'sum',
    title: 'Sum 1..10: a for loop',
    nodes: [
      ['start', 'start', 'Start', 1, 0],
      ['total', 'process', 'int total = 0', 1, 1],
      ['init', 'process', 'int i = 1', 1, 2],
      ['more', 'decision', 'i <= 10 ?', 1, 3],
      ['add', 'process', 'total += i', 1, 4],
      ['step', 'process', 'i++', 1, 5],
      ['say', 'io', 'print total', 1, 6],
      ['end', 'end', 'End', 1, 7]
    ],
    edges: [
      ['start', 'total'], ['total', 'init'], ['init', 'more'],
      ['more', 'add', 'Yes'], ['add', 'step'], ['step', 'more'],
      ['more', 'say', 'No'], ['say', 'end']
    ]
  },
  {
    id: 'password',
    title: 'Password: a do while loop',
    nodes: [
      ['start', 'start', 'Start', 1, 0],
      ['ask', 'io', 'input attempt', 1, 1],
      ['check', 'decision', 'attempt == "open" ?', 1, 2],
      ['end', 'end', 'End', 2, 2]
    ],
    edges: [
      ['start', 'ask'], ['ask', 'check'],
      ['check', 'end', 'Yes'], ['check', 'ask', 'No']
    ]
  },
  {
    id: 'menu',
    title: 'Menu: an endless loop that ends with break',
    nodes: [
      ['start', 'start', 'Start', 1, 0],
      ['show', 'io', 'print "1: hello\\n2: quit\\n"', 1, 1],
      ['ask', 'io', 'input choice', 1, 2],
      ['quit', 'decision', 'choice == 2 ?', 1, 3],
      ['hello', 'io', 'print "hello"', 0, 3],
      ['end', 'end', 'End', 2, 3]
    ],
    edges: [
      ['start', 'show'], ['show', 'ask'], ['ask', 'quit'],
      ['quit', 'hello', 'No'], ['hello', 'show'],
      ['quit', 'end', 'Yes']
    ]
  },
  {
    id: 'functions',
    title: 'Functions: a page per function, called from a predefined process',
    pages: [
      {
        name: 'main',
        nodes: [
          ['start', 'start', 'Start', 0, 0],
          ['ask', 'io', 'input n', 0, 1],
          ['call', 'call', 'int f = factorial(n)', 0, 2],
          ['show', 'io', 'print n, "! = ", f', 0, 3],
          ['draw', 'call', 'stars(n)', 0, 4],
          ['end', 'end', 'End', 0, 5]
        ],
        edges: [['start', 'ask'], ['ask', 'call'], ['call', 'show'], ['show', 'draw'], ['draw', 'end']]
      },
      {
        name: 'factorial',
        nodes: [
          ['start', 'start', 'int factorial(int n)', 0, 0],
          ['result', 'process', 'int result = 1', 0, 1],
          ['init', 'process', 'int i = 1', 0, 2],
          ['check', 'decision', 'i <= n', 0, 3],
          ['times', 'process', 'result *= i', 0, 4],
          ['step', 'process', 'i++', 0, 5],
          ['end', 'end', 'return result', 1, 3]
        ],
        edges: [['start', 'result'], ['result', 'init'], ['init', 'check'], ['check', 'times', 'Yes'], ['times', 'step'], ['step', 'check'],
          ['check', 'end', 'No']]
      },
      {
        name: 'stars',
        nodes: [
          ['start', 'start', 'void stars(int count)', 0, 0],
          ['init', 'process', 'int i = 0', 0, 1],
          ['check', 'decision', 'i < count', 0, 2],
          ['star', 'process', 'std::cout << "*"', 0, 3],
          ['step', 'process', 'i++', 0, 4],
          ['line', 'process', "std::cout << '\\n'", 1, 2],
          ['end', 'end', 'End', 1, 3]
        ],
        edges: [['start', 'init'], ['init', 'check'], ['check', 'star', 'Yes'], ['star', 'step'], ['step', 'check'],
          ['check', 'line', 'No'], ['line', 'end']]
      }
    ]
  }
];

function sampleSpec(sample) {
  return pageSpec(`fcc-${sample.id}`, sample.id, sample.title, sample);
}

function pageSpec(id, name, title, page) {
  return {
    id,
    name,
    title,
    nodes: page.nodes.map(([node, kind, text, col, row]) => ({ id: node, kind, text, x: 40 + col * 220, y: 40 + row * 120 })),
    edges: page.edges.map(([from, to, label]) => ({ from, to, label }))
  };
}

// The file of a sample: one page, or a page for main and one per function (docs/FUNCTIONS.md).
function sampleXml(sample) {
  if (!sample.pages) return buildDrawio(sampleSpec(sample));
  return buildDrawioPages(sample.pages.map((page, i) => pageSpec(`fcc-${sample.id}-${page.name}`, page.name, i === 0 ? sample.title : undefined, page)));
}

function main() {
  const print = process.argv.includes('--print');
  let failed = 0;
  fs.mkdirSync(OUT, { recursive: true });
  for (const sample of SAMPLES) {
    const xml = sampleXml(sample);
    const file = path.join(OUT, `${sample.id}.drawio`);
    fs.writeFileSync(file, xml);
    const result = fcc.generate(xml, { name: sample.id });
    const status = result.ok ? 'ok' : 'DIAGNOSTICS';
    console.log(`${status.padEnd(11)} ${path.relative(process.cwd(), file)}`);
    if (!result.ok) failed++;
    if (print) {
      console.log(result.code);
      for (const d of result.diagnostics) console.log(`// ${d.severity}: ${d.message}`);
    }
  }
  if (failed) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { SAMPLES, sampleSpec, sampleXml };
