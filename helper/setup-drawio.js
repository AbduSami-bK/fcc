#!/usr/bin/env node
/*
 * setup-drawio.js - puts the draw.io web app into vendor/ for the helper.
 *
 *   node helper/setup-drawio.js [--version 32.8.0] [--file draw.war] [--dest vendor]
 *
 * The app is draw.war of a GitHub release of draw.io, about 54 MB. Its SHA-256
 * is checked before anything is unpacked: for a version in KNOWN against the
 * checksum written here, for any other version against --sha256. --file
 * unpacks a copy that was downloaded some other way.
 *
 * vendor/ is replaced as a whole, so the helper never serves half of an old
 * version and half of a new one.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const { readArchive } = require('./zip');

const RELEASE = (version) => `https://github.com/jgraph/drawio/releases/download/v${version}/draw.war`;
const RELEASE_PAGE = (version) => `https://github.com/jgraph/drawio/releases/tag/v${version}`;
const KNOWN = {
  '32.8.0': '73b4aae131c22a48b4abb2dac4888740275d36eb238d349b5b496d87379e928a'
};
// The Java web application's own files. The helper serves static files only.
const NOT_SERVED = /^(META-INF|WEB-INF)\//;

const HELP = `usage: node helper/setup-drawio.js [options]

Downloads the draw.io web app into vendor/ for the FCC helper.

  --version NAME   the draw.io release (default: 32.8.0)
  --sha256 HEX     the checksum of draw.war; needed for a version that is not
                   known here (sha256sum draw.war)
  --file PATH      unpack this draw.war instead of downloading one
  --dest DIR       where to put it (default: vendor)
  -h, --help       show this text
`;

function parseArgs(argv) {
  const options = { version: '32.8.0', sha256: null, file: null, dest: 'vendor', help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') options.help = true;
    else if (['--version', '--sha256', '--file', '--dest'].includes(arg)) {
      const value = argv[++i];
      if (value === undefined || value === '') throw new Error(`${arg} needs a value`);
      options[arg.slice(2)] = value;
    } else throw new Error(`unknown option ${arg}`);
  }
  return options;
}

const sha256 = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

// Downloads, following the redirects of the release server, and hashes what arrives.
function download(url, hops = 0) {
  return new Promise((resolve, reject) => {
    if (hops > 5) {
      reject(new Error(`Too many redirects from ${url}.`));
      return;
    }
    const request = https.get(url, (response) => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        response.resume();
        // A redirect may carry no address, or a text that is no address: an error, not a crash.
        const location = response.headers.location;
        let next = null;
        try {
          next = location ? new URL(location, url) : null;
        } catch (e) {
          next = null;
        }
        if (next) resolve(download(next.href, hops + 1));
        else reject(new Error(`${url} answers ${response.statusCode} without an address to go to.`));
      } else if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(response.statusCode === 404
          ? `There is no draw.war at ${url}. Check the version number.`
          : `${url} answered ${response.statusCode}.`));
      } else {
        const hash = crypto.createHash('sha256');
        const chunks = [];
        response.on('data', (chunk) => { hash.update(chunk); chunks.push(chunk); });
        response.on('end', () => resolve({ buffer: Buffer.concat(chunks), hash: hash.digest('hex') }));
        response.on('error', reject);
      }
    });
    request.on('error', reject);
    request.setTimeout(60000, () => request.destroy(new Error(`Nothing arrived from ${url} for a minute.`)));
  });
}

// Unpacks into a new directory next to `dest`, then puts that in place of `dest`.
function unpack(buffer, dest) {
  const staging = `${dest}.new-${process.pid}`;
  const old = `${dest}.old-${process.pid}`;
  let replaced = false;
  try {
    let count = 0;
    fs.mkdirSync(staging, { recursive: true });
    for (const { name, data } of readArchive(buffer)) {
      if (NOT_SERVED.test(name)) continue;
      const file = path.join(staging, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data);
      count++;
    }
    fs.rmSync(old, { recursive: true, force: true });
    if (fs.existsSync(dest)) {
      fs.renameSync(dest, old);
      replaced = true;
    }
    fs.renameSync(staging, dest);
    fs.rmSync(old, { recursive: true, force: true });
    return count;
  } catch (e) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (replaced) fs.renameSync(old, dest);
    throw e;
  }
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`setup-drawio: ${e.message}\n\n${HELP}`);
    return 2;
  }
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const expected = (options.sha256 || KNOWN[options.version] || '').toLowerCase();
  if (expected === '') {
    process.stderr.write(`setup-drawio: the checksum of draw.io ${options.version} is not known here.\n`
      + 'Download draw.war, run "sha256sum draw.war" and give the result with --sha256.\n');
    return 2;
  }
  const dest = path.resolve(options.dest);
  try {
    let buffer;
    let hash;
    if (options.file) {
      process.stdout.write(`Reading ${options.file}...\n`);
      buffer = fs.readFileSync(options.file);
      hash = sha256(buffer);
    } else {
      process.stdout.write(`Downloading ${RELEASE(options.version)}...\n`);
      ({ buffer, hash } = await download(RELEASE(options.version)));
    }
    if (hash !== expected) {
      throw new Error(`The SHA-256 of this draw.war is\n    ${hash}\n  and not the expected\n    ${expected}\n`
        + `Nothing was unpacked. Check the checksum on ${RELEASE_PAGE(options.version)}.`);
    }
    const count = unpack(buffer, dest);
    process.stdout.write(`draw.io ${options.version} (${(buffer.length / 1048576).toFixed(0)} MB, SHA-256 checked) is in ${dest}: ${count} files.\n`
      + 'Start the helper with: npm start\n');
    return 0;
  } catch (e) {
    process.stderr.write(`setup-drawio: ${e.message}\n`);
    return 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((status) => { process.exitCode = status; });
}

module.exports = { download, unpack, KNOWN };
