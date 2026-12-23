/*
 * sandbox.js - runs a compiled program for the helper's Run button, isolated.
 *
 * The program comes from a diagram, and a diagram can come from anyone, so it
 * runs as untrusted code (docs/RUN.md):
 *
 *   - in bubblewrap (bwrap), in new user, PID, network, IPC, UTS and cgroup
 *     namespaces: no network (only a loopback device that is down), no other
 *     process to see, no files of the user. The file system is the system's
 *     /usr read-only, an empty read-only root, and a small /tmp;
 *   - with a seccomp filter that refuses fork, vfork, clone and clone3 (so the
 *     program is one process, and stays one), sockets, and the calls that
 *     reach the kernel's administration (mount, ptrace, bpf, keyctl, ...);
 *   - under limits (prlimit): CPU time, address space, file size, open files;
 *     a wall clock, and a cap on what it writes to stdout and stderr together.
 *
 * Without bwrap, user namespaces, or a seccomp table for the machine's
 * architecture there is no isolation, and nothing is run: available() says why.
 */
'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIMITS = Object.freeze({
  wallMs: 5000, // the clock on the wall, from start to end
  cpuSeconds: 2, // CPU time (RLIMIT_CPU): the kernel stops the program after it
  memoryBytes: 256 * 1024 * 1024, // address space (RLIMIT_AS)
  outputBytes: 64 * 1024, // stdout and stderr together; the program is stopped past it
  inputBytes: 64 * 1024, // what the input box may hold
  fileBytes: 1024 * 1024, // a file it writes in /tmp (RLIMIT_FSIZE)
  tmpBytes: 1024 * 1024, // all of /tmp (a tmpfs of this size)
  openFiles: 32 // RLIMIT_NOFILE
});

// seccomp: struct sock_filter { u16 code; u8 jt; u8 jf; u32 k; }, little-endian.
const BPF = { LD_W_ABS: 0x20, JEQ_K: 0x15, JGE_K: 0x35, RET_K: 0x06 };
const RET = { ALLOW: 0x7fff0000, ERRNO: 0x00050000, KILL_PROCESS: 0x80000000 };
const EPERM = 1;
const X32_BIT = 0x40000000;

/*
 * The calls the program is refused, with EPERM, by architecture
 * (AUDIT_ARCH_*: the "arch" of struct seccomp_data). x86_64 is checked
 * against <asm/unistd_64.h> by the tests when the header is there.
 */
const ARCHITECTURES = {
  x64: {
    audit: 0xc000003e,
    refuse: {
      fork: 57, vfork: 58, clone: 56, clone3: 435, // one process
      socket: 41, // no network, even inside its own namespace
      unshare: 272, setns: 308, mount: 165, umount2: 166, pivot_root: 155, chroot: 161, mount_setattr: 442,
      open_tree: 428, move_mount: 429, fsopen: 430, fsconfig: 431, fsmount: 432, fspick: 433,
      ptrace: 101, process_vm_readv: 310, process_vm_writev: 311, kcmp: 312,
      keyctl: 250, add_key: 248, request_key: 249, bpf: 321, perf_event_open: 298, userfaultfd: 323,
      io_uring_setup: 425, io_uring_enter: 426, io_uring_register: 427,
      kexec_load: 246, kexec_file_load: 320, init_module: 175, finit_module: 313, delete_module: 176,
      reboot: 169, swapon: 167, swapoff: 168, acct: 163, quotactl: 179, syslog: 103, vhangup: 153,
      iopl: 172, ioperm: 173, name_to_handle_at: 303, open_by_handle_at: 304, personality: 135,
      settimeofday: 164, clock_settime: 227, sethostname: 170, setdomainname: 171, lookup_dcookie: 212
    },
    x32: true // the x32 numbers (nr | 0x40000000) are a second table of the same calls: all refused
  },
  arm64: {
    audit: 0xc00000b7,
    refuse: {
      clone: 220, clone3: 435, // aarch64 has no fork or vfork
      socket: 198,
      unshare: 97, setns: 268, mount: 40, umount2: 39, pivot_root: 41, chroot: 51, mount_setattr: 442,
      open_tree: 428, move_mount: 429, fsopen: 430, fsconfig: 431, fsmount: 432, fspick: 433,
      ptrace: 117, process_vm_readv: 270, process_vm_writev: 271, kcmp: 272,
      keyctl: 219, add_key: 217, request_key: 218, bpf: 280, perf_event_open: 241, userfaultfd: 282,
      io_uring_setup: 425, io_uring_enter: 426, io_uring_register: 427,
      kexec_load: 104, kexec_file_load: 294, init_module: 105, finit_module: 273, delete_module: 106,
      reboot: 142, swapon: 224, swapoff: 225, acct: 89, quotactl: 60, syslog: 116, vhangup: 58,
      name_to_handle_at: 264, open_by_handle_at: 265, personality: 92,
      settimeofday: 170, clock_settime: 112, sethostname: 161, setdomainname: 162, lookup_dcookie: 18
    },
    x32: false
  }
};

