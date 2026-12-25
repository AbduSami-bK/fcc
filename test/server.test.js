'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync, spawnSync } = require('child_process');
const { createServer, startServer, refusal, publicMessage, fileStem, sampleList, POST_CONFIG_ADDITION, includeDirs, within, strays } = require('../helper/server');

const ROOT = path.join(__dirname, '..');
const SRC = 'src/labels.js'; // the first file of the plugin
const SERVER = path.join(ROOT, 'helper', 'server.js');
const REAL_VENDOR = path.join(ROOT, 'vendor');
const hasGxx = spawnSync('g++', ['--version']).status === 0;
const needsGxx = hasGxx ? false : 'g++ is not installed';
const hasDrawio = fs.existsSync(path.join(REAL_VENDOR, 'index.html')) ? false : 'draw.io is not downloaded (npm run setup)';

// js/PostConfig.js as draw.io 32.8.0 ships it.
const POST_CONFIG = ['/**', ' * Copyright (c) 2006-2024, JGraph Holdings Ltd', ' * Copyright (c) 2006-2024, draw.io AG', ' */',
  "// null'ing of global vars need to be after init.js", 'window.ICONSEARCH_PATH = null;', 'window.ICON_SERVICE_PATH = null;'].join('\n');
const APP = {
  'index.html': '<html><script src="js/bootstrap.js"></script></html>',
  'js/bootstrap.js': 'var urlParams = {};',
  'js/PostConfig.js': POST_CONFIG,
  'images/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'WEB-INF/web.xml': '<web/>'
};

// A request with any headers; what a browser would not let a page send can be sent this way.
function raw(port, method, urlPath, headers, body) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: headers || {} }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

// A server on a free port with a small stand-in for vendor/; `own` sends a POST as the plugin does.
// pluginSources replaces files of the plugin (for a test of the version in its address).
async function fixture(t, files, options) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-server-test-'));
  const vendorDir = path.join(root, 'vendor');
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(vendorDir, name)), { recursive: true });
    fs.writeFileSync(path.join(vendorDir, name), content);
  }
  const server = createServer(Object.assign({ vendorDir, saveDir: path.join(root, 'out') }, options));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(() => new Promise((resolve) => {
    server.close(() => {
      fs.rmSync(root, { recursive: true, force: true });
      resolve();
    });
  }));
  const own = { Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json' };
  const post = (urlPath, body, headers) => raw(port, 'POST', urlPath, { ...own, ...headers }, typeof body === 'string' ? body : JSON.stringify(body));
  return { port, root, out: path.join(root, 'out'), post, get: (urlPath, headers) => raw(port, 'GET', urlPath, headers) };
}

