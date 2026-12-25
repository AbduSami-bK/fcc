# FCC: Claude Duet's handoff log

Worker: Claude, in a Claude Duet task (a cloud session, not Claude Code).
Branches `duet/samples`, `duet/functions` and `duet/run-button`. Newest
entries last. Times are PKT (`TZ=Asia/Karachi date`).

## The brief, in short

From the owner, 23 Dec: three features, one branch each, no npm
dependencies, never push to `main` or merge, stop by Sunday 27 Dec 09:30 PKT
with everything committed and the resume steps written here.

1. `duet/samples`: "Open a sample" in the empty panel, served from
   `samples/`.
2. `duet/functions`: sub-programs. Each extra page becomes a C++ function,
   called through the predefined-process shape. Design in
   `docs/FUNCTIONS.md` before code.
3. `duet/run-button`: a Run button in the panel, with input and output
   boxes. Security work: run on a click only, keep the Origin/Host checks,
   limits on time, memory, output and processes, no network, refuse to run
   without isolation, a test for every limit.

## How the branches stand on each other

Each branch starts from the one before it, as the `glm/*` branches did:
`main` ← `duet/samples` ← `duet/functions` ← `duet/run-button`. All three
change `plugin/plugin.js` and `helper/server.js`, so separate branches from
`main` would conflict with each other. Merging `duet/run-button` brings all
three; merging `duet/samples` alone brings only the samples.

## Decisions and why

### duet/samples

- **The route is `/fcc/samples/`**, not `/samples/`: everything else the
  helper serves is draw.io's own files from `vendor/`, and a name under
  `/fcc/` cannot be one of them.
- **Only the names on the list are served.** `GET /fcc/samples/index.json`
  is `[{ name, title }]` for every regular file `samples/<name>.drawio` with
  a plain lower-case name that parses as draw.io. `GET
  /fcc/samples/<name>.drawio` answers a name of that list and nothing else,
  so the expected `.cpp`, `.stdin` and `.stdout` files, a link and a path
  with `..` are all 404. The list is read again for each request, as the
  plugin is: a new sample shows after a reload.
- **The title** is the text of the shape with the id `title`, which
  `tools/build-samples.js` writes into each sample, else the name of the
  first page, capitalized (`shapes.drawio` has no title shape: "Shapes").
- **No Origin check on these GETs.** They hand out files of a public
  repository and change nothing, like the draw.io files beside them;
  `Cross-Origin-Resource-Policy: same-origin` still keeps other pages from
  embedding the answers.
- **draw.io opens the sample.** The panel fetches the file and calls
  `ui.openLocalFile(data, '<name>.drawio', true)`, draw.io's own way to open
  a file from memory (`EditorUi.js` of 32.8.0, line 36061). It opens a new,
  temporary file: Save asks where to keep it, so a sample in `samples/` is
  never overwritten by accident. When the open file has unsaved changes,
  draw.io asks first (open in a new window, or this one), as for a dropped
  file. A draw.io without `openLocalFile` gets no list.
- **The list is asked for once**, when the panel first shows an empty page;
  without an answer (no helper, an error, not a list) it offers nothing and
  says what it said before.

### duet/functions

The design is `docs/FUNCTIONS.md`, committed before any code (a8bc4c5);
what changed while building is at its end. In short:

- **A page whose Start shape holds a signature is a function**; the page
  whose Start shape says Start is main; a predefined-process shape holds
  the call. Declarations first, then main, then the functions in page
  order.
- **A file without function pages is generated exactly as before**, the
  chosen page alone: every sample and every earlier test is unchanged
  (`npm run samples` rewrites the ten old samples byte for byte).
- **A shape is a page and an id.** Shape ids are unique within a page only,
  so lines and diagnostics carry `page` in a program, and `graphs` maps a
  page to its graph. The command line says `[page "add", shape "…"]`.
- **The panel reads every page**: the open one from the live model, the
  others from `page.root` as draw.io's `getPageXmlForDiff` encodes it, or
  from the stored `<diagram>` node. A click on a line or a message of
  another page opens that page (`ui.selectPage`) and selects the shape.
- **Call shapes are only checked when there are function pages**, so an
  older diagram that used the shape for plain code gets no new warning.

### duet/run-button

The whole design, with the test of each limit, is `docs/RUN.md`. In short:

- **Run on a click only.** `POST /run { code, input }` behind the same
  `Origin`/`Host` check as `/compile` and `/save`, the same two-layer check
  of the code, one program at a time. The panel sends it from the Run
  button and from nowhere else; a test changes the code, toggles
  everything and compiles, and sees no run.
- **bubblewrap, prlimit and a seccomp filter written by the helper**, no
  npm dependency: namespaces of its own (no network, no other process, a
  read-only `/usr` and nothing of the user), fork/clone/socket and the
  administrative calls refused, 5 s wall, 2 s CPU, 256 MiB, 64 KiB of
  output, 1 MiB files and `/tmp`, 32 open files.
- **No isolation, no run.** The helper tries the whole sandbox once
  (around `/usr/bin/true`) and answers 503 with the reason when it fails;
  nothing is compiled then.
- **Why bubblewrap**: it is what Flatpak runs on, so it is on most Linux
  desktops or one package away, it makes the namespaces without root, and
  it takes a seccomp filter as a file descriptor, which lets the helper
  write the filter in a few lines of JavaScript instead of a C helper or
  an npm package.

## Progress log

| Time (PKT) | What |
|---|---|
| Wed 23 Dec 04:50 | Read README, HANDOFF and REVIEW. Baseline on `main` (48fcd65): `npm test` 109 of 110 (one skipped: draw.io not downloaded), `npm run check` 10 of 10. `npm run setup` downloaded draw.io 32.8.0; with it, 110 of 110. |
| Wed 23 Dec 04:55 | `duet/samples`: the route in `helper/server.js`, the list in the empty panel, 6 tests (3 of the server, 3 of the panel). `npm test` 116 of 116, `npm run check` 10 of 10. Pushed. |
| Wed 23 Dec 04:58 | `duet/functions`, from `duet/samples`: `docs/FUNCTIONS.md`, committed first. |
| Wed 23 Dec 05:05 | `duet/functions`: signatures, return values and calls in `src/labels.js`; `generateProgram` in `src/generate.js`; several pages in `src/fcc.js`, the command line and the panel; `samples/functions.drawio` (main, factorial, stars). 19 new tests (15 in `test/functions.test.js`, 4 of the panel). `npm test` 135 of 135, `npm run check` 11 of 11. |

| Wed 23 Dec 05:13 | `duet/run-button`, from `duet/functions`: `helper/sandbox.js`, `POST /run`, the Run button with input and output boxes, `docs/RUN.md`. 24 new tests: 13 of the sandbox (every limit, in the real sandbox), 6 of the route, 5 of the panel. `npm test` 159 of 159 as root and as an ordinary user, `npm run check` 11 of 11. This session installed `bubblewrap` (0.9.0) to test it. |

## What was not checked

- **The look in a real browser.** This session has no browser that can open
  a page on the loopback address, so the new parts of the panel (the
  samples, the program of several pages, and the Run button with its
  boxes) were run
  against the stand-in browser of `test/plugin.test.js` only, and the calls
  into draw.io were checked against its source (`vendor/js/diagramly/`).
  Whoever checks it: `npm start`, open the address, and look at an empty
  page in light and dark mode; click a sample with and without unsaved
  changes in the open file. Open `samples/functions.drawio`: the panel must
  show `samples/functions.expected.cpp` (with "main" in its first line) on
  every page, and a click on a line of `factorial` must open that page.
- **A page that draw.io has not decoded yet** (no `page.root`) is read from
  its stored node; `FCC.generatePages` is tested with such a `<diagram>`
  text, compressed and not, but no panel test has a page without a root.

## Resume steps

```sh
git fetch origin
git checkout duet/samples        # or the latest duet/* branch
npm test && npm run check        # duet/samples: 116 tests, 10 samples
                                 # duet/functions: 135 tests, 11 samples
                                 # duet/run-button: 159 tests, 11 samples
```

The sandbox tests need Linux, g++, `bwrap` and `prlimit`; without them
they are skipped and say why. To check the Run button by hand: `npm
start`, open `samples/functions.drawio`, type `5` in the input box, Run:
`5! = 120` and five stars. Then a process box with `while (true) {}`:
"Stopped: it used 2 s of processor time".

All three fcc branches are done. Open: the look in a browser (above),
and the arm64 seccomp table, which was not run.
