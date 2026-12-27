import assert from 'node:assert/strict';
import test from 'node:test';
import { detectSensitiveFieldForAudio } from '../src/shared/sensitive-audio';
import type { DomSnapshot } from '../src/shared/types';

function makeSnapshot(overrides: Partial<DomSnapshot>): DomSnapshot {
  return {
    url: 'https://example.com',
    title: 'Example',
    origin: 'https://example.com',
    viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0, scrollHeight: 720, scrollWidth: 1280 },
    elements: [],
    pageTextExcerpt: '',
    maskedCount: 0,
    timestamp: Date.now(),
    ...overrides,
  };
}

test('detectSensitiveFieldForAudio pauses Live mic on OTP, password, and login phone fields', () => {
  assert.equal(
    detectSensitiveFieldForAudio(
      makeSnapshot({
        elements: [{ id: 1, tag: 'input', type: 'text', text: '', ariaLabel: 'Enter OTP', rect: { x: 0, y: 0, w: 100, h: 30 } }],
      })
    ).shouldPauseAudio,
    true
  );

  assert.equal(
    detectSensitiveFieldForAudio(
      makeSnapshot({
        elements: [{ id: 1, tag: 'input', type: 'password', text: '', rect: { x: 0, y: 0, w: 100, h: 30 } }],
      })
    ).shouldPauseAudio,
    true
  );

  assert.equal(
    detectSensitiveFieldForAudio(
      makeSnapshot({
        title: 'Sign in',
        elements: [{ id: 1, tag: 'input', type: 'tel', placeholder: 'Phone number', text: '', rect: { x: 0, y: 0, w: 100, h: 30 } }],
      })
    ).shouldPauseAudio,
    true
  );
});

test('detectSensitiveFieldForAudio stays active on normal search and content pages', () => {
  assert.equal(
    detectSensitiveFieldForAudio(
      makeSnapshot({
        title: 'YouTube',
        elements: [{ id: 1, tag: 'input', type: 'search', placeholder: 'Search videos', text: '', rect: { x: 0, y: 0, w: 300, h: 40 } }],
      })
    ).shouldPauseAudio,
    false
  );
});