test('the draw.io files are served, and the plugin block is added to js/PostConfig.js', async (t) => {
  const f = await fixture(t, APP);
  const page = await f.get('/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /^text\/html; charset=utf-8/);
  assert.equal(page.text, APP['index.html']);
  assert.equal(page.headers['cache-control'], 'no-cache');
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  // The browser asks again each time and gets the file, or a short answer.
  const again = await f.get('/index.html', { 'If-Modified-Since': page.headers['last-modified'] });
  assert.equal(again.status, 304);
  assert.equal(again.text, '');

  const config = await f.get('/js/PostConfig.js');
  assert.equal(config.status, 200);
  assert.ok(config.text.startsWith(POST_CONFIG));
  // The block is draw.io's plugin list entry with the version of the plugin that is served.
  const version = /App\.pluginRegistry\.fcc = 'plugins\/fcc\.js\?v=([0-9a-f]+)';/.exec(config.text);
  assert.ok(version, config.text.slice(POST_CONFIG.length));
  assert.ok(config.text.endsWith(POST_CONFIG_ADDITION.replace('__FCC_VERSION__', version[1])));
  assert.match(config.headers['content-type'], /^text\/javascript/);
  assert.equal(config.headers['cache-control'], 'no-store');
  // The version is of the plugin's content: the same plugin has the same address on another
  // server, and a changed file of the plugin another one.
  const address = async (server) => /\?v=([0-9a-f]+)'/.exec((await server.get('/js/PostConfig.js')).text)[1];
  assert.equal(await address(await fixture(t, APP)), version[1]);
  assert.notEqual(await address(await fixture(t, APP, { pluginSources: { [SRC]: '// changed\n' } })), version[1]);
  // The other files are draw.io's own, untouched.
  assert.equal((await f.get('/js/bootstrap.js')).text, APP['js/bootstrap.js']);
  assert.equal((await f.get('/images/logo.svg')).headers['content-type'], 'image/svg+xml');
});

test('what is not a file in vendor/ is not served', async (t) => {
  const f = await fixture(t, Object.assign({}, APP, { 'link.js': 'symlink' }));
  fs.renameSync(path.join(f.root, 'vendor', 'link.js'), path.join(f.root, 'link.js'));
  fs.symlinkSync(path.join('..', 'link.js'), path.join(f.root, 'vendor', 'link.js'));
  for (const urlPath of ['/../package.json', '/js/../../package.json', '/%2e%2e/package.json', '/WEB-INF/web.xml', '/web-inf/web.xml',
    '/nope.js', '/images/', '/link.js', '/%00']) {
    const answer = await f.get(urlPath);
    assert.equal(answer.status, 404, urlPath);
    assert.doesNotMatch(answer.text, /fcc-server-test/, urlPath);
  }
});

test('the plugin is the FCC modules and plugin.js in one file, and it registers with draw.io', async (t) => {
  const f = await fixture(t, APP);
  const plugin = await f.get('/plugins/fcc.js');
  assert.equal(plugin.status, 200);
  assert.match(plugin.headers['content-type'], /^text\/javascript/);
  // Run as the browser does it: no module, a Draw.loadPlugin to register with.
  let registered = null;
  const context = { console, Draw: { loadPlugin(callback) { registered = callback; } } };
  vm.runInNewContext(plugin.text, context);
  assert.equal(typeof registered, 'function');
  const result = context.FCC.generate(fs.readFileSync(path.join(ROOT, 'samples', 'hello.drawio'), 'utf8'), { name: 'hello' });
  assert.equal(result.ok, true);
  assert.equal(result.code, fs.readFileSync(path.join(ROOT, 'samples', 'hello.expected.cpp'), 'utf8'));
});

test('compile and save answer the draw.io this helper serves only', async (t) => {
  const f = await fixture(t, APP);
  const code = { code: 'int main() {}' };
  const refuse = /answers the draw\.io it serves only/;
  // No Origin (another program), another site, and a page that reaches this address under another name.
  assert.deepEqual([(await f.post('/compile', code, { Origin: '' })).status, (await f.post('/compile', code, { Origin: 'https://evil.example' })).status,
    (await raw(f.port, 'POST', '/compile', { Origin: 'http://evil.example:8631', Host: 'evil.example:8631' }, JSON.stringify(code))).status], [403, 403, 403]);
  assert.match((await f.post('/compile', code, { Origin: 'https://evil.example' })).text, refuse);
  assert.equal((await f.post('/save', { name: 'x', code: 'int main() {}' }, { Origin: '' })).status, 403);
  // The GET routes are harmless, so any page may ask for them.
  assert.equal((await f.get('/', { Origin: 'https://evil.example' })).status, 200);
});

test('compile: errors and warnings carry their line; a message about another file is not passed on', { skip: needsGxx }, async (t) => {
  const f = await fixture(t, APP);
  const good = await f.post('/compile', { code: '#include <iostream>\nint main() { std::cout << "ok\\n"; }\n' });
  assert.equal(good.status, 200);
  assert.deepEqual(JSON.parse(good.text), { ok: true, status: 0, messages: [] });

  const bad = JSON.parse((await f.post('/compile', { code: '#include <iostream>\nint main() {\n    int unused;\n    total = 1;\n}\n' })).text);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.messages.map((m) => [m.severity, m.line]), [['warning', 3], ['error', 4]]);
  assert.ok(bad.messages.every((m) => m.column > 0 && m.text !== ''));

  // A mistake that g++ reports inside a system header.
  const headerText = (await f.post('/compile', {
    code: '#include <algorithm>\nstruct S {};\nS a[2];\nint main() { std::sort(a, a + 2); }\n'
  })).text;
  const header = JSON.parse(headerText);
  assert.equal(header.ok, false);
  const elsewhere = header.messages.filter((m) => m.line === 0);
  assert.ok(elsewhere.length > 0, headerText);
  for (const message of elsewhere) {
    assert.equal(message.text, publicMessage({ elsewhere: true }).text);
  }
  assert.doesNotMatch(headerText, /operator<|\/usr\/include|predefined_ops|_Iter_less/);
  // Nothing tells the plugin about the flag.
  assert.ok(header.messages.every((m) => !('elsewhere' in m)));
});

