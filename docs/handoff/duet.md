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

## Progress log

| Time (PKT) | What |
|---|---|
| Wed 23 Dec 04:50 | Read README, HANDOFF and REVIEW. Baseline on `main` (48fcd65): `npm test` 109 of 110 (one skipped: draw.io not downloaded), `npm run check` 10 of 10. `npm run setup` downloaded draw.io 32.8.0; with it, 110 of 110. |
| Wed 23 Dec 04:55 | `duet/samples`: the route in `helper/server.js`, the list in the empty panel, 6 tests (3 of the server, 3 of the panel). `npm test` 116 of 116, `npm run check` 10 of 10. |

## What was not checked

- **The look in a real browser.** This session has no browser that can open
  a page on the loopback address, so the new parts of the panel were run
  against the stand-in browser of `test/plugin.test.js` only, and the calls
  into draw.io were checked against its source (`vendor/js/diagramly/`).
  Whoever checks it: `npm start`, open the address, and look at an empty
  page in light and dark mode; click a sample with and without unsaved
  changes in the open file.

## Resume steps

```sh
git fetch origin
git checkout duet/samples        # or the latest duet/* branch
npm test && npm run check        # 116 tests, 10 samples on duet/samples
```

Next on the list: `duet/functions` (design first, in `docs/FUNCTIONS.md`),
then `duet/run-button`.
