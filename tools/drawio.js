/*
 * drawio.js - writes a .drawio file from a short description.
 *
 * Used by the sample builder and by the tests, so every test flowchart is a
 * real draw.io file: HTML labels, edge labels as child cells, and the same
 * style strings draw.io itself writes.
 */
'use strict';

const STYLE = {
  start: 'ellipse;whiteSpace=wrap;html=1;',
  end: 'ellipse;whiteSpace=wrap;html=1;',
  process: 'rounded=1;whiteSpace=wrap;html=1;',
  call: 'shape=process;whiteSpace=wrap;html=1;backgroundOutline=1;',
  decision: 'rhombus;whiteSpace=wrap;html=1;',
  io: 'shape=parallelogram;perimeter=parallelogramPerimeter;whiteSpace=wrap;html=1;fixedSize=1;',
  title: 'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;rounded=0;',
  edge: 'edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;',
  edgeLabel: 'edgeLabel;html=1;align=center;verticalAlign=middle;resizable=0;points=[];'
};
const SIZE = {
  start: [120, 50], end: [120, 50], process: [160, 60], call: [180, 60], decision: [160, 80], io: [180, 60], title: [420, 30]
};

const xmlAttr = (text) => String(text)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const htmlText = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The ways draw.io stores a label: <br> lines, <div> lines, a font span, literal newlines.
function htmlLabel(text, style) {
  const lines = String(text).split('\n');
  if (style === 'raw') return lines.join(' ');
  if (style === 'span') return `<span style="font-size: 11px">${lines.map(htmlText).join('<br>')}</span>`;
  if (style === 'div') return lines.map((line) => `<div>${htmlText(line)}</div>`).join('');
  if (style === 'newline') return lines.map(htmlText).join('\n');
  return lines.map(htmlText).join('<br>');
}

/*
 * spec = { id, name, title, labelStyle, edgeLabels: 'child'|'attr',
 *          nodes: [{ id, kind, text, x, y, style?, labelStyle? }],
 *          edges: [{ id?, from, to, label? }] }
 * kind: 'start' | 'end' | 'process' | 'call' | 'decision' | 'io'
 * (call: the predefined-process shape, which calls a function: docs/FUNCTIONS.md)
 */
function buildDrawio(spec) {
  return buildDrawioPages([spec]);
}

// A file of several pages: one spec, as for buildDrawio, per page.
function buildDrawioPages(specs) {
  const out = [];
  out.push('<mxfile host="FCC" agent="FCC samples" version="32.8.0" type="device">');
  for (const spec of specs) diagram(spec, out);
  out.push('</mxfile>');
  return `${out.join('\n')}\n`;
}

function diagram(spec, out) {
  const labelStyle = spec.labelStyle || 'br';
  const childLabels = spec.edgeLabels !== 'attr';
  out.push(`  <diagram id="${spec.id || 'fcc-page'}" name="${xmlAttr(spec.name || 'Page-1')}">`);
  out.push('    <mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1"'
    + ' arrows="1" fold="1" page="1" pageScale="1" pageWidth="1100" pageHeight="850" math="0" shadow="0">');
  out.push('      <root>');
  out.push('        <mxCell id="0" />');
  out.push('        <mxCell id="1" parent="0" />');

  const vertex = (id, value, style, x, y, w, h, extra) => {
    out.push(`        <mxCell id="${id}" value="${xmlAttr(value)}" style="${style}" vertex="1" parent="1"${extra || ''}>`);
    out.push(`          <mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry" />`);
    out.push('        </mxCell>');
  };
  if (spec.title) vertex('title', htmlLabel(spec.title, 'div'), STYLE.title, 40, 20, SIZE.title[0], SIZE.title[1]);

  for (const node of spec.nodes || []) {
    const [w, h] = SIZE[node.kind];
    vertex(node.id, htmlLabel(node.text || '', node.labelStyle || labelStyle), node.style || STYLE[node.kind],
      node.x, node.y, node.w || w, node.h || h);
  }
  (spec.edges || []).forEach((edge, i) => {
    const id = edge.id || `e${i + 1}`;
    const label = childLabels ? '' : ` value="${xmlAttr(edge.label || '')}"`;
    out.push(`        <mxCell id="${id}"${label} style="${STYLE.edge}" edge="1" parent="1" source="${edge.from}" target="${edge.to}">`);
    out.push('          <mxGeometry relative="1" as="geometry" />');
    out.push('        </mxCell>');
    if (childLabels && edge.label) {
      out.push(`        <mxCell id="${id}-label" value="${xmlAttr(edge.label)}" style="${STYLE.edgeLabel}" vertex="1" connectable="0" parent="${id}">`);
      out.push('          <mxGeometry x="-0.2" relative="1" as="geometry">');
      out.push('            <mxPoint as="offset" />');
      out.push('          </mxGeometry>');
      out.push('        </mxCell>');
    }
  });
  out.push('      </root>');
  out.push('    </mxGraphModel>');
  out.push('  </diagram>');
}

module.exports = { buildDrawio, buildDrawioPages, STYLE, SIZE };
