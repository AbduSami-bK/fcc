'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const labels = require('../src/labels');

test('plainLines strips markup, decodes HTML entities and drops empty lines', () => {
  assert.deepEqual(labels.plainLines('<div>a &lt; b</div><div><br></div><div>c &amp;&amp; d</div>', true), ['a < b', 'c && d']);
  assert.deepEqual(labels.plainLines('<span style="font-size: 11px">i &amp;lt;= n?</span>', true), ['i &lt;= n?']);
  assert.deepEqual(labels.plainLines('Yes<br>No', true), ['Yes', 'No']);
  assert.deepEqual(labels.plainLines('  one \n two\u00a0 ', true), ['one', 'two']);
  assert.deepEqual(labels.plainLines('a &lt; b', false), ['a &lt; b']);
  assert.deepEqual(labels.plainLines('', true), []);
  assert.deepEqual(labels.plainLines(null, true), []);
  // A tag with ">" inside an attribute value does not end the tag early.
  assert.deepEqual(labels.plainLines('<a data-x="1>2">t</a>', true), ['t']);
});

test('process text becomes statements with semicolons added only when missing', () => {
  assert.deepEqual(labels.processLines(['int sum = 0', 'sum += i;', 'if (x) {', '}']), ['int sum = 0;', 'sum += i;', 'if (x) {', '}']);
  assert.deepEqual(labels.processLines(['']), []);
});

test('input and output keywords become cin and cout', () => {
  assert.deepEqual(labels.ioLines(['input a, b'], null, false).code, ['std::cin >> a >> b;']);
  assert.deepEqual(labels.ioLines(['read n and m'], null, false).code, ['std::cin >> n >> m;']);
  assert.deepEqual(labels.ioLines(['print "Sum = ", sum'], null, false).code, ['std::cout << "Sum = " << sum << \'\\n\';']);
  assert.deepEqual(labels.ioLines(["show 'It\\'s \"q\" \\n'"], null, true).code, ['std::cout << "It\'s \\"q\\" \\n";']);
  // Output right before an input shape is a prompt: no newline.
  assert.deepEqual(labels.ioLines(['print "n: "'], null, true).code, ['std::cout << "n: ";']);
  // Text in an input line is a prompt too; one shape can hold several lines.
  assert.deepEqual(labels.ioLines(['input "n: ", n', 'output "n is ", n'], null, true).code,
    ['std::cout << "n: ";', 'std::cin >> n;', 'std::cout << "n is " << n;']);
  // Functions and nested commas are not split.
  assert.deepEqual(labels.ioLines(['print f(a, b), "x,y"'], null, false).code, ['std::cout << f(a, b) << "x,y" << \'\\n\';']);
});

test('input/output text without a keyword: identifiers are read, anything else is written (with a note)', () => {
  const input = labels.ioLines(['n'], null, false);
  assert.deepEqual(input.code, ['std::cin >> n;']);
  assert.match(input.notes[0], /treated as input/);
  const output = labels.ioLines(['"Hello"', 'sum = a + b'], null, false);
  assert.deepEqual(output.code, ['std::cout << "Hello" << \'\\n\';', 'std::cout << sum = a + b << \'\\n\';']);
  assert.equal(output.notes.length, 2);
  // A shape that is an input or an output by kind decides, without a note.
  assert.deepEqual(labels.ioLines(['n'], 'output', false).code, ['std::cout << n << \'\\n\';']);
  assert.deepEqual(labels.ioLines([], null, false).code, []);
});

test('text that is already C++ is copied, with std:: added to bare cin, cout and endl', () => {
  assert.deepEqual(labels.ioLines(['cout << "x" << endl', 'cin >> a >> b', 'getline(cin, line)'], null, false).code,
    ['std::cout << "x" << std::endl;', 'std::cin >> a >> b;', 'getline(std::cin, line);']);
  assert.deepEqual(labels.ioLines(['std::cout << 1;'], null, false).code, ['std::cout << 1;']);
});

test('ioMode, truthOf, condition and negate', () => {
  assert.equal(labels.ioMode(['input n'], null), 'input');
  assert.equal(labels.ioMode(['a, b'], null), 'input');
  assert.equal(labels.ioMode(['a + b'], null), 'output');
  assert.equal(labels.ioMode(['n'], 'output'), 'output');
  assert.equal(labels.truthOf(['Yes']), true);
  assert.equal(labels.truthOf(['TRUE']), true);
  assert.equal(labels.truthOf(['no']), false);
  assert.equal(labels.truthOf(['N']), false);
  assert.equal(labels.truthOf(['maybe']), null);
  assert.equal(labels.truthOf([]), null);
  assert.equal(labels.condition(['i <= n?', 'and more?']), 'i <= n? and more');
  assert.equal(labels.condition(['i <= n?']), 'i <= n');
  assert.equal(labels.negate('i <= n'), 'i > n');
  assert.equal(labels.negate('a != b'), 'a == b');
  assert.equal(labels.negate('x'), '!(x)');
  assert.equal(labels.negate('a < b && c'), '!(a < b && c)');
  assert.equal(labels.negate('!(x < 1)'), 'x < 1');
  assert.equal(labels.negate('!(f(1) > 2)'), 'f(1) > 2');
  assert.deepEqual(labels.splitItems('a, "b,c", f(1, 2) and d'), ['a', '"b,c"', 'f(1, 2)', 'd']);
});

test('terminator words', () => {
  assert.ok(labels.START_WORDS.has(labels.terminatorWord(['Start'])));
  assert.ok(labels.END_WORDS.has(labels.terminatorWord(['Stop.'])));
  assert.equal(labels.terminatorWord(['Start', 'now']), '');
});

// --- declared names and read variables -----------------------------------------

test('declaredNames finds the names a statement declares, and nothing else', () => {
  assert.deepEqual(labels.declaredNames(['int a = 1, b;', 'unsigned long n, m;', 'std::string s;']), ['a', 'b', 'n', 'm', 's']);
  assert.deepEqual(labels.declaredNames(['std::vector<int> v(10);', 'double prices[3];', 'const Point& p = f(x);']), ['v', 'prices', 'p']);
  assert.deepEqual(labels.declaredNames(['total += i', 'x = 5', 'cin >> x', 'std::cin >> x', 'return x', 'f(a, b)', 'cout << "a b"']), []);
});

test('inputVariables lists what an input shape reads', () => {
  assert.deepEqual(labels.inputVariables(['input a, b'], null), ['a', 'b']);
  assert.deepEqual(labels.inputVariables(['enter "Name: " and name', 'read n'], null), ['name', 'n']);
  assert.deepEqual(labels.inputVariables(['print a'], null), []);
  assert.deepEqual(labels.inputVariables(['cin >> x', 'getline(std::cin, line)', 'std::cin >> a >> b'], null), ['x', 'line', 'a', 'b']);
  assert.deepEqual(labels.inputVariables(['a, b'], 'input'), ['a', 'b']);
});

test('comparedWithString sees a comparison with a literal on either side', () => {
  assert.equal(labels.comparedWithString('w', ['w == "stop"']), true);
  assert.equal(labels.comparedWithString('w', ['"stop" != w']), true);
  assert.equal(labels.comparedWithString('w', ['w == 5', 'sw == "x"', 'w == other']), false);
});
