#!/usr/bin/env node
/*
 * server.js - the FCC helper: a small local server for the draw.io plugin.
 *
 *   node helper/server.js [--port 8631] [--save-dir out] [--open]
 *
 * It listens on the loopback interface only and serves
 *   GET  /...                    the draw.io web app from vendor/ (setup-drawio.js),
 *                                with the FCC plugin switched on
 *   GET  /plugins/fcc.js         the plugin: src/*.js and plugin/plugin.js in one file
 *   POST /compile    { code }    compiled with g++  ->  { ok, messages }
 *   POST /save   { name, code }  written as <save-dir>/<name>.cpp  ->  { path }
 *   POST /run    { code, input } compiled, then run in a sandbox (sandbox.js)  ->  { compiled, messages, run }
 *   GET  /fcc/samples/index.json the sample flowcharts: [{ name, title }]
 *   GET  /fcc/samples/<name>.drawio  one of them, from samples/
 *
 * Any web page can send a request to 127.0.0.1 (REVIEW.md), so the POST
 * routes answer the draw.io that this helper serves only, and they give out
 * less than g++ says: a message about another file than the generated code
 * could quote that file. /run runs a program only on a click in the panel, in
 * the sandbox of sandbox.js, and not at all where there is no sandbox
 * (docs/RUN.md).
 */
'use strict';

const crypto = require('crypto');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { compile } = require('./compile');
const sandbox = require('./sandbox');
const fcc = require('../src/fcc');
const labels = require('../src/labels');

const ROOT = path.join(__dirname, '..');
const PLUGIN = '/plugins/fcc.js';
const PLUGIN_FILE = 'plugins/fcc.js'; // as draw.io names it, relative to its page
const SAMPLES = '/fcc/samples/'; // under /fcc/, so that no file of draw.io can have the name
const SAMPLE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const POST_ROUTES = new Set(['/compile', '/save', '/run']); // what the panel sends: from its own page only
// Each file uses the ones before it, so the order is fixed.
const PLUGIN_PARTS = ['src/labels.js', 'src/structure.js', 'src/graph.js', 'src/generate.js', 'src/xml.js', 'src/fcc.js', 'plugin/plugin.js'];
const ADDRESSES = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/; // the Host header of a page on this machine
const HOSTS = /^(127\.0\.0\.1|localhost|::1)$/; // what --host may be
const BODY_LIMIT = 512 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm'
};

const HELP = `usage: node helper/server.js [options]

Serves draw.io with the FCC panel, and compiles for it with g++.

  --port N         the port (default: 8631; 0 picks a free one)
  --save-dir DIR   where the generated .cpp is written (default: out)
  --host NAME      127.0.0.1, localhost or ::1 (default: 127.0.0.1)
      --open       open draw.io in the browser
  -h, --help       show this text
`;

/*
 * Appended to draw.io's js/PostConfig.js, the file it runs after the app is
 * loaded and before it starts, for whatever a deployment adds. ?p= only takes
 * the plugins in App.pluginRegistry, so FCC is put there. The address carries
 * the version of the plugin (see pluginVersion), so a browser cannot run an
 * old copy after the plugin was changed.
 */
const POST_CONFIG_ADDITION = `
// Added by the FCC helper: the FCC panel is loaded unless the URL says otherwise
// (?p= for no plugins, ?p=<ids> for other plugins).
(function()
{
	App.pluginRegistry.fcc = '${PLUGIN_FILE}?v=__FCC_VERSION__';

	if (urlParams['plugins'] != '0' && urlParams['offline'] != '1')
	{
		var fccWanted = !('p' in urlParams) ||
			urlParams['p'].split(';').indexOf('fcc') >= 0;

		if (App.DrawPlugins != null)
		{
			// The app is up already: hand the plugin to it now.
			if (fccWanted)
			{
				App.loadPlugins(['fcc']);
			}
		}
		else if (!('p' in urlParams))
		{
			// The app is not up yet: it reads the list when it loads its plugins.
			urlParams['p'] = 'fcc';
		}
	}
})();
`;

function parseArgs(argv) {
  const options = { port: 8631, host: '127.0.0.1', saveDir: 'out', open: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '--open') options.open = true;
    else if (['--port', '--save-dir', '--host'].includes(arg)) {
      const value = argv[++i];
      if (value === undefined || value === '') throw new Error(`${arg} needs a value`);
      if (arg === '--port') {
        if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Error('--port needs a number from 0 to 65535');
        options.port = Number(value);
      } else options[arg === '--host' ? 'host' : 'saveDir'] = value;
    } else throw new Error(`unknown option ${arg}`);
  }
  return options;
}

