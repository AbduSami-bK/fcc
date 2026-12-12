/*
 * check-samples.js - checks every sample in samples/:
 *   1. FCC generates C++ from the .drawio file without an error,
 *   2. the C++ is exactly samples/<name>.expected.cpp,
 *   3. it compiles with g++ without a warning,
 *   4. the program prints samples/<name>.expected.stdout for samples/<name>.stdin.
 *
 * usage: node test/check-samples.js [--update-expected]
 *   --update-expected rewrites the expected C++ from what FCC generates now.
 *   Read that diff before you commit it: it is the record of what FCC does.
 */
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fcc = require('../src/fcc');

const DIR = path.join(__dirname, '..', 'samples');
const CXX = process.env.CXX || 'g++';

function firstDifference(a, b) {
  const la = a.split('\n');
  const lb = b.split('\n');
  for (let i = 0; i < Math.max(la.length, lb.length); i++) {
    if (la[i] !== lb[i]) return { line: i + 1, expected: la[i], actual: lb[i] };
  }
  return null;
}

function run(command, args, options) {
  const result = spawnSync(command, args, Object.assign({ encoding: 'utf8', timeout: 60000 }, options));
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function check(name, tmp, update) {
  const problems = [];
  const base = path.join(DIR, name);
  const result = fcc.generate(fs.readFileSync(`${base}.drawio`, 'utf8'), { name });
  for (const d of result.diagnostics) {
    if (d.severity === 'error') problems.push(`error: ${d.message}`);
  }
  if (!result.ok) return problems;
  const expectedFile = `${base}.expected.cpp`;
  if (update) fs.writeFileSync(expectedFile, result.code);
  else if (!fs.existsSync(expectedFile)) problems.push(`missing ${path.basename(expectedFile)} (run with --update-expected)`);
  else {
    const diff = firstDifference(fs.readFileSync(expectedFile, 'utf8'), result.code);
    if (diff) problems.push(`generated C++ differs from ${path.basename(expectedFile)} at line ${diff.line}:\n    expected: ${diff.expected}\n    actual:   ${diff.actual}`);
  }

  // The expected file is compiled, so the check fails when it is out of date as well.
  const program = path.join(tmp, name);
  const compiled = run(CXX, ['-std=c++17', '-Wall', '-Wextra', '-Wpedantic', '-o', program, expectedFile]);
  if (compiled.status !== 0) problems.push(`${CXX} failed:\n${compiled.stderr.trim()}`);
  else if (compiled.stderr.trim() !== '') problems.push(`${CXX} warned:\n${compiled.stderr.trim()}`);
  if (compiled.status !== 0) return problems;

  const stdin = fs.existsSync(`${base}.stdin`) ? fs.readFileSync(`${base}.stdin`, 'utf8') : '';
  const executed = run(program, [], { input: stdin, timeout: 10000 });
  if (executed.status !== 0) problems.push(`the program ended with status ${executed.status}: ${executed.stderr.trim()}`);
  const expectedOut = fs.existsSync(`${base}.expected.stdout`) ? fs.readFileSync(`${base}.expected.stdout`, 'utf8') : '';
  if (executed.stdout !== expectedOut) {
    problems.push(`the program printed\n${JSON.stringify(executed.stdout)}\ninstead of\n${JSON.stringify(expectedOut)}`);
  }
  return problems;
}

function main() {
  const update = process.argv.includes('--update-expected');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-check-'));
  const names = fs.readdirSync(DIR).filter((file) => file.endsWith('.drawio')).map((file) => file.slice(0, -7)).sort();
  let failed = 0;
  try {
    if (run(CXX, ['--version']).status !== 0) {
      console.error(`check-samples: ${CXX} is not available (set CXX to another compiler)`);
      process.exitCode = 2;
      return;
    }
    for (const name of names) {
      const problems = check(name, tmp, update);
      if (problems.length) failed++;
      console.log(`${problems.length ? 'FAIL' : 'ok  '}  ${name}`);
      for (const problem of problems) console.log(`      ${problem.split('\n').join('\n      ')}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(failed ? `\n${failed} of ${names.length} samples failed.` : `\nall ${names.length} samples pass.`);
  if (failed) process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { check, firstDifference };
