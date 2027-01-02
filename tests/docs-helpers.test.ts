import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeDocsTargetWidth,
  inferPastePlacementFromGoal,
  isDirectMazeSolveRequest,
  isDocsDocumentZoomIntent,
  isExplicitMazeSolveGoal,
  isGoogleDocsUrl,
  pickNextDocsZoomPct,
  wantsMultiplePastes,
} from '../src/shared/docs-helpers';
import { validateAction } from '../src/shared/protocol';

test('pickNextDocsZoomPct steps cleanly across Google Docs toolbar presets', () => {
  assert.equal(pickNextDocsZoomPct(100, 'out'), '75%');
  assert.equal(pickNextDocsZoomPct(75, 'out'), '50%');
  assert.equal(pickNextDocsZoomPct(50, 'out'), '50%');
  assert.equal(pickNextDocsZoomPct(100, 'in'), '125%');
  assert.equal(pickNextDocsZoomPct(125, 'reset'), '100%');
  assert.equal(pickNextDocsZoomPct(100, 'fit'), 'Fit');
  assert.equal(pickNextDocsZoomPct(100, 'out', 0.8), '80%');
});

test('computeDocsTargetWidth computes safe clamped inches for Google Docs images', () => {
  assert.equal(computeDocsTargetWidth(6.0, { direction: 'smaller' }), 4.2);
  assert.equal(computeDocsTargetWidth(4.0, { direction: 'larger' }), 5.2);
  assert.equal(computeDocsTargetWidth(8.5, { direction: 'fit' }), 6.0);
  assert.equal(computeDocsTargetWidth(5.0, { percent: 50 }), 2.5);
  assert.equal(computeDocsTargetWidth(5.0, { widthInches: 0.2 }), 1.0);
  assert.equal(computeDocsTargetWidth(5.0, { widthInches: 12 }), 6.5);
});

test('inferPastePlacementFromGoal, wantsMultiplePastes, and resize_image/paste_image validation work', () => {
  assert.equal(inferPastePlacementFromGoal('copy this image and paste it below in the doc'), 'end');
  assert.equal(inferPastePlacementFromGoal('paste it at the bottom'), 'end');
  assert.equal(inferPastePlacementFromGoal('paste it at the top of the document'), 'start');
  assert.equal(inferPastePlacementFromGoal('paste the image here'), 'cursor');

  assert.equal(wantsMultiplePastes('paste it below'), false);
  assert.equal(wantsMultiplePastes('paste it twice'), true);

  assert.deepEqual(validateAction({ type: 'paste_image', placement: 'end', maxWidth: 600 }), {
    type: 'paste_image',
    placement: 'end',
    maxWidth: 600,
    reason: undefined,
  });
  assert.deepEqual(validateAction({ type: 'resize_image', direction: 'smaller' }), {
    type: 'resize_image',
    direction: 'smaller',
    widthInches: undefined,
    percent: undefined,
    reason: undefined,
  });
});

test('isGoogleDocsUrl, isExplicitMazeSolveGoal, and isDocsDocumentZoomIntent guard Docs & maze workflows', () => {
  assert.equal(isGoogleDocsUrl('https://docs.google.com/document/d/abc123/edit'), true);
  assert.equal(isGoogleDocsUrl('https://docs.google.com/document/u/0/'), true);
  assert.equal(isGoogleDocsUrl('https://google.com/search?q=docs'), false);

  assert.equal(isExplicitMazeSolveGoal('open the maze diagram'), false);
  assert.equal(isExplicitMazeSolveGoal('go to the maze thumbnail document'), false);
  assert.equal(isExplicitMazeSolveGoal('zoom out to see the whole maze'), false);
  assert.equal(isExplicitMazeSolveGoal('solve the maze'), true);
  assert.equal(isExplicitMazeSolveGoal('draw the maze'), true);
  assert.equal(isExplicitMazeSolveGoal('draw this maze'), true);
  assert.equal(isExplicitMazeSolveGoal('map out the maze'), true);
  assert.equal(isExplicitMazeSolveGoal('map this maze'), true);
  assert.equal(isExplicitMazeSolveGoal('map it out'), false);
  assert.equal(isExplicitMazeSolveGoal('complete the maze'), true);
  assert.equal(isExplicitMazeSolveGoal('guide me through this maze'), true);
  assert.equal(isExplicitMazeSolveGoal('trace the path out of the maze'), true);
  assert.equal(isExplicitMazeSolveGoal('Trace the exact, correct path from the outer entrance to the center'), true);

  assert.equal(isDirectMazeSolveRequest('draw the maze'), true);
  assert.equal(isDirectMazeSolveRequest('please map out this maze'), true);
  assert.equal(isDirectMazeSolveRequest('can you solve the maze?'), true);
  assert.equal(isDirectMazeSolveRequest('open the maze diagram'), false);
  assert.equal(isDirectMazeSolveRequest('open google docs and solve the maze'), false);
  assert.equal(isDirectMazeSolveRequest('zoom out and draw the maze'), false);
  assert.equal(isDirectMazeSolveRequest('how do I solve a maze?'), false);
  assert.equal(isDirectMazeSolveRequest('draw a maze', { isDrawingCanvas: true }), false);
  assert.equal(isDirectMazeSolveRequest('solve this maze', { isDrawingCanvas: true }), true);

  assert.deepEqual(isDocsDocumentZoomIntent('minimize the screen to see the whole diagram'), {
    direction: 'fit',
    resetBrowserZoom: false,
  });
  assert.deepEqual(isDocsDocumentZoomIntent("don't minimize the website, minimize the page"), {
    direction: 'out',
    resetBrowserZoom: true,
  });
  assert.equal(isDocsDocumentZoomIntent('open Google Docs and open the maze diagram'), null);
});
