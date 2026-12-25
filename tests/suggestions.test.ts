import assert from 'node:assert/strict';
import test from 'node:test';
import { getProactiveSuggestion } from '../src/shared/suggestions';

test('getProactiveSuggestion returns tailored options for Google Colab', () => {
  const s = getProactiveSuggestion('https://colab.research.google.com/drive/1abc123');
  assert.ok(s);
  assert.equal(s.key, 'colab');
  assert.equal(s.badge, 'Google Colab');
  assert.ok(s.options.some((o) => o.action === 'prompt' && /build/i.test(o.label)));
  assert.ok(s.options.some((o) => o.action === 'focus_input' && /myself/i.test(o.label)));
  assert.ok(s.options.some((o) => o.action === 'dismiss' && /^no$/i.test(o.label)));
});

test('getProactiveSuggestion covers Excalidraw, Docs, Gmail, WhatsApp, IDEs, YouTube, and Images', () => {
  assert.equal(getProactiveSuggestion('https://excalidraw.com/')?.key, 'excalidraw');
  assert.equal(getProactiveSuggestion('https://docs.google.com/document/u/0/')?.key, 'gdocs-home');
  assert.equal(getProactiveSuggestion('https://docs.google.com/document/d/xyz/edit')?.key, 'gdocs-doc');
  assert.equal(getProactiveSuggestion('https://mail.google.com/mail/u/0/#inbox')?.key, 'gmail');
  assert.equal(getProactiveSuggestion('https://web.whatsapp.com/')?.key, 'whatsapp');
  assert.equal(getProactiveSuggestion('https://leetcode.com/problems/two-sum/')?.badge, 'Code Workspace');
  assert.equal(getProactiveSuggestion('https://github.com/HimangshuSharma01/VECTRA')?.key, 'github');
  assert.equal(getProactiveSuggestion('https://www.youtube.com/watch?v=abc')?.key, 'youtube-watch');
  assert.equal(getProactiveSuggestion('https://www.google.com/search?q=maze&udm=2')?.key, 'google-images');
  assert.equal(getProactiveSuggestion('chrome://newtab/'), null);
  assert.equal(getProactiveSuggestion('https://example.com'), null);
});
