import assert from 'node:assert/strict';
import test from 'node:test';
import { isMapUrl, matchInstantFastPath } from '../src/background/adapters/fast-paths';

test('matchInstantFastPath routes Excalidraw clear without touching other sites', () => {
  assert.deepEqual(matchInstantFastPath('https://excalidraw.com/', 'clear it'), {
    kind: 'excalidraw_clear',
  });
  assert.deepEqual(matchInstantFastPath('https://excalidraw.com/', 'delete everything'), {
    kind: 'excalidraw_clear',
  });
  assert.equal(matchInstantFastPath('https://www.google.com/', 'clear it'), null);
  assert.equal(
    matchInstantFastPath('https://excalidraw.com/', 'clear it', { tabAllowed: false }),
    null
  );
});

test('matchInstantFastPath routes Google Docs zoom to Docs toolbar only', () => {
  const fit = matchInstantFastPath(
    'https://docs.google.com/document/d/abc/edit',
    'zoom out to see the whole diagram'
  );
  assert.ok(fit && fit.kind === 'docs_zoom');
  assert.equal(fit.direction, 'fit');

  const out = matchInstantFastPath(
    'https://docs.google.com/document/d/abc/edit',
    'zoom out'
  );
  assert.ok(out && out.kind === 'docs_zoom');
  assert.equal(out.direction, 'out');
});

test('matchInstantFastPath routes Google Maps and OpenStreetMap zoom buttons', () => {
  assert.equal(isMapUrl('https://www.google.com/maps/@26.7,88.4,15z'), true);
  assert.equal(isMapUrl('https://www.openstreetmap.org/#map=12/26.7/88.4'), true);
  assert.equal(isMapUrl('https://example.com/maps-blog'), false);

  assert.deepEqual(
    matchInstantFastPath(
      'https://www.google.com/maps/@26.7,88.4,15z',
      'Click the plus (+) zoom button on the Google Maps UI to zoom in further.'
    ),
    { kind: 'map_zoom', direction: 'in' }
  );
  assert.deepEqual(
    matchInstantFastPath('https://www.openstreetmap.org/', 'zoom out'),
    { kind: 'map_zoom', direction: 'out' }
  );
});

test('matchInstantFastPath handles clear annotations and video fullscreen cleanly', () => {
  assert.deepEqual(matchInstantFastPath('https://example.com/', 'clear all annotations'), {
    kind: 'clear_annotations',
  });
  assert.deepEqual(
    matchInstantFastPath('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'put this video in full screen'),
    { kind: 'video_fullscreen', key: 'f' }
  );
  assert.deepEqual(
    matchInstantFastPath('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'exit full screen'),
    { kind: 'video_fullscreen', key: 'Escape' }
  );
});

test('matchInstantFastPath routes direct maze draw/solve/map requests safely', () => {
  assert.deepEqual(
    matchInstantFastPath('https://docs.google.com/document/d/abc/edit', 'draw the maze'),
    { kind: 'solve_maze' }
  );
  assert.deepEqual(
    matchInstantFastPath('https://docs.google.com/document/d/abc/edit', 'map out this maze'),
    { kind: 'solve_maze' }
  );
  assert.equal(
    matchInstantFastPath('https://docs.google.com/document/d/abc/edit', 'open the maze diagram'),
    null
  );
  assert.equal(
    matchInstantFastPath('https://excalidraw.com/', 'draw a maze'),
    null
  );
  assert.equal(
    matchInstantFastPath('https://docs.google.com/document/d/abc/edit', 'draw the maze', {
      tabAllowed: false,
    }),
    null
  );
});
