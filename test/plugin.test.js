'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { createServer } = require('../helper/server');
const { BrowserDocument, clock, storage } = require('./fake-browser');

const ROOT = path.join(__dirname, '..');
const STORAGE = 'fcc.settings';
const GRID = 'min-content min-content 1fr min-content min-content';
const NOT_RUNNING = 'The FCC helper is not running here. Start it with "npm start" and open the address it prints.';
const PROBLEMS = 'There is no code to show until the problems below are solved.';

// The plugin exactly as the helper serves it, fetched once from a real server.
let bundle = '';
let server = null;
let root = '';

test.before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-panel-test-'));
  const vendorDir = path.join(root, 'vendor'); // empty: only /plugins/fcc.js is asked for
  fs.mkdirSync(vendorDir);
  server = createServer({ vendorDir, saveDir: path.join(root, 'out') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  bundle = await (await fetch(`http://127.0.0.1:${server.address().port}/plugins/fcc.js`)).text();
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

function sample(name) {
  return fs.readFileSync(path.join(ROOT, 'samples', name), 'utf8');
}

// A sample page as draw.io hands it to the plugin: its <mxGraphModel> element.
function pageOf(name) {
  const text = sample(name);
  return text.slice(text.indexOf('<mxGraphModel'), text.indexOf('</mxGraphModel>') + '</mxGraphModel>'.length);
}
const SHAPES = pageOf('shapes.drawio');
const OTHER = SHAPES.replace('That is big', 'That is huge'); // the same diagram, other code
const OFF = { compile: false }; // no request to the helper unless a test asks for one

const settle = () => new Promise((resolve) => setImmediate(resolve));

// What plugin.js uses of draw.io's EditorUi and of its graph. The cells of the
// graph are the <mxCell> elements of the page, so that a shape can be selected.
function editor(doc, model, options) {
  const cells = {};
  const listeners = Object.create(null);
  const selection = { cells: [], listeners: [] };
  // The cells of the graph follow the page: they are the <mxCell> elements of its model.
  function readCells(text) {
    const parentIds = new Map();
    for (const key of Object.keys(cells)) delete cells[key];
    for (const match of text.matchAll(/<mxCell\s([^>]*?)\/?>/g)) {
      const attribute = (name) => (new RegExp(`\\b${name}="([^"]*)"`).exec(match[1]) || [])[1];
      cells[attribute('id')] = { id: attribute('id'), vertex: attribute('vertex') === '1', parent: null };
      parentIds.set(attribute('id'), attribute('parent'));
    }
    for (const [id, cell] of Object.entries(cells)) cell.parent = cells[parentIds.get(id)] || null;
  }
  readCells(model);
  const ui = {
    container: doc.createElement('div'),
    toolbarContainer: options.toolbar === false ? undefined : doc.createElement('div'),
    currentPage: { getName: () => (options.pageName === undefined ? 'shapes' : options.pageName), getId: () => 'only' },
    file: options.file ? { getTitle: () => options.file } : null,
    reads: 0,
    refreshed: 0,
    scrolledTo: [],
    menus: options.menus === false ? undefined : {
      extras: { funct(menu) { menu.push('language'); } },
      addMenuItems(menu, items) { menu.push(...items); }
    },
    actions: {},
    addListener(name, listener) {
      (listeners[name] || (listeners[name] = [])).push(listener);
    },
    emit(name) {
      for (const listener of listeners[name] || []) listener();
    },
    refresh() {
      ui.refreshed++;
      if (options.failRefresh) throw new Error('no window to refresh');
    }
  };
  if (ui.menus) ui.menus.get = (name) => ui.menus[name];
  // options.pages: [{ id, name, model }], the pages of a file; the first is open. A page
  // that is not open keeps its model in its root, as draw.io keeps the cells of a page.
  if (options.pages) {
    ui.pages = options.pages.map((entry) => ({ getId: () => entry.id, getName: () => entry.name, root: { xml: entry.model } }));
    ui.currentPage = ui.pages[0];
    model = options.pages[0].model;
    readCells(model); // the cells of the open page, not those of options.model
    ui.selectPage = (target) => {
      ui.currentPage.root = { xml: ui.model };
      ui.currentPage = target;
      ui.model = target.root.xml;
      ui.emit('pageSelected');
    };
  }
  // draw.io's way to open a file from memory; "noOpen": a draw.io without it.
  ui.opened = [];
  if (!options.noOpen) ui.openLocalFile = (data, name, temp) => { ui.opened.push({ data, name, temp }); };
  ui.getCurrentFile = () => ui.file;
  Object.defineProperty(ui, 'model', { get: () => model, set: (text) => { model = text; readCells(text); } });
  ui.actions.addAction = function (name, funct) {
    const action = { name, funct, toggle: false, isSelected: null };
    action.setToggleAction = (value) => { action.toggle = value; };
    action.setSelectedCallback = (fn) => { action.isSelected = fn; };
    this[name] = action;
    return action;
  };
  const select = (...chosen) => {
    selection.cells = chosen;
    for (const listener of selection.listeners) listener();
  };
  ui.editor = {
    graph: {
      model: { cells, get root() { return cells['0']; }, getCell: (id) => cells[id] || null,
        addListener(type, listener) { (listeners.model || (listeners.model = [])).push(listener); } },
      selectionModel: { addListener(type, listener) { selection.listeners.push(listener); } },
      getSelectionCells: () => selection.cells,
      setSelectionCell: (cell) => select(cell),
      scrollCellToVisible: (cell) => { ui.scrolledTo.push(cell.id); }
    },
    getGraphXml() {
      ui.reads++;
      if (options.failRead) throw new Error('the page is locked');
      return options.asNode ? { xml: ui.model } : ui.model;
    }
  };
  if (ui.toolbarContainer) {
    const last = doc.createElement('div');
    last.className = 'geToolbarEnd';
    // "bare": a toolbar without its last group, which is where the button goes otherwise.
    ui.toolbarContainer.append(doc.createElement('a'), doc.createElement('a'), ...(options.toolbar === 'bare' ? [] : [last]));
  }
  doc.body.append(...[ui.toolbarContainer, ui.container].filter(Boolean)); // as on the page, where the document can find them
  return Object.assign(ui, { select });
}

// A helper without samples (the list is empty), unless a test gives options.get.
const noSamples = (route) => (route === 'fcc/samples/index.json' ? { status: 200, body: [] } : { status: 404, body: '' });

const success = (route) => ({ status: 200, body: route === 'save' ? { path: 'out/shapes.cpp' } : { messages: [] } });

// The panel running in a fresh "browser": the served plugin, a document, local
// storage, the page `model`, and a helper that answers each request through
// `options.ask(route, body)` with { status, body }.
async function panel(t, options = {}) {
  const doc = new BrowserDocument();
  const time = clock();
  const h = { document: doc, asked: [], fetched: [], copied: [], logs: [] };
  const saved = options.settings === undefined ? '{}' : typeof options.settings === 'string' ? options.settings : JSON.stringify(options.settings);
  const store = storage({ [STORAGE]: saved });
  const ui = editor(doc, options.model || SHAPES, options);
  const sandbox = {
    console: { log: (...args) => h.logs.push(args.map(String).join(' ')) },
    document: doc,
    innerWidth: 1440,
    localStorage: store,
    navigator: options.clipboard === false ? {} : {
      clipboard: { writeText(text) { h.copied.push(text); return options.clipboard === 'denied' ? Promise.reject(new Error('The document is not focused.')) : Promise.resolve(); } }
    },
    setTimeout: time.setTimeout,
    clearTimeout: time.clearTimeout,
    requestAnimationFrame: time.requestAnimationFrame,
    mxEvent: { CHANGE: 'change' },
    mxResources: { parse() {} },
    mxUtils: { getXml: (node) => node.xml, createXmlDocument: () => ({}) },
    // What the panel uses to read a page that is not open (draw.io's getPageXmlForDiff).
    mxCodec: function () { this.encode = (graphModel) => ({ xml: graphModel.root.xml }); },
    mxGraphModel: function (root) { this.root = root; },
    Draw: { loadPlugin(callback) { h.plugin = callback; } },
    fetch(route, init) {
      if (!init || !init.method || init.method === 'GET') {
        // A GET: the list of samples, or a sample. options.get(route) -> { status, body }.
        h.fetched.push(route);
        return Promise.resolve().then(() => (options.get || noSamples)(route)).then((answer) => ({
          ok: answer.status < 400, status: answer.status, json: async () => answer.body, text: async () => answer.body }));
      }
      const body = JSON.parse(init.body);
      h.asked.push({ route, method: init.method, body });
      return Promise.resolve().then(() => (options.ask || success)(route, body)).then((answer) => ({
        ok: answer.status < 400, status: answer.status, json: async () => answer.body }));
    }
  };
  sandbox.window = sandbox;
  h.context = vm.createContext(sandbox);
  vm.runInContext(bundle, h.context, { filename: 'fcc.js' });
  const one = (selector) => {
    const node = doc.querySelector(selector);
    assert.ok(node, selector + ' is in the page');
    return node;
  };
  Object.assign(h, { ui, time,
    generate: () => h.context.FCC.generate(ui.model, { name: ui.currentPage.getName() }),
    settings: () => store.dump(STORAGE),
    advance: async (ms) => { time.advance(ms); await settle(); },
    setCode: async (model) => { ui.model = model; ui.emit('model'); },
    setToggle: async (label, on) => { const input = h.toggle(label); input.checked = on; input.dispatch('change'); await settle(); },
    toggle: (label) => one('.fccToggles').children.find((row) => row.textContent === label).children[0],
    button: (text) => one('.fccHeader').children.find((node) => node.textContent === text),
    pageLabel: () => one('.fccPage').textContent,
    lines: () => one('.fccCode').children.map((row) => (row.textContent === ' ' ? '' : row.textContent)),
    marked: () => one('.fccCode').children.filter((row) => row.classList.contains('fccMark')).map((row) => Number(row.dataset.line)),
    status: () => one('.fccStatus'),
    summary: () => one('.fccCompilerHead').children[1].textContent,
    arrow: () => one('.fccCompilerHead').children[0].textContent,
    list: (selector) => one(selector).children.map((row) => row.textContent)
  });
  h.plugin(ui); // what draw.io does with the callback it was given
  if (!options.expectLog) assert.deepEqual(h.logs, [], 'the plugin wrote to the console when it started');
  h.panel = one('.fccPanel');
  return h;
}

test('the panel is a fifth column of the editor with the code of the page, reached from three places', async (t) => {
  const h = await panel(t);
  assert.equal(h.ui.container.style.gridTemplateColumns, GRID);
  assert.deepEqual(h.ui.container.children, [h.panel]);
  assert.equal(h.panel.style.width, '460px');
  assert.ok(h.document.getElementById('fccStyle').textContent.startsWith('.fccPanel{'));
  assert.equal(h.pageLabel(), 'shapes');
  assert.equal(h.lines().join('\n'), sample('shapes.expected.cpp').trimEnd());
  // The one note of the sample ("n" is read before a process box declares it) stands below the code.
  assert.equal(h.status().textContent, '23 lines of C++, with 1 note about the diagram below the code.');
  assert.equal(h.status().classList.contains('fccBad'), false);
  assert.equal(h.document.querySelector('.fccIssues').style.display, '');
  assert.match(h.list('.fccIssues')[0], /^note"n" is read but no process box declares it.*\[shape "input n"\]$/);
  // The label carries the class the style sheet colours it by.
  assert.equal(h.document.querySelector('.fccIssues').querySelector('.fccSeverity').className, 'fccSeverity fcc-note');
  const style = h.document.getElementById('fccStyle').textContent;
  for (const severity of ['error', 'warning', 'note']) assert.ok(style.includes(`.fcc-${severity}{`), `the style of ${severity}`);
  // In the toolbar, in front of its last group; in the Extras menu; as an action.
  const toolbar = h.ui.toolbarContainer.children;
  assert.deepEqual(toolbar.slice(-2).map((node) => node.className), ['fccToolbarButton', 'geToolbarEnd']);
  assert.equal(toolbar[toolbar.length - 2].textContent, 'FCC');
  const menu = [];
  h.ui.menus.extras.funct(menu);
  assert.deepEqual(menu, ['language', '-', 'fcc']);
  assert.equal(h.ui.actions.fcc.toggle, true);
  assert.equal(h.ui.actions.fcc.isSelected(), true);
});

test('a page without shapes says so, and the first shape brings the code', async (t) => {
  const empty = '<mxGraphModel><root><mxCell id="0" /><mxCell id="1" parent="0" /></root></mxGraphModel>';
  const h = await panel(t, { model: empty, settings: OFF });
  const code = () => h.document.querySelector('.fccCode').textContent;
  assert.match(code(), /This page has no shapes yet/);
  assert.equal(h.status().textContent, 'No shapes on this page.');
  assert.equal(h.summary(), 'Compiler: nothing to compile');
  assert.deepEqual(h.list('.fccMessages'), ['Errors and warnings of the compiler appear here, under the code.']);
  assert.equal(h.document.querySelector('.fccMessages').style.display, '', 'and that sentence is visible');
  await h.advance(1000);
  assert.deepEqual(h.asked, []);
  await h.setCode(SHAPES);
  await h.advance(250);
  assert.equal(h.lines().length, 23);
  assert.equal(h.ui.reads, 1, 'a page without shapes is not read at all');
});

test('a burst of changes is read once, 250 ms after the first', async (t) => {
  const h = await panel(t, { settings: OFF });
  assert.equal(h.ui.reads, 1, 'once when the panel starts');
  for (let i = 0; i < 5; i++) h.ui.emit('model');
  await h.advance(249);
  assert.equal(h.ui.reads, 1);
  await h.advance(1);
  assert.equal(h.ui.reads, 2);
  assert.equal(h.time.pending, 0);
});

test('a click on a line of the code selects its shape and marks the line', async (t) => {
  const h = await panel(t, { settings: OFF });
  const line = h.generate().lines.findIndex((entry) => entry.node === 'add') + 1; // "sum += i;"
  const row = h.document.querySelector('.fccCode').children[line - 1];
  assert.equal(row.className, 'fccLine fccFromShape');
  assert.match(row.title, /Click to select it/);
  assert.equal(row.dataset.line, String(line));
  row.click();
  assert.deepEqual(h.ui.scrolledTo, ['add']);
  assert.equal(h.ui.editor.graph.getSelectionCells()[0].id, 'add');
  assert.deepEqual(h.marked(), [line]);
  assert.ok(row.scrolled >= 1);
  assert.equal(row.lastScrollOptions.block, 'center', 'the click centres the line; selecting the shape had scrolled it too');
  // A line that does not come from a shape does nothing.
  const plain = h.document.querySelector('.fccCode').children[0];
  assert.equal(plain.className, 'fccLine');
  plain.click();
  assert.deepEqual(h.marked(), [line]);
  assert.deepEqual(h.ui.scrolledTo, ['add']);
});

test('a shape that is selected in the diagram marks its first line; none or two selected leave the mark', async (t) => {
  const h = await panel(t, { settings: OFF });
  const first = h.generate().lines.findIndex((entry) => entry.node === 'init') + 1;
  const cells = h.ui.editor.graph.model.cells;
  h.ui.select(cells.init);
  assert.deepEqual(h.marked(), [first]);
  assert.equal(h.document.querySelector('.fccCode').children[first - 1].scrolled, 1);
  h.ui.select();
  h.ui.select(cells.init, cells.add);
  assert.deepEqual(h.marked(), [first]);
  // A shape that is not in the code (an edge) leaves it as well.
  h.ui.select(cells.e0);
  assert.deepEqual(h.marked(), [first]);
});

test('the helper is asked to compile 500 ms after the code is there, with the code', async (t) => {
  const pending = [];
  let messages = null;
  const h = await panel(t, { ask: () => new Promise((resolve) => pending.push(() => resolve({ status: 200, body: { messages } }))) });
  await h.advance(499);
  assert.deepEqual(h.asked, []);
  assert.equal(h.summary(), 'Compiler');
  await h.advance(1);
  assert.deepEqual(h.asked.map((asked) => [asked.route, asked.method]), [['compile', 'POST']]);
  assert.equal(h.asked[0].body.code, h.generate().code);
  assert.equal(h.summary(), 'Compiling…');
  messages = [];
  pending[0]();
  await settle();
  assert.equal(h.summary(), 'Compiler: no errors, no warnings');
  assert.deepEqual(h.list('.fccMessages'), ['g++ had nothing to say about this code.']);
});

test('a build that failed and said nothing the panel could read is one error, not "nothing to say"', async (t) => {
  // What the panel got for a failing assembler before the helper passed on the last lines (Codex, 20 Dec).
  const h = await panel(t, { ask: () => ({ status: 200, body: { ok: false, status: 1, messages: [] } }) });
  await h.advance(500);
  assert.equal(h.summary(), 'Compiler: failed');
  assert.deepEqual(h.list('.fccMessages'), ['errorThe build failed without a message the panel could read.']);
});

test('what the compiler said is listed by line, without the notes; a click marks the line and selects its shape', async (t) => {
  const h = await panel(t, { ask: () => ({ status: 200, body: { messages: [
    { severity: 'error', line: 5, column: 9, text: 'x was not declared' },
    { severity: 'note', line: 6, column: 1, text: 'in this function' },
    { severity: 'warning', line: 12, column: 5, text: 'unused variable' },
    { severity: 'error', line: 0, column: 0, text: 'in another file', elsewhere: true }
  ] } }) });
  await h.advance(500);
  assert.equal(h.summary(), 'Compiler: 2 errors, 1 warning');
  const rows = h.document.querySelector('.fccMessages').children;
  assert.equal(rows.length, 3, 'the note is not listed');
  assert.equal(rows[0].textContent, 'error5:9x was not declared'); // "int main() {": from no shape
  assert.equal(rows[0].className, 'fccMessage');
  assert.match(rows[1].textContent, /^warning12:5unused variable \[shape ".+"\]$/); // "sum += i;"
  assert.equal(rows[1].className, 'fccMessage fccFromShape');
  assert.equal(rows[2].textContent, 'errorin another file');
  assert.deepEqual(rows.map((row) => row.children[0].className), ['fccSeverity fcc-error', 'fccSeverity fcc-warning', 'fccSeverity fcc-error']);
  rows[1].click();
  assert.deepEqual(h.marked(), [12]);
  assert.deepEqual(h.ui.scrolledTo, ['add']);
  // What the compiler said does not change what the status says about the diagram.
  assert.equal(h.status().textContent, '23 lines of C++, with 1 note about the diagram below the code.');
});

test('with "Compile on change" off nothing is asked until Compile is pressed', async (t) => {
  const h = await panel(t, { settings: OFF });
  await h.advance(2000);
  assert.deepEqual(h.asked, []);
  assert.equal(h.toggle('Compile on change').checked, false);
  assert.equal(h.summary(), 'Compiler: off ("Compile on change" is not ticked)');
  await h.setToggle('Compile on change', true); // compiles at once
  assert.deepEqual(h.asked.map((asked) => asked.route), ['compile']);
  assert.equal(h.settings().compile, true);
  await h.setToggle('Compile on change', false);
  await h.setCode(OTHER);
  await h.advance(2000);
  assert.equal(h.asked.length, 1);
  h.button('Compile').click();
  await settle();
  assert.equal(h.asked.length, 2);
  assert.equal(h.asked[1].body.code, h.generate().code);
});

test('an answer about older code is dropped', async (t) => {
  const pending = [];
  const h = await panel(t, { ask: () => new Promise((resolve) => pending.push(resolve)) });
  await h.advance(500);
  await h.setCode(OTHER);
  await h.advance(750);
  assert.equal(h.asked.length, 2);
  pending[1]({ status: 200, body: { messages: [{ severity: 'warning', line: 3, column: 1, text: 'about the new code' }] } });
  await settle();
  pending[0]({ status: 200, body: { messages: [{ severity: 'error', line: 3, column: 1, text: 'about the old code' }] } });
  await settle();
  assert.equal(h.summary(), 'Compiler: 1 warning');
  assert.deepEqual(h.list('.fccMessages'), ['warning3:1about the new code']);
});

test('a helper that is not there, or refuses, is named in the panel', async (t) => {
  const missing = await panel(t, { ask: () => ({ status: 404, body: {} }) });
  await missing.advance(500);
  assert.equal(missing.status().textContent, NOT_RUNNING);
  assert.equal(missing.status().classList.contains('fccBad'), true);
  assert.equal(missing.summary(), 'Compiler: the helper is not available');
  assert.deepEqual(missing.list('.fccMessages'), ['error' + NOT_RUNNING]);
  const refusing = await panel(t, { ask: () => ({ status: 403, body: { error: 'The helper answers the draw.io it serves only.' } }) });
  await refusing.advance(500);
  assert.equal(refusing.status().textContent, 'The helper answers the draw.io it serves only.');
  assert.equal(refusing.status().classList.contains('fccBad'), true);
  const failing = await panel(t, { ask: () => ({ status: 500, body: {} }) });
  await failing.advance(500);
  assert.equal(failing.status().textContent, 'The helper answered 500.');
});

test('Save writes the code through the helper as <file, page, or "flowchart">.cpp and says where', async (t) => {
  const h = await panel(t, { file: 'shapes', settings: OFF });
  h.button('Save').click();
  await settle();
  assert.deepEqual(h.asked.map((asked) => [asked.route, asked.body.name]), [['save', 'shapes']]);
  assert.equal(h.asked[0].body.code, h.generate().code);
  assert.equal(h.status().textContent, '23 lines of C++, with 1 note about the diagram below the code. Saved to out/shapes.cpp.');
  assert.equal(h.status().classList.contains('fccBad'), false);
  const byPage = await panel(t, { pageName: 'second page', settings: OFF });
  byPage.button('Save').click();
  await settle();
  assert.equal(byPage.asked[0].body.name, 'second page');
  const unnamed = await panel(t, { pageName: '', settings: OFF });
  unnamed.button('Save').click();
  await settle();
  assert.equal(unnamed.asked[0].body.name, 'flowchart');
  const refusing = await panel(t, { settings: OFF, ask: () => ({ status: 403, body: { error: 'Not from this page.' } }) });
  refusing.button('Save').click();
  await settle();
  assert.equal(refusing.status().textContent, 'Not from this page.');
  assert.equal(refusing.status().classList.contains('fccBad'), true);
});

test('with autosave on, the code is saved every time it changes, and the choice is kept', async (t) => {
  const h = await panel(t, { settings: { compile: false, autosave: true } });
  assert.deepEqual(h.asked.map((asked) => asked.route), ['save'], 'the code the panel starts with');
  await h.setCode(OTHER);
  await h.advance(250);
  assert.deepEqual(h.asked.map((asked) => asked.route), ['save', 'save']);
  assert.equal(h.asked[1].body.code, h.generate().code);
  const later = await panel(t, { settings: OFF });
  await later.setToggle('Autosave the .cpp', true); // saves what is there now
  assert.deepEqual(later.asked.map((asked) => asked.route), ['save']);
  assert.equal(later.settings().autosave, true);
});

test('Hide puts the panel away and keeps the choice; the toolbar button and the action bring it back', async (t) => {
  const h = await panel(t, { settings: OFF });
  h.button('Hide').click();
  assert.equal(h.panel.style.display, 'none');
  assert.equal(h.ui.container.style.gridTemplateColumns, '');
  assert.equal(h.settings().hidden, true);
  assert.ok(h.ui.refreshed >= 1, 'the diagram was asked to take the width back');
  const reads = h.ui.reads;
  await h.setCode(OTHER);
  await h.advance(500);
  assert.equal(h.ui.reads, reads, 'a hidden panel does not read the page');
  const button = h.ui.toolbarContainer.children.find((node) => node.textContent === 'FCC');
  assert.equal(button.click().defaultPrevented, true);
  assert.equal(h.panel.style.display, '');
  assert.equal(h.ui.container.style.gridTemplateColumns, GRID);
  assert.equal(h.settings().hidden, false);
  assert.equal(h.ui.reads, reads + 1, 'shown again: read at once');
  assert.ok(h.lines().some((line) => line.includes('That is huge')), 'the page as it is now');
  const action = h.ui.actions.fcc;
  action.funct();
  assert.equal(h.panel.style.display, 'none');
  assert.equal(action.isSelected(), false);
  // Started hidden: it stays away until it is asked for.
  const away = await panel(t, { settings: { compile: false, hidden: true } });
  assert.equal(away.panel.style.display, 'none');
  assert.equal(away.ui.container.style.gridTemplateColumns, '');
  assert.equal(away.ui.reads, 0);
  away.ui.actions.fcc.funct();
  assert.equal(away.panel.style.display, '');
  assert.equal(away.ui.reads, 1);
});

test('the list of the compiler opens and closes, and is as it was left', async (t) => {
  const h = await panel(t);
  await h.advance(500);
  assert.equal(h.arrow(), '▾');
  assert.equal(h.document.querySelector('.fccMessages').style.display, '');
  h.document.querySelector('.fccCompilerHead').click();
  assert.equal(h.arrow(), '▸');
  assert.equal(h.document.querySelector('.fccMessages').style.display, 'none');
  assert.equal(h.settings().compilerOpen, false);
  h.document.querySelector('.fccCompilerHead').click();
  assert.equal(h.arrow(), '▾');
  assert.equal(h.document.querySelector('.fccMessages').style.display, '');
  const closed = await panel(t, { settings: { compilerOpen: false } });
  assert.equal(closed.arrow(), '▸');
  assert.equal(closed.document.querySelector('.fccMessages').style.display, 'none');
});

test('Copy puts the code on the clipboard and says so for a moment; without a clipboard it does nothing', async (t) => {
  const h = await panel(t);
  h.button('Copy').click();
  await settle();
  assert.deepEqual(h.copied, [h.generate().code]);
  assert.equal(h.button('Copied').textContent, 'Copied');
  await h.advance(1199);
  assert.equal(h.button('Copied').textContent, 'Copied');
  await h.advance(1);
  assert.equal(h.button('Copy').textContent, 'Copy');
  const bare = await panel(t, { clipboard: false });
  bare.button('Copy').click();
  await settle();
  assert.deepEqual(bare.copied, []);
  assert.equal(bare.button('Copy').textContent, 'Copy');
});

test('the grip sets the width of the panel, from 280 to what leaves the diagram 260, and keeps it', async (t) => {
  const h = await panel(t, { settings: OFF });
  const grip = h.document.querySelector('.fccGrip');
  assert.equal(grip.dispatch('pointerdown', { button: 2, clientX: 1000 }).defaultPrevented, false, 'another button');
  assert.equal(h.panel.style.width, '460px');
  grip.dispatch('pointerdown', { button: 0, clientX: 1000 }); // the right edge of the panel is at 1400
  assert.equal(h.panel.style.width, '400px');
  h.document.dispatch('pointermove', { clientX: 100 });
  assert.equal(h.panel.style.width, '1180px'); // 1440 - 260
  h.document.dispatch('pointermove', { clientX: 1300 });
  assert.equal(h.panel.style.width, '280px');
  h.document.dispatch('pointerup', {});
  h.document.dispatch('pointermove', { clientX: 1000 });
  assert.equal(h.panel.style.width, '280px', 'the button was released');
  assert.equal(h.settings().width, 280);
  assert.ok(h.ui.refreshed >= 3, 'the diagram was asked to give up the width');
  const kept = await panel(t, { settings: { compile: false, width: 300 } });
  assert.equal(kept.panel.style.width, '300px');
});

test('a page that cannot be read, or a diagram with errors, says what is wrong and compiles nothing', async (t) => {
  const locked = await panel(t, { failRead: true });
  assert.equal(locked.status().textContent, 'The page could not be turned into code.');
  assert.equal(locked.status().classList.contains('fccBad'), true);
  assert.deepEqual(locked.list('.fccIssues'), ['errorFCC could not read the page: the page is locked']);
  assert.equal(locked.document.querySelector('.fccCode').textContent, PROBLEMS);
  assert.equal(locked.summary(), 'Compiler: nothing to compile');
  await locked.advance(1000);
  assert.deepEqual(locked.asked, []);
  // The sample with a second start, which nothing leaves.
  const start = /<mxCell id="start"[\s\S]*?<\/mxCell>/.exec(SHAPES)[0];
  const h = await panel(t, { model: SHAPES.replace('</root>', start.replace('id="start"', 'id="start2"') + '</root>') });
  assert.equal(h.generate().ok, false, 'the test needs a diagram with an error');
  const diagnostics = h.generate().diagnostics;
  const titles = h.generate().graph.nodes; // an issue names the shape it comes from
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  assert.equal(h.status().textContent, `The diagram has ${errors} error${errors === 1 ? '' : 's'}. Nothing is compiled until they are solved.`);
  assert.equal(h.status().classList.contains('fccBad'), true);
  assert.equal(h.document.querySelector('.fccCode').textContent, PROBLEMS);
  // [...]: a list of the plugin's own realm has another Array prototype, which a strict comparison sees
  assert.deepEqual(h.list('.fccIssues'), [...diagnostics].map((d) => {
    const title = titles.get(d.node) ? ' [shape "' + titles.get(d.node).title + '"]' : ''; // the second start is in no graph
    return d.severity + d.message + title;
  }));
  await h.advance(1000);
  assert.deepEqual(h.asked, []);
});

test('another page, or a new name, is read at once', async (t) => {
  const h = await panel(t, { settings: OFF });
  h.ui.currentPage = { getName: () => 'second' };
  h.ui.model = OTHER;
  h.ui.emit('pageSelected');
  assert.equal(h.ui.reads, 2, 'without the 250 ms wait');
  assert.equal(h.pageLabel(), 'second');
  assert.ok(h.lines()[0].endsWith('from "second".'));
  assert.ok(h.lines().some((line) => line.includes('That is huge')));
  for (const name of ['pageRenamed', 'fileLoaded', 'fileCreated']) h.ui.emit(name);
  assert.equal(h.ui.reads, 5);
});

test('the page may come as an XML node, which mxUtils turns into text', async (t) => {
  const h = await panel(t, { asNode: true, settings: OFF });
  assert.equal(h.lines().length, 23);
  assert.equal(h.pageLabel(), 'shapes');
});

test('settings that cannot be read fall back to the defaults', async (t) => {
  const h = await panel(t, { settings: '{not json' });
  assert.equal(h.toggle('Compile on change').checked, true);
  assert.equal(h.toggle('Autosave the .cpp').checked, false);
  assert.equal(h.panel.style.width, '460px');
  assert.equal(h.panel.style.display, '');
  assert.equal(h.arrow(), '▾');
});

test('a panel that cannot start is reported to the console, not thrown at draw.io', async (t) => {
  const h = await panel(t, { failRefresh: true, expectLog: true });
  assert.equal(h.logs.length, 1);
  assert.match(h.logs[0], /^FCC plugin could not start: /);
  assert.equal(h.context.FCC.ui, h.ui, 'the editor is where a check from the console finds it');
});

test('a draw.io without the last group of its toolbar, without a toolbar, or without the Extras menu still gets the panel', async (t) => {
  const bare = await panel(t, { settings: OFF, toolbar: 'bare' });
  const children = bare.ui.toolbarContainer.children;
  assert.equal(children[children.length - 1].className, 'fccToolbarButton', 'the button goes to the end');
  const menu = [];
  bare.ui.menus.extras.funct(menu);
  assert.deepEqual(menu, ['language', '-', 'fcc']);
  const none = await panel(t, { settings: { compile: false, hidden: true }, toolbar: false, menus: false });
  assert.equal(none.ui.actions.fcc.toggle, true, 'the action is what is left');
  none.ui.actions.fcc.funct();
  assert.equal(none.panel.style.display, '');
  assert.equal(none.lines().length, 23);
});

test('hiding the panel drops what it was waiting for', async (t) => {
  const h = await panel(t); // a compile is 500 ms away
  h.ui.emit('model'); // and a read 250 ms away
  assert.equal(h.time.pending, 2);
  h.button('Hide').click();
  assert.equal(h.time.pending, 0);
  h.ui.model = OTHER; // the page changes meanwhile; a hidden panel reads nothing
  await h.advance(5000);
  assert.deepEqual(h.asked, [], 'a hidden panel asks the helper nothing');
  assert.equal(h.ui.reads, 1, 'and reads nothing');
  h.ui.toolbarContainer.children.find((node) => node.textContent === 'FCC').click(); // shown again: read now
  assert.equal(h.ui.reads, 2);
  assert.ok(h.lines().some((line) => line.includes('That is huge')));
  await h.advance(500); // the code is new, so it is compiled
  assert.deepEqual(h.asked.map((asked) => [asked.route, asked.body.code === h.generate().code]), [['compile', true]]);
});

test('when the clipboard refuses, the Copy button says so', async (t) => {
  const h = await panel(t, { clipboard: 'denied' });
  h.button('Copy').click();
  await settle();
  assert.deepEqual(h.copied, [h.generate().code]);
  assert.equal(h.button('Not copied').textContent, 'Not copied');
  await h.advance(1200);
  assert.equal(h.button('Copy').textContent, 'Copy');
});

const EMPTY = '<mxGraphModel><root><mxCell id="0" /><mxCell id="1" parent="0" /></root></mxGraphModel>';
const SAMPLE_LIST = [{ name: 'hello', title: 'Hello: start, one output, end' }, { name: 'sum', title: 'Sum 1..10: a for loop' }];
const withSamples = (route) => (route === 'fcc/samples/index.json' ? { status: 200, body: SAMPLE_LIST }
  : route === 'fcc/samples/hello.drawio' ? { status: 200, body: sample('hello.drawio') } : { status: 404, body: '' });
const sampleButtons = (h) => h.document.querySelectorAll('.fccSample');

test('an empty page offers the samples of the helper, and a click opens one in draw.io as a new file', async (t) => {
  const h = await panel(t, { model: EMPTY, settings: OFF, get: withSamples });
  await settle();
  assert.deepEqual(h.fetched, ['fcc/samples/index.json']);
  assert.match(h.document.querySelector('.fccCode').textContent, /This page has no shapes yet/);
  assert.equal(h.document.querySelector('.fccSamplesHead').textContent, 'Or open a sample:');
  assert.deepEqual(sampleButtons(h).map((b) => b.textContent), SAMPLE_LIST.map((entry) => entry.title));
  assert.equal(sampleButtons(h)[0].title, 'Open samples/hello.drawio');
  sampleButtons(h)[0].click();
  assert.equal(sampleButtons(h)[0].disabled, true, 'the button waits for the sample');
  await settle();
  await settle();
  assert.deepEqual(h.fetched, ['fcc/samples/index.json', 'fcc/samples/hello.drawio']);
  assert.deepEqual(h.ui.opened, [{ data: sample('hello.drawio'), name: 'hello.drawio', temp: true }]);
  assert.equal(sampleButtons(h)[0].disabled, false);
  assert.deepEqual(h.asked, [], 'nothing is compiled or saved for it');
  // The list is asked for once: another empty render uses what the helper said.
  h.ui.emit('pageSelected');
  await settle();
  assert.equal(h.fetched.filter((route) => route.endsWith('index.json')).length, 1);
  assert.equal(sampleButtons(h).length, 2);
});

test('a sample the helper no longer has is named in the status line, and the button comes back', async (t) => {
  const h = await panel(t, { model: EMPTY, settings: OFF, get: withSamples });
  await settle();
  sampleButtons(h)[1].click();
  await settle();
  await settle();
  assert.deepEqual(h.ui.opened, []);
  assert.equal(h.status().textContent, 'The helper has no sample "sum" now.');
  assert.equal(sampleButtons(h)[1].disabled, false);
  assert.equal(sampleButtons(h)[1].textContent, 'Sum 1..10: a for loop');
});

test('no samples are offered without a helper that lists them, in a draw.io that cannot open them, or on a page with shapes', async (t) => {
  for (const options of [{ get: () => ({ status: 404, body: { error: 'x' } }) }, { get: () => ({ status: 200, body: { not: 'a list' } }) },
    { get: noSamples }, { get: withSamples, noOpen: true }]) {
    const h = await panel(t, Object.assign({ model: EMPTY, settings: OFF }, options));
    await settle();
    assert.equal(sampleButtons(h).length, 0, JSON.stringify(options));
    assert.match(h.document.querySelector('.fccCode').textContent, /This page has no shapes yet/);
  }
  const h = await panel(t, { settings: OFF, get: withSamples });
  await settle();
  assert.deepEqual(h.fetched, [], 'a page with shapes does not ask for the list');
});

// The pages of samples/functions.drawio, each as draw.io keeps it: an <mxGraphModel> element.
const FUNCTION_PAGES = sample('functions.drawio').split('<diagram ').slice(1).map((text) => ({
  id: /id="([^"]+)"/.exec(text)[1],
  name: /name="([^"]+)"/.exec(text)[1],
  model: text.slice(text.indexOf('<mxGraphModel'), text.indexOf('</mxGraphModel>') + '</mxGraphModel>'.length)
}));
const PROGRAM = sample('functions.expected.cpp').replace('from "functions"', 'from "main"').split('\n').slice(0, -1);