test('compile refuses code that would make g++ open a file, and bad requests', async (t) => {
  const f = await fixture(t, APP);
  for (const [code, what] of [
    ['#include "/etc/passwd"\nint main() {}', '#include "/etc/passwd"'],
    ['#define P "/etc/passwd"\n#include P', '#include P'],
    ['int main() {}\n// fine\n#if __has_include("/etc/passwd")\n#error there\n#endif', '__has_include'],
    // Found by two reviews of 20 Dec: written in ways the first version of the check did not read.
    ['#inc\\\nlude "/etc/passwd"', '#include "/etc/passwd"'], // a spliced line
    ['%:include </etc/passwd>', '#include </etc/passwd>'], // the digraph for #
    ['??=include </etc/passwd>', '#include </etc/passwd>'], // the trigraph for # (compilers before C++17)
    ['#include <../etc/passwd>', '#include <../etc/passwd>'], // a parent path, in angle brackets
    // And the ways found while fixing those.
    ['#define X include\n#X </etc/passwd>', '#X'], // a directive named through a macro
    ['#define P(a,b) a##b\n#if P(__has_,include)("/etc/passwd")\n#endif', '__has_'], // pasted together
    ['#pragma GCC dependency "/etc/passwd"', '#pragma'],
    ['#if 0\n#endif', '#if'],
    ['#import <stdio.h>', '#import'],
    ['#embed "x.bin"', '#embed'],
    ['#include <..\\etc\\passwd>', '#include <..\\etc\\passwd>'],
    ['#include "a/../b.h"', '#include "a/../b.h"'],
    // Found by the review of the architect and by Codex on 20 Dec: not directives, so neither layer saw them.
    ['_Pragma("GCC dependency \\"/etc/passwd\\"")\nint main() {}', '_Pragma'], // the operator form of #pragma
    ['int main() { _Pr\\\nagma("GCC dependency \\"/etc/passwd\\""); }', '_Pragma'], // a spliced name
    ['asm(".incbin \\"/etc/passwd\\"");\nint main() {}', 'asm'],
    ['__asm__(".incbin \\"/dev/zero\\"");\nint main() {}', '__asm__'],
    ['__asm volatile(".incbin \\"/etc/passwd\\"")\nint main() {}', '__asm'],
    // Both are built by pasting as well, and g++ takes the result (checked on GCC 16).
    ['#define P _##Pragma\nP("GCC dependency \\"/etc/passwd\\"")\nint main() {}', '##'],
    ['#define A a##sm\nA(".incbin \\"/etc/passwd\\"");\nint main() {}', '##'],
    // The digraph of ## pastes the same (found by the architect, 20 Dec).
    ['#define P _%:%:Pragma\nP("GCC dependency \\"/etc/passwd\\"")\nint main() {}', '%:%:'],
    ['#define A a%:%:sm\nA(".incbin \\"/etc/passwd\\"");\nint main() {}', '%:%:'],
    // Found 23 Dec: a digit separator read as the start of a character literal
    // hid the code up to the next ', and a raw string with the prefix L or U
    // was read as plain strings. g++ takes all four (checked on GCC 13).
    ['int a = 1\'0; asm(".incbin \\"/etc/passwd\\""); int b = 2\'0;\nint main() { return a + b; }', 'asm'],
    ['int a = 1\'0, c = \'/*\';\n#if __has_include("/etc/passwd")\n#endif\nint d = 0; /* */\nint main() {}', '__has_include'],
    ['auto s = LR"x( " )x"; asm(".incbin \\"/etc/passwd\\"");\nint main() {}', 'asm'],
    ['auto s = UR"x( " /* )x";\n#pragma GCC dependency "/etc/passwd"\n/* */ int main() {}', '#pragma']
  ]) {
    const answer = await f.post('/compile', { code });
    assert.equal(answer.status, 400, code);
    assert.ok(JSON.parse(answer.text).error.includes(`Refused: ${what}`), `${answer.text} names ${what}`);
  }
  assert.equal((await f.post('/compile', 'not json')).status, 400);
  assert.equal((await f.post('/compile', {})).status, 400);
  assert.equal((await f.post('/compile', { code: 'int main() {}'.padEnd(600 * 1024, ' ') + '\n' })).status, 413);
  assert.equal((await raw(f.port, 'GET', '/compile', {})).status, 405);
});

