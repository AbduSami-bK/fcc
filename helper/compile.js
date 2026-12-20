/*
 * compile.js - compiles C++ with g++ and returns its diagnostics.
 *
 * Used by the helper (POST /compile) and by the command line. Compiling never
 * runs the program. Each message carries the line and column g++ reported;
 * the caller maps the line back to a shape with result.lines[line - 1].
 */
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIAGNOSTIC = /^(.*?):(\d+):(\d+):\s*(fatal error|error|warning|note):\s*(.*)$/;
// What g++ prints outside the "file:line:col: kind: text" form.
const OTHER_ERROR = /undefined reference to|multiple definition of|collect2: error|\bld: |cannot find -l/;

// What -H wrote: a line of dots and the path of a file the compiler opened as
// an include, from the outermost inwards, as the compiler named it.
function includeTrace(text) {
  const files = [];
  for (const line of text.split('\n')) {
    const match = /^\.+\s(\S.*)$/.exec(line);
    if (match) files.push(match[1]);
  }
  return files;
}

function real(file) {
  try {
    return fs.realpathSync(file);
  } catch (e) {
    return file; // gone already, or never there: the name is all there is
  }
}

/*
 * What g++ wrote on stderr -> messages. A message located in another file than
 * the generated one (a system header, say) gets line 0 and the place in its text.
 */
function parseDiagnostics(text, failed) {
  const messages = [];
  for (const raw of text.split('\n')) {
    const match = DIAGNOSTIC.exec(raw);
    if (match) {
      const severity = match[4] === 'fatal error' ? 'error' : match[4];
      if (path.basename(match[1]) === 'main.cpp') {
        messages.push({ severity, line: Number(match[2]), column: Number(match[3]), text: match[5] });
      } else {
        // elsewhere: the text names the other file and may quote it (see server.js).
        messages.push({ severity, line: 0, column: 0, text: `${match[1]}:${match[2]}: ${match[5]}`, elsewhere: true });
      }
    } else if (failed && OTHER_ERROR.test(raw)) {
      messages.push({ severity: 'error', line: 0, column: 0, text: raw.trim() });
    }
  }
  // In file order, whatever order the compiler printed them in; what has no line goes last.
  return messages
    .map((message, i) => [message, i])
    .sort((a, b) => (b[0].line === 0) - (a[0].line === 0) || a[0].line - b[0].line || a[0].column - b[0].column || a[1] - b[1])
    .map(([message]) => message);
}

/*
 * options: cxx (compiler, default g++ or $CXX), timeoutMs (default 15000),
 *          dir (a directory the caller owns: the program is left there as "program"),
 *          traceIncludes (false): the compiler names every file it opens as an
 *          include (g++ -H); the result then has headers: their real paths
 * -> { ok, status, messages: [{ severity, line, column, text, elsewhere? }], program, headers, dir }
 *    line is 0 for a message that does not point into the generated file; such a
 *    message has elsewhere: true when g++ located it in another file.
 */
function compile(code, options) {
  const settings = options || {};
  const cxx = settings.cxx || process.env.CXX || 'g++';
  const timeoutMs = settings.timeoutMs || 15000;
  const own = !settings.dir;
  const dir = real(settings.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-')));
  const source = path.join(dir, 'main.cpp');
  const program = path.join(dir, 'program');
  try {
    fs.writeFileSync(source, code);
    const result = spawnSync(cxx, [...(settings.traceIncludes ? ['-H'] : []), '-std=c++17', '-Wall', '-Wextra', '-Wpedantic', '-fdiagnostics-color=never',
      '-o', program, 'main.cpp'], { cwd: dir, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
    if (result.error) {
      const text = result.error.code === 'ENOENT'
        ? `${cxx} was not found. Install a C++ compiler, or choose one with CXX.`
        : result.error.code === 'ETIMEDOUT'
          ? `${cxx} did not finish in ${Math.round(timeoutMs / 1000)} s.`
          : `${cxx} could not run: ${result.error.message}`;
      return { ok: false, status: null, messages: [{ severity: 'error', line: 0, column: 0, text }], program: null, headers: [], dir };
    }
    const stderr = String(result.stderr || '');
    const messages = parseDiagnostics(stderr, result.status !== 0);
    if (result.status !== 0 && messages.length === 0) {
      // A failed build of which nothing was in a known form (an error of the
      // assembler, say) is one message with the last lines: it is not silence.
      const last = stderr.split('\n').map((line) => line.trimEnd().slice(0, 300)).filter(Boolean).slice(-4).join('\n');
      messages.push({ severity: 'error', line: 0, column: 0, text: last ? `${cxx} failed:\n${last}` : `${cxx} failed (status ${result.status}) without a message.` });
    }
    // Paths as they are on disk, against the directory the compiler ran in.
    const headers = settings.traceIncludes ? includeTrace(stderr).map((file) => real(path.resolve(dir, file))) : [];
    const ok = result.status === 0;
    return { ok, status: result.status, messages, program: ok && !own ? program : null, headers, dir };
  } finally {
    if (own) fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { compile, parseDiagnostics, includeTrace };