test('a file with function pages: the panel shows the program of all pages', async (t) => {
  const h = await panel(t, { pages: FUNCTION_PAGES, settings: OFF });
  assert.deepEqual(h.lines(), PROGRAM);
  assert.equal(h.status().textContent,
    '30 lines of C++ (main and 2 functions: factorial, stars), with 1 note about the diagram below the code.');
  // A line of another page names that page.
  const row = h.document.querySelector('.fccCode').children[PROGRAM.indexOf('        result *= i;')];
  assert.equal(row.title, 'From the shape "result *= i" on the page "factorial". Click to select it.');
});

test('a click on a line of another page opens that page and selects the shape there', async (t) => {
  const h = await panel(t, { pages: FUNCTION_PAGES, settings: OFF });
  const at = PROGRAM.indexOf('        result *= i;') + 1;
  h.document.querySelector('.fccCode').children[at - 1].click();
  assert.equal(h.ui.currentPage.getName(), 'factorial');
  assert.deepEqual(h.ui.editor.graph.getSelectionCells().map((cell) => cell.id), ['times']);
  await h.advance(250);
  assert.deepEqual(h.lines(), PROGRAM, 'on a function page the panel still shows the program, with main');
  assert.deepEqual(h.marked(), [at]);
  // A shape selected on the open page marks its line; the same id on another page does not count.
  h.ui.select(h.ui.editor.graph.model.getCell('start'));
  assert.deepEqual(h.marked(), [PROGRAM.indexOf('int factorial(int n) {') + 1]);
});