test('what is refused as code is not refused in a string or a comment', { skip: needsGxx }, async (t) => {
  const f = await fixture(t, APP);
  const code = [
    '// asm(".incbin") and _Pragma("x") in a comment: ## pastes nothing here',
    '/* #include "/etc/passwd" */',
    '#include <iostream>',
    'int main() { std::cout << "asm _Pragma __has_include ## a##b\\n"; }',
    'const char* raw = R"x(asm(".incbin \\"/etc/x\\"") ##)x";',
    // Digit separators, a u8 character literal and the other raw prefixes are code as usual.
    'int big = 1\'000\'000; double d = 0x1\'Fp+3, e = .5e-1\'0; char c = u8\'x\';',
    'auto wide = LR"x(asm ## _Pragma " )x"; auto wider = UR"(asm)";'
  ].join('\n');
  assert.equal(refusal(code), null);
  const answer = JSON.parse((await f.post('/compile', { code })).text);
  assert.equal(answer.ok, true, JSON.stringify(answer.messages));
  assert.deepEqual(answer.messages, []);
});

test('a compiler that does not say where it looks for headers is named as such, and nothing of that is kept', { skip: needsGxx }, async (t) => {
  const f = await fixture(t, APP);
  // Compiles like g++, but answers the question (-E -v) with nothing until a file appears next to it.
  const silent = path.join(f.root, 'cxx-silent');
  fs.writeFileSync(silent, '#!/bin/sh\nif [ "$1" = -E ]; then\n  [ -e "$0.ok" ] && exec g++ "$@"\n  exit 1\nfi\nexec g++ "$@"\n');
  fs.chmodSync(silent, 0o755);
  assert.equal(includeDirs(silent), null);
  fs.writeFileSync(`${silent}.ok`, '');
  assert.ok(includeDirs(silent).length > 0, 'the failed probe was not kept: the compiler was asked again');

  // A request with a compiler that never says: not "not a system header" for every include.
  const quiet = path.join(f.root, 'cxx-quiet');
  fs.writeFileSync(quiet, '#!/bin/sh\n[ "$1" = -E ] && exit 1\nexec g++ "$@"\n');
  fs.chmodSync(quiet, 0o755);
  const before = process.env.CXX;
  t.after(() => { if (before === undefined) delete process.env.CXX; else process.env.CXX = before; });
  process.env.CXX = quiet;
  const answer = await f.post('/compile', { code: '#include <iostream>\nint main() { std::cout << 1; }\n' });
  assert.equal(answer.status, 500, answer.text);
  assert.match(JSON.parse(answer.text).error, /could not read where .* looks for headers/);
});

