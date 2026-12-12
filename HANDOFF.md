# FCC handoff log

Implementer: GLM, branch `glm/mvp`. Newest entries last. Times are PKT
(`TZ=Asia/Karachi date`). Netwatch work is logged on Bludger in
`/home/abs-projects/netwatch-glm/docs/HANDOFF.md`.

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

## Progress log

| Time (PKT) | What |
|---|---|
| Sat 12 Dec 21:30 | Researched the draw.io plugin API (`Draw.loadPlugin(ui)`) and the plugin loading rules; wrote the design for the generator (dominators, back-edges, region stops). |
| Sat 12 Dec 22:18 | Created the repo on `glm/mvp`. `src/xml.js` with 6 unit tests. |

## Next steps

1. `labels.js` (label text to C++ statements), `graph.js` (shapes to a flow
   graph), `structure.js` (if/else, while, do-while, for, break/continue),
   `generate.js`.
2. Samples with hand-written expected C++ and stdout, plus the compile/run
   check script.
3. CLI, helper (compile API, self-hosted draw.io), plugin UI.

## Open questions

- None blocking. TEST_NIC for netwatch: `docs/BLUDGER.md` on Bludger records
  `enp65s0f0np0` (0000:41:00.0); the implementer never binds it.
