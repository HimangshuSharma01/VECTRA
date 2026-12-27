import assert from 'node:assert/strict';
import test from 'node:test';
import { computeDockAnchor, computeDockZone } from '../src/shared/overlay-dock';

const VW = 1440;
const VH = 900;

test('computeDockZone classifies top-center as notch, right/left edges as vertical, center as horizontal', () => {
  assert.equal(computeDockZone(720, 28, VW, VH), 'top-notch');
  assert.equal(computeDockZone(1410, 140, VW, VH), 'right-top');
  assert.equal(computeDockZone(1400, 820, VW, VH), 'right-bottom');
  assert.equal(computeDockZone(1380, 560, VW, VH), 'right-bottom');
  assert.equal(computeDockZone(40, 180, VW, VH), 'left-top');
  assert.equal(computeDockZone(45, 760, VW, VH), 'left-bottom');
  assert.equal(computeDockZone(700, 420, VW, VH), 'horizontal');
});

test('computeDockAnchor anchors growth into open space and clears scrollbar', () => {
  const notch = computeDockAnchor({
    rectLeft: 697,
    rectTop: 8,
    rectWidth: 46,
    rectHeight: 46,
    viewportW: VW,
    viewportH: VH,
  });
  assert.equal(notch.zone, 'top-notch');
  assert.equal(notch.orientation, 'notch');
  assert.equal(notch.top, 0);

  const rightBottom = computeDockAnchor({
    rectLeft: 1388,
    rectTop: 820,
    rectWidth: 46,
    rectHeight: 46,
    viewportW: VW,
    viewportH: VH,
    scrollbarInset: 15,
  });
  assert.equal(rightBottom.zone, 'right-bottom');
  assert.equal(rightBottom.orientation, 'vertical-up');
  assert.equal(rightBottom.right, 25);
  assert.equal(rightBottom.bottom, 34);
  assert.equal(rightBottom.top, undefined);

  const rightTop = computeDockAnchor({
    rectLeft: 1388,
    rectTop: 120,
    rectWidth: 46,
    rectHeight: 46,
    viewportW: VW,
    viewportH: VH,
    scrollbarInset: 15,
  });
  assert.equal(rightTop.zone, 'right-top');
  assert.equal(rightTop.orientation, 'vertical-down');
  assert.equal(rightTop.right, 25);
  assert.equal(rightTop.top, 120);
  assert.equal(rightTop.bottom, undefined);

  const middle = computeDockAnchor({
    rectLeft: 680,
    rectTop: 400,
    rectWidth: 46,
    rectHeight: 46,
    viewportW: VW,
    viewportH: VH,
  });
  assert.equal(middle.zone, 'horizontal');
  assert.equal(middle.orientation, 'horizontal');
});