test('on a function page the panel keeps the main page it showed last', async (t) => {
  const second = Object.assign({}, FUNCTION_PAGES[0], { id: 'second-main', name: 'second',
    model: FUNCTION_PAGES[0].model.replace('int f = factorial(n)', 'int f = factorial(n + 1)') });
  const pages = [FUNCTION_PAGES[0], FUNCTION_PAGES[1], second];
  const h = await panel(t, { pages, settings: OFF });
  assert.ok(h.lines().includes('    int f = factorial(n);'));
  h.ui.selectPage(h.ui.pages[2]);
  assert.ok(h.lines().includes('    int f = factorial(n + 1);'), 'the open page is main when it can be');
  h.ui.selectPage(h.ui.pages[1]);
  assert.ok(h.lines().includes('    int f = factorial(n + 1);'), 'a function page keeps the last main page');
  assert.match(h.lines()[0], /from "second"/);
});

const EMPTY_PAGE = { id: 'empty', name: 'empty', model: '<mxGraphModel><root><mxCell id="0" /><mxCell id="1" parent="0" /></root></mxGraphModel>' };

test('an empty open page of a file with function pages shows the program of the others', async (t) => {
  const h = await panel(t, { pages: [EMPTY_PAGE, ...FUNCTION_PAGES], settings: OFF });
  assert.deepEqual(h.lines(), PROGRAM);
  assert.match(h.status().textContent, /^30 lines of C\+\+ \(main and 2 functions: factorial, stars\)/);
  h.ui.selectPage(h.ui.pages[1]);
  assert.deepEqual(h.lines(), PROGRAM, 'and the main page still shows it');
});

