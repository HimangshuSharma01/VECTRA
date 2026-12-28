import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_GESTURE_BINDINGS,
  appendGestureBinding,
  normalizeGestureKind,
  parseControlModeCommand,
  parseGestureBindCommand,
  parseGestureClassifierReply,
  parseRememberLastRunCommand,
  removeGestureBindingFromList,
} from '../src/shared/gesture-control';

test('parseControlModeCommand toggles Control option/mode on and off cleanly', () => {
  assert.deepEqual(parseControlModeCommand('open control option'), { command: 'open' });
  assert.deepEqual(parseControlModeCommand('Turn on control mode please'), { command: 'open' });
  assert.deepEqual(parseControlModeCommand('start gesture control'), { command: 'open' });
  assert.deepEqual(parseControlModeCommand('turn off control mode'), { command: 'close' });
  assert.deepEqual(parseControlModeCommand('disable control option'), { command: 'close' });
  assert.equal(parseControlModeCommand('open YouTube'), null);
});

test('parseGestureBindCommand maps gestures to saved workflows and built-in actions', () => {
  const macros = [
    { id: 'wf-1', name: 'Morning Check' },
    { id: 'wf-2', name: 'Excalidraw Fit' },
  ];
  assert.deepEqual(
    parseGestureBindCommand('whenever I point two fingers run Morning Check', macros),
    {
      gesture: 'victory',
      targetKind: 'workflow',
      targetId: 'wf-1',
      label: 'Morning Check',
    }
  );
  assert.deepEqual(parseGestureBindCommand('if I make a thumb go back', macros), {
    gesture: 'thumbs_up',
    targetKind: 'action',
    targetId: 'go_back',
    label: 'Go back',
  });
  assert.deepEqual(parseGestureBindCommand('bind victory sign to Excalidraw Fit workflow', macros), {
    gesture: 'victory',
    targetKind: 'workflow',
    targetId: 'wf-2',
    label: 'Excalidraw Fit',
  });
  assert.deepEqual(
    parseGestureBindCommand(
      'Can you store that if I show two fingers then you can open a new tab?',
      macros
    ),
    {
      gesture: 'victory',
      targetKind: 'action',
      targetId: 'new_tab',
      label: 'New tab',
    }
  );
  const emailTask = parseGestureBindCommand(
    'if I put up thumbs up send an email to my manager saying I have completed the work',
    macros
  );
  assert.deepEqual(emailTask, {
    gesture: 'thumbs_up',
    targetKind: 'task',
    targetId: 'task',
    label: 'send an email to my manager saying I ha...',
    taskPrompt: 'send an email to my manager saying I have completed the work',
  });
  const ytTask = parseGestureBindCommand(
    'when I show victory sign, open YouTube and subscribe to Apna College',
    macros
  );
  assert.deepEqual(ytTask, {
    gesture: 'victory',
    targetKind: 'task',
    targetId: 'task',
    label: 'open YouTube and subscribe to Apna College',
    taskPrompt: 'open YouTube and subscribe to Apna College',
  });
  assert.equal(normalizeGestureKind('two fingers'), 'victory');
  assert.equal(normalizeGestureKind('thumbs_up'), 'thumbs_up');
});

test('appendGestureBinding keeps existing thumbs_up Go back when adding another workflow', () => {
  const next = appendGestureBinding(DEFAULT_GESTURE_BINDINGS, {
    gesture: 'thumbs_up',
    targetKind: 'workflow',
    targetId: 'wf-9',
    label: 'Open Docs',
  });
  assert.equal(next.length, 2);
  assert.equal(next[0]?.label, 'Go back');
  assert.equal(next[1]?.label, 'Open Docs');
  assert.equal(removeGestureBindingFromList(next, next[1]!.id).length, 1);
});

test('parseRememberLastRunCommand detects remember-what-I-did requests', () => {
  assert.equal(parseRememberLastRunCommand('remember what I did right now'), true);
  assert.equal(parseRememberLastRunCommand('save what I just did'), true);
  assert.equal(parseRememberLastRunCommand('remember this workflow'), true);
  assert.equal(parseRememberLastRunCommand('remember my name is Himangshu'), false);
});

test('parseGestureClassifierReply parses strict and fenced JSON safely', () => {
  assert.deepEqual(parseGestureClassifierReply('```json\n{"gesture":"victory","confidence":0.92}\n```'), {
    gesture: 'victory',
    confidence: 0.92,
  });
  assert.deepEqual(parseGestureClassifierReply('{"gesture":"none","confidence":0.1}'), {
    gesture: 'none',
    confidence: 0.1,
  });
  assert.deepEqual(parseGestureClassifierReply('invalid reply'), {
    gesture: 'none',
    confidence: 0,
  });
});
