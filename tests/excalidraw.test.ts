import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExcalidrawClipboardPayload,
  buildPresetShapes,
  isCanvasClearIntent,
  isCanvasViewFitIntent,
  isExcalidrawUrl,
  matchPresetDiagramIntent,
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

test('isCanvasClearIntent, matchPresetDiagramIntent, and single outer boundary transparency work cleanly', () => {
  assert.equal(isCanvasClearIntent('delete it'), true);
  assert.equal(isCanvasClearIntent('clear it'), true);
  assert.equal(isCanvasClearIntent('Clear the canvas'), true);
  assert.equal(isCanvasClearIntent('erase everything'), true);
  assert.equal(isCanvasClearIntent('delete this email'), false);
  assert.equal(isCanvasClearIntent('delete the workflow'), false);
  assert.equal(isCanvasClearIntent('close the tab'), false);

  assert.equal(matchPresetDiagramIntent('draw P vs NP diagram'), 'p-vs-np');
  assert.equal(matchPresetDiagramIntent('make a P versus NP Venn diagram'), 'p-vs-np');
  assert.equal(matchPresetDiagramIntent('draw types of machine learning'), 'ml-types');
  assert.equal(matchPresetDiagramIntent('add another circle next to it'), null);

  // A single large enclosing boundary added over an existing drawing MUST stay transparent
  // with its label placed near the top edge so it never covers inner shapes underneath!
  const singleOuter = buildExcalidrawClipboardPayload(
    [{ kind: 'rectangle', x1: 120, y1: 120, x2: 880, y2: 820, label: 'NP' }],
    1280,
    720
  );
  const rect = singleOuter.elements.find((e) => e.type === 'rectangle');
  const txt = singleOuter.elements.find((e) => e.type === 'text');
  assert.ok(rect && txt);
  assert.equal(rect.backgroundColor, 'transparent');
  assert.equal(txt.containerId, null);
  assert.ok(txt.y < rect.y + rect.height * 0.25, `Expected NP near top edge, got y=${txt.y} vs rect ${rect.y}..${rect.y + rect.height}`);
  assert.deepEqual(validateAction({ type: 'clear_canvas' }), { type: 'clear_canvas' });

  // Standalone bottom label (like "Matrix") placed right on an ellipse rim MUST be nudged cleanly below!
  const mito = buildExcalidrawClipboardPayload(
    [
      { kind: 'ellipse', x1: 180, y1: 300, x2: 820, y2: 780, label: 'Outer membrane' },
      { kind: 'ellipse', x1: 280, y1: 420, x2: 720, y2: 700, label: 'Inner membrane' },
      { kind: 'text', x1: 500, y1: 780, label: 'Matrix' },
    ],
    1280,
    720
  );
  const outerEl = mito.elements.find((e) => e.type === 'ellipse' && e.width > 700);
  const matrixTxt = mito.elements.find((e) => e.type === 'text' && e.text === 'Matrix');
  const outerLbl = mito.elements.find((e) => e.type === 'text' && e.text === 'Outer membrane');
  assert.ok(outerEl && matrixTxt && outerLbl);
  assert.ok(matrixTxt.y > outerEl.y + outerEl.height, `Expected Matrix below outer rim, got ${matrixTxt.y} <= ${outerEl.y + outerEl.height}`);
  assert.ok(outerLbl.y >= outerEl.y + 12, `Expected Outer membrane clear of top rim, got ${outerLbl.y} vs ${outerEl.y}`);
});