test('an empty open page of a file without function pages has no shapes, as before', async (t) => {
  const plain = await panel(t, { pages: [EMPTY_PAGE, FUNCTION_PAGES[0]], settings: OFF });
  assert.match(plain.document.querySelector('.fccCode').textContent, /This page has no shapes yet/);
  assert.equal(plain.status().textContent, 'No shapes on this page.');
});

test('a problem on another page names it, and a click opens it', async (t) => {
  const broken = FUNCTION_PAGES.map((entry) => (entry.name === 'stars'
    ? Object.assign({}, entry, { model: entry.model.replace('value="End"', 'value="return 1"') }) : entry));
  const h = await panel(t, { pages: broken, settings: OFF });
  const issues = h.list('.fccIssues');
  assert.equal(issues.length, 2);
  assert.match(issues[1], /stars is a void function and gives nothing back.*\[page "stars", shape "return 1"\]$/);
  h.document.querySelector('.fccIssues').children[1].click();
  assert.equal(h.ui.currentPage.getName(), 'stars');
  assert.deepEqual(h.ui.editor.graph.getSelectionCells().map((cell) => cell.id), ['end']);
});

// ---- the Run button (docs/RUN.md) ----

const RAN = { compiled: true, messages: [], run: { stdout: 'Sum of even numbers: 30\nThat is big\n', stderr: '', status: 0, signal: null, timedOut: false,
  truncated: false, cpuLimit: false, fileLimit: false, durationMs: 12 }, limits: { wallMs: 5000, cpuSeconds: 2, memoryBytes: 268435456, outputBytes: 65536 } };
