'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { unpack, KNOWN } = require('../helper/setup-drawio');
const { zipOf } = require('./helpers');

const SETUP = path.join(__dirname, '..', 'helper', 'setup-drawio.js');

test('unpack puts the files in place and leaves out what the helper does not serve', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-setup-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dest = path.join(root, 'vendor');
  fs.mkdirSync(path.join(dest, 'js'), { recursive: true });
  fs.writeFileSync(path.join(dest, 'js', 'old-version.js'), 'gone');

  const count = unpack(zipOf([
    { name: 'index.html', data: '<html></html>' },
    { name: 'js/', data: '' },
    { name: 'js/app.js', data: 'var a = 1;', deflate: true },
    { name: 'META-INF/MANIFEST.MF', data: 'Manifest' },
    { name: 'WEB-INF/web.xml', data: '<web/>' }
  ]), dest);

  assert.equal(count, 2);
  assert.deepEqual(fs.readdirSync(dest).sort(), ['index.html', 'js']);
  assert.equal(fs.readFileSync(path.join(dest, 'index.html'), 'utf8'), '<html></html>');
  assert.equal(fs.readFileSync(path.join(dest, 'js', 'app.js'), 'utf8'), 'var a = 1;');
  // The old version is replaced as a whole, and nothing is left next to it.
  assert.equal(fs.existsSync(path.join(dest, 'js', 'old-version.js')), false);
  assert.deepEqual(fs.readdirSync(root), ['vendor']);
});

test('a damaged archive changes nothing', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-setup-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dest = path.join(root, 'vendor');
  fs.mkdirSync(dest);
  fs.writeFileSync(path.join(dest, 'index.html'), 'the old one');
  assert.throws(() => unpack(Buffer.from('this is not an archive'), dest), /not a ZIP archive/);
  assert.equal(fs.readFileSync(path.join(dest, 'index.html'), 'utf8'), 'the old one');
  assert.deepEqual(fs.readdirSync(root), ['vendor']);
});

test('the command line: usage, an unknown version, and a copy of the archive', () => {
  const run = (args, options) => execFileSync(process.execPath, [SETUP, ...args], Object.assign({ encoding: 'utf8' }, options));
  assert.match(run(['--help']), /Downloads the draw\.io web app/);
  assert.throws(() => run(['--bogus']), /unknown option --bogus/);
  // No checksum is known for a version that is not listed.
  assert.throws(() => run(['--version', '0.0.1']), /checksum of draw\.io 0\.0\.1 is not known/);
  const [version] = Object.keys(KNOWN);
  assert.match(KNOWN[version], /^[0-9a-f]{64}$/);

  // With a copy of the archive: a wrong checksum is refused before unpacking.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-setup-test-'));
  try {
    const dest = path.join(root, 'vendor');
    const file = path.join(root, 'draw.war');
    fs.writeFileSync(file, zipOf([{ name: 'index.html', data: '<html></html>' }]));
    assert.throws(() => run(['--file', file, '--dest', dest]), /Nothing was unpacked/);
    assert.equal(fs.existsSync(dest), false);
    const sum = execFileSync('sha256sum', [file], { encoding: 'utf8' }).split(/\s/)[0];
    assert.match(run(['--file', file, '--dest', dest, '--sha256', sum]), /SHA-256 checked\) is in .*vendor: 1 files/);
    assert.equal(fs.readFileSync(path.join(dest, 'index.html'), 'utf8'), '<html></html>');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
