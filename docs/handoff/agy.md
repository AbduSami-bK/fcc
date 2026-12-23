# AGY Handoff Log (FCC)

Branch: `agy/themes` (base: `main` @ `48fcd65`)

## Task A: Theme & Browser Layout Verification

Checked draw.io 32.8.0 served by `helper/server.js` across **Classic**, **Sketch**, and **Minimal** themes, **light** and **dark** modes, in headless **Google Chrome (158)** and **Mozilla Firefox (162)** at 1440×900 with `samples/shapes.drawio`.

### Defects Found and Fixed (`plugin/plugin.js`)

1. **Compiler message box clipped in all themes (Classic, Sketch, Minimal):**
   - `.fccMessages` had `max-height: 32%` inside `.fccCompiler` (`flex: none`), resolving 32% against `.fccCompiler` rather than `.fccPanel` and clipping single-line messages (e.g. `g++ had nothing to say about this code.`) horizontally.
   - Moved `max-height: 36%` onto `.fccCompiler` (direct child of `.fccPanel`) and gave `.fccMessages` `flex: 1 1 auto; min-height: 0; overflow: auto`.

2. **Floating `Format` window, Sketch footer bar, and Sketch status pill overlapped `.fccPanel`:**
   - In **Sketch** and **Minimal**, `Format` is a floating `.mxWindow` anchored near the right viewport edge, overlapping `.fccPanel`'s header buttons and code.
   - In **Sketch**, `.geFooterToolbar` (`Page-1 100%`) and the floating `.geStatus` container (`right: 12px`) also overlapped the bottom and top of `.fccPanel`.
   - Added `--fcc-width` CSS rules for `.geSketch > .geFooterToolbar` and `.geSketch > .geToolbarContainer:has(.geStatus)`, and a bounded `placeFloating()` helper that shifts `ui.formatWindow.window.div` clear of `.fccPanel` on show, panel resize, and window resize (restoring on hide).

3. **Missing `FCC` toggle button and menu entry in Sketch and Minimal:**
   - Sketch hides `ui.toolbarContainer` and Minimal does not attach it to the DOM; neither includes the Classic `Extras` menu.
   - Placed `.fccToolbarButton` in `.geSketchMainMenu` (Sketch) or `.geMenubarContainer` before `.geStatus`/`.geButtonContainer` (Minimal) when `ui.toolbarContainer` is absent or hidden, and added `'fcc'` to `ui.menus.get('diagram')` under `.geSimple`.

### Tests & Verification

- `npm run setup`: unpacked draw.io 32.8.0 (SHA-256 verified, 3296 files) into `vendor/`.
- `npm test`: 111/111 pass (including new unit test for Sketch/Minimal button placement, `diagram` menu, `--fcc-width`, `Format` window clearance + empty-`left` restore, and `.fccMessages` CSS).
- `npm run check`: 10/10 samples pass.
- Browser verification: screenshots saved in `docs/screenshots/` (`chrome_{classic,sketch,minimal}_{light,dark}.png` and `firefox_{classic,sketch,minimal}_{light,dark}.png`), plus interactive Chrome check (Hide/reopen via `FCC` button, grip drag resize, Format/footer clearance, and Diagram menu entry).
- Second review (`opencode/big-pickle`): found major issue where `fw.dataset.fccSavedLeft` restore used truthiness instead of `'fccSavedLeft' in fw.dataset` when `fw.style.left` was originally `''`. Fixed in `plugin/plugin.js` and covered in `test/plugin.test.js`.

### Final review (Claude, 2026-12-23)

- The `SHOW` listener was attached only to a Format window that existed when the
  plugin started, while draw.io may create it on first use. `placeFloating` now
  attaches it when it first sees the window. Covered in `test/plugin.test.js`
  with the fake browser; the screenshots are from before this change.
- Looked through all 12 screenshots: no overlap and no clipped controls.
- Merging with `duet/samples`, `duet/functions` or `duet/run-button`:
  `plugin/plugin.js` merges cleanly, `test/plugin.test.js` conflicts (both sides
  add tests at the end of the file).
