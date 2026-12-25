import assert from 'node:assert/strict';
import test from 'node:test';
import { computeArrowAndCalloutLayout, rectsOverlap } from '../src/shared/callout-layout';

const VP = { width: 1200, height: 800 };
const CALLOUT = { w: 260, h: 68 };

function assertNoOverlapAndInBounds(
  label: string,
  target: { x: number; y: number; w: number; h: number },
  preferredSide?: 'top' | 'bottom' | 'left' | 'right'
) {
  const layout = computeArrowAndCalloutLayout({
    target,
    viewport: VP,
    calloutSize: CALLOUT,
    preferredSide,
  });
  const calloutRect = { x: layout.callout.left, y: layout.callout.top, w: CALLOUT.w, h: CALLOUT.h };
  assert.equal(rectsOverlap(calloutRect, target), false, `${label}: callout must never overlap target`);
  assert.ok(calloutRect.x >= 10 && calloutRect.x + calloutRect.w <= VP.width - 10, `${label}: callout X in viewport`);
  assert.ok(calloutRect.y >= 10 && calloutRect.y + calloutRect.h <= VP.height - 10, `${label}: callout Y in viewport`);
  const arrowLen = Math.hypot(layout.arrow.tx - layout.arrow.sx, layout.arrow.ty - layout.arrow.sy);
  assert.ok(arrowLen >= 58, `${label}: expected extended arrow >= 58px, got ${arrowLen.toFixed(1)}px`);
  return layout;
}

test('computeArrowAndCalloutLayout keeps Compose (top-left) uncovered with extended inward arrow', () => {
  const compose = { x: 8, y: 72, w: 138, h: 56 };
  const layout = assertNoOverlapAndInBounds('Compose', compose, 'top');
  assert.equal(layout.side, 'right');
});

test('computeArrowAndCalloutLayout keeps Upgrade (top-right) uncovered with extended left arrow', () => {
  const upgrade = { x: 1010, y: 12, w: 96, h: 42 };
  const layout = assertNoOverlapAndInBounds('Upgrade', upgrade, 'top');
  assert.equal(layout.side, 'left');
});

test('computeArrowAndCalloutLayout points down from above for centered New Message header', () => {
  const header = { x: 540, y: 270, w: 120, h: 24 };
  const layout = assertNoOverlapAndInBounds('New Message', header);
  assert.equal(layout.side, 'top');
});

test('computeArrowAndCalloutLayout keeps bottom-left and bottom-right corners clear', () => {
  assertNoOverlapAndInBounds('Bottom-left', { x: 12, y: 730, w: 120, h: 44 }, 'bottom');
  assertNoOverlapAndInBounds('Bottom-right', { x: 1060, y: 730, w: 120, h: 44 }, 'bottom');
});
