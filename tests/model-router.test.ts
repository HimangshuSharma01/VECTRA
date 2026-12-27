import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CAPABLE_GEMINI_MODEL,
  FAST_GEMINI_MODEL,
  pickAggregatedGeminiModel,
} from '../src/shared/model-router';

const BASE = {
  configuredModel: FAST_GEMINI_MODEL,
  planStepCount: 1,
  lastTurnFailed: false,
  noActionStreak: 0,
  doneRejectCount: 0,
  repeatSkipStreak: 0,
  fallbackEnabled: true,
};

test('model aggregator routes simple everyday tasks to fast flash-lite even when configured model is hydrogen', () => {
  const d1 = pickAggregatedGeminiModel({ ...BASE, userGoal: 'Pause the YouTube video' });
  assert.equal(d1.model, FAST_GEMINI_MODEL);
  assert.equal(d1.tier, 'fast');

  const d2 = pickAggregatedGeminiModel({
    ...BASE,
    configuredModel: CAPABLE_GEMINI_MODEL,
    userGoal: 'Go to YouTube',
  });
  assert.equal(d2.model, FAST_GEMINI_MODEL);
  assert.equal(d2.tier, 'fast');
});

test('model aggregator escalates complex tasks and >=3-step plans to gemini-4-hydrogen', () => {
  const code = pickAggregatedGeminiModel({
    ...BASE,
    userGoal: 'Write Python code in the IDE and compile it',
  });
  assert.equal(code.model, CAPABLE_GEMINI_MODEL);
  assert.equal(code.tier, 'capable');

  const multi = pickAggregatedGeminiModel({
    ...BASE,
    userGoal: 'Open Docs, scroll down, and point out the heading',
    planStepCount: 3,
  });
  assert.equal(multi.model, CAPABLE_GEMINI_MODEL);
  assert.equal(multi.tier, 'capable');
});

test('model aggregator escalates mid-task when flash-lite fails, stalls, loops, or emits unverified done', () => {
  assert.equal(
    pickAggregatedGeminiModel({ ...BASE, userGoal: 'Click Send', lastTurnFailed: true }).model,
    CAPABLE_GEMINI_MODEL
  );
  assert.equal(
    pickAggregatedGeminiModel({ ...BASE, userGoal: 'Click Send', noActionStreak: 1 }).model,
    CAPABLE_GEMINI_MODEL
  );
  assert.equal(
    pickAggregatedGeminiModel({ ...BASE, userGoal: 'Click Send', doneRejectCount: 1 }).model,
    CAPABLE_GEMINI_MODEL
  );
  assert.equal(
    pickAggregatedGeminiModel({ ...BASE, userGoal: 'Click Send', repeatSkipStreak: 1 }).model,
    CAPABLE_GEMINI_MODEL
  );
});

test('model aggregator leaves explicit opt-out and custom models untouched', () => {
  assert.equal(
    pickAggregatedGeminiModel({
      ...BASE,
      fallbackEnabled: false,
      userGoal: 'Write Python code',
    }).model,
    FAST_GEMINI_MODEL
  );
  assert.equal(
    pickAggregatedGeminiModel({
      ...BASE,
      configuredModel: 'gemini-custom-tuned',
      userGoal: 'Pause video',
    }).model,
    'gemini-custom-tuned'
  );
});
