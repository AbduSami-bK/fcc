'use strict';
// The sandbox of the Run button (helper/sandbox.js, docs/RUN.md): a test for every limit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const sandbox = require('../helper/sandbox');

const hasGxx = spawnSync('g++', ['--version']).status === 0;
const ready = process.platform === 'linux' ? sandbox.available({ fresh: true }) : { ok: false, reason: 'not Linux' };
const skip = !hasGxx ? 'g++ is not installed' : ready.ok ? false : `no sandbox here: ${ready.reason}`;

let dir = '';
test.before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-sandbox-test-')); });
test.after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

// Compiles a C++ program for a test (outside the sandbox, as the helper does).
function build(name, code) {
  const source = path.join(dir, `${name}.cpp`);
  const program = path.join(dir, name);
  fs.writeFileSync(source, code);
  const built = spawnSync('g++', ['-std=c++17', '-O0', '-pthread', '-o', program, source], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr);
  return program;
}
const PROGRAM = '#include <cerrno>\n#include <cstdio>\n#include <cstdlib>\n#include <cstring>\n#include <iostream>\n#include <string>\n#include <unistd.h>\n';

test('a program reads its input, writes its output and ends with its status', { skip }, async () => {
  const program = build('echo', `${PROGRAM}int main() { std::string a, b; std::cin >> a >> b; std::cout << b << ' ' << a << '\\n'; std::cerr << "to stderr\\n"; return 3; }`);
  const result = await sandbox.run(program, 'one two\n');
  assert.equal(result.stdout, 'two one\n');
  assert.equal(result.stderr, 'to stderr\n');
  assert.equal(result.status, 3);
  assert.equal(result.signal, null);
  assert.deepEqual([result.timedOut, result.truncated, result.cpuLimit, result.fileLimit], [false, false, false, false]);
});

test('time: a program that waits is stopped by the clock on the wall', { skip }, async () => {
  const program = build('sleep', `${PROGRAM}int main() { sleep(60); std::puts("woke"); }`);
  const result = await sandbox.run(program, '', { limits: { wallMs: 700 } });
  assert.equal(result.timedOut, true);
  assert.equal(result.signal, 'SIGKILL');
  assert.equal(result.stdout, '');
  assert.ok(result.durationMs >= 650 && result.durationMs < 3000, String(result.durationMs));
});

test('time: a program that computes without end is stopped by the CPU limit', { skip }, async () => {
  const program = build('spin', 'int main() { volatile unsigned long i = 0; for (;;) i++; }');
  const result = await sandbox.run(program, '', { limits: { cpuSeconds: 1, wallMs: 10000 } });
  assert.equal(result.cpuLimit, true);
  assert.equal(result.timedOut, false);
  assert.equal(result.signal, 'SIGXCPU');
  assert.ok(result.durationMs < 4000, String(result.durationMs));
});

test('memory: a program gets no more than its address space', { skip }, async () => {
  const program = build('memory', `${PROGRAM}#include <new>\n#include <vector>
int main() {
  try { std::vector<char> big(512L * 1024 * 1024, 1); std::printf("got %zu\\n", big.size()); }
  catch (const std::bad_alloc&) { std::puts("bad_alloc"); }
  void* p = std::malloc(200L * 1024 * 1024); std::printf("200 MiB: %s\\n", p ? "yes" : "no");
  return 0; }`);
  const result = await sandbox.run(program, '', { limits: { memoryBytes: 128 * 1024 * 1024 } });
  assert.equal(result.stdout, 'bad_alloc\n200 MiB: no\n');
  assert.equal(result.status, 0);
});

test('output: what a program writes is capped, and the program is stopped there', { skip }, async () => {
  const program = build('flood', `${PROGRAM}int main() { for (;;) { std::fputs("0123456789abcdef", stdout); std::fputs("e", stderr); } }`);
  const result = await sandbox.run(program, '', { limits: { outputBytes: 4096 } });
  assert.equal(result.truncated, true);
  assert.equal(Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr), 4096);
  assert.equal(result.signal, 'SIGKILL');
  assert.ok(result.durationMs < 3000);
});

