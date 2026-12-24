import assert from 'node:assert/strict';
import test from 'node:test';
import { decomposeGoalIntoSteps, formatPlanForPrompt, getPlanProgress } from '../src/shared/planner';

test('decomposeGoalIntoSteps keeps single atomic requests as 1 step', () => {
  assert.deepEqual(decomposeGoalIntoSteps('Scroll down'), ['Scroll down']);
  assert.deepEqual(decomposeGoalIntoSteps('Open YouTube'), ['Open YouTube']);
});

test('decomposeGoalIntoSteps splits code editor + Compile and Run without splitting button label', () => {
  const steps = decomposeGoalIntoSteps(
    'Write the Python solution for the Largest Permutation with Corner Insertions problem in the code editor and click Compile and Run.'
  );
  assert.equal(steps.length, 2);
  assert.match(steps[0]!, /Write the Python solution/i);
  assert.match(steps[1]!, /Click Compile and Run/i);
});

test('decomposeGoalIntoSteps splits sequential first/then/and-then instructions', () => {
  const steps = decomposeGoalIntoSteps(
    'First copy the code, then paste it into the IDE, and then run it'
  );
  assert.equal(steps.length, 3);
  assert.match(steps[0]!, /Copy the code/i);
  assert.match(steps[1]!, /Paste it into the IDE/i);
  assert.match(steps[2]!, /Run it/i);
});

test('getPlanProgress and formatPlanForPrompt report dynamic k/N completion accurately', () => {
  const plan = [
    { text: 'Copy code', done: true },
    { text: 'Paste into IDE', done: false },
    { text: 'Click Compile and Run', done: false },
  ];
  const progress = getPlanProgress(plan);
  assert.equal(progress.completed, 1);
  assert.equal(progress.total, 3);
  assert.equal(progress.currentStepNumber, 2);
  assert.equal(progress.allDone, false);

  const text = formatPlanForPrompt(plan);
  assert.match(text, /1\/3 completed/);
  assert.match(text, /\[DONE\] 1\. Copy code/);
  assert.match(text, /\[CURRENT\] 2\. Paste into IDE/);
  assert.match(text, /\[PENDING\] 3\. Click Compile and Run/);
});