const runAnswer = (run, extra) => (route) => (route === 'run'
  ? { status: 200, body: Object.assign({}, RAN, extra, { run: Object.assign({}, RAN.run, run) }) } : success(route));
const output = (h) => h.document.querySelector('.fccOutput');
const outputText = (h) => output(h).textContent;

test('the program runs on a click of Run only: never on a change, nor with compile on change', async (t) => {
  const h = await panel(t, { ask: runAnswer({}) });
  await h.advance(600);
  await h.setCode(OTHER);
  await h.advance(800);
  await h.setToggle('Autosave the .cpp', true);
  await h.setCode(SHAPES);
  await h.advance(800);
  h.button('Compile').click();
  await settle();
  assert.ok(h.asked.length >= 3);
  assert.deepEqual(h.asked.filter((request) => request.route === 'run'), [], 'nothing was run');
  assert.equal(outputText(h), 'Run compiles the program and runs it once, with the input above.');
  h.document.querySelector('.fccInput').value = '10\n';
  h.button('Run').click();
  assert.equal(outputText(h), 'Running…');
  assert.equal(h.button('Run').disabled, true);
  h.button('Run').click(); // a second click while it runs asks for nothing
  await settle();
  const runs = h.asked.filter((request) => request.route === 'run');
  assert.deepEqual(runs, [{ route: 'run', method: 'POST', body: { code: h.generate().code, input: '10\n' } }]);
  assert.equal(outputText(h), 'Sum of even numbers: 30\nThat is big\nIt ended with status 0 after 0 s.');
  assert.equal(h.button('Run').disabled, false);
});