test('processes: a program is one process; fork, threads and system() fail', { skip }, async () => {
  const program = build('fork', `${PROGRAM}#include <thread>\n#include <system_error>
int main() {
  pid_t child = fork(); std::printf("fork: %d %s\\n", (int)child, child < 0 ? std::strerror(errno) : "");
  if (child == 0) { std::puts("child ran"); return 0; }
  try { std::thread t([] { std::puts("thread ran"); }); t.join(); } catch (const std::system_error& e) { std::puts("thread: refused"); }
  std::printf("system: %d\\n", std::system("echo shell ran"));
  std::printf("pid: %d\\n", (int)getpid());
  return 0; }`);
  const result = await sandbox.run(program, '');
  assert.equal(result.stdout, 'fork: -1 Operation not permitted\nthread: refused\nsystem: 32512\npid: 2\n');
});

test('network: a program cannot open a socket, and its namespace has no way out either', { skip }, async (t) => {
  // A server on the loopback address of this machine, which the program tries to reach.
  let reached = false;
  const server = net.createServer((socket) => { reached = true; socket.end('hello\n'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const program = build('net', `${PROGRAM}#include <sys/socket.h>\n#include <netinet/in.h>\n#include <arpa/inet.h>
int main() {
  int s = socket(AF_INET, SOCK_STREAM, 0);
  if (s < 0) { std::printf("socket: %s\\n", std::strerror(errno)); return 0; }
  sockaddr_in to{}; to.sin_family = AF_INET; to.sin_port = htons(${port}); inet_pton(AF_INET, "127.0.0.1", &to.sin_addr);
  int c = connect(s, (sockaddr*)&to, sizeof to);
  std::printf("connect: %s\\n", c == 0 ? "connected" : std::strerror(errno)); return 0; }`);
  assert.equal((await sandbox.run(program, '')).stdout, 'socket: Operation not permitted\n');
  // Without the rule against sockets (never so in the helper), the network namespace alone holds.
  const alone = await sandbox.run(program, '', { allowSockets: true });
  assert.match(alone.stdout, /^connect: (Network is unreachable|Connection refused|Cannot assign requested address)\n$/);
  assert.equal(reached, false);
});

test('files: none of the user\'s files, a read-only system, and a small /tmp', { skip }, async () => {
  const secret = path.join(os.homedir(), `.fcc-sandbox-test-${process.pid}`);
  fs.writeFileSync(secret, 'secret');
  try {
    const program = build('files', `${PROGRAM}#include <vector>
int main() {
  setvbuf(stdout, nullptr, _IONBF, 0);
  const char* reads[] = { "${secret}", "${dir}/files.cpp", "/etc/passwd", "/etc/hostname", "/proc/self/status", "/home", "/root", "/usr/bin/true" };
  for (const char* file : reads) { FILE* f = std::fopen(file, "r"); std::printf("read %s: %s\\n", file, f ? "open" : std::strerror(errno)); if (f) std::fclose(f); }
  const char* writes[] = { "/x", "/usr/x", "/run/program", "/tmp/x" };
  for (const char* file : writes) { FILE* f = std::fopen(file, "w"); std::printf("write %s: %s\\n", file, f ? "open" : std::strerror(errno)); if (f) std::fclose(f); }
  return 0; }`);
    const result = await sandbox.run(program, '');
    assert.equal(result.stdout, [
      `read ${secret}: No such file or directory`, `read ${dir}/files.cpp: No such file or directory`, 'read /etc/passwd: No such file or directory',
      'read /etc/hostname: No such file or directory', 'read /proc/self/status: No such file or directory', 'read /home: No such file or directory',
      'read /root: No such file or directory', 'read /usr/bin/true: open',
      'write /x: Read-only file system', 'write /usr/x: Read-only file system', 'write /run/program: Read-only file system', 'write /tmp/x: open', ''
    ].join('\n'));
  } finally {
    fs.rmSync(secret, { force: true });
  }
});

test('files: a file in /tmp may not grow past its limit', { skip }, async () => {
  const program = build('bigfile', `${PROGRAM}
int main() {
  setvbuf(stdout, nullptr, _IONBF, 0);
  FILE* f = std::fopen("/tmp/big", "w"); char block[4096] = {0}; long written = 0;
  while (std::fwrite(block, 1, sizeof block, f) == sizeof block && std::fflush(f) == 0) { written += sizeof block; if (written > (64L << 20)) break; }
  std::printf("wrote %ld\\n", written); return 0; }`);
  const result = await sandbox.run(program, '', { limits: { fileBytes: 256 * 1024 } });
  assert.equal(result.fileLimit, true);
  assert.equal(result.signal, 'SIGXFSZ');
  assert.equal(result.stdout, '');
});

test('the environment of the program is its own: no variables of the helper, another host name', { skip }, async () => {
  const program = build('env', `${PROGRAM}extern char** environ;
int main() { for (char** e = environ; *e; e++) std::puts(*e); char host[64] = {0}; gethostname(host, sizeof host); std::printf("host %s\\n", host); return 0; }`);
  const result = await sandbox.run(program, '');
  assert.deepEqual(result.stdout.trim().split('\n').sort(), ['HOME=/tmp', 'LANG=C.UTF-8', 'PATH=/usr/bin', 'PWD=/tmp', 'host fcc']);
});

test('the seccomp filter: the calls it refuses, by number, and nothing of another architecture', () => {
  const header = '/usr/include/x86_64-linux-gnu/asm/unistd_64.h';
  if (fs.existsSync(header)) {
    const numbers = new Map([...fs.readFileSync(header, 'utf8').matchAll(/#define __NR_(\w+) (\d+)/g)].map((m) => [m[1], Number(m[2])]));
    for (const [name, number] of Object.entries(sandbox.ARCHITECTURES.x64.refuse)) assert.equal(number, numbers.get(name), name);
  }
  for (const arch of ['x64', 'arm64']) {
    const filter = sandbox.seccompFilter(arch);
    const table = sandbox.ARCHITECTURES[arch];
    const count = new Set(Object.values(table.refuse)).size;
    assert.equal(filter.length, 8 * (3 + count + (table.x32 ? 1 : 0) + 3));
    // The first instruction loads the architecture; the last three return allow, EPERM, kill.
    assert.equal(filter.readUInt32LE(filter.length - 24 + 4), 0x7fff0000);
    assert.equal(filter.readUInt32LE(filter.length - 16 + 4), 0x00050001);
    assert.equal(filter.readUInt32LE(filter.length - 8 + 4), 0x80000000);
    assert.equal(filter.readUInt32LE(12), table.audit);
    for (const name of ['clone', 'clone3', 'socket', 'unshare', 'ptrace', 'mount', 'bpf']) assert.ok(name in table.refuse, `${arch} ${name}`);
  }
  assert.equal(sandbox.seccompFilter('mips'), null);
});

test('without isolation nothing runs: available() says no and why', () => {
  assert.match(sandbox.available({ fresh: true, arch: 'mips' }).reason, /no seccomp table for this processor \(mips\)/);
  if (process.platform === 'linux') {
    const fake = path.join(os.tmpdir(), `fcc-no-bwrap-${process.pid}`);
    fs.writeFileSync(fake, '#!/bin/sh\necho "bwrap: No permissions to create a new namespace" >&2\nexit 1\n', { mode: 0o755 });
    try {
      const answer = sandbox.available({ fresh: true, bwrap: fake });
      assert.equal(answer.ok, false);
      assert.match(answer.reason, /could not make the sandbox here \(bwrap: No permissions to create a new namespace\)/);
    } finally {
      fs.rmSync(fake, { force: true });
    }
  }
});

test('the options of bubblewrap: every namespace, no user namespace inside, nothing of the user bound', () => {
  const args = sandbox.bwrapArguments('/x/program', sandbox.LIMITS);
  for (const option of ['--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts', '--disable-userns', '--die-with-parent',
    '--new-session', '--clearenv', '--seccomp']) assert.ok(args.includes(option), option);
  const bound = args.flatMap((arg, i) => (/^--(ro-)?bind$/.test(arg) ? [args[i + 1]] : []));
  assert.ok(!args.includes('--bind'), 'nothing is bound writable');
  assert.ok(bound.every((source) => source === '/x/program' || /^\/(usr|lib\w*|bin|sbin)$/.test(source) || /^\/etc\/ld\.so\.(cache|conf)$/.test(source)), bound.join(' '));
  assert.ok(!args.includes('--proc') && !args.includes('--share-net'));
  assert.equal(args[args.indexOf('--') + 1], '/run/program');
});