// Comments go, as one space; a string or character literal stays, because an
// include is written in quotes. A raw string is taken whole: a "/*" inside one
// would else look like the start of a comment and hide the lines after it.
const LITERAL = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;
// The prefixes of a raw string are u8, u, U and L. One that is not seen leaves
// the raw string to be read as plain strings, which can then hide the code or
// the lines after it (LR"x( " )x"; asm(...), found 23 Dec).
const RAW = String.raw`\b(?:u8|[uUL])?R"([^\s()\\]{0,16})\([^]*?\)\1"`;
// A number as the preprocessor reads one (a pp-number). Its ' is a digit
// separator (1'000), not the start of a character literal: read as one, the
// text from 1'0 to the next ' would pass for a literal and hide the code in it
// (1'0; asm(...); 2'0, found 23 Dec). Not inside a name: u8'x' is a literal.
const NUMBER = String.raw`(?<![\w$])\.?\d(?:[eEpP][-+]|'\w|[\w.])*`;
const withoutComments = (code) => code
  .replace(new RegExp(`(?:${RAW}|${NUMBER}|${LITERAL})|/\\*[^]*?\\*/|//[^\\n]*`, 'g'), (all) => (all[0] === '/' ? ' ' : all));
// Strings and character literals as "", and the numbers as they are.
const withoutLiterals = (text) => text
  .replace(new RegExp(`${NUMBER}|${LITERAL}`, 'g'), (all) => (all[0] === '"' || all[0] === "'" ? '""' : all));

