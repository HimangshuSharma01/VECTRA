import assert from 'node:assert/strict';
import test from 'node:test';
import { detectHumanHandoff } from '../src/shared/handoff';
import type { DomSnapshot } from '../src/shared/types';

function makeSnapshot(overrides: Partial<DomSnapshot>): DomSnapshot {
  return {
    url: 'https://example.com',
    title: 'Example',
    origin: 'https://example.com',
    viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0, scrollHeight: 720, scrollWidth: 1280 },
    elements: [],
    pageTextExcerpt: 'Normal page content.',
    maskedCount: 0,
    timestamp: Date.now(),
    ...overrides,
  };
}

test('detectHumanHandoff detects CAPTCHA widgets and interstitials without false positives on articles', () => {
  const widget = makeSnapshot({
    elements: [
      { id: 7, tag: 'iframe', text: '', ariaLabel: 'reCAPTCHA', rect: { x: 100, y: 200, w: 300, h: 80 } },
    ],
  });
  const hit = detectHumanHandoff(widget);
  assert.equal(hit?.kind, 'captcha');
  assert.equal(hit?.targetId, 7);

  const interstitial = makeSnapshot({
    title: 'Just a moment...',
    pageTextExcerpt: 'Checking your browser before accessing example.com. Verify you are human.',
  });
  assert.equal(detectHumanHandoff(interstitial)?.kind, 'captcha');

  // Long blog article merely mentioning the word "captcha" must NOT trigger handoff
  const article = makeSnapshot({
    pageTextExcerpt: `${'This article explains how web security works. '.repeat(20)}Verify you are human systems evolved over decades.`,
  });
  assert.equal(detectHumanHandoff(article), null);
});

test('detectHumanHandoff detects 2FA/OTP walls', () => {
  const otp = makeSnapshot({
    title: '2-Step Verification',
    pageTextExcerpt: 'Enter the 6-digit verification code from your authenticator app.',
    elements: [
      { id: 3, tag: 'input', type: 'text', text: '', placeholder: 'Enter verification code', rect: { x: 200, y: 200, w: 200, h: 40 } },
    ],
  });
  const hit = detectHumanHandoff(otp);
  assert.equal(hit?.kind, 'two_factor');
  assert.equal(hit?.targetId, 3);
});