test('save writes <name>.cpp where the helper was told, and says where', async (t) => {
  const f = await fixture(t, APP);
  const saved = await f.post('/save', { name: 'flow chart.drawio', code: 'int main() {}\n' });
  assert.equal(saved.status, 200);
  const target = path.join(f.out, 'flow chart.cpp');
  assert.deepEqual(JSON.parse(saved.text), { path: target });
  assert.equal(fs.readFileSync(target, 'utf8'), 'int main() {}\n');

  // A name with path parts names a file inside the directory, never one outside it.
  await f.post('/save', { name: '../../evil', code: 'int main() {}\n' });
  assert.deepEqual(fs.readdirSync(f.out).sort(), ['evil.cpp', 'flow chart.cpp']);
  assert.deepEqual(fs.readdirSync(fs.realpathSync(os.tmpdir())).filter((name) => name === 'evil.cpp'), []);

  // A link or a directory of that name is left alone.
  fs.rmSync(target);
  fs.symlinkSync(path.join(f.root, 'elsewhere'), target);
  const refused = await f.post('/save', { name: 'flow chart', code: 'int main() {}\n' });
  assert.equal(refused.status, 409);
  assert.match(JSON.parse(refused.text).error, /not a regular file/);
  assert.equal(fs.lstatSync(target).isSymbolicLink(), true);
  assert.equal((await f.post('/save', { name: 'x', code: 7 })).status, 400);
  // fileStem: the title without what a file name should not have.
  assert.deepEqual(['flow chart.drawio', 'Page-1', '../../etc/passwd', '  ', 'a/b\\c.cpp'].map(fileStem), ['flow chart', 'Page-1', 'etc_passwd', 'flowchart', 'a_b_c.cpp']);
});

test('saving does not follow a link planted where the helper writes, and leaves nothing behind', async (t) => {
  const f = await fixture(t, APP);
  const elsewhere = path.join(f.root, 'elsewhere.txt');
  fs.writeFileSync(elsewhere, 'was here');
  // The name the helper once wrote through: <target>.<pid>.tmp, there for anyone to know.
  const planted = path.join(f.out, 'x.cpp.' + process.pid + '.tmp');
  fs.symlinkSync(elsewhere, planted);
  const answer = await f.post('/save', { name: 'x', code: 'int main() {}' });
  assert.equal(answer.status, 200, answer.text);
  assert.equal(fs.readFileSync(path.join(f.out, 'x.cpp'), 'utf8'), 'int main() {}');
  assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'was here');
  assert.deepEqual(fs.readdirSync(f.out).filter((name) => name.endsWith('.tmp')), [path.basename(planted)], 'nothing of the helper is left');
  // The saved file has the permissions of any file of this user, not those of the temporary one.
  assert.equal(fs.statSync(path.join(f.out, 'x.cpp')).mode & 0o777, 0o666 & ~process.umask());
});

test('code with a system header compiles as before, and the helper knows a system header from any other file', { skip: needsGxx }, async (t) => {
  const f = await fixture(t, APP);
  const answer = JSON.parse((await f.post('/compile', { code: '#include <iostream>\nint main() { std::cout << 1; }\n' })).text);
  assert.equal(answer.ok, true, JSON.stringify(answer.messages));
  const dirs = includeDirs('g++');
  assert.ok(dirs.length > 0 && dirs.every((dir) => path.isAbsolute(dir)), dirs.join(' '));
  assert.equal(within('/usr/include', '/usr/include/stdio.h'), true);
  assert.equal(within('/usr/include', '/usr/includes/stdio.h'), false);
  // What the compiler opened outside those directories, and outside its own, is named wherever it is.
  const built = { dir: '/tmp/fcc-xyz', headers: ['/tmp/fcc-xyz/main.cpp', path.join(dirs[0], 'iostream'), '/etc/hosts', '/home/me/secret.h'] };
  assert.deepEqual(strays(built, 'g++'), ['/etc/hosts', '/home/me/secret.h']);
  assert.deepEqual(strays({ dir: '/tmp/fcc-xyz', headers: [] }, '/a/compiler/that/says/nothing'), []);
  // A compiler that does not say where it looks: every include is a stray, so none is compiled.
  assert.deepEqual(strays({ dir: '/tmp/fcc-xyz', headers: ['/usr/include/stdio.h'] }, '/nonexistent/compiler'), ['/usr/include/stdio.h']);
});

