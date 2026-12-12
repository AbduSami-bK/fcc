'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const xml = require('../src/xml');

const DRAWIO = `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="fcc" version="32.8.0" type="device">
  <diagram id="p1" name="Page-1">
    <mxGraphModel dx="800" page="1">
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />
        <mxCell id="q" value="&lt;span style=&quot;font-size: 11px&quot;&gt;i &amp;lt;= n?&lt;/span&gt;" style="rhombus;whiteSpace=wrap;html=1;" vertex="1" parent="1">
          <mxGeometry x="40" y="20" width="120" height="60" as="geometry" />
        </mxCell>
        <!-- a comment with <tags> inside -->
        <mxCell id="e" style="edgeStyle=orthogonalEdgeStyle;html=1;" edge="1" parent="1" source="q" target="q">
          <mxGeometry relative="1" as="geometry" />
        </mxCell>
        <object label="wrapped" placeholder="1" id="w">
          <mxCell style="rounded=0;" vertex="1" parent="1" />
        </object>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
`;

test('parses elements, attributes and nesting like the DOM subset we use', () => {
  const doc = xml.parseXml(DRAWIO);
  assert.equal(doc.nodeType, 9);
  assert.equal(doc.documentElement.nodeName, 'mxfile');
  const diagrams = doc.documentElement.getElementsByTagName('diagram');
  assert.equal(diagrams.length, 1);
  assert.equal(diagrams[0].getAttribute('name'), 'Page-1');
  const model = diagrams[0].getElementsByTagName('mxGraphModel')[0];
  assert.equal(model.getAttribute('page'), '1');
  assert.equal(model.getAttribute('missing'), null);
  // Finds descendants at any depth and keeps document order.
  const cells = doc.documentElement.getElementsByTagName('mxCell');
  assert.deepEqual(cells.map((c) => c.getAttribute('id')), ['0', '1', 'q', 'e', null]);
  assert.equal(cells[3].parentNode.nodeName, 'root');
  assert.equal(cells[4].parentNode.nodeName, 'object');
  assert.equal(cells[4].getAttribute('id'), null);
  assert.equal(cells[0].childNodes.length, 0);
});

test('decodes XML entities in attribute values and text', () => {
  const doc = xml.parseXml(DRAWIO);
  const q = doc.documentElement.getElementsByTagName('mxCell')[2];
  // XML-decoded once: this is the HTML source of the label, decoded again by labels.js.
  assert.equal(q.getAttribute('value'), '<span style="font-size: 11px">i &lt;= n?</span>');
  const wrapped = doc.documentElement.getElementsByTagName('object')[0];
  assert.equal(wrapped.getAttribute('label'), 'wrapped');
});

test('collects text content and CDATA, and skips comments and processing instructions', () => {
  const doc = xml.parseXml(
    '<?xml version="1.0"?><a>x<c/>y<![CDATA[<raw> & text]]><b>z&amp;w</b></a>');
  assert.equal(doc.documentElement.textContent, 'xy<raw> & textz&w');
  const nested = xml.parseXml('<a> <!-- c -->  <b>t</b>\n</a>');
  assert.equal(nested.documentElement.getElementsByTagName('b')[0].textContent, 't');
});

test('decodeEntities handles numeric references, including ones outside the BMP', () => {
  assert.equal(xml.decodeEntities('a&#xa;b&#10;c&#x41;d&#65;'), 'a\nb\ncAdA');
  assert.equal(xml.decodeEntities('&#x1F600;'), '\u{1F600}');
  assert.equal(xml.decodeEntities('&apos;&quot;&lt;&gt;&amp;'), '\'"<>&');
  assert.equal(xml.decodeEntities('plain & text'), 'plain & text');
  assert.throws(() => xml.decodeEntities('&bogus;'), /Unknown XML entity/);
  assert.throws(() => xml.decodeEntities('&#xD800;'), /Invalid XML character reference/);
});

test('rejects malformed XML with a line number', () => {
  assert.throws(() => xml.parseXml('<a><b></a>'), /line 1: unexpected closing tag <\/a>/);
  assert.throws(() => xml.parseXml('<a><b>'), /unclosed element <b>/);
  assert.throws(() => xml.parseXml('<a x=1 />'), /line 1: expected a quoted value/);
  assert.throws(() => xml.parseXml('<a>x</a>y'), /text outside the root element/);
  assert.throws(() => xml.parseXml('   '), /no root element/);
  assert.throws(() => xml.parseXml(null), TypeError);
  assert.throws(() => xml.parseXml('<a>\n\n<b></c></a>'), /line 3: unexpected closing tag/);
});

test('accepts self-closing, single-quoted and empty-element forms draw.io writes', () => {
  const doc = xml.parseXml("<r><a x='1' y='two words'/><b/><c></c></r>");
  const [a, b, c] = doc.documentElement.childNodes;
  assert.equal(a.getAttribute('y'), 'two words');
  assert.equal(b.childNodes.length, 0);
  assert.equal(c.childNodes.length, 0);
  assert.equal(doc.documentElement.childNodes.length, 3);
});
