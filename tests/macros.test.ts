import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createWorkflowMacro,
  estimateMacroTokensSaved,
  sanitizeActionForMacro,
} from '../src/shared/macros';

test('sanitizeActionForMacro strips secrets, vault tokens, and meta actions', () => {
  assert.equal(sanitizeActionForMacro({ type: 'say', text: 'Hi' }), null);
  assert.equal(sanitizeActionForMacro({ type: 'type', text: '{{VECTRA_OTP_1}}' }), null);
  assert.equal(sanitizeActionForMacro({ type: 'type', text: 'secret' }, { hadVaultSecret: true }), null);
  assert.equal(sanitizeActionForMacro({ type: 'type', text: 'secret' }, { isSensitiveTarget: true }), null);
  assert.deepEqual(sanitizeActionForMacro({ type: 'scroll', direction: 'down' }), {
    type: 'scroll',
    direction: 'down',
  });
});

test('createWorkflowMacro filters non-replayable steps and estimates tokens saved', () => {
  const macro = createWorkflowMacro({
    name: 'Morning check',
    startUrl: 'https://github.com/trending',
    steps: [
      { action: { type: 'scroll', direction: 'down' }, label: 'Scroll down' },
      { action: { type: 'type', text: '{{VECTRA_PHONE_1}}' }, label: 'Phone' },
      { action: { type: 'click', label: 'Star' }, label: 'Click Star' },
    ],
  });
  assert.ok(macro);
  assert.equal(macro.hostPattern, 'github.com');
  assert.equal(macro.steps.length, 2);
  assert.ok(estimateMacroTokensSaved(macro.steps.length) >= 3000);
});
