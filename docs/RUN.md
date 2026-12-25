# The Run button: how the helper runs a program

Branch `duet/run-button` (23 Dec). Until this branch the helper never ran a
program; the command line's `--run` did, on the user's own command. The Run
button runs what a diagram says, and a diagram can come from anyone (a
shared file, a sample, a page on the web that the user saved), so the
program is treated as untrusted code.

## What the user sees

- **Run** in the header of the panel, next to Compile.
- An **input box** under the compiler panel: what the program reads on
  `std::cin`. An **output box** under it: what the program wrote (stderr in
  red), then one line on how it ended: its status and time, or which limit
  stopped it.
- The program runs **only on a click of Run**: never when the diagram
  changes, never with "Compile on change", never on Save. When the code
  changes after a run, the output is greyed and says so.

## The route

`POST /run { code, input }` answers only what `/compile` and `/save` answer:

1. A request from the draw.io this helper serves: the same `Origin`/`Host`
   check (`Origin` must be `http://` plus a loopback `Host`), so no other
   page, and no page that reaches the helper under another name, can run a
   program. `GET /run` is 405.
2. Input of 64 KiB at most (413), code of 512 KiB at most (the body limit).
3. **No sandbox, no run (503)**: before anything is compiled, the helper
   checks that it can isolate the program (below) and says why not.
4. The same two-layer check of the code as `/compile` (no include by path,
   no `#pragma`, `_Pragma`, `asm`, token pasting; then the files g++
   opened). Refused code is never compiled.
5. **One program at a time** (429 while one runs).
6. A build that fails gives the compiler's messages and runs nothing.
7. The answer: `{ compiled, messages, run: { stdout, stderr, status,
   signal, timedOut, truncated, cpuLimit, fileLimit, durationMs }, limits }`.
   The build directory is removed afterwards.

## The sandbox (`helper/sandbox.js`)

The program runs under **bubblewrap** (`bwrap`, the sandbox of Flatpak),
started by **prlimit** (util-linux), with a **seccomp** filter that the
helper writes itself (no npm dependency).

| What | How | Test (`test/sandbox.test.js`) |
|---|---|---|
| No network | a network namespace of its own (`--unshare-net`): only a loopback device, down; and `socket()` is refused by seccomp | a program cannot open a socket; without the seccomp rule it still cannot reach a server on the machine's loopback address |
| One process | seccomp refuses `fork`, `vfork`, `clone`, `clone3` (EPERM); a PID namespace of its own (it is PID 2 and sees no other) | `fork()` is -1, a `std::thread` is refused, `system()` fails, `getpid()` is 2 |
| Time | a wall clock of 5 s (the helper kills the process group); CPU time of 2 s (`RLIMIT_CPU`: SIGXCPU, SIGKILL a second later) | a program that sleeps is stopped by the clock; a busy loop by the CPU limit |
| Memory | address space of 256 MiB (`RLIMIT_AS`) | a 512 MiB vector throws `bad_alloc`, a 200 MiB `malloc` returns null (with 128 MiB in the test) |
| Output | 64 KiB of stdout and stderr together; past it the program is killed and the output is marked cut | a program that writes without end gets exactly the limit |
| Files | none of the user's: the root is an empty tmpfs remounted read-only, with `/usr` (and `/lib*`, `/bin`, `/sbin` as they are) and `/etc/ld.so.cache` read-only, a `/dev` of its own, a `/tmp` tmpfs of 1 MiB, and the program read-only at `/run/program`; no `/proc`, no `/home`, no `/etc` | a file in the user's home, the program's own build directory, `/etc/passwd`, `/proc` and `/home` are not there; `/`, `/usr` and the program are read-only; `/tmp` is writable |
| File size | `RLIMIT_FSIZE` 1 MiB, so one file cannot fill `/tmp` either | a file that grows is stopped (SIGXFSZ) |
| Open files | `RLIMIT_NOFILE` 32; no core files | (set with the others) |
| The kernel | seccomp refuses `unshare`, `setns`, `mount` and the new mount API, `pivot_root`, `chroot`, `ptrace`, `process_vm_*`, `kcmp`, `keyctl` and keys, `bpf`, `perf_event_open`, `userfaultfd`, `io_uring_*`, module and kexec calls, `reboot`, `swapon`, `acct`, `quotactl`, `syslog`, `iopl`, `ioperm`, file handles, `personality`, the clock and host-name setters; a call of another architecture (or an x32 call) is refused or kills; no user namespace inside (`--disable-userns`); no capabilities; a session of its own (`--new-session`) | the table is checked against `<asm/unistd_64.h>`; the filter's layout is checked |
| Environment | `--clearenv`: `PATH=/usr/bin`, `HOME=/tmp`, `LANG=C.UTF-8`; host name `fcc` | the program sees those four variables (and `PWD`) and the host name |
| If the helper dies | `--die-with-parent` | |

**When there is no isolation, nothing runs.** `available()` runs the whole
sandbox once, every option and the filter, around `/usr/bin/true`, and the
route refuses with the reason when that fails: not Linux, no `bwrap`, no
`prlimit`, a processor without a seccomp table (x64 and arm64 have one), or
a `bwrap` that cannot make the sandbox (no unprivileged user namespaces, or an
older `bwrap` without one of the options used, such as `--disable-userns`
or `--size`; 0.9.0 has them all). A no is
kept for a minute, a yes for the life of the helper.

## Limits of the design

- **A status from 129 to 192 reads as a signal.** bwrap reports a program
  that a signal ended as 128 plus the signal's number, so `return 137;`
  shows as SIGKILL. Flowchart programs return 0 or a small number.
- **The arm64 table was not run.** Its numbers are those of the generic
  table of Linux (`asm-generic/unistd.h`); this branch was tested on x64
  only, as root and as an ordinary user.
- **macOS and Windows have no Run button that runs**: the route answers 503
  there. The command line's `--run` still runs a program, unsandboxed, as
  before: it is the user's own command on the user's own file.
- **Kernel bugs.** A sandbox is as strong as the kernel's namespaces and
  seccomp. The filter refuses the calls that kernel exploits have used most
  (user namespaces, io_uring, bpf, userfaultfd, keys, perf), which a
  flowchart program never needs.
- **Not looked at in a browser.** The panel's new parts were tested against
  the stand-in browser of `test/plugin.test.js` only (docs/handoff/duet.md).