test('the block for js/PostConfig.js hands the plugin to draw.io, whichever is up first', () => {
  const run = (app, urlParams) => {
    const loaded = [];
    const App = Object.assign({ pluginRegistry: {}, loadPlugins(ids) { loaded.push(ids); } }, app);
    // eslint-disable-next-line no-new-func
    // The helper puts the version of the plugin into the address.
    new Function('App', 'urlParams', 'mxscript', POST_CONFIG_ADDITION.replace('__FCC_VERSION__', '0123abcdef'))(App, urlParams, () => {});
    return { App, urlParams, loaded };
  };
  // draw.io is not up yet: it reads the plugin list when it starts.
  const before = run({}, {});
  assert.equal(before.App.pluginRegistry.fcc, 'plugins/fcc.js?v=0123abcdef');
  assert.equal(before.urlParams.p, 'fcc');
  assert.deepEqual(before.loaded, []);
  // draw.io is up already: the plugin is given to it now.
  const after = run({ DrawPlugins: [] }, {});
  assert.equal(after.urlParams.p, undefined);
  assert.deepEqual(after.loaded, [['fcc']]);
  // The URL decides: no plugins, other plugins, plugins switched off.
  assert.deepEqual(run({ DrawPlugins: [] }, { p: '' }).loaded, []);
  assert.deepEqual(run({}, { p: '' }).urlParams.p, '');
  assert.deepEqual(run({ DrawPlugins: [] }, { p: 'number' }).loaded, []);
  assert.deepEqual(run({ DrawPlugins: [] }, { p: 'number;fcc' }).loaded, [['fcc']]);
  assert.deepEqual(run({}, { plugins: '0' }).urlParams, { plugins: '0' });
});

