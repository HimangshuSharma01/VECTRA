import assert from 'node:assert/strict';
import test from 'node:test';
import { distanceToRect, scoreLabelMatch, shouldSnapToElementCenter } from '../src/shared/matching';

test('scoreLabelMatch ranks exact, prefix, word-boundary, and token matches accurately', () => {
  const exact = scoreLabelMatch('Subscribe', 'Subscribe');
  const prefix = scoreLabelMatch('Subscribe', 'Subscribe to channel');
  const contains = scoreLabelMatch('Subscribe', 'Click to Subscribe now');
  const unrelated = scoreLabelMatch('Subscribe', 'Download PDF');

  assert.equal(exact, 120);
  assert.ok(prefix > contains);
  assert.ok(contains >= 66);
  assert.equal(unrelated, 0);
});

test('scoreLabelMatch guards short queries against substring false positives', () => {
  assert.equal(scoreLabelMatch('go', 'Google Search'), 0);
  assert.ok(scoreLabelMatch('go', 'Go to page') >= 66);
});

test('scoreLabelMatch handles slightly verbose labels and multi-token video titles', () => {
  assert.ok(scoreLabelMatch('Play button', 'Play') >= 46);
  assert.ok(
    scoreLabelMatch('Cloud Computing Lecture 1', 'Cloud Computing, NIST, IaaS | Lecture 1') >= 50
  );
});

test('distanceToRect returns 0 inside rect and Euclidean distance outside', () => {
  const rect = { left: 100, top: 200, right: 200, bottom: 240 };
  assert.equal(distanceToRect(150, 220, rect), 0);
  assert.equal(distanceToRect(90, 220, rect), 10);
  assert.equal(distanceToRect(97, 244, rect), 5);
});

test('shouldSnapToElementCenter snaps id/label and compact controls, preserves large coord clicks', () => {
  assert.equal(
    shouldSnapToElementCenter({ matchedBy: 'id', rect: { w: 900, h: 600 } }),
    true
  );
  assert.equal(
    shouldSnapToElementCenter({ matchedBy: 'label', rect: { w: 500, h: 200 } }),
    true
  );
  assert.equal(
    shouldSnapToElementCenter({ matchedBy: 'coord', rect: { w: 120, h: 40 } }),
    true
  );
  assert.equal(
    shouldSnapToElementCenter({ matchedBy: 'coord', rect: { w: 800, h: 500 } }),
    false
  );
});
