import assert from 'node:assert/strict';
import test from 'node:test';
import {
  consolidateWorkflowSteps,
  createWorkflowMacro,
  estimateMacroTokensSaved,
  hasUnresolvedEmailToken,
  inferWorkflowName,
  prepareMacroStepForReplay,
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

test('createWorkflowMacro saves resolved recipient emails locally while still blocking OTP/PHONE', () => {
  const emailMap = { '{{VECTRA_EMAIL_1}}': 'manager@example.com' };
  const macro = createWorkflowMacro({
    name: 'compose a mail to {{VECTRA_EMAIL_1}}',
    startUrl: 'https://mail.google.com/mail/u/0/#inbox',
    originalGoal: 'compose a mail to {{VECTRA_EMAIL_1}} saying done',
    emailMap,
    steps: [
      { action: { type: 'click', label: 'Compose' }, label: 'Click Compose' },
      { action: { type: 'type', text: '{{VECTRA_EMAIL_1}}', pressEnter: true }, label: 'Type {{VECTRA_EMAIL_1}}' },
      { action: { type: 'type', text: '{{VECTRA_OTP_1}}' }, label: 'OTP' },
      { action: { type: 'type', text: '{{VECTRA_PHONE_1}}' }, label: 'Phone' },
    ],
  });
  assert.ok(macro);
  assert.equal(macro.name, 'compose a mail to manager@example.com');
  assert.deepEqual(macro.savedEmails, ['manager@example.com']);
  assert.equal(macro.startUrl, 'https://mail.google.com/mail/u/0/#inbox');
  assert.equal(macro.originalGoal, 'compose a mail to manager@example.com saying done');
  assert.equal(macro.steps.length, 2);
  assert.equal(macro.steps[1]?.action.type, 'type');
  assert.equal(macro.steps[1]?.action.type === 'type' ? macro.steps[1].action.text : '', 'manager@example.com');
  assert.equal(macro.steps[1]?.label, 'Type manager@example.com');
  assert.equal(hasUnresolvedEmailToken(macro), false);

  // Unresolved older token macros are detected cleanly
  assert.equal(
    hasUnresolvedEmailToken({
      name: 'compose a mail to {{VECTRA_EMAIL_1}}',
      steps: [{ action: { type: 'click', label: 'Compose' }, label: 'Click Compose' }],
    }),
    true
  );
  // Without emailMap, raw {{VECTRA_EMAIL_1}} step is still stripped
  assert.equal(sanitizeActionForMacro({ type: 'type', text: '{{VECTRA_EMAIL_1}}' }), null);

  // Ephemeral DOM IDs are replaced with durable human labels for reliable post-navigate replay
  assert.deepEqual(
    sanitizeActionForMacro({ type: 'click', id: 42 }, { targetLabel: 'Compose' }),
    { type: 'click', label: 'Compose' }
  );

  // Older saved workflows with numeric IDs recover quoted labels from step.label on replay
  assert.deepEqual(
    prepareMacroStepForReplay({
      action: { type: 'click', id: 42 },
      label: 'Clicking "Compose"...',
    }),
    { type: 'click', label: 'Compose' }
  );
  assert.deepEqual(
    prepareMacroStepForReplay({
      action: { type: 'click', id: 88 },
      label: 'Clicking "Send (⌘Enter)"...',
    }),
    { type: 'click', label: 'Send' }
  );
  assert.deepEqual(
    prepareMacroStepForReplay({
      action: { type: 'type', id: 12, text: 'manager@example.com' },
      label: 'Typing into "To recipients"...',
    }),
    { type: 'type', label: 'To recipients', text: 'manager@example.com' }
  );
});

test('consolidateWorkflowSteps and inferWorkflowName merge whole multi-turn chat into clean workflow', () => {
  const rawSteps = [
    { action: { type: 'navigate' as const, url: 'https://mail.google.com/mail/u/0/#inbox' }, label: 'Open Gmail', recordedUrl: 'https://mail.google.com/mail/u/0/#inbox' },
    { action: { type: 'navigate' as const, url: 'https://mail.google.com/mail/u/0/#inbox' }, label: 'Open Gmail', recordedUrl: 'https://mail.google.com/mail/u/0/#inbox' },
    { action: { type: 'click' as const, label: 'Compose' }, label: 'Click "Compose"' },
    { action: { type: 'click' as const, label: 'Compose' }, label: 'Click "Compose"' },
    { action: { type: 'click' as const, label: 'To recipients' }, label: 'Click "To recipients"' },
    { action: { type: 'type' as const, label: 'To recipients', text: 'bob@example.com', pressEnter: true }, label: 'Type "bob@example.com" into "To recipients"' },
    { action: { type: 'type' as const, label: 'Subject', text: 'Draft' }, label: 'Type "Draft" into "Subject"' },
    { action: { type: 'type' as const, label: 'Subject', text: 'Final Subject' }, label: 'Type "Final Subject" into "Subject"' },
    { action: { type: 'type' as const, label: 'Message Body', text: 'Completed the work.' }, label: 'Type "Completed the work." into "Message Body"' },
    { action: { type: 'click' as const, label: 'Send' }, label: 'Click "Send"' },
  ];
  const consolidated = consolidateWorkflowSteps(rawSteps);
  assert.equal(consolidated.length, 6);
  assert.equal(consolidated[3]?.action.type === 'type' ? consolidated[3].action.text : '', 'Final Subject');
  assert.equal(consolidated[5]?.action.type === 'click' ? consolidated[5].action.label : '', 'Send');

  assert.equal(
    inferWorkflowName(consolidated, ['open gmail', 'compose', 'send'], 'mail.google.com'),
    'Send Email to bob@example.com'
  );
  assert.equal(
    inferWorkflowName(consolidated.slice(0, 5), ['open gmail', 'compose'], 'mail.google.com'),
    'Compose Email to bob@example.com'
  );
});