test('how a run ended: each limit, a signal, a status that is not 0, and stderr apart', async (t) => {
  const cases = [
    [{ timedOut: true, signal: 'SIGKILL', status: null, stdout: '' }, 'Stopped after 5 s: that is as long as a program may run.'],
    [{ truncated: true, signal: 'SIGKILL', status: null, stdout: 'yyyy' }, 'yyyy\nStopped: it wrote more than 64 KiB, as much as the panel shows. What it wrote first is above.'],
    [{ cpuLimit: true, signal: 'SIGXCPU', status: null, stdout: '' }, 'Stopped: it used 2 s of processor time, as much as a program may use.'],
    [{ fileLimit: true, signal: 'SIGXFSZ', status: null, stdout: '' }, 'Stopped: it wrote a file larger than a program may write.'],
    [{ signal: 'SIGSEGV', status: null, stdout: '', durationMs: 340 }, 'It ended with the signal SIGSEGV (it read or wrote memory that is not its own), after 0.3 s.'],
    [{ status: 1, stdout: 'no\n', stderr: 'bad input\n', durationMs: 1200 }, 'no\nbad input\nIt ended with status 1 after 1.2 s.']
  ];
  for (const [run, text] of cases) {
    const h = await panel(t, { settings: OFF, ask: runAnswer(run) });
    h.button('Run').click();
    await settle();
    assert.equal(outputText(h), text);
    const end = output(h).children[output(h).children.length - 1];
    assert.equal(end.classList.contains('fccBad'), true, text);
  }
  const h = await panel(t, { settings: OFF, ask: runAnswer({ status: 1, stdout: 'no\n', stderr: 'bad input\n' }) });
  h.button('Run').click();
  await settle();
  assert.deepEqual(output(h).children.map((node) => node.className), ['', 'fccStderr', 'fccEnd fccBad']);
});