function instruction(code, jt, jf, k) {
  const buffer = Buffer.alloc(8);
  buffer.writeUInt16LE(code, 0);
  buffer.writeUInt8(jt, 2);
  buffer.writeUInt8(jf, 3);
  buffer.writeUInt32LE(k >>> 0, 4);
  return buffer;
}

/*
 * The filter, as bwrap --seccomp reads it: raw struct sock_filter entries.
 *   A call of another architecture: the process is killed.
 *   A call of the list (or any x32 call): EPERM.  Anything else: allowed.
 */
function seccompFilter(arch, allowSockets) {
  const table = ARCHITECTURES[arch];
  if (!table) return null;
  // allowSockets: for the test that the network namespace holds by itself; never set by the helper.
  const numbers = [...new Set(Object.entries(table.refuse).filter(([name]) => !(allowSockets && name === 'socket')).map(([, number]) => number))];
  const program = [];
  // [0] load arch; [1] if arch matches, go on, else to KILL (last)
  // [2] load nr; [3] (x64) nr >= X32_BIT: to DENY
  // [..] one JEQ per number: to DENY; then ALLOW, DENY, KILL
  const checks = numbers.length + (table.x32 ? 1 : 0);
  const allowAt = 3 + checks; // index of RET ALLOW
  const denyAt = allowAt + 1;
  const killAt = denyAt + 1;
  program.push(instruction(BPF.LD_W_ABS, 0, 0, 4));
  program.push(instruction(BPF.JEQ_K, 0, killAt - 2, table.audit));
  program.push(instruction(BPF.LD_W_ABS, 0, 0, 0));
  let at = 3;
  if (table.x32) {
    program.push(instruction(BPF.JGE_K, denyAt - at - 1, 0, X32_BIT));
    at++;
  }
  for (const number of numbers) {
    program.push(instruction(BPF.JEQ_K, denyAt - at - 1, 0, number));
    at++;
  }
  program.push(instruction(BPF.RET_K, 0, 0, RET.ALLOW));
  program.push(instruction(BPF.RET_K, 0, 0, RET.ERRNO | EPERM));
  program.push(instruction(BPF.RET_K, 0, 0, RET.KILL_PROCESS));
  return Buffer.concat(program);
}

// The directories of the system, as they are here: a link (/lib -> usr/lib) is
// made as the same link inside, a directory is bound read-only.
function systemBinds() {
  const args = ['--ro-bind', '/usr', '/usr'];
  for (const dir of ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32']) {
    let info;
    try {
      info = fs.lstatSync(dir);
    } catch (e) {
      continue;
    }
    if (info.isSymbolicLink()) args.push('--symlink', fs.readlinkSync(dir), dir);
    else if (info.isDirectory()) args.push('--ro-bind', dir, dir);
  }
  // What the dynamic loader reads to find libstdc++ (only these, not /etc).
  for (const file of ['/etc/ld.so.cache', '/etc/ld.so.conf']) {
    if (fs.existsSync(file)) args.push('--ro-bind', file, file);
  }
  return args;
}

