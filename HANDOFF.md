# FCC handoff log

Implementer: GLM, branch `glm/mvp`. Newest entries last. Times are PKT
(`TZ=Asia/Karachi date`).

## What FCC is

FCC (Flow-Chart-to-C++) turns a draw.io flowchart into C++17:

- a draw.io plugin that reads the current page's XML, generates C++, shows it in
  a side panel and maps g++ diagnostics back to the shapes;
- a small local Node helper that compiles the code with g++ and returns errors
  and warnings to a collapsible panel below the code;
- a CLI and a sample suite that checks the generated code compiles and runs.

## Decisions and why

- **No dependencies, no build step.** `src/*.js` files are UMD-style: plain
  `require()` in Node, `window.FCC.*` in the browser. The helper serves the
  plugin bundle by concatenating them at request time.
- **`src/xml.js` is a hand-written XML reader.** Node 22 has no DOMParser and I
  did not want an npm dependency just for tests. The browser uses the native
  DOMParser; both expose the same few DOM properties.
- **Current draw.io builds cannot load third-party plugins.** Checked in the
  v32.8.0 source: `App.js` only loads a plugin that is same-origin with the app
  and built in, unless the host sets `ALLOW_CUSTOM_PLUGINS`; the desktop build
  skips external plugins and sets `connect-src 'self'`; app.diagrams.net's CSP
  excludes loopback from `script-src` and `connect-src`. So the helper serves
  the official static web app (`draw.war` from the GitHub release) itself, with
  the plugin at `/plugins/fcc.js` on the same origin. The plugin file still
  works on a self-hosted draw.io that allows custom plugins.
- **Autosave means "write the generated .cpp to disk"**, through the helper,
  whenever the code changes. Saving the diagram stays with draw.io (Ctrl+S):
  its Save action cannot be triggered silently for files opened from disk in
  most browsers. Say if you meant the other reading.
- **A variable that an input shape reads but no process box declares is declared
  by FCC**, at the top of `main`: as `int` (`= 0`), or as `std::string` when a
  decision or a statement compares it with text. Without this the generated code
  did not compile: the first compile-and-run of the samples showed it. A process
  box with `double price` chooses another type, and a note in the panel says
  when FCC added a declaration.
- **`print` and `input` are the language of the parallelograms only.** A
  rectangle is raw C++: `print "hi"` in a rectangle stays `print "hi";` and does
  not compile. The unit tests compare lines, so they could not catch that; the
  samples compile with g++ and run, and from now on `npm run check` is part of
  every generator change.

## Progress log

| Time (PKT) | What |
|---|---|
| Sat 12 Dec 21:30 | Researched the draw.io plugin API (`Draw.loadPlugin(ui)`) and the plugin loading rules; wrote the design for the generator (dominators, back-edges, region stops). |
| Sat 12 Dec 22:18 | Created the repo on `glm/mvp`. `src/xml.js` with 6 unit tests. |
| Sat 12 Dec 22:41 | Core generator (f0851fe): `labels.js`, `graph.js`, `structure.js`, `generate.js`; 36 unit tests. |
| Sat 12 Dec 23:59 | Nine samples in `samples/` with expected C++, input and output. `test/check-samples.js` (`npm run check`) compiles each with g++ and runs it: 9 of 9 pass. The samples exposed two defects that are fixed: variables read by input shapes were never declared, and the decision that closes a do-while loop was reported as unreachable. 43 unit tests. |

## Next steps

1. CLI `bin/fcc.js` (file to C++ on stdout, `--compile`, `--run`).
2. Helper `helper/server.js` and `helper/setup-drawio.js` (g++ compile API;
   serves the self-hosted draw.io with the plugin).
3. Plugin UI `plugin/plugin.js` (side panel, collapsible compiler panel,
   toggles), then a check in a real browser, then the README.

## Known limits

- A `for` loop that FCC writes from init / decision / step shapes declares the
  counter inside the loop, so it is not in scope after the loop. Put counters
  and totals that you use after the loop in their own process box before the
  init box (the `sum` sample does that).

## Open questions

- None blocking.

## 2026-12-13: release (Claude)

GLM's quota ran out after the CLI. Claude reviewed the branch (`REVIEW.md`),
fixed what the review found, added `samples/shapes.drawio`, checked the
output with the draw.io desktop app, and wrote the README. The helper and the
plugin (next steps 2 and 3) are still open.
