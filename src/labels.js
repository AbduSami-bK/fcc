/*
 * labels.js - the text of a shape, turned into C++.
 *
 * Shape text is written in a small convention on top of C++:
 *   process     raw C++ statements, one per line ("int sum = 0", "sum += i")
 *   decision    a C++ condition ("i <= n"); a trailing "?" is ignored
 *   input/output  "input a, b"  ->  std::cin >> a >> b;
 *                 "print "Sum = ", sum"  ->  std::cout << "Sum = " << sum << '\n';
 *               text that already starts with cin/cout/printf/... is copied as C++.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FCC = root.FCC || {};
    root.FCC.labels = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const HTML_NAMED = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
    ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', copy: '\u00a9', reg: '\u00ae',
    deg: '\u00b0', times: '\u00d7', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026'
  };
  const HTML_ENTITY = /&#x([0-9a-fA-F]+);|&#([0-9]+);|&([a-zA-Z][a-zA-Z0-9]*);/g;
  // Tags that end a line of text when the markup is stripped.
  const BLOCK_TAGS = new Set(['div', 'p', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'tr', 'table', 'blockquote', 'pre', 'section', 'article', 'header', 'footer', 'address',
    'dt', 'dd', 'hr', 'br']);
  const TRUE_WORDS = new Set(['yes', 'y', 'true', 't', '1']);
  const FALSE_WORDS = new Set(['no', 'n', 'false', 'f', '0']);
  const INPUT_VERBS = new Set(['input', 'read', 'enter', 'get', 'ask', 'in']);
  const OUTPUT_VERBS = new Set(['print', 'output', 'out', 'show', 'display', 'write', 'say', 'echo', 'put']);
  const IDENTIFIER = /^[A-Za-z_]\w*$/;
  const RAW_IO = /^(std::)?(cin|cout|cerr)\b|^(getline|printf|scanf|puts|putchar|fgets)\s*\(/;
  const START_WORDS = new Set(['start', 'begin']);
  const END_WORDS = new Set(['end', 'stop', 'exit', 'finish', 'halt', 'return']);

  function decodeHtmlEntities(text) {
    if (!text.includes('&')) return text;
    return text.replace(HTML_ENTITY, (whole, hex, dec, name) => {
      if (whole[1] !== '#') {
        return Object.prototype.hasOwnProperty.call(HTML_NAMED, name) ? HTML_NAMED[name] : whole;
      }
      const point = parseInt(hex || dec, hex ? 16 : 10);
      if (!Number.isFinite(point) || point > 0x10FFFF || (point >= 0xD800 && point <= 0xDFFF)) return whole;
      try {
        return point > 0xFFFF ? String.fromCodePoint(point) : String.fromCharCode(point);
      } catch (e) {
        return whole;
      }
    });
  }

  // Removes markup. Block tags and <br> become new lines, other tags become spaces.
  function stripTags(html) {
    let out = '';
    let i = 0;
    while (i < html.length) {
      if (html[i] !== '<') { out += html[i++]; continue; }
      if (!/[A-Za-z/!]/.test(html[i + 1] || '')) { out += '<'; i++; continue; }
      i += html[i + 1] === '/' ? 2 : 1;
      let name = '';
      while (i < html.length && /[A-Za-z0-9]/.test(html[i])) name += html[i++];
      let quote = null;
      while (i < html.length) {
        const ch = html[i++];
        if (quote) { if (ch === quote) quote = null; }
        else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
      }
      out += BLOCK_TAGS.has(name.toLowerCase()) ? '\n' : ' ';
    }
    return out;
  }

  // The visible text of a label as a list of trimmed, non-empty lines.
  function plainLines(value, isHtml) {
    let text = String(value == null ? '' : value);
    if (isHtml) text = decodeHtmlEntities(stripTags(text));
    return text.split(/\r\n?|\n/)
      .map((line) => line.replace(/[\u00a0]+/g, ' ').trim())
      .filter((line) => line !== '');
  }

  // Appends ";" unless the line already ends in one, or opens/closes a block.
  function asStatement(line) {
    const text = line.trim();
    if (text === '') return '';
    return /[;{}]$/.test(text) ? text : `${text};`;
  }

  function processLines(lines) {
    return lines.map(asStatement).filter((text) => text !== '');
  }

  // Splits "a, "text", f(x, y) and b" at top-level commas and the word "and".
  function splitItems(text) {
    const items = [];
    let current = '';
    let quote = null;
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        current += ch;
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
      } else if ('([{'.includes(ch)) {
        depth++;
        current += ch;
      } else if (')]}'.includes(ch)) {
        depth--;
        current += ch;
      } else if (ch === ',' && depth === 0) {
        items.push(current.trim());
        current = '';
      } else if (depth === 0 && /^\s+and\s+/i.test(text.slice(i))) {
        items.push(current.trim());
        current = '';
        i += /^\s+and\s+/i.exec(text.slice(i))[0].length - 1;
      } else {
        current += ch;
      }
    }
    items.push(current.trim());
    return items.filter((item) => item !== '');
  }

  // "text" is already a C++ string. 'text' is pseudo-code: \' is an escaped quote, other
  // backslash sequences (\n, \t ...) are kept, and a double quote becomes \".
  function unquote(item) {
    const quote = item[0];
    if (quote !== '"' && quote !== "'") return null;
    if (item.length < 2 || item[item.length - 1] !== quote) return null;
    const inner = item.slice(1, -1);
    if (quote === '"') return inner;
    return inner.replace(/\\(.)/g, (whole, ch) => (ch === "'" ? "'" : whole)).replace(/"/g, '\\"');
  }

  // Adds std:: to bare cin, cout, cerr and endl in copied C++.
  function qualify(text) {
    return text.replace(/(?<![\w:.])(cin|cout|cerr|endl)\b/g, 'std::$1');
  }

  function truthOf(lines) {
    const text = lines.join(' ').toLowerCase().replace(/[?!.:\s]+$/, '');
    if (TRUE_WORDS.has(text)) return true;
    if (FALSE_WORDS.has(text)) return false;
    return null;
  }

  function terminatorWord(lines) {
    return lines.length === 1 ? lines[0].toLowerCase().replace(/[?!.:\s]+$/, '') : '';
  }

  // How an input/output shape behaves: 'input' or 'output'.
  function ioMode(lines, hint) {
    if (hint) return hint;
    const line = (lines[0] || '').trim();
    const match = /^([A-Za-z]+)\s*[:\-]?\s*(.*)$/.exec(line);
    if (match) {
      if (INPUT_VERBS.has(match[1].toLowerCase())) return 'input';
      if (OUTPUT_VERBS.has(match[1].toLowerCase())) return 'output';
    }
    const items = splitItems(line);
    return items.length > 0 && items.every((item) => IDENTIFIER.test(item)) ? 'input' : 'output';
  }

  /*
   * Turns the lines of an input/output shape into C++ statements.
   * nextIsInput: the next shape reads input, so output does not end with a newline (a prompt).
   * Returns { code: [statements], notes: [messages] }.
   */
  function ioLines(lines, hint, nextIsInput) {
    const code = [];
    const notes = [];
    for (const raw of lines) {
      const line = raw.trim().replace(/;$/, '');
      if (RAW_IO.test(line)) { code.push(`${qualify(line)};`); continue; }
      const match = /^([A-Za-z]+)\s*[:\-]?\s*(.*)$/.exec(line);
      let mode = null;
      if (match) {
        if (INPUT_VERBS.has(match[1].toLowerCase())) mode = 'input';
        else if (OUTPUT_VERBS.has(match[1].toLowerCase())) mode = 'output';
      }
      const rest = mode ? match[2] : line;
      if (!mode) {
        mode = ioMode([line], null);
        if (!hint) notes.push(`"${raw}" has no input/output keyword, so it is treated as ${mode}. Start the text with "input" or "print" to choose.`);
        if (hint) mode = hint;
      }
      const items = splitItems(rest);
      if (items.length === 0) { notes.push('An input/output shape has no text and produces no code.'); continue; }
      if (mode === 'output') {
        let out = 'std::cout';
        for (const item of items) {
          const literal = unquote(item);
          out += ` << ${literal === null ? item : `"${literal}"`}`;
        }
        if (!nextIsInput) out += ` << '\\n'`;
        code.push(`${out};`);
      } else {
        // Consecutive variables are read in one statement; text in between is printed as a prompt.
        let chain = '';
        const flush = () => {
          if (chain !== '') { code.push(`std::cin >> ${chain};`); chain = ''; }
        };
        for (const item of items) {
          const literal = unquote(item);
          if (literal === null) chain += chain === '' ? item : ` >> ${item}`;
          else { flush(); code.push(`std::cout << "${literal}";`); }
        }
        flush();
      }
    }
    return { code, notes };
  }

  // The condition of a decision shape: its lines joined, without a trailing question mark.
  function condition(lines) {
    return lines.join(' ').replace(/[?\uFF1F]+$/, '').trim();
  }

  // "a < b" -> "a >= b" for one simple comparison; anything else is wrapped in !(...).
  function negate(text) {
    const ops = text.match(/==|!=|<=|>=|<|>/g) || [];
    if (ops.length === 1 && !/[!&|]/.test(text.replace(ops[0], ''))) {
      const inverse = { '==': '!=', '!=': '==', '<': '>=', '<=': '>', '>': '<=', '>=': '<' };
      return text.replace(ops[0], inverse[ops[0]]);
    }
    // "!(...)" is simply the inside: negating twice gives the original condition.
    const wrapped = /^!\s*\((.+)\)$/.exec(text);
    return wrapped ? wrapped[1] : `!(${text})`;
  }

  const KEYWORDS = new Set(['return', 'if', 'else', 'while', 'for', 'do', 'switch', 'case', 'default',
    'break', 'continue', 'goto', 'sizeof', 'new', 'delete', 'throw', 'try', 'catch', 'using',
    'namespace', 'typedef', 'struct', 'class', 'enum', 'cin', 'cout', 'cerr', 'endl', 'this']);
  // "int x = 1", "unsigned long n, m", "std::string s", "std::vector<int> v(10)": a type, then names.
  const DECLARATION = /^((?:(?:const|constexpr|static|unsigned|signed|long|short)\s+)*)([A-Za-z_][\w:]*(?:<[^<>]*>)?)[\s&*]+(.+)$/;

  /*
   * The variables declared by statements: the first name of every declarator.
   * Lines that are not declarations (assignments, calls, return ...) declare nothing.
   */
  function declaredNames(lines) {
    const names = [];
    for (const raw of lines) {
      const match = DECLARATION.exec(raw.trim().replace(/;$/, ''));
      if (!match || KEYWORDS.has(match[2])) continue;
      for (const declarator of splitItems(match[3])) {
        const id = /^[&*\s]*([A-Za-z_]\w*)/.exec(declarator);
        if (id) names.push(id[1]);
      }
    }
    return names;
  }

  /*
   * The variables an input/output shape reads: the bare identifiers of its
   * input lines, and the target of a copied "cin >> x" or "getline(cin, x)".
   */
  function inputVariables(lines, hint) {
    const vars = [];
    for (const raw of lines) {
      const line = raw.trim().replace(/;$/, '');
      if (RAW_IO.test(line)) {
        const chained = />>\s*([A-Za-z_]\w*)/g;
        let target = chained.exec(line);
        while (target) { vars.push(target[1]); target = chained.exec(line); }
        const line_ = /getline\s*\(\s*(?:std::)?cin\s*,\s*([A-Za-z_]\w*)/.exec(line);
        if (line_) vars.push(line_[1]);
        continue;
      }
      const match = /^([A-Za-z]+)\s*[:\-]?\s*(.*)$/.exec(line);
      let verb = null;
      if (match) {
        if (INPUT_VERBS.has(match[1].toLowerCase())) verb = 'input';
        else if (OUTPUT_VERBS.has(match[1].toLowerCase())) verb = 'output';
      }
      let mode = verb || ioMode([line], null);
      if (hint) mode = hint;
      if (mode !== 'input') continue;
      for (const item of splitItems(verb ? match[2] : line)) {
        if (IDENTIFIER.test(item)) vars.push(item);
      }
    }
    return vars;
  }

  // True when a statement compares the variable with a string literal, so the variable is text.
  function comparedWithString(name, statements) {
    const pattern = new RegExp(`(^|[^\\w.])${name}\\s*(?:==|!=)\\s*("|')|("|')\\s*(?:==|!=)\\s*${name}(?![\\w])`);
    return statements.some((text) => pattern.test(text));
  }

  return {
    plainLines, processLines, splitItems, truthOf, ioMode, ioLines, condition, negate,
    terminatorWord, START_WORDS, END_WORDS, asStatement, qualify, declaredNames, inputVariables,
    comparedWithString
  };
}));
