'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { spawnSync } = require('child_process');
const { compile, parseDiagnostics } = require('../helper/compile');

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