/*
 * The command line of bwrap: the program is bound read-only at /run/program and
 * started in /tmp. The seccomp filter is read from file descriptor 3.
 */
function bwrapArguments(program, limits) {
  return [
    '--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try',
    '--disable-userns', '--assert-userns-disabled',
    '--uid', '65534', '--gid', '65534', // nobody, inside its own namespace
    '--die-with-parent', '--new-session', '--cap-drop', 'ALL',
    '--clearenv', '--setenv', 'PATH', '/usr/bin', '--setenv', 'HOME', '/tmp', '--setenv', 'LANG', 'C.UTF-8',
    '--hostname', 'fcc',
    ...systemBinds(),
    '--dev', '/dev',
    '--size', String(limits.tmpBytes), '--tmpfs', '/tmp',
    '--ro-bind', program, '/run/program',
    '--remount-ro', '/',
    '--chdir', '/tmp',
    '--seccomp', '3',
    '--', '/run/program'
  ];
}

// The limits of the kernel, set by prlimit (util-linux) on itself before it
// becomes bwrap, and so the program: they are inherited and cannot be raised.
function limitArguments(limits) {
  // CPU: SIGXCPU at the soft limit, SIGKILL a second later at the hard one.
  return [prlimitPath() || 'prlimit', `--cpu=${limits.cpuSeconds}:${limits.cpuSeconds + 1}`, `--as=${limits.memoryBytes}`, `--fsize=${limits.fileBytes}`,
    `--nofile=${limits.openFiles}`, '--core=0', '--'];
}