test('the command line: usage, wrong options, and what is refused', async (t) => {
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-server-test-'));
  t.after(() => fs.rmSync(saveDir, { recursive: true, force: true }));
  const run = (args) => execFileSync(process.execPath, [SERVER, ...args], { encoding: 'utf8' });
  assert.match(run(['--help']), /Serves draw\.io with the FCC panel/);
  assert.throws(() => run(['--port', 'abc']), /--port needs a number/);
  assert.throws(() => run(['--bogus']), /unknown option --bogus/);
  const fails = (args, pattern) => {
    const result = spawnSync(process.execPath, [SERVER, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, pattern);
  };
  fails(['--host', '0.0.0.0'], /not on this machine/);
  fails(['--port', '0', '--save-dir', saveDir, '--host', '::ffff:127.0.0.1'], /not on this machine/);
});

test('with the real draw.io: the server starts, and a port in use is named', { skip: hasDrawio }, async (t) => {
  const server = await startServer({ port: 0 });
  const { port } = server.address();
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const page = await raw(port, 'GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.text, /js\/bootstrap\.js/);
  const config = await raw(port, 'GET', '/js/PostConfig.js');
  assert.ok(config.text.startsWith(POST_CONFIG));
  assert.ok(config.text.endsWith(POST_CONFIG_ADDITION.replace('__FCC_VERSION__', /\?v=([0-9a-f]+)'/.exec(config.text)[1])));
  // What the browser loads for the plugin is the bundle of this checkout.
  const bundle = await raw(port, 'GET', `/plugins/fcc.js?v=${/\?v=([0-9a-f]+)'/.exec(config.text)[1]}`);
  assert.equal(bundle.status, 200);
  assert.ok(bundle.text.endsWith(`${fs.readFileSync(path.join(ROOT, 'plugin', 'plugin.js'), 'utf8')}\n`));
  await assert.rejects(startServer({ port }), /in use/);
});

test('the samples: a list with their titles, and each .drawio of the list, nothing else', async (t) => {
  const f = await fixture(t, APP);
  const list = JSON.parse((await f.get('/fcc/samples/index.json')).text);
  const names = fs.readdirSync(path.join(ROOT, 'samples')).filter((file) => file.endsWith('.drawio')).map((file) => file.slice(0, -7)).sort();
  assert.deepEqual(list.map((entry) => entry.name), names);
  assert.deepEqual(list.find((entry) => entry.name === 'hello'), { name: 'hello', title: 'Hello: start, one output, end' });
  assert.equal(list.find((entry) => entry.name === 'shapes').title, 'Shapes', 'without a title shape: the name of the page');
  const hello = await f.get('/fcc/samples/hello.drawio');
  assert.equal(hello.status, 200);
  assert.match(hello.headers['content-type'], /^application\/xml/);
  assert.equal(hello.text, fs.readFileSync(path.join(ROOT, 'samples', 'hello.drawio'), 'utf8'));
  for (const urlPath of ['/fcc/samples/nope.drawio', '/fcc/samples/hello.expected.cpp', '/fcc/samples/hello.stdin', '/fcc/samples/',
    '/fcc/samples/../package.json', '/fcc/samples/%2e%2e%2fpackage.json', '/fcc/samples/..%2fREADME.drawio', '/fcc/samples/hello.drawio%00']) {
    const answer = await f.get(urlPath);
    assert.equal(answer.status, 404, urlPath);
    assert.doesNotMatch(answer.text, /int main|"name"/, urlPath);
  }
  // A POST is not a way in either.
  assert.equal((await f.post('/fcc/samples/index.json', {})).status, 404);
});

test('a sample is a regular .drawio file with a plain name; a link, a directory or a file that is not draw.io is not offered', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-samples-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const real = fs.readFileSync(path.join(ROOT, 'samples', 'sum.drawio'), 'utf8');
  fs.writeFileSync(path.join(dir, 'b.drawio'), real);
  fs.writeFileSync(path.join(dir, 'a.drawio'), '<mxfile><diagram name="first page"><mxGraphModel><root/></mxGraphModel></diagram></mxfile>');
  fs.writeFileSync(path.join(dir, 'broken.drawio'), 'not xml <');
  fs.writeFileSync(path.join(dir, 'Upper.drawio'), real);
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  fs.mkdirSync(path.join(dir, 'dir.drawio'));
  fs.symlinkSync(path.join(ROOT, 'samples', 'hello.drawio'), path.join(dir, 'link.drawio'));
  assert.deepEqual(sampleList(dir), [{ name: 'a', title: 'First page' }, { name: 'b', title: 'Sum 1..10: a for loop' }]);
  assert.deepEqual(sampleList(path.join(dir, 'missing')), []);
});

test('a link among the samples is not served', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-samples-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
  fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(dir, 'link.drawio'));
  const f = await fixture(t, APP, { samplesDir: dir });
  assert.deepEqual(JSON.parse((await f.get('/fcc/samples/index.json')).text), []);
  assert.equal((await f.get('/fcc/samples/link.drawio')).status, 404);
});

// ---- POST /run (docs/RUN.md) ----

const sandbox = require('../helper/sandbox');
const runReady = process.platform === 'linux' && hasGxx ? sandbox.available({ fresh: true }) : { ok: false, reason: 'no Linux or no g++' };
const needsSandbox = runReady.ok ? false : `no sandbox here: ${runReady.reason}`;
// A stand-in sandbox that records what it was asked to run.
const fakeSandbox = (answer) => {
  const fake = { runs: [], available: () => ({ ok: true }), run: (program, input) => { fake.runs.push({ program, input }); return Promise.resolve(answer || { stdout: 'ran\n', stderr: '', status: 0, signal: null }); } };
  return fake;
};
const HELLO = '#include <iostream>\nint main() { std::string name; std::cin >> name; std::cout << "Hello, " << name << "\\n"; return 0; }\n';

test('run answers the draw.io this helper serves only, and only to POST', async (t) => {
  const fake = fakeSandbox();
  const f = await fixture(t, APP, { sandbox: fake });
  const body = { code: HELLO, input: 'Sam' };
  assert.deepEqual([(await f.post('/run', body, { Origin: '' })).status, (await f.post('/run', body, { Origin: 'https://evil.example' })).status,
    (await raw(f.port, 'POST', '/run', { Origin: 'http://evil.example:8631', Host: 'evil.example:8631' }, JSON.stringify(body))).status], [403, 403, 403]);
  assert.equal((await f.get('/run')).status, 405);
  assert.deepEqual(fake.runs, [], 'nothing ran');
});

test('run refuses what compile refuses, bad requests and a long input, before anything runs', async (t) => {
  const fake = fakeSandbox();
  const f = await fixture(t, APP, { sandbox: fake });
  const refused = await f.post('/run', { code: '#include "/etc/passwd"\nint main() {}' });
  assert.equal(refused.status, 400);
  assert.match(JSON.parse(refused.text).error, /Refused: #include "\/etc\/passwd"/);
  assert.equal((await f.post('/run', { code: 'asm(".incbin \\"/etc/passwd\\"");' })).status, 400);
  assert.equal((await f.post('/run', { code: 1 })).status, 400);
  assert.equal((await f.post('/run', { code: HELLO, input: 7 })).status, 400);
  assert.equal((await f.post('/run', 'not json')).status, 400);
  const long = await f.post('/run', { code: HELLO, input: 'x'.repeat(sandbox.LIMITS.inputBytes + 1) });
  assert.equal(long.status, 413);
  assert.deepEqual(fake.runs, []);
});

test('without a sandbox nothing is compiled or run, and the answer says why', async (t) => {
  let ran = false;
  const none = { available: () => ({ ok: false, reason: 'bubblewrap (bwrap) is not installed' }), run: () => { ran = true; } };
  const f = await fixture(t, APP, { sandbox: none });
  const answer = await f.post('/run', { code: HELLO, input: 'Sam' });
  assert.equal(answer.status, 503);
  assert.equal(JSON.parse(answer.text).error,
    'The helper runs a program only in a sandbox, and it cannot make one here: bubblewrap (bwrap) is not installed. Nothing was run.');
  assert.equal(ran, false);
});

test('one program runs at a time', { skip: needsGxx }, async (t) => {
  let finish;
  const slow = { runs: 0, available: () => ({ ok: true }), run: () => { slow.runs++; return new Promise((resolve) => { finish = () => resolve({ stdout: '', stderr: '', status: 0 }); }); } };
  const f = await fixture(t, APP, { sandbox: slow });
  const first = f.post('/run', { code: HELLO });
  while (!finish) await new Promise((resolve) => setTimeout(resolve, 20));
  const second = await f.post('/run', { code: HELLO });
  assert.equal(second.status, 429);
  assert.match(JSON.parse(second.text).error, /A program is running already/);
  finish();
  assert.equal((await first).status, 200);
  finish = null;
  const third = f.post('/run', { code: HELLO });
  while (!finish) await new Promise((resolve) => setTimeout(resolve, 20));
  finish();
  assert.equal((await third).status, 200, 'the next one runs once the first has ended');
  assert.equal(slow.runs, 2);
});

test('code that does not compile is not run; the messages are those of compile', { skip: needsGxx }, async (t) => {
  const fake = fakeSandbox();
  const f = await fixture(t, APP, { sandbox: fake });
  const answer = JSON.parse((await f.post('/run', { code: 'int main() { return x; }\n' })).text);
  assert.equal(answer.compiled, false);
  assert.equal(answer.run, undefined);
  assert.match(answer.messages[0].text, /.x. was not declared/);
  assert.equal(answer.messages[0].line, 1);
  assert.deepEqual(fake.runs, []);
});

test('run: the flowchart program, in the real sandbox, with its input and the limits', { skip: needsSandbox }, async (t) => {
  const f = await fixture(t, APP);
  const builds = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('fcc-run-')).length;
  const before = builds();
  const code = require('../src/fcc').generate(fs.readFileSync(path.join(ROOT, 'samples', 'functions.drawio'), 'utf8')).code;
  const answer = JSON.parse((await f.post('/run', { code, input: '5\n' })).text);
  assert.equal(answer.compiled, true);
  assert.equal(answer.run.stdout, '5! = 120\n*****\n');
  assert.equal(answer.run.status, 0);
  assert.deepEqual(answer.limits, { wallMs: 5000, cpuSeconds: 2, memoryBytes: 256 * 1024 * 1024, outputBytes: 64 * 1024 });
  assert.equal(builds(), before, 'nothing of the build is left behind');
  const flood = JSON.parse((await f.post('/run', { code: '#include <iostream>\nint main() { for (;;) std::cout << "y\\n"; }\n' })).text);
  assert.equal(flood.run.truncated, true);
  assert.equal(flood.run.stdout.length, 64 * 1024);
});
