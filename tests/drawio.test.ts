import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMxGraphClipboardXml,
  isDrawIoUrl,
  matchDrawIoLogicGateXml,
} from '../src/shared/drawio';

test('isDrawIoUrl matches diagrams.net and draw.io hosts accurately', () => {
  assert.equal(isDrawIoUrl('https://app.diagrams.net/'), true);
  assert.equal(isDrawIoUrl('https://www.draw.io/?lang=en'), true);
  assert.equal(isDrawIoUrl('https://excalidraw.com/'), false);
  assert.equal(isDrawIoUrl('https://mermaid.live/edit'), false);
});

test('buildMxGraphClipboardXml compiles shapes, arrows, and labels to native mxGraphModel XML', () => {
  const { xml, cellCount } = buildMxGraphClipboardXml(
    [
      { kind: 'rectangle', x1: 100, y1: 100, x2: 300, y2: 200, label: 'Input & Auth' },
      { kind: 'ellipse', x1: 400, y1: 100, x2: 600, y2: 220, label: 'Process' },
      { kind: 'arrow', x1: 300, y1: 150, x2: 400, y2: 160, label: 'next' },
      { kind: 'text', x1: 420, y1: 300, label: 'Caption' },
    ],
    1000,
    1000
  );
  assert.equal(cellCount, 4);
  assert.match(xml, /^<mxGraphModel><root>/);
  assert.match(xml, /value="Input &amp; Auth"/);
  assert.match(xml, /ellipse;whiteSpace=wrap/);
  assert.match(xml, /endArrow=classic/);
  assert.match(xml, /<mxPoint x="300" y="150" as="sourcePoint"\/>/);
});

test('matchDrawIoLogicGateXml builds crisp editable native logic gate cells', () => {
  const andGate = matchDrawIoLogicGateXml('Draw an AND gate with inputs A and B and output Q');
  assert.ok(andGate);
  assert.equal(andGate.label, 'AND Gate');
  assert.match(andGate.xml, /mxgraph\.logic\.and/);
  assert.match(andGate.xml, /value="A"/);
  assert.match(andGate.xml, /value="B"/);
  assert.match(andGate.xml, /value="Q"/);

  const notGate = matchDrawIoLogicGateXml('create a NOT gate');
  assert.ok(notGate);
  assert.match(notGate.xml, /mxgraph\.logic\.not/);
  assert.equal(matchDrawIoLogicGateXml('draw a flowchart'), null);
});
