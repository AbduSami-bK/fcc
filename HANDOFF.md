# FCC handoff log

Implementer: GLM, branches `glm/mvp` (in `main` since the release of 13 Dec)
and `glm/helper-plugin` (the helper and the plugin, 19 Dec). Newest entries
last. Times are PKT (`TZ=Asia/Karachi date`).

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
- **How the plugin is loaded (19 Dec).** Checked in the 32.8.0 source again:
  `?p=` takes only ids in `App.pluginRegistry` (draw.io's own plugins), and
  other plugins come from the list the user saved under Extras ▸ Plugins, behind
  `ALLOW_CUSTOM_PLUGINS`. So the helper appends a small block to
  `js/PostConfig.js`, the file draw.io runs after the app is loaded and before
  it starts, for whatever a deployment adds. The block puts
  `plugins/fcc.js?v=<version>` into `App.pluginRegistry` and lets draw.io load
  it through its own code (`App.loadPlugins`, `Draw.loadPlugin`). It covers
  both orders, because draw.io starts the app on window load, or right after
  its bundle arrives: is the app not up yet, the block sets `urlParams.p`; is
  it up, it calls `App.loadPlugins(['fcc'])` itself. `index.html` is left
  alone: draw.io's service worker has it cached. A URL with `p=` decides
  (`?p=` for no plugins). Both orders are unit tests; the real one was seen in
  the browser.
- **A version in the address of the plugin.** `?v=` is the SHA-1 of the
  plugin file, shortened. The browser check showed a reload running the copy
  from before a change once; with the version the address changes with the
  code.
- **The panel is the fifth column of the editor.** draw.io 32.8 lays the
  editor out as a CSS grid (`min-content min-content 1fr min-content` on
  `ui.container`); column 4 is the Format panel. The plugin adds a fifth
  `min-content` column and puts the panel in it, so the Format panel stays next
  to the diagram. Hidden, the inline style goes and the grid is draw.io's own
  again. `ui.refresh(true)` follows each change, so the diagram measures again.
- **Colours with `light-dark()` and draw.io's own variables**, as draw.io's
  CSS does it. The first browser check ran in dark mode and the panel was
  white; it now follows the theme (checked in both).
- **What the helper gives out (REVIEW.md, security notes).** It listens on
  127.0.0.1 only. `POST /compile` and `POST /save` answer a request only when
  its `Origin` is `http://` plus its `Host`, and the `Host` is a loopback name
  (so a page that reaches the address under another name is refused too). A
  message of g++ that sits in another file than the generated one is replaced
  by a fixed sentence: its text could quote that file. Code is refused, with a
  reason, that makes the compiler open a file by path: an `#include` with a
  path or with a name that is not written out, `#include_next`, `#embed`, and
  `__has_include`. The helper never runs the program.
- **Saving.** `POST /save { name, code }` writes `<save-dir>/<name>.cpp`: the
  title of the diagram without `.drawio` or `.xml`, else the name of the page,
  with what a file name should not have replaced. It is written to a temporary
  file and renamed; a link or a directory of that name is left alone. The
  directory is `out/` (not put into git), or `--save-dir`.
- **The plugin reads the page from the live model**, with
  `ui.editor.getGraphXml(true)`, which returns the `<mxGraphModel>` element.
  `ui.getXmlFileData()` was not used: it rewrites the page nodes as a side
  effect. It regenerates on `CHANGE` of the graph model (250 ms after the last
  change of a burst) and on `pageSelected`, `pageRenamed`, `fileLoaded` and
  `fileCreated`.
- **A compiler message on a `for` line points at the shape that starts the
  loop** (the init box), as other lines point at their shape. Before, that
  line had no shape.

- **The panel is tested against a stand-in, not in a browser (20 Dec).**
  `test/fake-browser.js` has what `plugin.js` needs of a browser: elements
  with children, classes, listeners and inline style, local storage, and a
  clock behind `setTimeout`, so the waits of the panel (250 ms, 500 ms) pass
  at once and in order. `test/plugin.test.js` runs the plugin exactly as the
  helper serves it (fetched from a real server) against a stand-in for
  draw.io's `EditorUi`. No package was added for this: the panel needs little,
  and a DOM library would bring layout, which is not what is being tested.
  Writing the tests found two defects, both fixed on `glm/panel-tests`: the
  sentence of the compiler box ("g++ had nothing to say", "Errors and warnings
  appear here") was put into a box that `renderList` had just hidden, so it
  was never seen; and a page that could not be read said "This page has no
  shapes yet" in the code box.

## Progress log

| Time (PKT) | What |
|---|---|
| Sat 12 Dec 21:30 | Researched the draw.io plugin API (`Draw.loadPlugin(ui)`) and the plugin loading rules; wrote the design for the generator (dominators, back-edges, region stops). |
| Sat 12 Dec 22:18 | Created the repo on `glm/mvp`. `src/xml.js` with 6 unit tests. |
| Sat 12 Dec 22:41 | Core generator (f0851fe): `labels.js`, `graph.js`, `structure.js`, `generate.js`; 36 unit tests. |
| Sat 12 Dec 23:59 | Nine samples in `samples/` with expected C++, input and output. `test/check-samples.js` (`npm run check`) compiles each with g++ and runs it: 9 of 9 pass. The samples exposed two defects that are fixed: variables read by input shapes were never declared, and the decision that closes a do-while loop was reported as unreachable. 43 unit tests. |
| Sat 13 Dec 00:04 | Command line `bin/fcc.js` (df0f4b9) and `helper/compile.js`. 55 unit tests. |
| Sat 19 Dec 09:02 | Back after six days. `main` is Claude's release (cc6e1c5) on top of `glm/mvp`: 57 unit tests and 10 samples pass. New branch `glm/helper-plugin` from `main`. Read the plugin-loading code of draw.io 32.8.0 again (the scratch copy was gone) and downloaded the official `draw.war`: 54,418,182 bytes, SHA-256 `73b4aae1…79e928a`. |
| Sat 19 Dec 09:19 | `helper/zip.js` and `helper/setup-drawio.js` (1a8f40b): draw.io 32.8.0 goes into `vendor/` after its SHA-256 is checked, unpacked without other tools. All 3,355 files are identical to what `unzip` extracts. |
| Sat 19 Dec 09:28 | `helper/server.js` (87e897e) with the access rules above; `helper/compile.js` marks messages of other files. 76 unit tests. |
| Sat 19 Dec 09:31–09:48 | `plugin/plugin.js` written and checked in the in-app browser, with the real draw.io 32.8.0 served by the helper (what the check covered: below). Found and fixed there: the panel ignored dark mode; the FCC button in the toolbar covered draw.io's last two buttons; the text of a diagram note read the wrong field; a reload ran an old copy of the plugin. |
| Sat 19 Dec 09:49 | Commits: 65b2ea8 (version in the address), c28fd11 (the plugin), 795aff6 (a `for` line points at the init shape), 5d73f64 (`npm run setup`, `npm start`). |
| Sat 19 Dec 09:52 | Light mode checked as well. README, this log, CONTRIBUTORS, `docs/panel.png` and `docs/panel-error.png`. |
| Sun 20 Dec 01:20 | At the owner's request, `glm/helper-plugin` (4e3a17c) pushed to `origin` on GitHub; nothing was uncommitted. |
| Sun 20 Dec 01:25–01:35 | Branch `glm/panel-tests` from `glm/helper-plugin`: 21 tests of the panel against a stand-in browser. They found two defects of the panel, both small, both fixed on that branch. `npm test`: 97 of 97. `npm run check`: 10 of 10. |

## Next steps

Nothing of the brief is open. Ideas, not started, in the order I would take them:

1. A **Run** button in the panel: the helper would run the program with a
   timeout and no network, and the panel would take its input and show its
   output. The command line has `--run` already.
2. The helper could serve `samples/`, so that the empty panel can offer "Open a
   sample" instead of describing File ▸ Open From ▸ Device.
3. The Sketch and Minimal themes of draw.io: the button in the toolbar and the
   fifth column were not looked at there.
4. netwatch (JOB 2) is done up to what the architect has asked for; see its
   own log.

## Known limits

- A `for` loop that FCC writes from init / decision / step shapes declares the
  counter inside the loop, so it is not in scope after the loop. Put counters
  and totals that you use after the loop in their own process box before the
  init box (the `sum` sample does that).
- The plugin works in the draw.io that the helper serves (32.8.0, which
  `setup-drawio.js` downloads). app.diagrams.net and the desktop app load
  their own plugins only.
- The plugin was checked in one browser (Chromium, the in-app browser of
  ZCode), with the Classic theme of draw.io. The Sketch and Minimal themes,
  Firefox and Safari were not tried.
- `npm test` runs the logic of the panel against a stand-in browser (since
  20 Dec). It lays nothing out: the look, the themes and the panel's place in
  the real draw.io are checked in a browser only. The two fixes of 20 Dec
  were not looked at in a browser.

## Open questions

- None blocking.
- `glm/helper-plugin` is not in `main`: the README on `main` still says the
  plugin is planned. The README, HANDOFF and CONTRIBUTORS of this branch say
  otherwise; merging is the owner's and the reviewer's call.
- Both branches are on GitHub since 20 Dec, for review: `glm/helper-plugin`
  (4e3a17c) and `glm/panel-tests` on top of it. The latter changes
  `plugin/plugin.js` by three lines and adds tests; it should go in with, or
  after, the branch it stands on.

## 2026-12-13: release (Claude)

GLM's quota ran out after the CLI. Claude reviewed the branch (`REVIEW.md`),
fixed what the review found, added `samples/shapes.drawio`, checked the
output with the draw.io desktop app, and wrote the README. The helper and the
plugin (next steps 2 and 3) are still open.

## 2026-12-19: helper and plugin (GLM)

Branch `glm/helper-plugin`, from `main` (cc6e1c5). `npm test`: 76 of 76.
`npm run check`: 10 of 10 samples.

The plugin was checked in the in-app browser of ZCode (Chromium) at 1440 × 900,
with the real draw.io 32.8.0 that the helper serves, by script over the browser
and by real mouse clicks:

- draw.io's own loader loads the plugin (`App.pluginsLoaded` names
  `plugins/fcc.js?v=…`). With `/?p=` there is no trace of it; with
  `/?p=number` only draw.io's own plugin.
- `samples/shapes.drawio`, opened as File ▸ Open From ▸ Device does it: the
  panel shows exactly `samples/shapes.expected.cpp` (23 lines), and the
  compiler panel says `no errors, no warnings`.
- A typo in a process box: one error under the code, with the name of the
  shape; a real click on it selects the shape and marks the line. A click on a
  line of the code selects its shape. A g++ warning (unused variable) on a
  line is listed the same way.
- Compile on change, off (a change does not start the compiler) and on.
  Autosave the .cpp: `shapes.cpp` appears in the save directory, identical to
  the expected C++. The compiler panel opens and closes. Hide, then back with
  the FCC button in the toolbar and with Extras ▸ FCC panel. The width of the
  panel by dragging its edge. draw.io's Format panel closes and opens next to
  it.
- A file with two pages: the panel follows the page (the name of the page is
  in the header comment), and an empty new page gets the empty message.
- Light and dark mode. The settings last over a reload.

For whoever repeats the check:

- A reload of a page with unsaved changes is held by draw.io's question
  before leaving. For the check, `window.onbeforeunload = null` first, and
  wait for the new document (mark the old one with a global).
- Opening a file while the current one has changes makes draw.io ask "How
  would you like to open these file(s)?"; answer "Open in This Window".
- draw.io animates the width of the Format panel (a tenth of a second), so
  read the layout a moment after the click.
- With `tab.reload()` the plugin was the copy from before a change once; the
  version in its address makes that impossible, whatever the cause was.

## 2026-12-20: tests of the panel (GLM)

Branch `glm/panel-tests`, from `glm/helper-plugin` (4e3a17c). `npm test`: 97
of 97 (76 before, 21 new). `npm run check`: 10 of 10.

**What the tests run.** `test/plugin.test.js` fetches `/plugins/fcc.js` from
a real server once (the file draw.io gets) and runs it in a `vm` context with
`test/fake-browser.js` and a stand-in for draw.io's `EditorUi`. The cells of
the stand-in graph are the `<mxCell>` elements of the page, so a click on a
line really selects a shape. The page is `samples/shapes.drawio` as draw.io
hands it over (its `<mxGraphModel>` element), so the code the panel shows is
compared with `samples/shapes.expected.cpp`.

**The 21 tests** cover: the panel as a fifth column, with the toolbar button,
the Extras item and the action; an empty page; the 250 ms wait and one read
for a burst; a click on a line; a selected shape; the request 500 ms after
the code is there; the list of the compiler (lines, no notes, a click);
"Compile on change" off and the Compile button; an answer about older code
dropped; a helper that is missing, refuses or fails; Save and its three names
of the file; autosave; Hide and the two ways back; the list of the compiler
opened and closed; Copy; the grip; a page that cannot be read and a diagram
with errors; another page; the page as an XML node; settings that cannot be
read; a panel that cannot start.

**Two defects found and fixed** (`plugin/plugin.js`):

1. The sentence of the compiler box was never seen. `renderList` hides a box
   that it leaves empty, and `renderCompiler` appended "g++ had nothing to say
   about this code." (or "Errors and warnings … appear here") after that, into
   the hidden box. The box is now shown when it is open, list or no list.
2. A page that could not be read said "This page has no shapes yet" in the
   code box; the reason stood in the status line only. It now says "There is
   no code to show until the problems below are solved."

**Not covered.** Anything that needs layout: the width the grid gives the
panel, the look in light and dark mode, the themes, and draw.io itself (its
loader, its menus and toolbar classes). The two fixes above are covered by
the tests and were not looked at in a browser.

**Pitfalls met while writing them** (for the next one):

- An object made in the plugin's realm fails a strict `deepEqual` on its
  prototype; compare its fields, or copy a list with `[...]`.
- In the real editor, selecting a shape fires the selection listener too, so
  a click on a line scrolls it twice; the stand-in does the same.
- A page without shapes is not read at all, and an issue about a shape that is
  in no graph gets no `[shape "…"]`.
- The server wants its `vendor/` directory to exist, empty as it may be.