test('a program that does not compile is not run, and the compiler panel shows why', async (t) => {
  const messages = [{ severity: 'error', line: 9, column: 5, text: "'x' was not declared in this scope" }];
  const h = await panel(t, { settings: OFF, ask: (route) => ({ status: 200, body: { compiled: false, status: 1, messages } }) });
  h.button('Run').click();
  await settle();
  assert.equal(outputText(h), 'It did not compile, so it did not run: the compiler panel says why.');
  assert.equal(h.summary(), 'Compiler: 1 error');
  assert.match(h.list('.fccMessages')[0], /'x' was not declared in this scope/);
});

test('a helper that cannot run programs says why, in the output box', async (t) => {
  const error = 'The helper runs a program only in a sandbox, and it cannot make one here: bubblewrap (bwrap) is not installed. Nothing was run.';
  const h = await panel(t, { settings: OFF, ask: () => ({ status: 503, body: { error } }) });
  h.button('Run').click();
  await settle();
  assert.equal(outputText(h), error);
  assert.equal(h.status().textContent.startsWith('23 lines of C++'), true, 'the status line is about the code, not the run');
});

test('after a change of the code the last output is marked as older; a diagram with errors cannot run', async (t) => {
  const h = await panel(t, { settings: OFF, ask: runAnswer({}) });
  h.button('Run').click();
  await settle();
  assert.equal(output(h).classList.contains('fccStale'), false);
  await h.setCode(OTHER);
  await h.advance(250);
  assert.equal(output(h).classList.contains('fccStale'), true);
  assert.match(outputText(h), /The code has changed since this run\.$/);
  const broken = SHAPES.replace('value="Start"', 'value=""').replace(/source="start"/g, 'source="nowhere"');
  await h.setCode(broken);
  await h.advance(250);
  assert.equal(h.button('Run').disabled, true);
  const before = h.asked.length;
  h.button('Run').click();
  await settle();
  assert.equal(h.asked.length, before);
});

