'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { compile, parseDiagnostics, includeTrace } = require('../helper/compile');

const hasGxx = spawnSync('g++', ['--version']).status === 0;
const skip = hasGxx ? false : 'g++ is not installed';

test('what g++ prints becomes messages that point into the generated file', () => {
  const stderr = [
    'main.cpp:6:5: warning: unused variable \'total\' [-Wunused-variable]',
    '    6 |     int total;',
    '      |         ^~~~~',
    'main.cpp:7:9: error: \'n\' was not declared in this scope',
    '    7 |     x = n;',
    '      |         ^',
    'main.cpp:5:10: fatal error: nope.h: No such file or directory',
    'compilation terminated.'
  ].join('\n');
  // In file order, whichever order the compiler used; "compilation terminated." adds nothing.
  assert.deepEqual(parseDiagnostics(stderr, true), [
    { severity: 'error', line: 5, column: 10, text: 'nope.h: No such file or directory' },
    { severity: 'warning', line: 6, column: 5, text: 'unused variable \'total\' [-Wunused-variable]' },
    { severity: 'error', line: 7, column: 9, text: '\'n\' was not declared in this scope' }
  ]);
});

test('a message from another file, or outside the usual form, does not point at a line', () => {
  const stderr = [
    'In file included from main.cpp:1:',
    '/usr/include/c++/15/bits/stl_vector.h:1236:24: error: no matching function',
    '/usr/bin/ld: cannot find -lfoo',
    'collect2: error: ld returned 1 exit status',
    'main.cpp:3:5: note: declared here'
  ].join('\n');
  // The text of the other file stays (the command line shows it); elsewhere marks it for the helper.
  assert.deepEqual(parseDiagnostics(stderr, true), [
    { severity: 'error', line: 0, column: 0, text: '/usr/include/c++/15/bits/stl_vector.h:1236: no matching function', elsewhere: true },
    { severity: 'error', line: 0, column: 0, text: '/usr/bin/ld: cannot find -lfoo' },
    { severity: 'error', line: 0, column: 0, text: 'collect2: error: ld returned 1 exit status' },
    { severity: 'note', line: 3, column: 5, text: 'declared here' }
  ]);
  // The same text after a successful compile is not an error.
  assert.deepEqual(parseDiagnostics('main.cpp:3:5: warning: unused variable \'x\'', false), [
    { severity: 'warning', line: 3, column: 5, text: 'unused variable \'x\'' }
  ]);
});

test('code that compiles gives no messages and leaves nothing behind', { skip }, () => {
  const result = compile('#include <iostream>\nint main() { std::cout << "ok\\n"; }\n');
  assert.equal(result.ok, true);
  assert.deepEqual(result.messages, []);
  assert.equal(result.program, null);
});

test('an error and a warning carry their line and column', { skip }, () => {
  const result = compile('#include <iostream>\nint main() {\n    int unused;\n    total = 1;\n}\n');
  assert.equal(result.ok, false);
  assert.deepEqual(result.messages.map((m) => [m.severity, m.line]), [['warning', 3], ['error', 4]]);
  assert.ok(result.messages.every((m) => m.column > 0), JSON.stringify(result.messages));
});

test('a missing compiler is reported, not thrown', { skip }, () => {
  const result = compile('int main() {}', { cxx: '/nonexistent/compiler' });
  assert.equal(result.ok, false);
  assert.equal(result.messages.length, 1);
  assert.match(result.messages[0].text, /was not found/);
});

test('a failed build that said nothing in a known form is one error with the last lines, not silence', async (t) => {
  // What an error of the assembler looks like: no "file:line:column: kind: text" anywhere.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const compiler = (script) => {
    const cxx = path.join(dir, 'cxx');
    fs.writeFileSync(cxx, script);
    fs.chmodSync(cxx, 0o755);
    return cxx;
  };
  const noisy = compiler('#!/bin/sh\necho "/tmp/x.s: Assembler messages:" >&2\necho "/tmp/x.s: Error: can\'t open it" >&2\necho "   " >&2\nexit 1\n');
  const failed = compile('int main() {}', { cxx: noisy });
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.messages, [{ severity: 'error', line: 0, column: 0, text: `${noisy} failed:\n/tmp/x.s: Assembler messages:\n/tmp/x.s: Error: can't open it` }]);
  const mute = compiler('#!/bin/sh\nexit 3\n');
  assert.deepEqual(compile('int main() {}', { cxx: mute }).messages, [
    { severity: 'error', line: 0, column: 0, text: `${mute} failed (status 3) without a message.` }
  ]);
});

test('with a directory of the caller the program is kept there', { skip }, () => {
  const dir = fs.mkdtempSync('/tmp/fcc-compile-test-');
  try {
    const result = compile('#include <iostream>\nint main() { std::cout << 42 << "\\n"; }\n', { dir });
    assert.equal(result.ok, true);
    assert.equal(spawnSync(result.program, []).stdout.toString(), '42\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the include trace is read from what the compiler wrote, and from nothing else', () => {
  const stderr = ['. /usr/include/c++/16/iostream', '.. /usr/include/stdio.h', 'main.cpp:3:1: error: expected ;',
    'Multiple include guards may be useful for:', '    3 | .. this is source code, quoted'].join('\n');
  assert.deepEqual(includeTrace(stderr), ['/usr/include/c++/16/iostream', '/usr/include/stdio.h']);
});

test('the compiler can be asked to name every file it opens as an include', { skip }, () => {
  const { includeDirs, within } = require('../helper/server');
  assert.deepEqual(compile('int main() {}', { traceIncludes: true }).headers, []);
  const system = compile('#include <iostream>\nint main() {}\n', { traceIncludes: true });
  assert.equal(system.ok, true);
  const dirs = includeDirs('g++');
  assert.ok(dirs.length > 0, 'the compiler says where it looks for headers');
  assert.ok(system.headers.length > 20, `${system.headers.length} headers`);
  assert.ok(system.headers.every((file) => dirs.some((dir) => within(dir, file))), system.headers.join('\n'));
  // A file reached by its path, or by a parent path; one that is not there opens nothing.
  assert.deepEqual(compile('#include </etc/hosts>\n', { traceIncludes: true }).headers, [fs.realpathSync('/etc/hosts')]);
  assert.deepEqual(compile('#include <../../../../etc/hosts>\n', { traceIncludes: true }).headers, [fs.realpathSync('/etc/hosts')]);
  assert.deepEqual(compile('#include </no/such/file>\n', { traceIncludes: true }).headers, []);
  // Not asked: the compiler runs as before.
  assert.deepEqual(compile('#include <iostream>\nint main() {}\n').headers, []);
});
