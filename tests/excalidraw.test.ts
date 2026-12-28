import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExcalidrawClipboardPayload,
  buildPresetShapes,
  isCanvasViewFitIntent,
  isExcalidrawUrl,
} from '../src/shared/excalidraw';
import { validateAction } from '../src/shared/protocol';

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

test('isCanvasViewFitIntent, isExcalidrawUrl, and zoom fit/selection validation work accurately', () => {
  assert.equal(isExcalidrawUrl('https://excalidraw.com/'), true);
  assert.equal(isExcalidrawUrl('https://excalidraw.com/#room=123'), true);
  assert.equal(isExcalidrawUrl('https://google.com/search?q=excalidraw'), false);

  assert.equal(isCanvasViewFitIntent('zoom to fit'), 'fit');
  assert.equal(isCanvasViewFitIntent('show me the whole diagram'), 'fit');
  assert.equal(isCanvasViewFitIntent('drag it to the visible area'), 'fit');
  assert.equal(isCanvasViewFitIntent("I can't see what you drew"), 'fit');
  assert.equal(isCanvasViewFitIntent('go to the Mona Lisa painting'), 'selection');
  assert.equal(isCanvasViewFitIntent('center the image'), 'selection');
  assert.equal(isCanvasViewFitIntent('draw a flowchart of machine learning'), null);
  assert.equal(isCanvasViewFitIntent('paste the Mona Lisa image here'), null);

  assert.deepEqual(validateAction({ type: 'zoom', direction: 'fit' }), {
    type: 'zoom',
    direction: 'fit',
    factor: undefined,
    reason: undefined,
  });
  assert.deepEqual(validateAction({ type: 'zoom', direction: 'selection' }), {
    type: 'zoom',
    direction: 'selection',
    factor: undefined,
    reason: undefined,
  });
});
