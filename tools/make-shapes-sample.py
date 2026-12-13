#!/usr/bin/env python3
"""Writes samples/shapes.drawio: one flowchart with every basic shape, using the
exact styles of draw.io 32.8's Flowchart palette (Start, Manual Input, Process,
Loop Limit, Decision, Data, Display, Terminator)."""
from xml.sax.saxutils import quoteattr
import sys

P = "strokeWidth=2;html=1;shape=mxgraph.flowchart."
S = {
    "start":   P + "start_1;whiteSpace=wrap;perimeter=ellipsePerimeter;",
    "end":     P + "terminator;whiteSpace=wrap;",
    "input":   "html=1;strokeWidth=2;shape=manualInput;boundedLbl=1;whiteSpace=wrap;rounded=1;size=26;arcSize=11;",
    "process": "rounded=1;whiteSpace=wrap;html=1;absoluteArcSize=1;arcSize=14;strokeWidth=2;roundedPerimeter=1;",
    "loop":    P + "loop_limit;whiteSpace=wrap;",
    "decision": P + "decision;whiteSpace=wrap;",
    "data":    "shape=parallelogram;perimeter=parallelogramPerimeter;whiteSpace=wrap;html=1;fixedSize=1;strokeWidth=2;",
    "display": P + "display;whiteSpace=wrap;",
    "edge":    "edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;",
}
# id, kind, label, x, y, w, h
V = [
    ("start", "start", "Start", 190, 20, 100, 60),
    ("ask", "input", "input n", 170, 110, 140, 60),
    ("init", "process", "int sum = 0<br>int i = 1", 170, 200, 140, 60),
    ("loop", "loop", "i &lt;= n", 170, 290, 140, 60),
    ("even", "decision", "i % 2 == 0", 180, 390, 120, 80),
    ("add", "process", "sum += i", 370, 400, 120, 60),
    ("step", "process", "i++", 180, 520, 120, 60),
    ("show", "data", "print \"Sum of even numbers: \", sum", 500, 290, 220, 60),
    ("big", "decision", "sum &gt; 20", 550, 390, 120, 80),
    ("yes", "display", "print \"That is big\"", 730, 400, 160, 60),
    ("no", "display", "print \"That is small\"", 530, 520, 160, 60),
    ("end", "end", "End", 560, 630, 100, 50),
]
# from, to, label, extra style, waypoints
E = [
    ("start", "ask", "", "", []), ("ask", "init", "", "", []), ("init", "loop", "", "", []),
    ("loop", "even", "Yes", "", []), ("loop", "show", "No", "", []),
    ("even", "add", "Yes", "", []), ("even", "step", "No", "", []),
    ("add", "step", "", "exitX=0.5;exitY=1;entryX=1;entryY=0.5;", []),
    ("step", "loop", "", "exitX=0;exitY=0.5;entryX=0;entryY=0.5;", [(120, 550), (120, 320)]),
    ("show", "big", "", "", []), ("big", "yes", "Yes", "", []), ("big", "no", "No", "", []),
    ("yes", "end", "", "exitX=0.5;exitY=1;entryX=1;entryY=0.5;", []), ("no", "end", "", "", []),
]
out = ['<mxfile host="Electron" agent="FCC tools/make-shapes-sample.py" version="32.8.0" type="device">',
       '  <diagram id="fcc-shapes" name="shapes">',
       '    <mxGraphModel dx="900" dy="700" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" '
       'fold="1" page="1" pageScale="1" pageWidth="900" pageHeight="700" math="0" shadow="0">',
       '      <root>', '        <mxCell id="0" />', '        <mxCell id="1" parent="0" />']
for i, k, label, x, y, w, h in V:
    out.append(f'        <mxCell id="{i}" value={quoteattr(label)} style="{S[k]}" vertex="1" parent="1">'
               f'<mxGeometry x="{x}" y="{y}" width="{w}" height="{h}" as="geometry" /></mxCell>')
for n, (a, b, label, extra, pts) in enumerate(E):
    geo = '<mxGeometry relative="1" as="geometry" />' if not pts else (
        '<mxGeometry relative="1" as="geometry"><Array as="points">'
        + "".join(f'<mxPoint x="{x}" y="{y}" />' for x, y in pts) + '</Array></mxGeometry>')
    out.append(f'        <mxCell id="e{n}" value="{label}" style="{S["edge"]}{extra}" edge="1" parent="1" '
               f'source="{a}" target="{b}">{geo}</mxCell>')
out += ['      </root>', '    </mxGraphModel>', '  </diagram>', '</mxfile>', '']
open(sys.argv[1] if len(sys.argv) > 1 else "samples/shapes.drawio", "w").write("\n".join(out))
