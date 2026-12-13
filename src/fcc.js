/*
 * fcc.js - the entry point used by the CLI, the helper and the plugin.
 *
 * Node:   const fcc = require('./src/fcc'); fcc.generate(xmlString, { name })
 * Browser: window.FCC.parseXmlString / FCC.generateFromDocument / FCC.generateFromModel
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./xml'), require('./generate'), require('zlib'));
  } else {
    const api = factory(root.FCC.xml, root.FCC.generate, null);
    root.FCC.parseXmlString = api.parseXmlString;
    root.FCC.decompress = api.decompress;
    root.FCC.pages = api.pages;
    root.FCC.modelOf = api.modelOf;
    root.FCC.generate = api.generate;
    root.FCC.generateFromDocument = api.generateFromDocument;
    root.FCC.generateFromModel = api.generateFromModel;
  }
}(typeof self !== 'undefined' ? self : this, function (xml, generateModule, zlib) {
  'use strict';

  // An XML string -> document. The browser's DOMParser when there is one, xml.js otherwise.
  function parseXmlString(text) {
    if (typeof DOMParser === 'function') {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      const errors = doc.getElementsByTagName('parsererror');
      if (errors.length) throw new SyntaxError(`XML: ${errors[0].textContent.trim().slice(0, 300)}`);
      return doc;
    }
    return xml.parseXml(text);
  }

  function base64ToBytes(text) {
    const binary = atob(text.replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  // A compressed draw.io page: base64 of a raw-deflate stream of the
  // URI-encoded XML (draw.io writes base64(deflateRaw(encodeURIComponent(xml)))).
  function uriDecode(text) {
    try {
      return decodeURIComponent(text);
    } catch (e) {
      return text; // older writers stored the XML itself
    }
  }

  function decompress(text) {
    const bytes = base64ToBytes(String(text).trim());
    if (zlib) return uriDecode(zlib.inflateRawSync(bytes).toString('utf8'));
    if (typeof pako !== 'undefined') return uriDecode(new TextDecoder('utf-8').decode(pako.inflateRaw(bytes)));
    throw new Error('This draw.io page is compressed and FCC has no inflater here (pako is not loaded). Save the file with "Editable diagram" ticked, or use the FCC helper in the browser.');
  }

  // -> { model: <mxGraphModel> element, name: page name }
  function modelOf(doc, options) {
    const settings = options || {};
    const rootEl = doc.documentElement;
    if (!rootEl) throw new SyntaxError('XML: the document is empty');
    if (rootEl.nodeName === 'mxGraphModel') return { model: rootEl, name: '' };
    if (rootEl.nodeName !== 'mxfile') {
      throw new Error(`This is not a draw.io file: its root element is <${rootEl.nodeName}>.`);
    }
    const diagrams = Array.from(rootEl.getElementsByTagName('diagram'));
    if (diagrams.length === 0) throw new Error('This draw.io file has no pages.');
    let page = diagrams[0];
    if (settings.page !== undefined && settings.page !== null) {
      const wanted = String(settings.page);
      page = diagrams.find((d) => d.getAttribute('name') === wanted)
        || (/^\d+$/.test(wanted) ? diagrams[Number(wanted)] : undefined);
      if (!page) throw new Error(`There is no page "${wanted}". The pages are: ${diagrams.map((d) => d.getAttribute('name')).join(', ')}.`);
    }
    const name = page.getAttribute('name') || '';
    const inner = page.getElementsByTagName('mxGraphModel')[0];
    if (inner) return { model: inner, name };
    const text = page.textContent.trim();
    if (!text) throw new Error(`The page "${name}" is empty.`);
    return { model: parseXmlString(decompress(text)).documentElement, name };
  }

  // The pages of a draw.io document, in order: [{ index, name }].
  function pages(doc) {
    const rootEl = doc.documentElement;
    if (!rootEl) throw new SyntaxError('XML: the document is empty');
    if (rootEl.nodeName === 'mxGraphModel') return [{ index: 0, name: '' }];
    if (rootEl.nodeName !== 'mxfile') {
      throw new Error(`This is not a draw.io file: its root element is <${rootEl.nodeName}>.`);
    }
    return Array.from(rootEl.getElementsByTagName('diagram'))
      .map((diagram, index) => ({ index, name: diagram.getAttribute('name') || '' }));
  }

  const generateFromModel = (model, options) => generateModule.generateFromModel(model, options);

  const generateFromDocument = (doc, options) => {
    const page = modelOf(doc, options);
    return generateFromModel(page.model, Object.assign({}, options, { name: (options && options.name) || page.name }));
  };

  const generate = (text, options) => generateFromDocument(parseXmlString(text), options);

  return { parseXmlString, decompress, pages, modelOf, generate, generateFromDocument, generateFromModel };
}));
