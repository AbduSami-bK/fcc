/*
 * zip.js - reads a ZIP archive without other tools. setup-drawio.js uses it
 * for draw.war.
 *
 * readArchive(buffer) -> [{ name, data }], in the order of the archive.
 * The two methods ZIP files normally use are supported: stored and deflated.
 * An entry that would write outside the directory, or that is a link, is an
 * error. Directories themselves are left out: the files make them.
 */
'use strict';

const zlib = require('zlib');

const END = 0x06054b50; // end of the central directory
const CENTRAL = 0x02014b50; // one entry of the central directory
const LOCAL = 0x04034b50; // the header in front of each file's data
const DESCRIPTOR = Buffer.from([0x50, 0x4b, 0x07, 0x08]); // sizes written after the data

const u16 = (buffer, at) => buffer.readUInt16LE(at);
const u32 = (buffer, at) => buffer.readUInt32LE(at);

// The last record of the archive: found by its length, so a comment is allowed.
function endRecord(buffer) {
  const earliest = Math.max(0, buffer.length - 22 - 0xffff);
  for (let at = buffer.length - 22; at >= earliest; at--) {
    if (u32(buffer, at) === END && at + 22 + u16(buffer, at + 20) === buffer.length) return at;
  }
  throw new Error('This is not a ZIP archive: its end record was not found.');
}

function centralDirectory(buffer) {
  const end = endRecord(buffer);
  const split = u16(buffer, end + 4) !== 0 || u16(buffer, end + 6) !== 0 || u16(buffer, end + 8) !== u16(buffer, end + 10);
  const tooBig = u32(buffer, end + 12) === 0xffffffff || u32(buffer, end + 16) === 0xffffffff || u16(buffer, end + 10) === 0xffff;
  if (split || tooBig) throw new Error('ZIP archives in several parts, or larger than 4 GB, are not supported.');
  const entries = [];
  let at = u32(buffer, end + 16);
  for (let i = 0, count = u16(buffer, end + 10); i < count; i++) {
    if (u32(buffer, at) !== CENTRAL) throw new Error(`The central directory of the ZIP archive is damaged (entry ${i + 1}).`);
    const nameLength = u16(buffer, at + 28);
    entries.push({
      name: buffer.toString('utf8', at + 46, at + 46 + nameLength),
      flags: u16(buffer, at + 8),
      method: u16(buffer, at + 10),
      crc: u32(buffer, at + 16),
      packedSize: u32(buffer, at + 20),
      size: u32(buffer, at + 24),
      attributes: u32(buffer, at + 38),
      local: u32(buffer, at + 42)
    });
    at += 46 + nameLength + u16(buffer, at + 30) + u16(buffer, at + 32);
  }
  return entries;
}

// A name that stays inside the directory that is unpacked into.
function checkName(name) {
  const plain = name.endsWith('/') ? name.slice(0, -1) : name;
  const bad = plain === '' || /[\\\0]/.test(name) || plain.split('/').some((part) => part === '' || part === '.' || part === '..');
  if (bad) throw new Error(`"${name}" is not a file name inside the archive.`);
}

function readArchive(buffer) {
  const files = [];
  for (const entry of centralDirectory(buffer)) {
    checkName(entry.name);
    if (entry.name.endsWith('/')) continue;
    if (((entry.attributes >>> 16) & 0o170000) === 0o120000) throw new Error(`"${entry.name}" is a link, which is not unpacked.`);
    if (u32(buffer, entry.local) !== LOCAL) throw new Error(`"${entry.name}" is damaged (its local header is missing).`);

    // The sizes in front of the data may be zero; the central directory has them.
    const start = entry.local + 30 + u16(buffer, entry.local + 26) + u16(buffer, entry.local + 28);
    let packed = entry.packedSize;
    if (packed === 0 && entry.size !== 0 && (entry.flags & 8) !== 0) {
      const after = buffer.indexOf(DESCRIPTOR, start);
      if (after < 0) throw new Error(`"${entry.name}" is damaged (the end of its data was not found).`);
      packed = after - start;
    }
    const data = buffer.subarray(start, start + packed);
    let content = data;
    if (entry.method === 8) content = zlib.inflateRawSync(data);
    else if (entry.method !== 0) throw new Error(`"${entry.name}" uses a compression method that is not supported.`);
    if (content.length !== entry.size) throw new Error(`"${entry.name}" is damaged (its size is wrong).`);
    // The checksum is of the content, not of the packed data.
    if (typeof zlib.crc32 === 'function' && zlib.crc32(content) !== entry.crc) throw new Error(`"${entry.name}" is damaged (its checksum is wrong).`);
    files.push({ name: entry.name, data: content });
  }
  return files;
}

module.exports = { readArchive };
