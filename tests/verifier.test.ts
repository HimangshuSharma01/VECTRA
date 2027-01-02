import assert from 'node:assert/strict';
import test from 'node:test';
import { computeStateSignature, verifyActionEffect } from '../src/shared/verifier';
import type { DomSnapshot } from '../src/shared/types';

function snap(url: string, scrollY: number, excerpt: string, value = ''): DomSnapshot {
  return {
    url,
    title: 'Test',
    origin: 'https://example.com',
    viewport: { width: 1200, height: 800, scrollX: 0, scrollY, scrollHeight: 2000, scrollWidth: 1200 },
    elements: [
      { id: 1, tag: 'input', text: '', value, rect: { x: 10, y: 10, w: 120, h: 30 } },
    ],
    pageTextExcerpt: excerpt,
    maskedCount: 0,
    timestamp: Date.now(),
  };
}

test('verifyActionEffect verifies real DOM/scroll/value changes and flags silent no-ops', () => {
  const before = computeStateSignature(snap('https://example.com', 0, 'hello', ''));
  const afterVal = computeStateSignature(snap('https://example.com', 0, 'hello', 'world'));
  const afterSame = computeStateSignature(snap('https://example.com', 0, 'hello', ''));

  const okRes = verifyActionEffect({ type: 'type', text: 'world' }, before, afterVal, { ok: true, message: 'Typed' });
  assert.equal(okRes.verified, true);
  assert.match(okRes.signal, /value_changed/);

  const noopRes = verifyActionEffect({ type: 'click', label: 'Submit' }, before, afterSame, { ok: true, message: 'Clicked' });
  assert.equal(noopRes.verified, false);
  assert.equal(noopRes.signal, 'no_dom_delta');

  const innerScroll = verifyActionEffect({ type: 'scroll', direction: 'down' }, before, afterSame, { ok: true, message: 'Scrolled down (735px)' });
  assert.equal(innerScroll.verified, true);

  const pdfStep = verifyActionEffect({ type: 'scroll', direction: 'down' }, before, afterSame, {
    ok: true,
    message: 'Scrolled PDF down to page 2 of 10',
  });
  assert.equal(pdfStep.verified, true);
  assert.equal(pdfStep.signal, 'pdf_page_changed');
});