function prlimitPath() {
  for (const dir of ['/usr/bin', '/bin', '/usr/sbin', '/sbin']) {
    const candidate = path.join(dir, 'prlimit');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function signalName(number) {
  return Object.keys(os.constants.signals).find((name) => os.constants.signals[name] === number) || null;
}

function bwrapPath() {
  for (const dir of ['/usr/bin', '/bin', '/usr/local/bin']) {
    const candidate = path.join(dir, 'bwrap');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/*
 * Runs `program` (a path) with `input` on stdin, in the sandbox.
 * -> Promise of { stdout, stderr, status, signal, timedOut, truncated, cpuLimit, fileLimit, durationMs }
 *    status is null when a signal ended it. The caller has checked available().
 */
function run(program, input, options) {
  const limits = Object.assign({}, LIMITS, options && options.limits);
  const bwrap = (options && options.bwrap) || bwrapPath();
  const filter = seccompFilter(options && options.arch ? options.arch : process.arch, Boolean(options && options.allowSockets));
  return new Promise((resolve, reject) => {
    // The filter goes to bwrap as file descriptor 3, from a file that is gone once open.
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-seccomp-'));
    const filterFile = path.join(scratch, 'filter.bpf');
    fs.writeFileSync(filterFile, filter, { mode: 0o600 });
    const filterFd = fs.openSync(filterFile, 'r');
    fs.rmSync(scratch, { recursive: true, force: true });
    const started = Date.now();
    let child;
    try {
      const [shell, ...shellArgs] = limitArguments(limits);
      child = spawn(shell, [...shellArgs, bwrap, ...bwrapArguments(program, limits)], {
        stdio: ['pipe', 'pipe', 'pipe', filterFd],
        detached: true, // its own process group, so that the whole group can be stopped
        env: {}
      });
    } catch (e) {
      fs.closeSync(filterFd);
      reject(e);
      return;
    }
    fs.closeSync(filterFd);
    const out = { stdout: [], stderr: [] };
    let written = 0;
    let truncated = false;
    let timedOut = false;
    let finished = false;
    const stop = () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (e) {
        // gone already
      }
    };
    const clock = setTimeout(() => {
      timedOut = true;
      stop();
    }, limits.wallMs);
    const take = (name) => (chunk) => {
      if (truncated) return;
      const room = limits.outputBytes - written;
      if (chunk.length > room) {
        out[name].push(chunk.subarray(0, room));
        written = limits.outputBytes;
        truncated = true;
        stop();
        return;
      }
      out[name].push(chunk);
      written += chunk.length;
    };
    child.stdout.on('data', take('stdout'));
    child.stderr.on('data', take('stderr'));
    child.stdin.on('error', () => {}); // a program that does not read its input closes the pipe
    child.on('error', (e) => {
      clearTimeout(clock);
      if (!finished) {
        finished = true;
        reject(e);
      }
    });
    child.on('close', (status, signal) => {
      clearTimeout(clock);
      stop(); // anything left in its group
      if (finished) return;
      finished = true;
      // bwrap ends with 128 + the number of the signal that ended the program
      // (a program that returns 129 to 192 itself is read as a signal as well).
      const byBwrap = !signal && status > 128 ? signalName(status - 128) : null;
      const ended = signal || byBwrap;
      resolve({
        stdout: Buffer.concat(out.stdout).toString('utf8'),
        stderr: Buffer.concat(out.stderr).toString('utf8'),
        status: ended ? null : status,
        signal: ended || null,
        timedOut,
        truncated,
        // stopped by the CPU limit: SIGXCPU at the soft limit, SIGKILL at the hard one
        cpuLimit: !timedOut && !truncated && (ended === 'SIGXCPU' || (ended === 'SIGKILL' && byBwrap !== null)),
        fileLimit: ended === 'SIGXFSZ',
        durationMs: Date.now() - started
      });
    });
    child.stdin.end(Buffer.from(String(input || '').slice(0, limits.inputBytes)));
  });
}

/*
 * Whether programs can be run here, isolated: { ok: true } or { ok: false, reason }.
 * It runs the sandbox once, the whole of it, around a program that only exits;
 * the answer is kept for a minute when it is no.
 */
let known = null;
function available(options) {
  const settings = options || {};
  if (!settings.fresh && known && (known.ok || Date.now() - known.at < 60000)) return known.result;
  const result = probe(settings);
  known = { ok: result.ok, at: Date.now(), result };
  return result;
}

function probe(settings) {
  const no = (reason) => ({ ok: false, reason });
  if (process.platform !== 'linux') return no(`programs are run in a Linux sandbox (bubblewrap), and this is ${process.platform}`);
  if (!seccompFilter(settings.arch || process.arch)) return no(`the helper has no seccomp table for this processor (${settings.arch || process.arch}); x64 and arm64 have one`);
  const bwrap = settings.bwrap || bwrapPath();
  if (!bwrap) return no('bubblewrap (bwrap) is not installed. Install the package "bubblewrap"');
  if (!prlimitPath()) return no('prlimit (util-linux) is not installed, so the limits of the program cannot be set');
  // /bin/true runs in the sandbox as the program would: every option, the filter, the limits.
  const filter = seccompFilter(settings.arch || process.arch);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-seccomp-'));
  const filterFile = path.join(scratch, 'filter.bpf');
  fs.writeFileSync(filterFile, filter, { mode: 0o600 });
  const filterFd = fs.openSync(filterFile, 'r');
  try {
    const truePath = ['/usr/bin/true', '/bin/true'].find((file) => fs.existsSync(file));
    if (!truePath) return no('there is no /usr/bin/true to try the sandbox with');
    const [shell, ...shellArgs] = limitArguments(LIMITS);
    const result = spawnSync(shell, [...shellArgs, bwrap, ...bwrapArguments(truePath, LIMITS)],
      { stdio: ['ignore', 'pipe', 'pipe', filterFd], encoding: 'utf8', timeout: 10000, env: {} });
    if (result.error) return no(`bubblewrap could not be started: ${result.error.message}`);
    if (result.status !== 0) {
      const said = String(result.stderr || '').trim().split('\n').pop() || `status ${result.status}`;
      return no(`bubblewrap could not make the sandbox here (${said.slice(0, 200)}). It needs user namespaces, and bubblewrap 0.8 or newer`);
    }
    return { ok: true, bwrap };
  } finally {
    fs.closeSync(filterFd);
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

module.exports = { run, available, LIMITS, ARCHITECTURES, seccompFilter, bwrapArguments };
