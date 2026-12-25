#!/usr/bin/env node
/*
 * fcc - turns the flowchart of a draw.io page into C++17.
 *
 *   fcc flow.drawio                     C++ on stdout
 *   fcc flow.drawio -o flow.cpp         C++ into a file
 *   fcc flow.drawio --compile           compile with g++, report by shape
 *   fcc flow.drawio --run               compile and run
 *   fcc flow.drawio --list              the pages of the file
 *
 * A file whose pages hold functions is one program (docs/FUNCTIONS.md).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const fcc = require('../src/fcc');
const { compile } = require('../helper/compile');

const HELP = `usage: fcc <file.drawio> [options]

Turns the flowchart of a draw.io page into C++17.

  -o, --output FILE   write the C++ to FILE ("-" is stdout, the default)
  -p, --page PAGE     the page to use, by name or by number (default: the first page);
                      with function pages, the main page of the program
      --list          list the pages of the file, and which are functions
      --compile       compile with g++ and report errors and warnings by shape
      --run           compile and run the program
      --cxx COMMAND   the C++ compiler (default: g++, or $CXX)
  -q, --quiet         do not print notes and warnings about the diagram
  -h, --help          show this text
  -v, --version       show the version

exit status: 0 success
             1 the diagram has an error, or the C++ does not compile
             2 wrong usage
`;

const VALUES = { '-o': 'output', '--output': 'output', '-p': 'page', '--page': 'page', '--cxx': 'cxx' };
const FLAGS = { '--list': 'list', '--compile': 'compile', '--run': 'run', '-q': 'quiet', '--quiet': 'quiet' };

function parseArgs(argv) {
  const opts = { file: null, output: null, page: undefined, cxx: undefined, list: false, compile: false, run: false, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') return { help: true };
    if (arg === '-v' || arg === '--version') return { version: true };
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const name = equals !== -1 ? arg.slice(0, equals) : arg;
    if (VALUES[name]) {
      const value = equals !== -1 ? arg.slice(equals + 1) : argv[++i];
      if (value === undefined || value === '') return { error: `${name} needs a value` };
      opts[VALUES[name]] = value;
    } else if (FLAGS[name]) {
      opts[FLAGS[name]] = true;
    } else if (arg.startsWith('-') && arg !== '-') {
      return { error: `unknown option ${arg}` };
    } else if (opts.file !== null) {
      return { error: 'give one .drawio file' };
    } else {
      opts.file = arg;
    }
  }
  return { opts };
}

// " [shape "…"]" for a shape, with its page in a program of several pages
// (docs/FUNCTIONS.md), where an id names a shape within its page only.
function shapeName(result, id, page) {
  const graph = page !== undefined && page !== null && result.graphs ? result.graphs.get(page) : result.graph;
  const node = id && graph ? graph.nodes.get(id) : null;
  if (!node || !node.title) return '';
  const pageName = page !== undefined && page !== null && result.pageNames ? result.pageNames.get(page) : null;
  return pageName !== null && pageName !== undefined ? ` [page "${pageName}", shape "${node.title}"]` : ` [shape "${node.title}"]`;
}

// The title of the shape a generated line came from, when there is one.
function shapeOf(result, line) {
  const entry = line > 0 ? result.lines[line - 1] : null;
  return entry ? shapeName(result, entry.node, entry.page) : '';
}

function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.help) { process.stdout.write(HELP); return 0; }
  if (parsed.version) { process.stdout.write(`fcc ${require('../package.json').version}\n`); return 0; }
  const problem = parsed.error || (parsed.opts.file ? null : 'a .drawio file is required');
  if (problem) { process.stderr.write(`fcc: ${problem}\n\n${HELP}`); return 2; }
  const o = parsed.opts;
  let text;
  try {
    text = fs.readFileSync(o.file, 'utf8');
  } catch (e) {
    process.stderr.write(`fcc: cannot read ${o.file}: ${e.message}\n`);
    return 2;
  }
  try {
    const doc = fcc.parseXmlString(text);
    if (o.list) {
      for (const page of fcc.pageKinds(doc)) process.stdout.write(`${page.index}  ${page.name}${page.signature ? `  (function ${page.signature})` : ''}\n`);
      return 0;
    }
    const result = fcc.generateFromDocument(doc, { page: o.page });
    if (result.graphs) result.pageNames = new Map(fcc.pages(doc).map((page) => [page.index, page.name]));
    for (const d of result.diagnostics) {
      if (o.quiet && d.severity !== 'error') continue;
      process.stderr.write(`${o.file}: ${d.severity}: ${d.message}${shapeName(result, d.node, d.page)}\n`);
    }
    if (!result.ok) return 1;
    if (o.output && o.output !== '-') fs.writeFileSync(o.output, result.code);
    else if (!o.compile && !o.run) process.stdout.write(result.code);

    if (!o.compile && !o.run) return 0;
    // --run leaves the program in a directory of its own until it has run.
    const dir = o.run ? fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-run-')) : undefined;
    try {
      const built = compile(result.code, { dir, cxx: o.cxx });
      for (const m of built.messages) {
        if (m.severity === 'note') continue; // g++ notes only explain the message before them
        const where = m.line > 0 ? `${m.line}:${m.column}` : 'C++';
        process.stderr.write(`${o.file}:${where}: ${m.severity}: ${m.text}${shapeOf(result, m.line)}\n`);
      }
      if (!built.ok) return 1;
      if (o.run) {
        const run = spawnSync(built.program, [], { stdio: 'inherit' });
        return run.status === null ? 1 : run.status;
      }
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
    return 0;
  } catch (e) {
    process.stderr.write(`fcc: ${e.message}\n`);
    return 1;
  }
}

process.exit(main(process.argv.slice(2)));