// The code as a compiler reads a directive: spliced lines joined. Trigraphs
// (C++17 has none; older compilers still take them) are a second view: a "??/"
// at the end of a line is a splice only for those, so both readings are checked.
const TRIGRAPH = { '=': '#', '/': '\\', "'": '^', '(': '[', ')': ']', '!': '|', '<': '{', '>': '}', '-': '~' };
const untrigraph = (code) => code.replace(/\?\?([-/'()<>!=])/g, (all, third) => TRIGRAPH[third]);
const unsplice = (code) => code.replace(/\\\r?\n/g, '');

// An include names a header, not a path: a plain name, or one under plain names
// (bits/stdc++.h, sys/types.h). No root, no "..", no backslash, so the compiler
// can only look in the directories of the system headers, which are public.
const HEADER = /^[A-Za-z0-9_][A-Za-z0-9_.+-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.+-]*)*$/;
// The directives the helper takes. Not the conditional ones: __has_include lives
// in them, and token pasting can build its name, which no reading of the text
// sees for certain. Not #pragma: "#pragma GCC dependency" tests for a file.
const DIRECTIVES = new Set(['include', 'define', 'undef', 'error', 'warning', 'line']);

// What reaches a file without a directive. _Pragma is the operator form of
// #pragma ("GCC dependency" tests for a file); asm lets the assembler read one
// (.incbin reads /dev/zero without end). ## pastes two names into one, so it
// builds "_Pragma" or "asm" out of halves that the text does not show: g++
// takes both (checked). None is in the code the generator writes.
const NOT_DIRECTIVES = /\b(?:__has_\w*|_Pragma|__asm__|__asm|asm)\b/g;
const WHY = {
  _Pragma: 'the operator form of #pragma',
  asm: 'which lets the assembler read a file'
};

// What makes the compiler open a file by its path, or test whether one is
// there. A directive counts as written: one through a macro (#define X include,
// then #X) is not in the list, and the operand of an include is not expanded.
// What the compiler opens is checked afterwards as well (includeDirs).
function refusals(code) {
  const refused = [];
  // What stands in a raw string is no code, and a raw string runs over lines.
  const read = (text) => withoutComments(unsplice(text)).replace(new RegExp(RAW, 'g'), '""');
  const plain = read(code);
  for (const text of new Set([plain, read(untrigraph(code))])) {
    // Names count outside every string as well: "asm" in a message is not code.
    const names = withoutLiterals(text);
    for (const found of names.matchAll(NOT_DIRECTIVES)) {
      refused.push(found[0].startsWith('__has_') ? `${found[0]}, which looks for a file` : `${found[0]}, ${WHY[found[0].startsWith('__asm') ? 'asm' : found[0]]}`);
    }
    // %:%: is the digraph of ##, and pastes the same.
    const paste = /##|%:%:/.exec(names);
    if (paste) refused.push(`${paste[0]}, which can build any of these names`);
    for (const line of text.split('\n')) {
      const directive = /^[ \t]*(?:#|%:)[ \t]*([A-Za-z_]\w*)?(.*)$/.exec(line);
      if (!directive) continue;
      const name = directive[1] || '';
      const rest = directive[2].trim();
      if (!name && !rest) continue; // "#" alone
      if (!DIRECTIVES.has(name)) {
        refused.push(`#${name || rest}`); // conditional, pragma, include_next, import, embed, or a macro
      } else if (name === 'include') {
        const header = /^<([^"'<>\n]+)>$|^"([^"'<>\n]+)"$/.exec(rest);
        if (!header || !HEADER.test(header[1] || header[2])) refused.push(`#include ${rest}`);
      }
    }
  }
  return refused;
}

function refusal(code) {
  if (code.includes('\0')) return 'a null character';
  return refusals(code)[0] || null;
}

// Where the compiler looks for <headers>: got from the compiler itself, so it
// holds for any of them that says it (g++ and clang++ do). null when the
// compiler did not say: nothing is kept then, so the next request asks again.
const includeDirectories = new Map();
function includeDirs(cxx) {
  if (!includeDirectories.has(cxx)) {
    const probe = spawnSync(cxx, ['-E', '-x', 'c++', '-v', '-'], { input: '', encoding: 'utf8', timeout: 10000 });
    const listing = /#include <\.\.\.> search starts here:\r?\n([\s\S]*?)\r?\nEnd of search list\./.exec(String(probe.stderr || ''));
    if (!listing) return null;
    includeDirectories.set(cxx, listing[1].split(/\r?\n/).map((dir) => path.resolve(dir.replace(/\s*\(framework directory\)$/, '').trim())));
  }
  return includeDirectories.get(cxx);
}

// A file is inside a directory, or is that directory.
function within(dir, file) {
  return file === dir || file.startsWith(dir + path.sep);
}

// The files the compiler opened as an include that are neither the system's nor
// in the directory it compiled in: reached by a path, whatever the text looked like.
function strays(built, cxx) {
  const allowed = [built.dir, ...(includeDirs(cxx) || [])];
  return built.headers.filter((file) => !allowed.some((dir) => within(dir, file)));
}

const ELSEWHERE = 'The compiler reports a problem in a file that the code includes. '
  + 'The helper does not pass on messages from other files.';

// What g++ said, as the plugin gets it.
function publicMessage(message) {
  return message.elsewhere
    ? { severity: message.severity, line: 0, column: 0, text: ELSEWHERE }
    : { severity: message.severity, line: message.line, column: message.column, text: message.text };
}

// The name of a saved file: the title of the diagram or of the page, with
// what a file name should not have replaced.
function fileStem(title) {
  return String(title)
    .replace(/\.(drawio|xml|dio)$/i, '')
    .replace(/[^\w .-]+/g, '_')
    .replace(/^[.\-_ ]+/, '')
    .replace(/[ .]+$/, '')
    .slice(0, 64) || 'flowchart';
}

/*
 * The sample flowcharts: every samples/<name>.drawio, by name. The title is the
 * text of the shape with the id "title" (tools/build-samples.js writes one), or
 * the name of the first page, capitalized. A file that cannot be read is not offered.
 */
function sampleList(dir) {
  let files;
  try {
    files = fs.readdirSync(dir);
  } catch (e) {
    return [];
  }
  const list = [];
  for (const file of files.sort()) {
    const match = /^(.+)\.drawio$/.exec(file);
    if (!match || !SAMPLE_NAME.test(match[1])) continue;
    try {
      const info = fs.lstatSync(path.join(dir, file));
      if (!info.isFile()) continue; // a link or a directory is not a sample
      const doc = fcc.parseXmlString(fs.readFileSync(path.join(dir, file), 'utf8'));
      const titleCell = Array.from(doc.documentElement.getElementsByTagName('mxCell')).find((cell) => cell.getAttribute('id') === 'title');
      const pages = fcc.pages(doc);
      const title = (titleCell ? labels.plainLines(titleCell.getAttribute('value') || '', true).join(' ') : '')
        || (pages[0] && pages[0].name) || match[1];
      const shown = title.charAt(0).toUpperCase() + title.slice(1);
      list.push({ name: match[1], title: shown.slice(0, 120) });
    } catch (e) {
      // not a draw.io file: left out
    }
  }
  return list;
}

// The limits of a run, as the panel tells them.
function publicLimits() {
  const limits = sandbox.LIMITS;
  return { wallMs: limits.wallMs, cpuSeconds: limits.cpuSeconds, memoryBytes: limits.memoryBytes, outputBytes: limits.outputBytes };
}

function createServer(options) {
  const settings = options || {};
  // Real paths, for the comparison with the files that are asked for.
  const vendorDir = fs.realpathSync(path.resolve(settings.vendorDir || path.join(ROOT, 'vendor')));
  const saveDir = path.resolve(settings.saveDir || path.join(ROOT, 'out'));
  const runner = settings.sandbox || sandbox; // a stand-in in the tests of the route
  let running = false; // one program at a time
  const samplesDir = path.resolve(settings.samplesDir || path.join(ROOT, 'samples'));
  fs.mkdirSync(saveDir, { recursive: true });

  const reply = (response, status, body, headers) => {
    response.writeHead(status, Object.assign({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin'
    }, headers || {}));
    response.end(body);
  };
  const replyJson = (response, status, value) => reply(response, status, `${JSON.stringify(value)}\n`, { 'Content-Type': 'application/json; charset=utf-8' });

  // A request from this helper's own pages. A page on another site that points
  // its requests here (DNS rebinding) has another name in its Host header.
  const fromOwnPages = (request) => {
    const host = request.headers.host || '';
    return ADDRESSES.test(host) && request.headers.origin === `http://${host}`;
  };

  function readJson(request) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let length = 0;
      request.on('data', (chunk) => {
        length += chunk.length;
        if (length <= BODY_LIMIT) chunks.push(chunk); // past the limit the rest is read and dropped
      });
      request.on('error', () => reject({ status: 400, error: 'The request broke off.' }));
      request.on('end', () => {
        if (length > BODY_LIMIT) {
          reject({ status: 413, error: 'The code is too long for the helper.' });
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (e) {
          reject({ status: 400, error: 'The body is not JSON.' });
        }
      });
    });
  }

  // The plugin as one file, read again for every request: a change shows after a reload.
  const pluginSource = () => `${PLUGIN_PARTS.map((file) => (settings.pluginSources && settings.pluginSources[file] !== undefined
    ? settings.pluginSources[file] : fs.readFileSync(path.join(ROOT, file), 'utf8'))).join('\n;\n')}\n`;
  // Short, and different as soon as the plugin is.
  const pluginVersion = () => crypto.createHash('sha1').update(pluginSource()).digest('hex').slice(0, 10);
  const plugin = (response) => reply(response, 200, pluginSource(), { 'Content-Type': 'text/javascript; charset=utf-8' });

  // GET /fcc/samples/index.json and /fcc/samples/<name>.drawio. Only a name of
  // the list is served, so nothing but a sample can be reached by this route.
  function sample(pathname, request, response) {
    const list = sampleList(samplesDir);
    const rest = pathname.slice(SAMPLES.length);
    if (rest === 'index.json') {
      replyJson(response, 200, list);
      return;
    }
    const match = /^(.+)\.drawio$/.exec(rest);
    if (!match || !list.some((entry) => entry.name === match[1])) throw { status: 404, error: 'There is no such sample.' };
    reply(response, 200, request.method === 'HEAD' ? '' : fs.readFileSync(path.join(samplesDir, `${match[1]}.drawio`)),
      { 'Content-Type': 'application/xml; charset=utf-8' });
  }

  // Compiles code that the checks let through (both layers), in `dir` when given.
  // Throws { status, error } for code that is refused.
  function checkedCompile(code, dir) {
    const refused = refusal(code);
    if (refused) throw { status: 400, error: `The helper takes the code as one file: an include names a header, not a path, and there is no conditional compilation, no #pragma or _Pragma, no inline assembler and no token pasting. Refused: ${refused}.` };
    const cxx = process.env.CXX || 'g++';
    const built = compile(code, { cxx, traceIncludes: true, dir });
    // A file outside the directories of the system headers was reached by a
    // path, which the text above refuses as well; this holds whatever the text looked like.
    if (built.headers.length > 0 && includeDirs(cxx) === null) {
      throw { status: 500, error: `The helper could not read where ${cxx} looks for headers (what ${cxx} says with -v holds no search list), so it cannot check what the code includes.` };
    }
    const outside = strays(built, cxx)[0];
    if (outside) throw { status: 400, error: `The helper takes the code as one file: an include names a header, not a path. Refused: #include ${outside}, which is not a system header.` };
    return built;
  }

  async function compileRequest(request, response) {
    const body = await readJson(request);
    if (!body || typeof body.code !== 'string') throw { status: 400, error: 'Send { code: "the C++" }.' };
    const built = checkedCompile(body.code);
    replyJson(response, 200, { ok: built.ok, status: built.status, messages: built.messages.map(publicMessage) });
  }

  /*
   * Compiles the code and runs the program once, with `input` on its stdin, in
   * the sandbox. Without a sandbox nothing is compiled or run (503); while a
   * program runs, another request waits for nothing and is refused (429).
   */
  async function runRequest(request, response) {
    const body = await readJson(request);
    if (!body || typeof body.code !== 'string' || (body.input !== undefined && typeof body.input !== 'string')) {
      throw { status: 400, error: 'Send { code: "the C++", input: "what the program reads" }.' };
    }
    const input = body.input || '';
    if (Buffer.byteLength(input) > sandbox.LIMITS.inputBytes) throw { status: 413, error: `The input is longer than ${sandbox.LIMITS.inputBytes / 1024} KiB.` };
    const ready = runner.available();
    if (!ready.ok) throw { status: 503, error: `The helper runs a program only in a sandbox, and it cannot make one here: ${ready.reason}. Nothing was run.` };
    if (running) throw { status: 429, error: 'A program is running already. Run again when it has ended.' };
    running = true;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-run-'));
    try {
      const built = checkedCompile(body.code, dir);
      const messages = built.messages.map(publicMessage);
      if (!built.ok) {
        replyJson(response, 200, { compiled: false, status: built.status, messages });
        return;
      }
      const result = await runner.run(built.program, input);
      replyJson(response, 200, { compiled: true, messages, run: result, limits: publicLimits() });
    } finally {
      running = false;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  async function saveRequest(request, response) {
    const body = await readJson(request);
    if (!body || typeof body.code !== 'string' || typeof body.name !== 'string') throw { status: 400, error: 'Send { name: "the title", code: "the C++" }.' };
    const target = path.join(saveDir, `${fileStem(body.name)}.cpp`);
    let existing = null;
    try {
      existing = fs.lstatSync(target);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    // Not a regular file: a link or a directory is left alone.
    if (existing && !existing.isFile()) throw { status: 409, error: `${path.basename(target)} exists and is not a regular file, so it was not replaced.` };
    // Written next to the target under a name nobody can guess, and opened for this
    // process only (exclusive): a link planted under a name is not followed. Then renamed.
    const temporary = `${target}.${crypto.randomBytes(12).toString('hex')}.tmp`;
    let handle = null;
    try {
      handle = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(handle, body.code);
      fs.closeSync(handle);
      handle = null;
      fs.chmodSync(temporary, 0o666 & ~process.umask()); // as any file of this user, not 0600
      fs.renameSync(temporary, target);
    } catch (e) {
      if (handle !== null) {
        try {
          fs.closeSync(handle);
        } catch (ignored) { /* already closed */ }
      }
      try {
        fs.unlinkSync(temporary);
      } catch (ignored) { /* nothing was written */ }
      throw e;
    }
    replyJson(response, 200, { path: target });
  }

  function serve(pathname, request, response) {
    const parts = pathname === '/' ? ['index.html'] : pathname.split('/').filter((part) => part !== '');
    const inside = parts.length > 0 && parts.every((part) => part !== '.' && part !== '..' && !/[\\\0]/.test(part));
    const served = inside && !/^(web-inf|meta-inf)$/i.test(parts[0]);
    if (!served) {
      reply(response, 404, 'Not found.\n', { 'Content-Type': 'text/plain; charset=utf-8' });
      return;
    }
    const notFound = () => reply(response, 404, 'Not found.\n', { 'Content-Type': 'text/plain; charset=utf-8' });
    // Real paths on both sides: a link inside vendor/ must not lead out of it.
    fs.realpath(path.join(vendorDir, ...parts), (error, real) => {
      if (error || !(real + path.sep).startsWith(vendorDir + path.sep)) {
        notFound();
        return;
      }
      fs.stat(real, (error, info) => {
        if (error || !info.isFile()) {
          notFound();
          return;
        }
        // Without regard to case: on a file system that has none, /JS/PostConfig.js is this file.
        if (parts.join('/').toLowerCase() === 'js/postconfig.js') {
          reply(response, 200, `${fs.readFileSync(real, 'utf8')}${POST_CONFIG_ADDITION.replace('__FCC_VERSION__', pluginVersion())}`,
          { 'Content-Type': TYPES['.js'] });
          return;
        }
        const modified = info.mtime.toUTCString();
        const headers = {
          'Content-Type': TYPES[path.extname(real).toLowerCase()] || 'application/octet-stream',
          'Last-Modified': modified
        };
        // The browser asks again each time; the file is small and close.
        if (request.headers['if-modified-since'] === modified) {
          response.writeHead(304, headers);
          response.end();
          return;
        }
        response.writeHead(200, Object.assign(headers, {
          'Content-Length': info.size,
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin'
        }));
        if (request.method === 'HEAD') {
          response.end();
          return;
        }
        const stream = fs.createReadStream(real);
        stream.on('error', () => response.destroy());
        stream.pipe(response);
      });
    });
  }

  async function handle(request, response) {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url, 'http://fcc').pathname);
    } catch (e) {
      throw { status: 400, error: 'The request has a bad path.' };
    }
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (pathname === PLUGIN) {
        plugin(response);
        return;
      }
      if (POST_ROUTES.has(pathname)) throw { status: 405, error: 'Use POST.' };
      if (pathname.startsWith(SAMPLES)) {
        sample(pathname, request, response);
        return;
      }
      serve(pathname, request, response);
      return;
    }
    if (POST_ROUTES.has(pathname)) {
      if (request.method !== 'POST') throw { status: 405, error: 'Use POST.' };
      if (!fromOwnPages(request)) throw { status: 403, error: 'The helper answers the draw.io it serves only.' };
      if (pathname === '/compile') await compileRequest(request, response);
      else if (pathname === '/run') await runRequest(request, response);
      else await saveRequest(request, response);
      return;
    }
    throw { status: 404, error: 'Not found.' };
  }

  return http.createServer((request, response) => {
    handle(request, response).catch((e) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const known = e && e.status;
      replyJson(response, known ? e.status : 500, { error: known ? e.error : `The helper failed: ${e.message}` });
    });
  });
}

function startServer(options) {
  const settings = options || {};
  const host = settings.host || '127.0.0.1';
  const port = settings.port === undefined ? 8631 : settings.port;
  const vendorDir = settings.vendorDir || path.join(ROOT, 'vendor');
  return new Promise((resolve, reject) => {
    if (!HOSTS.test(host)) {
      reject(new Error(`"${host}" is not on this machine. The helper listens on 127.0.0.1, localhost or ::1 only.`));
      return;
    }
    if (!fs.existsSync(path.join(vendorDir, 'index.html'))) {
      reject(new Error(settings.vendorDir
        ? `there is no draw.io in ${vendorDir} (no index.html).`
        : 'draw.io is not in vendor/ yet. Run: npm run setup'));
      return;
    }
    const server = createServer(settings);
    server.once('error', (e) => reject(e.code === 'EADDRINUSE'
      ? new Error(`port ${port} is in use. Is the helper running already? Choose another with --port.`)
      : e));
    server.listen(port, host, () => resolve(server));
  });
}

// The default browser of this computer.
function openBrowser(url) {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  const browser = spawn(command, args, { stdio: 'ignore', detached: true });
  browser.on('error', () => {}); // the address is printed as well
  browser.unref();
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`fcc-helper: ${e.message}\n\n${HELP}`);
    return 2;
  }
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  let server;
  try {
    server = await startServer({ port: options.port, host: options.host, saveDir: options.saveDir });
  } catch (e) {
    process.stderr.write(`fcc-helper: ${e.message}\n`);
    return 1;
  }
  const url = `http://${options.host === '::1' ? '[::1]' : options.host}:${server.address().port}/`;
  process.stdout.write(`FCC helper ${require('../package.json').version}
  draw.io with the FCC panel:  ${url}
  generated C++ is saved in:   ${path.resolve(options.saveDir)}
  Stop it with Ctrl+C.\n`);
  if (options.open) openBrowser(url);
}

if (require.main === module) {
  main(process.argv.slice(2)).then((status) => { process.exitCode = status; });
}

module.exports = { createServer, startServer, refusal, publicMessage, fileStem, sampleList, POST_CONFIG_ADDITION, includeDirs, within, strays };