test('Sketch and Minimal place the FCC button, register in diagram, set --fcc-width and keep floating Format clear', async (t) => {
  // Check the CSS fix for .fccMessages inside .fccCompiler and Sketch floating bars.
  const base = await panel(t, { settings: OFF });
  const styleText = base.document.getElementById('fccStyle').textContent;
  assert.match(styleText, /\.fccCompiler\{[^}]*max-height:/);
  assert.doesNotMatch(styleText, /\.fccMessages\{[^}]*max-height:32%/);
  assert.match(styleText, /\.geEditor\.geSketch>\.geFooterToolbar/);

  // Sketch: ui.toolbarContainer is hidden by CSS; .geSketchMainMenu gets the FCC button.
  const doc = new BrowserDocument();
  const time = clock();
  const store = storage({ [STORAGE]: JSON.stringify(OFF) });
  const ui = editor(doc, SHAPES, { settings: OFF });
  ui.container.className = 'geEditor geSketch geSimple';
  const props = {};
  ui.container.style.setProperty = (k, v) => { props[k] = v; };
  ui.container.style.removeProperty = (k) => { delete props[k]; };
  const sketchMenu = doc.createElement('div');
  sketchMenu.className = 'geToolbarContainer geSketchMainMenu';
  ui.container.appendChild(sketchMenu);
  ui.menus.diagram = { funct(menu) { menu.push('toggleShapes', 'format'); } };
  const fwDiv = doc.createElement('div');
  fwDiv.style.left = '1184px';
  fwDiv.rect = { left: 1184, right: 1424, top: 60, bottom: 660 };
  const showListeners = [];
  ui.formatWindow = { window: { div: fwDiv, addListener(ev, fn) { showListeners.push([ev, fn]); } } };

  const sandbox = {
    console: { log() {} },
    document: doc,
    innerWidth: 1440,
    localStorage: store,
    getComputedStyle: (el) => ({ display: el === ui.toolbarContainer ? 'none' : 'flex' }),
    setTimeout: time.setTimeout,
    clearTimeout: time.clearTimeout,
    requestAnimationFrame: time.requestAnimationFrame,
    mxEvent: { CHANGE: 'change', SHOW: 'show' },
    mxResources: { parse() {} },
    mxUtils: { getXml: (node) => node.xml },
    Draw: { loadPlugin(cb) { sandbox._plugin = cb; } },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ messages: [] }) })
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  doc.contains = (node) => Boolean(node && node.parentNode);
  const ctx = vm.createContext(sandbox);
  vm.runInContext(bundle, ctx, { filename: 'fcc.js' });
  // Wrap createElement so the created .fccPanel gets its real 980..1440 rect before install().
  const origCreate = doc.createElement.bind(doc);
  let pNode = null;
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (!pNode && tag === 'div') {
      el.rect = { left: 980, right: 1440, top: 0, bottom: 900 };
      pNode = el;
    }
    return el;
  };
  sandbox._plugin(ui);
  doc.createElement = origCreate;
  pNode = doc.querySelector('.fccPanel');
  assert.equal(sketchMenu.children.some((n) => n.className === 'fccToolbarButton' && n.textContent === 'FCC'), true);
  const vpMenu = [];
  ui.menus.diagram.funct(vpMenu);
  assert.deepEqual(vpMenu, ['toggleShapes', 'format', '-', 'fcc']);
  assert.equal(props['--fcc-width'], '460px');
  assert.equal(showListeners.length, 1);
  assert.equal(fwDiv.style.left, '728px'); // 980 - 240 - 12

  // Hiding clears --fcc-width and restores formatWindow (even if left was originally '').
  pNode.querySelector('.fccHeader').children.find((n) => n.textContent === 'Hide').click();
  assert.equal(props['--fcc-width'], undefined);
  assert.equal(fwDiv.style.left, '1184px');
  fwDiv.style.left = '';
  fwDiv.rect = { left: 1184, right: 1424, top: 60, bottom: 660 };
  sketchMenu.children.find((n) => n.className === 'fccToolbarButton').click();
  assert.equal(fwDiv.style.left, '728px');
  pNode.querySelector('.fccHeader').children.find((n) => n.textContent === 'Hide').click();
  assert.equal(fwDiv.style.left, '');
  assert.equal(showListeners.length, 1); // one listener, however often the panel changes

  // A Format window that draw.io creates later is watched from the next change of the panel on.
  const late = [];
  ui.formatWindow = { window: { div: fwDiv, addListener(ev, fn) { late.push([ev, fn]); } } };
  sketchMenu.children.find((n) => n.className === 'fccToolbarButton').click();
  assert.deepEqual(late.map((l) => l[0]), ['show']);
  fwDiv.style.left = '1184px';
  late[0][1]();
  assert.equal(fwDiv.style.left, '728px');

  // Minimal: toolbarContainer is detached; menubarContainer gets FCC before .geStatus.
  const mDoc = new BrowserDocument();
  const mUi = editor(mDoc, SHAPES, { settings: OFF, toolbar: false });
  mUi.container.className = 'geEditor geSimple geMinimal';
  mUi.menubarContainer = mDoc.createElement('div');
  mUi.menubarContainer.className = 'geMenubarContainer';
  const statusEl = mDoc.createElement('div');
  statusEl.className = 'geStatus';
  mUi.menubarContainer.append(mDoc.createElement('div'), statusEl);
  mUi.container.appendChild(mUi.menubarContainer);
  const mCtx = vm.createContext(Object.assign({}, sandbox, {
    document: mDoc,
    localStorage: storage({ [STORAGE]: JSON.stringify(OFF) }),
    Draw: { loadPlugin(cb) { mSandboxCb = cb; } }
  }));
  var mSandboxCb;
  mCtx.window = mCtx;
  vm.runInContext(bundle, mCtx, { filename: 'fcc.js' });
  mSandboxCb(mUi);
  const barKids = mUi.menubarContainer.children;
  assert.equal(barKids[1].className, 'fccToolbarButton');
  assert.equal(barKids[2].className, 'geStatus');
});
