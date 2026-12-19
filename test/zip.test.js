'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { readArchive, crc32 } = require('../helper/zip');
const { zipOf } = require('./helpers');

test('stored and deflated entries come back in the order of the archive', () => {
  const archive = zipOf([
    { name: 'index.html', data: '<html></html>' },
    { name: 'js/', data: '' },
    { name: 'js/app.js', data: 'var x = 1;\n'.repeat(200), deflate: true }
  ]);
  const files = readArchive(archive);
  assert.deepEqual(files.map((f) => f.name), ['index.html', 'js/app.js']);
  assert.equal(files[0].data.toString(), '<html></html>');
  assert.equal(files[1].data.toString(), 'var x = 1;\n'.repeat(200));
});

test('an entry with its sizes after the data is read too', () => {
  const archive = zipOf([{ name: 'a.txt', data: 'hello' }]);
  // Clear the sizes in the local header and set the data-descriptor flag there.
  archive.writeUInt32LE(0, 18);
  archive.writeUInt32LE(0, 22);
  archive.writeUInt16LE(8, 6);
  assert.equal(readArchive(archive)[0].data.toString(), 'hello');
});

test('a name that leaves the directory is refused', () => {
  for (const name of ['../x', '/etc/passwd', 'a/../../b', 'a\\b', 'a//b', 'a/./b']) {
    assert.throws(() => readArchive(zipOf([{ name, data: 'x' }])), /not a file name inside the archive/, name);
  }
});

test('a link is refused', () => {
  const symlink = (0o120777 << 16) >>> 0;
  assert.throws(() => readArchive(zipOf([{ name: 'link', data: 'x', attributes: symlink }])), /is a link/);
  assert.equal(readArchive(zipOf([{ name: 'plain', data: 'x', attributes: (0o100644 << 16) >>> 0 }])).length, 1);
});

test('a damaged archive is refused', () => {
  assert.throws(() => readArchive(Buffer.from('not a zip file at all, really not')), /not a ZIP archive/);
  assert.throws(() => readArchive(zipOf([{ name: 'a', data: 'abc' }]).subarray(0, 40)), /not a ZIP archive/);
  // The archive says "a" is 5 bytes long; the data has 3.
  const short = zipOf([{ name: 'a', data: 'abc' }]);
  const central = short.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  short.writeUInt32LE(5, central + 24);
  assert.throws(() => readArchive(short), /size is wrong/);
});

test('a wrong checksum is refused', () => {
  assert.throws(() => readArchive(zipOf([{ name: 'a', data: 'abc', crc: 1 }])), /checksum is wrong/);
});

test('the checksum is the one of ZIP, on every Node that package.json allows', () => {
  // The test vector of CRC-32, and nothing.
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
  if (typeof zlib.crc32 === 'function') {
    const text = Buffer.from('FCC, a flowchart to C++, with ünïcödé');
    assert.equal(crc32(text), zlib.crc32(text));
  }
});

test('a record that points past the end of the archive is refused, not a crash', () => {
  const archive = zipOf([{ name: 'a', data: 'abc' }, { name: 'b', data: 'defgh' }]);
  const central = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  const end = archive.length - Buffer.byteLength('a comment') - 22;
  const damaged = (at, bytes, value) => {
    const copy = Buffer.from(archive);
    copy[`writeUInt${bytes * 8}LE`](value, at);
    // Not the RangeError of a read past the buffer: an Error that says what is wrong.
    assert.throws(() => readArchive(copy), (error) => error.code === undefined && /points past its end/.test(error.message));
  };
  damaged(end + 16, 4, 0x7fffffff); // where the central directory is said to be
  damaged(central + 42, 4, 0x7ffffff0); // where the first local header is said to be
  damaged(central + 28, 2, 0xffff); // a name longer than the archive
});
