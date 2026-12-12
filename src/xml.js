/*
 * xml.js - a small dependency-free XML reader with just enough DOM for draw.io files.
 *
 * Node has no built-in XML parser, so this module is used there. In the browser
 * the native DOMParser is used instead (see load.js); both give the generator
 * the same few properties: documentElement, nodeType, nodeName, childNodes,
 * parentNode, attributes, getAttribute(), getElementsByTagName(), textContent.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FCC = root.FCC || {};
    root.FCC.xml = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const XML_NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  const ENTITY = /&#x([0-9a-fA-F]+);|&#([0-9]+);|&([a-zA-Z][a-zA-Z0-9]*);/g;

  function decodeEntities(text) {
    if (!text.includes('&')) return text;
    return text.replace(ENTITY, (whole, hex, dec, name) => {
      if (whole[1] !== '#') {
        if (Object.prototype.hasOwnProperty.call(XML_NAMED, name)) return XML_NAMED[name];
        throw new SyntaxError(`Unknown XML entity &${name};`);
      }
      const point = parseInt(hex || dec, hex ? 16 : 10);
      if (!Number.isFinite(point) || point > 0x10FFFF || (point >= 0xD800 && point <= 0xDFFF)) {
        throw new SyntaxError(`Invalid XML character reference ${whole}`);
      }
      return point > 0xFFFF ? String.fromCodePoint(point) : String.fromCharCode(point);
    });
  }

  class Element {
    constructor(name) {
      this.nodeType = 1;
      this.nodeName = name;
      this.tagName = name;
      this.attributes = Object.create(null);
      this.childNodes = [];
      this.parentNode = null;
    }
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name)
        ? this.attributes[name] : null;
    }
    getElementsByTagName(name) {
      const found = [];
      const walk = (el) => {
        for (const child of el.childNodes) {
          if (child.nodeType === 1) {
            if (child.nodeName === name) found.push(child);
            walk(child);
          }
        }
      };
      walk(this);
      return found;
    }
    get textContent() {
      return this.childNodes.map((child) => child.textContent).join('');
    }
  }

  class Text {
    constructor(data) {
      this.nodeType = 3;
      this.nodeName = '#text';
      this.nodeValue = data;
      this.parentNode = null;
    }
    get textContent() { return this.nodeValue; }
  }

  // Parses one XML document. Throws SyntaxError (with the line number) on malformed input.
  function parseXml(source) {
    if (typeof source !== 'string') throw new TypeError('parseXml() expects a string');

    const length = source.length;
    const doc = { nodeType: 9, documentElement: null, childNodes: [] };
    let i = 0;
    let root = null;
    let open = null; // element being filled

    function fail(message) {
      const line = 1 + (source.slice(0, i).match(/\n/g) || []).length;
      throw new SyntaxError(`XML line ${line}: ${message}`);
    }
    function skipWhitespace() {
      while (i < length && /\s/.test(source[i])) i++;
    }
    function readName() {
      const start = i;
      while (i < length && !/[\s/>=]/.test(source[i])) i++;
      if (i === start) fail('expected a name');
      return source.slice(start, i);
    }
    function skipTo(close) {
      const at = source.indexOf(close, i + 2);
      if (at < 0) fail(`unterminated ${source.slice(i, i + 9)}`);
      i = at + close.length;
    }

    while (i < length) {
      if (source[i] === '<') {
        if (source.startsWith('<!--', i)) { skipTo('-->'); continue; }
        if (source.startsWith('<![CDATA[', i)) {
          const end = source.indexOf(']]>', i + 9);
          if (end < 0) fail('unterminated CDATA section');
          if (open) open.childNodes.push(new Text(source.slice(i + 9, end)));
          i = end + 3;
          continue;
        }
        if (source[i + 1] === '?' || source[i + 1] === '!') { skipTo(source[i + 1] === '?' ? '?>' : '>'); continue; }
        if (source[i + 1] === '/') {
          i += 2;
          const name = readName();
          skipWhitespace();
          if (source[i] !== '>') fail('expected ">"');
          i++;
          if (!open || open.nodeName !== name) fail(`unexpected closing tag </${name}>`);
          open = open.parentNode;
          continue;
        }
        if (!/[A-Za-z_]/.test(source[i + 1] || '')) fail('unexpected "<"');

        i++;
        const el = new Element(readName());
        let empty = false;
        for (;;) {
          skipWhitespace();
          if (i >= length) fail(`unterminated tag <${el.nodeName}>`);
          if (source[i] === '>') { i++; break; }
          if (source[i] === '/') {
            if (source[i + 1] !== '>') fail('expected ">"');
            i += 2;
            empty = true;
            break;
          }
          const attr = readName();
          skipWhitespace();
          if (source[i] !== '=') fail(`expected "=" after attribute "${attr}"`);
          i++;
          skipWhitespace();
          const quote = source[i];
          if (quote !== '"' && quote !== "'") fail(`expected a quoted value for attribute "${attr}"`);
          const start = ++i;
          while (i < length && source[i] !== quote) i++;
          if (i >= length) fail(`unterminated value for attribute "${attr}"`);
          el.attributes[attr] = decodeEntities(source.slice(start, i));
          i++;
        }
        (open || doc).childNodes.push(el);
        el.parentNode = open;
        if (!root) root = el;
        if (!empty) open = el;
        continue;
      }
      // Character data up to the next tag. Whitespace between tags (and after the root) is dropped.
      const end = source.indexOf('<', i);
      const raw = end < 0 ? source.slice(i) : source.slice(i, end);
      if (/\S/.test(raw)) {
        if (!open) fail('text outside the root element');
        if (end < 0) fail('unexpected end of document');
        const node = new Text(decodeEntities(raw));
        node.parentNode = open;
        open.childNodes.push(node);
      }
      if (end < 0) break;
      i = end;
    }
    if (open) fail(`unclosed element <${open.nodeName}>`);
    if (!root) throw new SyntaxError('XML: no root element');
    doc.documentElement = root;
    return doc;
  }

  return { parseXml, decodeEntities, Element, Text };
}));
