import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GestureStabilityDebouncer,
  isOkSignFromLandmarks,
  mapMediaPipeGestureToKind,
  type HandLandmark,
} from '../src/shared/local-gesture';

function makeOkHand(): HandLandmark[] {
  const pts: HandLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  pts[0] = { x: 0.5, y: 0.85 }; // wrist
  pts[9] = { x: 0.5, y: 0.55 }; // middle MCP (palmSize = 0.30)
  // Thumb + index pinched tightly
  pts[4] = { x: 0.42, y: 0.52 };
  pts[8] = { x: 0.44, y: 0.50 };
  // Middle, ring, pinky extended upward
  pts[10] = { x: 0.52, y: 0.42 };
  pts[12] = { x: 0.52, y: 0.25 };
  pts[14] = { x: 0.60, y: 0.45 };
  pts[16] = { x: 0.62, y: 0.28 };
  pts[18] = { x: 0.67, y: 0.50 };
  pts[20] = { x: 0.70, y: 0.35 };
  return pts;
}

test('mapMediaPipeGestureToKind maps native categories and landmark OK sign', () => {
  assert.deepEqual(mapMediaPipeGestureToKind('Thumb_Up', 0.91), {
    gesture: 'thumbs_up',
    confidence: 0.91,
  });
  assert.deepEqual(mapMediaPipeGestureToKind('Victory', 0.84), {
    gesture: 'victory',
    confidence: 0.84,
  });
  assert.deepEqual(mapMediaPipeGestureToKind('Open_Palm', 0.76), {
    gesture: 'open_palm',
    confidence: 0.76,
  });
  assert.equal(mapMediaPipeGestureToKind('Thumb_Up', 0.3), null);
  assert.equal(mapMediaPipeGestureToKind('Unknown_Gesture', 0.9), null);

  const okHand = makeOkHand();
  assert.equal(isOkSignFromLandmarks(okHand), true);
  assert.equal(mapMediaPipeGestureToKind('None', 0.1, okHand)?.gesture, 'ok_sign');
});

test('GestureStabilityDebouncer requires consecutive matches and enforces cooldown', () => {
  const deb = new GestureStabilityDebouncer(2, 800, 2500);
  assert.equal(deb.push('victory', 1000), null);
  assert.equal(deb.push('victory', 1200), 'victory');
  // Cooldown suppresses repeated triggers of same sign while held up
  assert.equal(deb.push('victory', 1500), null);
  assert.equal(deb.push('victory', 1700), null);
  // After cooldown expires, re-trigger works cleanly on 2 stable frames
  assert.equal(deb.push('victory', 4000), null);
  assert.equal(deb.push('victory', 4200), 'victory');
  // Different gesture resets streak cleanly
  assert.equal(deb.push('thumbs_up', 4300), null);
  assert.equal(deb.push('thumbs_up', 4450), 'thumbs_up');
});
