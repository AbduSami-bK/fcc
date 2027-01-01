/*
 * plugin.js - the FCC panel in draw.io.
 *
 * The helper serves this file as /plugins/fcc.js, after src/*.js, so that
 * FCC.generate is there as window.FCC. draw.io loads it as a plugin:
 * Draw.loadPlugin(function (ui) {...}) runs once for each editor window, with
 * the EditorUi as ui.
 *
 * The panel is a column on the right of the diagram. It shows the C++ of the
 * current page. Below the code, a panel that opens and closes shows what g++
 * said about it (the helper compiles). A click on a message, or on a line of
 * the code, selects the shape the line comes from.
 *
 * Settings (the toggles, and whether the panel is hidden) are kept in the
 * browser's local storage, with draw.io's own settings.
 */
(function () {
  'use strict';

  var STORAGE = 'fcc.settings';
  var DEFAULTS = { compile: true, autosave: false, hidden: false, compilerOpen: true, width: 460 };
  // The editor is a grid; its fourth column is the Format panel. The fifth is FCC's.
  var GRID_WITH_PANEL = 'min-content min-content 1fr min-content min-content';

  // Colours follow draw.io's light and dark mode: light-dark() picks by the
  // color-scheme of the page, and the variables are draw.io's own.
  var STYLE = '\
.fccPanel{grid-column:5;grid-row:3;min-width:0;min-height:0;display:flex;flex-direction:column;position:relative;background:light-dark(#fff,var(--ge-dark-panel-color));color:light-dark(#1f1f1f,var(--dark-text-color));border-left:1px solid light-dark(var(--border-color),var(--dark-border-color));font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;text-align:left;white-space:normal;user-select:text}\
.fccPanel *{box-sizing:border-box}\
.fccPanel button{font:inherit;color:inherit}\
.fccGrip{position:absolute;top:0;bottom:0;left:-4px;width:8px;cursor:ew-resize;z-index:1}\
.fccHeader{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid light-dark(#e3e3e3,var(--dark-border-color));flex:none}\
.fccTitle{font-weight:600}\
.fccPage{color:light-dark(#5f6368,#9aa0a6);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:40%}\
.fccSpacer{flex:1}\
.fccButton{border:1px solid light-dark(#c9c9c9,var(--dark-button-border-color));background:light-dark(#f6f6f6,var(--dark-toolbar-color));border-radius:4px;padding:3px 8px;cursor:pointer;font-size:12px;line-height:16px}\
.fccButton:hover{background:light-dark(#ebebeb,#2b2e31)}\
.fccToggles{display:flex;gap:14px;padding:6px 10px;border-bottom:1px solid light-dark(#e3e3e3,var(--dark-border-color));flex:none;font-size:12px}\
.fccToggles label{display:flex;align-items:center;gap:5px;cursor:pointer}\
.fccStatus{padding:5px 10px;font-size:12px;border-bottom:1px solid light-dark(#e3e3e3,var(--dark-border-color));flex:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.fccStatus.fccBad{color:light-dark(#b3261e,#f28b82)}\
.fccCode{flex:1 1 auto;min-height:0;overflow:auto;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;counter-reset:line;padding:6px 0}\
.fccLine{display:flex;white-space:pre;padding-right:10px}\
.fccLine::before{content:counter(line);counter-increment:line;flex:none;width:3.4em;padding-right:1.1em;text-align:right;color:light-dark(#9aa0a6,#7a7f85);user-select:none}\
.fccLine.fccFromShape{cursor:pointer}\
.fccLine.fccFromShape:hover,.fccIssue.fccFromShape:hover,.fccMessage.fccFromShape:hover{background:light-dark(#f1f3f4,#2b2e31)}\
.fccLine.fccMark{background:light-dark(#fce8e6,#3a1f1c);box-shadow:inset 3px 0 0 light-dark(#b3261e,#f28b82)}\
.fccIssues{max-height:32%;overflow:auto;flex:none;font-size:12px;padding:4px 10px;border-top:1px solid light-dark(#e3e3e3,var(--dark-border-color))}\
.fccMessages{overflow:auto;flex:1 1 auto;min-height:0;font-size:12px;padding:4px 10px;border-top:1px solid light-dark(#e3e3e3,var(--dark-border-color))}\
.fccIssue,.fccMessage{display:flex;gap:6px;padding:2px 0}\
.fccIssue.fccFromShape,.fccMessage.fccFromShape{cursor:pointer}\
.fccSeverity{flex:none;width:54px;font-weight:600}\
.fcc-error{color:light-dark(#b3261e,#f28b82)}\
.fcc-warning{color:light-dark(#9a6700,#fdd663)}\
.fcc-note{color:light-dark(#5f6368,#9aa0a6)}\
.fccWhere{flex:none;width:4.6em;color:light-dark(#5f6368,#9aa0a6)}\
.fccText{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}\
.fccCompiler{flex:none;max-height:36%;display:flex;flex-direction:column;min-height:0;border-top:1px solid light-dark(var(--border-color),var(--dark-border-color))}\
.fccCompilerHead{flex:none;display:flex;align-items:center;gap:6px;width:100%;border:0;background:light-dark(#f6f6f6,var(--dark-toolbar-color));padding:7px 10px;text-align:left;cursor:pointer;font-size:12px;overflow:hidden;white-space:nowrap}\
.fccCompilerHead:hover{background:light-dark(#ebebeb,#2b2e31)}\
.fccArrow{flex:none;width:1em}\
.fccEmpty{color:light-dark(#5f6368,#9aa0a6);font-size:12px;padding:6px 10px}\
.fccSamples{padding:2px 10px 8px;font-size:12px}\
.fccSamplesHead{color:light-dark(#5f6368,#9aa0a6);padding:4px 0}\
.fccSample{display:block;width:100%;margin:3px 0;border:1px solid light-dark(#c9c9c9,var(--dark-button-border-color));background:light-dark(#f6f6f6,var(--dark-toolbar-color));border-radius:4px;padding:4px 8px;text-align:left;cursor:pointer;font-size:12px;line-height:16px}\
.fccSample:hover{background:light-dark(#ebebeb,#2b2e31)}\
.fccSample:disabled{cursor:default;opacity:.6}\
.fccRun{flex:none;display:flex;flex-direction:column;min-height:0;border-top:1px solid light-dark(var(--border-color),var(--dark-border-color));padding:6px 10px 8px;gap:4px;font-size:12px}\
.fccRunHead{display:flex;align-items:center;gap:6px}\
.fccRunLabel{color:light-dark(#5f6368,#9aa0a6)}\
.fccInput{width:100%;min-height:3.2em;max-height:8em;resize:vertical;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;background:light-dark(#fff,var(--ge-dark-panel-color));color:inherit;border:1px solid light-dark(#c9c9c9,var(--dark-border-color));border-radius:4px;padding:3px 5px}\
.fccOutput{margin:0;max-height:10em;min-height:2.2em;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;background:light-dark(#f6f6f6,var(--dark-toolbar-color));border-radius:4px;padding:3px 5px}\
.fccStderr{color:light-dark(#b3261e,#f28b82)}\
.fccEnd{color:light-dark(#5f6368,#9aa0a6)}\
.fccEnd.fccBad{color:light-dark(#b3261e,#f28b82)}\
.fccStale{opacity:.6}\
.fccToolbarButton{flex:none;align-self:center;margin:2px 6px;border:1px solid light-dark(#c9c9c9,var(--dark-button-border-color));border-radius:6px;background:light-dark(#f6f6f6,transparent);color:light-dark(#333,var(--dark-text-color));padding:3px 10px;font-size:12px;line-height:16px;text-decoration:none;cursor:pointer;user-select:none}\
.fccToolbarButton:hover{background:light-dark(#ebebeb,#2b2e31)}\
.geEditor.geSketch>.geFooterToolbar:not(.geEmbedInline *){right:calc(12px + var(--fcc-width,0px))}\
.geEditor.geSketch>.geToolbarContainer:has(.geStatus){right:calc(12px + var(--fcc-width,0px))!important;max-width:calc(100% - 170px - var(--fcc-width,0px))!important}\
';

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  // "1 error", "2 warnings"
  function count(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  function addStyle() {
    if (document.getElementById('fccStyle')) return;
    var style = element('style', '');
    style.id = 'fccStyle';
    style.textContent = STYLE;
    document.head.appendChild(style);
  }

  function loadSettings() {
    try {
      return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(STORAGE) || '{}'));
    } catch (e) {
      return Object.assign({}, DEFAULTS);
    }
  }

  function storeSettings(settings) {
    // Without local storage the choice lasts until the page is reloaded.
    try {
      localStorage.setItem(STORAGE, JSON.stringify(settings));
    } catch (e) { /* nothing to keep it in */ }
  }

  // Asks the helper. `problem` is what to show when it is not there, or refuses.
  function ask(route, body) {
    return fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (response) {
        if (response.ok) return response.json();
        return response.json().catch(function () { return {}; }).then(function (answer) {
          throw new Error(response.status === 404
            ? 'The FCC helper is not running here. Start it with "npm start" and open the address it prints.'
            : answer.error || 'The helper answered ' + response.status + '.');
        });
      });
  }

  function install(ui) {
    addStyle();
    var settings = loadSettings();
    var graph = ui.editor.graph;
    var grid = ui.container;
    var state = {
      result: null, // what FCC.generate returned for the page; null when it has no shapes
      code: '',
      messages: null, // what the helper said about the code; null while that is not known
      built: null, // whether the last compile succeeded (answer.ok); null while that is not known
      compiling: false,
      problem: '', // why the helper could not be used, when it could not
      saved: '', // where the code was last saved
      failed: '', // why the page could not be read
      sequence: 0, // an answer that is older than the code is dropped
      highlight: 0, // the line of the code that is marked
      timer: 0,
      compileTimer: 0,
      mainPage: null, // the key of the page that was main last, for when a function page is open
      running: false, // a run was asked for and has not answered
      runSequence: 0, // an answer about a run that was replaced is dropped
      ran: null, // { code, answer } of the last run, or { code, problem }
      ranCode: '' // the code of the last run, to say when the code changed since
    };
    var lineNodes = [];
    // The sample flowcharts the helper offers: null until it has said, [] when it has none.
    var samples = null;
    var samplesAsked = false;

    var panel = element('div', 'fccPanel');
    var grip = element('div', 'fccGrip');
    var header = element('div', 'fccHeader');
    var pageLabel = element('span', 'fccPage');
    var compileButton = element('button', 'fccButton', 'Compile');
    compileButton.title = 'Compile the code with g++ now (the helper does it; the program is not run)';
    var runButton = element('button', 'fccButton', 'Run');
    runButton.title = 'Compile and run the program once, with the input below. It runs in a sandbox: no network, none of your files, one process, a few seconds at most.';
    var copyButton = element('button', 'fccButton', 'Copy');
    copyButton.title = 'Copy the code to the clipboard';
    var saveButton = element('button', 'fccButton', 'Save');
    saveButton.title = 'Write the code to a .cpp file (the helper does it)';
    var hideButton = element('button', 'fccButton', 'Hide');
    hideButton.title = 'Hide the panel (Extras ▸ FCC panel, or the FCC button in the toolbar, shows it again)';
    header.append(element('span', 'fccTitle', 'FCC'), pageLabel, element('span', 'fccSpacer'), compileButton, runButton, copyButton, saveButton, hideButton);

    var toggles = element('div', 'fccToggles');
    function checkbox(label, checked, onChange) {
      var input = element('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.addEventListener('change', function () { onChange(input.checked); });
      var row = element('label', '');
      row.append(input, document.createTextNode(label));
      toggles.appendChild(row);
      return input;
    }
    var compileToggle = checkbox('Compile on change', settings.compile, function (on) {
      settings.compile = on;
      storeSettings(settings);
      if (on) compile();
      else renderCompiler();
    });
    var autosaveToggle = checkbox('Autosave the .cpp', settings.autosave, function (on) {
      settings.autosave = on;
      storeSettings(settings);
      if (on) save();
    });

    var status = element('div', 'fccStatus');
    var codeBox = element('div', 'fccCode');
    var issues = element('div', 'fccIssues');
    issues.style.display = 'none';
    var compiler = element('div', 'fccCompiler');
    var compilerHead = element('button', 'fccCompilerHead');
    var arrow = element('span', 'fccArrow');
    var summary = element('span', '');
    compilerHead.append(arrow, summary);
    compilerHead.title = 'Show or hide what the compiler said';
    var messagesBox = element('div', 'fccMessages');
    messagesBox.style.display = 'none';
    compiler.append(compilerHead, messagesBox);

    // The program's input and output. It runs on a click of Run, never on a change.
    var runBox = element('div', 'fccRun');
    var runHead = element('div', 'fccRunHead');
    var runSummary = element('span', 'fccRunLabel', 'Input of the program (what it reads):');
    runHead.append(runSummary);
    var inputBox = element('textarea', 'fccInput');
    inputBox.spellcheck = false;
    inputBox.placeholder = 'Typed here, read by the program (std::cin). Then Run.';
    var outputLabel = element('span', 'fccRunLabel', 'Output:');
    var outputBox = element('pre', 'fccOutput');
    runBox.append(runHead, inputBox, outputLabel, outputBox);

    panel.style.width = settings.width + 'px';
    panel.append(grip, header, toggles, status, codeBox, issues, compiler, runBox);
    grid.appendChild(panel);

    // ---- what is shown -------------------------------------------------------------------

    // A shape is an id on a page: in a program of several pages (docs/FUNCTIONS.md)
    // the lines and messages carry the page as well; without one it is the open page.
    function graphOf(page) {
      var result = state.result;
      if (!result) return null;
      return page !== undefined && page !== null && result.graphs ? result.graphs.get(page) || null : result.graph;
    }

    function shapeTitle(id, page) {
      var shapes = id ? graphOf(page) : null;
      var node = shapes ? shapes.nodes.get(id) : null;
      return node ? node.title : '';
    }

    // The name of a page of the program, for messages; '' for the open page or none.
    function pageName(page) {
      var target = ui.pages && page !== undefined && page !== null
        ? ui.pages.find(function (candidate) { return candidate.getId && candidate.getId() === page; }) : null;
      return target && target.getName ? target.getName() : '';
    }

    function pageNote(page) {
      return page !== undefined && page !== null && page !== currentPageId() && pageName(page) ? ' on the page "' + pageName(page) + '"' : '';
    }

    function currentPageId() {
      var page = ui.currentPage;
      return page && page.getId ? page.getId() : null;
    }

    // Marks a line of the code and selects the shape it comes from.
    function pick(line) {
      var entry = state.result && state.result.ok ? state.result.lines[line - 1] : null;
      if (!entry) return;
      selectShape(entry.node, entry.page); // first: selecting a shape marks its first line
      state.highlight = line;
      mark();
      if (lineNodes[line - 1]) lineNodes[line - 1].scrollIntoView({ block: 'center' });
    }

    // Selects a shape, on its page: another page is opened first.
    function selectShape(id, page) {
      if (page !== undefined && page !== null && page !== currentPageId() && ui.pages && ui.selectPage) {
        var target = ui.pages.find(function (candidate) { return candidate.getId && candidate.getId() === page; });
        if (!target) return;
        ui.selectPage(target);
      }
      var cell = id ? graph.model.getCell(id) : null;
      if (!cell) return;
      graph.scrollCellToVisible(cell, true);
      graph.setSelectionCell(cell);
    }

    function mark() {
      lineNodes.forEach(function (row, index) {
        row.classList.toggle('fccMark', index + 1 === state.highlight);
      });
    }

    function renderCode() {
      var result = state.result;
      codeBox.textContent = '';
      lineNodes = [];
      if (state.failed) {
        codeBox.appendChild(element('div', 'fccEmpty', 'There is no code to show until the problems below are solved.'));
        return;
      }
      if (!result) {
        codeBox.appendChild(element('div', 'fccEmpty', 'This page has no shapes yet. Draw a flowchart, or open a .drawio file (File ▸ Open From ▸ Device): its C++ appears here.'));
        renderSamples();
        return;
      }
      if (!result.ok) {
        codeBox.appendChild(element('div', 'fccEmpty', 'There is no code to show until the problems below are solved.'));
        return;
      }
      lineNodes = result.lines.map(function (line, index) {
        var title = shapeTitle(line.node, line.page);
        var row = element('div', title ? 'fccLine fccFromShape' : 'fccLine', line.text === '' ? ' ' : line.text);
        row.dataset.line = String(index + 1);
        if (title) {
          row.title = 'From the shape "' + title + '"' + pageNote(line.page) + '. Click to select it.';
          row.addEventListener('click', function () { pick(index + 1); });
        }
        return row;
      });
      lineNodes.forEach(function (row) { codeBox.appendChild(row); });
      mark();
    }

    // Under the empty page: the samples of the helper, each a button that opens it.
    function renderSamples() {
      if (samples === null) {
        loadSamples();
        return;
      }
      if (!samples.length || typeof ui.openLocalFile !== 'function') return; // nothing to offer, or no way to open it here
      var box = element('div', 'fccSamples');
      box.appendChild(element('div', 'fccSamplesHead', 'Or open a sample:'));
      samples.forEach(function (entry) {
        var button = element('button', 'fccSample', entry.title);
        button.title = 'Open samples/' + entry.name + '.drawio';
        button.addEventListener('click', function () { openSample(entry, button); });
        box.appendChild(button);
      });
      codeBox.appendChild(box);
    }

    // Asks the helper once which samples it has. Without an answer the panel offers none.
    function loadSamples() {
      if (samplesAsked) return;
      samplesAsked = true;
      fetch('fcc/samples/index.json').then(function (response) {
        return response.ok ? response.json() : [];
      }).then(function (list) {
        samples = Array.isArray(list) ? list.filter(function (entry) {
          return entry && typeof entry.name === 'string' && typeof entry.title === 'string';
        }) : [];
      }, function () {
        samples = [];
      }).then(function () {
        if (!state.result && !state.failed) renderCode();
      });
    }

    // Fetches a sample and hands it to draw.io, which opens it as a new file that
    // is not saved anywhere yet (and asks first when the open file has changes).
    function openSample(entry, button) {
      button.disabled = true;
      button.textContent = 'Opening ' + entry.title + '…';
      fetch('fcc/samples/' + encodeURIComponent(entry.name) + '.drawio').then(function (response) {
        if (!response.ok) {
          throw new Error(response.status === 404
            ? 'The helper has no sample "' + entry.name + '" now.'
            : 'The helper answered ' + response.status + ' for the sample.');
        }
        return response.text();
      }).then(function (text) {
        state.problem = '';
        ui.openLocalFile(text, entry.name + '.drawio', true);
      }).catch(function (e) {
        state.problem = e.message;
        renderStatus();
      }).then(function () {
        button.disabled = false;
        button.textContent = entry.title;
      });
    }

    // Shows [{ severity, where, text, node, line }] as rows of a kind (fccIssue,
    // fccMessage). A click on one that has a shape selects it, and marks its line.
    function renderList(box, list, kind) {
      box.textContent = '';
      box.style.display = list.length ? '' : 'none';
      list.forEach(function (item) {
        var title = shapeTitle(item.node, item.page);
        var row = element('div', title ? kind + ' fccFromShape' : kind);
        row.append(element('span', 'fccSeverity fcc-' + item.severity, item.severity), element('span', 'fccWhere', item.where || ''));
        row.append(element('span', 'fccText', item.text + (title ? ' [' + (pageNote(item.page) ? 'page "' + pageName(item.page) + '", ' : '') + 'shape "' + title + '"]' : '')));
        if (title) {
          row.title = 'Click to select the shape';
          row.addEventListener('click', function () { if (item.line) pick(item.line); else selectShape(item.node, item.page); });
        }
        box.appendChild(row);
      });
    }

    function renderIssues() {
      var result = state.result;
      renderList(issues, state.failed
        ? [{ severity: 'error', text: state.failed }]
        : (result ? result.diagnostics.map(function (d) { return { severity: d.severity, text: d.message, node: d.node, page: d.page }; }) : []), 'fccIssue');
    }

    function renderStatus() {
      var result = state.result;
      var text;
      var bad = false;
      if (state.problem) {
        text = state.problem;
        bad = true;
      } else if (state.failed) {
        text = 'The page could not be turned into code.';
        bad = true;
      } else if (!result) {
        text = 'No shapes on this page.';
      } else if (!result.ok) {
        text = 'The diagram has ' + count(result.diagnostics.filter(function (d) { return d.severity === 'error'; }).length, 'error')
          + '. Nothing is compiled until they are solved.';
        bad = true;
      } else {
        var notes = result.diagnostics.length;
        var functions = result.functions && result.functions.length
          ? ' (main and ' + count(result.functions.length, 'function') + ': ' + result.functions.map(function (f) { return f.name; }).join(', ') + ')' : '';
        text = count(result.lines.length, 'line') + ' of C++' + functions + (notes ? ', with ' + count(notes, 'note') + ' about the diagram below the code.' : '. The diagram has no problems.');
        if (state.saved) text += ' Saved to ' + state.saved + '.';
      }
      status.textContent = text;
      status.title = text;
      status.classList.toggle('fccBad', bad);
    }

    function renderCompiler() {
      var result = state.result;
      var shown = (state.messages || []).filter(function (m) { return m.severity !== 'note'; }); // g++ notes explain the message before them
      var errors = shown.filter(function (m) { return m.severity === 'error'; }).length;
      var warnings = shown.filter(function (m) { return m.severity === 'warning'; }).length;
      var text;
      if (state.compiling) text = 'Compiling…';
      else if (state.problem) text = 'Compiler: the helper is not available';
      else if (!result || !result.ok) text = 'Compiler: nothing to compile';
      else if (state.messages === null) text = settings.compile ? 'Compiler' : 'Compiler: off ("Compile on change" is not ticked)';
      else text = 'Compiler: ' + (errors + warnings === 0 ? (state.built === false ? 'failed' : 'no errors, no warnings') : [errors ? count(errors, 'error') : '', warnings ? count(warnings, 'warning') : ''].filter(Boolean).join(', '));
      arrow.textContent = settings.compilerOpen ? '▾' : '▸';
      summary.textContent = text;

      messagesBox.style.display = settings.compilerOpen ? '' : 'none';
      if (!settings.compilerOpen) return;
      var list;
      if (state.problem) {
        list = [{ severity: 'error', text: state.problem }];
      } else if (state.built === false && shown.length === 0) {
        // A build that failed and said nothing the panel could read: one error, so that it does not pass for success.
        list = [{ severity: 'error', text: 'The build failed without a message the panel could read.' }];
      } else {
        list = shown.map(function (message) {
          var entry = message.line > 0 && result ? result.lines[message.line - 1] : null;
          return {
            severity: message.severity,
            where: message.line > 0 ? message.line + ':' + message.column : '',
            text: message.text,
            node: entry ? entry.node : null,
            page: entry ? entry.page : null,
            line: entry && entry.node ? message.line : 0
          };
        });
      }
      renderList(messagesBox, list, 'fccMessage');
      if (!list.length) {
        messagesBox.style.display = ''; // renderList hides an empty box; the sentence below is what is shown then
        messagesBox.appendChild(element('div', 'fccEmpty', result && result.ok && state.messages !== null
          ? 'g++ had nothing to say about this code.'
          : 'Errors and warnings of the compiler appear here, under the code.'));
      }
    }

    function render() {
      var page = ui.currentPage;
      pageLabel.textContent = page && page.getName ? page.getName() : '';
      pageLabel.title = 'The C++ of this page' + (pageLabel.textContent ? ': ' + pageLabel.textContent : '');
      renderCode();
      renderIssues();
      renderStatus();
      renderCompiler();
      renderRun();
    }

    // What the last run gave: its output, then one line on how it ended.
    function renderRun() {
      var result = state.result;
      runButton.disabled = state.running || !result || !result.ok;
      outputBox.textContent = '';
      outputBox.classList.toggle('fccStale', Boolean(state.ran) && state.ranCode !== state.code);
      if (state.running) {
        outputBox.appendChild(element('span', 'fccEnd', 'Running…'));
        return;
      }
      var ran = state.ran;
      if (!ran) {
        outputBox.appendChild(element('span', 'fccEnd', result && result.ok ? 'Run compiles the program and runs it once, with the input above.' : 'There is no program to run yet.'));
        return;
      }
      if (ran.problem) {
        outputBox.appendChild(element('span', 'fccEnd fccBad', ran.problem));
        return;
      }
      var answer = ran.answer;
      if (!answer.compiled) {
        outputBox.appendChild(element('span', 'fccEnd fccBad', 'It did not compile, so it did not run: the compiler panel says why.'));
        return;
      }
      var run = answer.run || {};
      if (run.stdout) outputBox.appendChild(element('span', '', run.stdout));
      if (run.stderr) outputBox.appendChild(element('span', 'fccStderr', run.stderr));
      var end = endOf(run, answer.limits || {});
      var text = ((run.stdout || run.stderr) && !/\n$/.test(run.stdout + run.stderr) ? '\n' : '') + end.text
        + (state.ranCode !== state.code ? ' The code has changed since this run.' : '');
      outputBox.appendChild(element('span', end.bad ? 'fccEnd fccBad' : 'fccEnd', text));
    }

    // One sentence on how a run ended, and whether that is bad news.
    function endOf(run, limits) {
      var seconds = function (ms) { return (Math.round(ms / 100) / 10) + ' s'; };
      if (run.timedOut) return { bad: true, text: 'Stopped after ' + seconds(limits.wallMs || run.durationMs) + ': that is as long as a program may run.' };
      if (run.truncated) return { bad: true, text: 'Stopped: it wrote more than ' + Math.round((limits.outputBytes || 0) / 1024) + ' KiB, as much as the panel shows. What it wrote first is above.' };
      if (run.cpuLimit) return { bad: true, text: 'Stopped: it used ' + (limits.cpuSeconds || '?') + ' s of processor time, as much as a program may use.' };
      if (run.fileLimit) return { bad: true, text: 'Stopped: it wrote a file larger than a program may write.' };
      if (run.signal) return { bad: true, text: 'It ended with the signal ' + run.signal + (run.signal === 'SIGSEGV' ? ' (it read or wrote memory that is not its own)' : run.signal === 'SIGABRT' ? ' (it gave up, for example on an exception it did not catch)' : '') + ', after ' + seconds(run.durationMs) + '.' };
      return { bad: run.status !== 0, text: 'It ended with status ' + run.status + ' after ' + seconds(run.durationMs) + '.' };
    }

    // ---- the code ------------------------------------------------------------------------

    // The shapes on the page: vertices that are not layers.
    function shapeCount() {
      var model = graph.model;
      var count = 0;
      for (var id in model.cells) {
        var cell = model.cells[id];
        if (cell.vertex && cell.parent && cell.parent !== model.root) count++;
      }
      return count;
    }

    // The open page as it is now, uncompressed: the text of a <mxGraphModel> element.
    function currentPageXml() {
      var model = ui.editor.getGraphXml(true);
      return typeof model === 'string' ? model : mxUtils.getXml(model, '\n');
    }

    // Every page of the file, [{ key, name, xml }], or null for a file of one page. The
    // open page comes from the live model; another from its root, encoded as draw.io
    // does it (getPageXmlForDiff), or from its stored <diagram> node when it has no root.
    function editorPages() {
      if (!ui.pages || ui.pages.length < 2) return null;
      return ui.pages.map(function (page) {
        var xml = '';
        if (page === ui.currentPage) xml = currentPageXml();
        else if (page.root) xml = mxUtils.getXml(new mxCodec(mxUtils.createXmlDocument()).encode(new mxGraphModel(page.root)), '\n');
        else if (page.node) xml = mxUtils.getXml(page.node, '\n');
        return { key: page.getId(), name: page.getName ? page.getName() : '', xml: xml };
      });
    }

    function regenerate() {
      clearTimeout(state.timer);
      state.timer = 0;
      if (settings.hidden) return;
      var page = ui.currentPage;
      state.failed = '';
      try {
        var pages = editorPages();
        if (shapeCount() === 0) {
          // An empty page of a file with function pages still shows the program of the others.
          state.result = null;
          if (pages) {
            var others = FCC.generatePages(pages, { main: currentPageId(), fallback: state.mainPage });
            if (others.functions && others.functions.length) {
              state.result = others;
              if (others.main !== undefined && others.main !== null) state.mainPage = others.main;
            }
          }
        } else {
          if (pages) {
            // Several pages: one program when some of them are functions (docs/FUNCTIONS.md).
            state.result = FCC.generatePages(pages, { main: currentPageId(), fallback: state.mainPage });
            if (state.result.main !== undefined && state.result.main !== null) state.mainPage = state.result.main;
          } else {
            state.result = FCC.generate(currentPageXml(), { name: page && page.getName ? page.getName() : '' });
          }
        }
      } catch (e) {
        state.failed = 'FCC could not read the page: ' + e.message;
        state.result = null;
      }
      var code = state.result && state.result.ok ? state.result.code : '';
      if (code !== state.code) {
        // What the helper said was about other code.
        state.sequence++;
        state.compiling = false;
        state.messages = null;
        state.built = null;
        state.problem = '';
        state.saved = '';
        state.highlight = 0;
        clearTimeout(state.compileTimer);
        if (code !== '') {
          if (settings.compile) state.compileTimer = setTimeout(compile, 500);
          if (settings.autosave) save();
        }
      }
      state.code = code;
      render();
    }

    function compile() {
      var result = state.result;
      if (!result || !result.ok) return;
      var sequence = ++state.sequence;
      state.compiling = true;
      state.problem = '';
      renderCompiler();
      ask('compile', { code: result.code }).then(function (answer) {
        if (sequence !== state.sequence) return; // the code changed meanwhile
        state.compiling = false;
        state.messages = answer.messages;
        state.built = typeof answer.ok === 'boolean' ? answer.ok : null;
        renderCompiler();
        renderStatus();
      }).catch(function (e) {
        if (sequence !== state.sequence) return;
        state.compiling = false;
        state.messages = null;
        state.built = null;
        state.problem = e.message;
        renderCompiler();
        renderStatus();
      });
    }

    // Compiles and runs the program once, with the input box on its stdin: on a click of Run only.
    function run() {
      var result = state.result;
      if (!result || !result.ok || state.running) return;
      var sequence = ++state.runSequence;
      var code = result.code;
      state.running = true;
      renderRun();
      ask('run', { code: code, input: inputBox.value }).then(function (answer) {
        if (sequence !== state.runSequence) return;
        state.running = false;
        state.ran = { answer: answer };
        state.ranCode = code;
        if (code === state.code) {
          // What g++ said about this code is what the compiler panel shows as well.
          state.messages = answer.messages || [];
          state.built = answer.compiled;
          state.problem = '';
          renderCompiler();
          renderStatus();
        }
        renderRun();
      }).catch(function (e) {
        if (sequence !== state.runSequence) return;
        state.running = false;
        state.ran = { problem: e.message };
        state.ranCode = code;
        renderRun();
      });
    }

    // Writes the code as <title of the diagram, or of the page>.cpp, through the helper.
    function save() {
      var result = state.result;
      if (!result || !result.ok) return null;
      var file = ui.getCurrentFile ? ui.getCurrentFile() : null;
      var title = file && file.getTitle ? file.getTitle() : '';
      var name = title || (ui.currentPage && ui.currentPage.getName ? ui.currentPage.getName() : '') || 'flowchart';
      return ask('save', { name: name, code: result.code }).then(function (answer) {
        state.saved = answer.path;
        state.problem = '';
        renderStatus();
      }).catch(function (e) {
        state.problem = e.message;
        renderStatus();
        renderCompiler();
      });
    }

    function copy() {
      if (!state.result || !state.result.ok || !navigator.clipboard) return;
      navigator.clipboard.writeText(state.result.code).then(function () {
        copyButton.textContent = 'Copied';
        setTimeout(function () { copyButton.textContent = 'Copy'; }, 1200);
      }, function () { // the page was not allowed to write the clipboard
        copyButton.textContent = 'Not copied';
        setTimeout(function () { copyButton.textContent = 'Copy'; }, 1200);
      });
    }

    // A selected shape marks its first line in the code.
    function followSelection() {
      var result = state.result;
      var cells = graph.getSelectionCells();
      if (settings.hidden || !result || !result.ok || cells.length !== 1) return;
      var open = currentPageId();
      var index = result.lines.findIndex(function (line) {
        return line.node === cells[0].id && !line.declaration && (line.page === undefined || line.page === null || line.page === open);
      });
      if (index < 0) return;
      state.highlight = index + 1;
      mark();
      if (lineNodes[index]) lineNodes[index].scrollIntoView({ block: 'nearest' });
    }

    var watchedWindow = null; // the Format window that placeFloating listens to
    // Keeps Sketch/Minimal floating Format window and Sketch bars clear of the panel.
    function placeFloating() {
      var width = settings.hidden ? 0 : (panel.getBoundingClientRect().width || settings.width);
      if (grid.style && grid.style.setProperty) {
        if (settings.hidden) grid.style.removeProperty('--fcc-width');
        else grid.style.setProperty('--fcc-width', width + 'px');
      }
      var formatWindow = ui.formatWindow ? ui.formatWindow.window : null;
      // draw.io may create it long after the plugin started, on its first use.
      if (formatWindow && formatWindow !== watchedWindow && formatWindow.addListener) {
        watchedWindow = formatWindow;
        formatWindow.addListener(mxEvent.SHOW, placeFloating);
      }
      var fw = formatWindow ? formatWindow.div : null;
      if (!fw || fw.style.display === 'none') return;
      var panelLeft = panel.getBoundingClientRect().left;
      var rect = fw.getBoundingClientRect();
      if (!settings.hidden && panelLeft > 0 && rect.width > 0 && rect.right > panelLeft - 12) {
        if (!('fccSavedLeft' in fw.dataset)) fw.dataset.fccSavedLeft = fw.style.left || '';
        fw.style.left = Math.max(10, Math.round(panelLeft - rect.width - 12)) + 'px';
      } else if (settings.hidden && 'fccSavedLeft' in fw.dataset) {
        fw.style.left = fw.dataset.fccSavedLeft;
        delete fw.dataset.fccSavedLeft;
      }
    }

    function setHidden(hidden) {
      settings.hidden = hidden;
      storeSettings(settings);
      panel.style.display = hidden ? 'none' : '';
      grid.style.gridTemplateColumns = hidden ? '' : GRID_WITH_PANEL;
      if (hidden) {
        // What was waiting was for a panel that is not there now; showing it reads the page afresh.
        clearTimeout(state.timer);
        clearTimeout(state.compileTimer);
        state.timer = 0;
        state.compileTimer = 0;
      }
      ui.refresh(true); // the diagram takes the width back, or gives it up
      placeFloating();
      if (!hidden) regenerate();
    }

    function toggleCompiler() {
      settings.compilerOpen = !settings.compilerOpen;
      storeSettings(settings);
      renderCompiler();
    }

    // ---- wiring --------------------------------------------------------------------------

    compileButton.addEventListener('click', compile);
    runButton.addEventListener('click', run);
    copyButton.addEventListener('click', copy);
    saveButton.addEventListener('click', save);
    hideButton.addEventListener('click', function () { setHidden(true); });
    compilerHead.addEventListener('click', toggleCompiler);

    // The width of the panel: dragged at its left edge.
    grip.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      var right = panel.getBoundingClientRect().right;
      var frame = 0;
      var move = function (e) {
        settings.width = Math.max(280, Math.min(right - e.clientX, window.innerWidth - 260));
        panel.style.width = settings.width + 'px';
        if (!frame) frame = requestAnimationFrame(function () { frame = 0; ui.refresh(true); placeFloating(); });
      };
      var up = function () {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        storeSettings(settings);
        ui.refresh(true);
        placeFloating();
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      move(e);
    });

    var action = ui.actions.addAction('fcc', function () { setHidden(!settings.hidden); });
    action.setToggleAction(true);
    action.setSelectedCallback(function () { return !settings.hidden; });
    mxResources.parse('fcc=FCC panel');
    // In a draw.io without a toolbar or without the Extras menu (a chromeless one) the action is what is left.
    var extras = ui.menus ? ui.menus.get('extras') : null;
    if (extras && extras.funct) {
      var oldExtras = extras.funct;
      extras.funct = function (menu, parent) {
        oldExtras.apply(this, arguments);
        ui.menus.addMenuItems(menu, ['-', 'fcc'], parent);
      };
    }
    // Sketch and Minimal hide the Extras menu; hook their Diagram menu instead.
    var diagramMenu = ui.menus && grid.classList && grid.classList.contains('geSimple') ? ui.menus.get('diagram') : null;
    if (diagramMenu && diagramMenu.funct) {
      var oldDiagramMenu = diagramMenu.funct;
      diagramMenu.funct = function (menu, parent) {
        oldDiagramMenu.apply(this, arguments);
        ui.menus.addMenuItems(menu, ['-', 'fcc'], parent);
      };
    }

    var toolbarButton = element('a', 'fccToolbarButton', 'FCC');
    toolbarButton.title = 'Show or hide the FCC panel';
    toolbarButton.addEventListener('click', function (e) {
      e.preventDefault();
      setHidden(!settings.hidden);
    });
    // The toolbar is a flex row; the button goes in front of its last group
    // (Fullscreen, Format, Collapse), not on top of it. Sketch/Minimal hide it
    // and use .geSketchMainMenu or .geMenubarContainer instead.
    var toolbarShown = ui.toolbarContainer && (!document.contains || document.contains(ui.toolbarContainer))
      && (typeof getComputedStyle !== 'function' || getComputedStyle(ui.toolbarContainer).display !== 'none');
    if (toolbarShown) {
      var toolbarEnd = ui.toolbarContainer.querySelector('.geToolbarEnd');
      if (toolbarEnd) ui.toolbarContainer.insertBefore(toolbarButton, toolbarEnd);
      else ui.toolbarContainer.appendChild(toolbarButton);
    } else {
      var sketchBar = grid.querySelector('.geSketchMainMenu');
      var simpleBar = sketchBar ? null : (ui.menubarContainer || grid.querySelector('.geMenubarContainer'));
      if (sketchBar) sketchBar.appendChild(toolbarButton);
      else if (simpleBar) {
        var anchor = simpleBar.querySelector('.geStatus') || simpleBar.querySelector('.geButtonContainer');
        if (anchor && anchor.parentNode === simpleBar) simpleBar.insertBefore(toolbarButton, anchor);
        else simpleBar.appendChild(toolbarButton);
      }
    }
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('resize', placeFloating);
    }

    graph.model.addListener(mxEvent.CHANGE, function () {
      // Typing and dragging change the model in bursts: wait for the end of one.
      if (!state.timer) state.timer = setTimeout(regenerate, 250);
    });
    graph.selectionModel.addListener(mxEvent.CHANGE, followSelection);
    ['pageSelected', 'pageRenamed', 'pageMoved', 'fileLoaded', 'fileCreated'].forEach(function (name) {
      ui.addListener(name, regenerate);
    });

    setHidden(settings.hidden);
  }

  Draw.loadPlugin(function (ui) {
    FCC.ui = ui; // the editor this plugin is in, for checks from the console
    try {
      install(ui);
    } catch (e) {
      if (window.console) console.log('FCC plugin could not start:', e);
    }
  });
}());
