import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExcalidrawClipboardPayload, buildPresetShapes } from '../src/shared/excalidraw';

test('buildExcalidrawClipboardPayload compiles nested P vs NP Venn diagram with NP strictly above P', () => {
  const preset = buildPresetShapes('p-vs-np');
  const payload = buildExcalidrawClipboardPayload(preset.shapes, 1280, 720, 1700000000000);

  assert.equal(payload.type, 'excalidraw/clipboard');
  assert.deepEqual(payload.files, {});

  const npEllipse = payload.elements.find((e) => e.type === 'ellipse' && !e.boundElements);
  const pEllipse = payload.elements.find((e) => e.type === 'ellipse' && Boolean(e.boundElements));
  const npLabel = payload.elements.find((e) => e.type === 'text' && e.text === 'NP' && !e.containerId);
  const pLabel = payload.elements.find((e) => e.type === 'text' && e.text === 'P' && Boolean(e.containerId));

  assert.ok(npEllipse, 'expected outer NP ellipse');
  assert.ok(pEllipse, 'expected inner P ellipse');
  assert.ok(npLabel, 'expected standalone NP label');
  assert.ok(pLabel, 'expected bound P label inside inner ellipse');
  assert.equal(pLabel.containerId, pEllipse.id);
  // NP text MUST sit strictly above the inner P ellipse top rim — zero occlusion!
  assert.ok(npLabel.y + npLabel.height < pEllipse.y, `NP overlapped P (${npLabel.y + npLabel.height} >= ${pEllipse.y})`);
  assert.ok(npLabel.y > npEllipse.y, 'NP escaped above outer ellipse');
  assert.equal(pEllipse.backgroundColor, '#ffffff');
});

test('buildExcalidrawClipboardPayload builds valid ML Types flowchart & System Architecture scenes', () => {
  const ml = buildPresetShapes('ml-types');
  const mlPayload = buildExcalidrawClipboardPayload(ml.shapes, 1440, 900);
  const rects = mlPayload.elements.filter((e) => e.type === 'rectangle');
  const arrows = mlPayload.elements.filter((e) => e.type === 'arrow');
  assert.equal(rects.length, 5);
  assert.equal(arrows.length, 4);
  for (const a of arrows) {
    assert.equal(a.endArrowhead, 'arrow');
    assert.equal(a.points?.length, 2);
  }

  const arch = buildPresetShapes('system-arch');
  const archPayload = buildExcalidrawClipboardPayload(arch.shapes, 1440, 900);
  assert.ok(archPayload.elements.some((e) => e.type === 'diamond'));
  assert.ok(archPayload.elements.some((e) => e.type === 'text' && e.text?.includes('Drive / Guide Router')));
});
