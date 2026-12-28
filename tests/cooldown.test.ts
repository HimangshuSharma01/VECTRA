import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelCooldownTracker, parseRetryDelayMs } from '../src/shared/cooldown';

test('parseRetryDelayMs extracts explicit retry delays cleanly', () => {
  assert.equal(parseRetryDelayMs('Please retry in 35s.'), 35_000);
  assert.equal(parseRetryDelayMs('Retry-After: 12.5 seconds'), 12_500);
  assert.equal(parseRetryDelayMs('Retry in 2500ms'), 5_000);
  assert.equal(parseRetryDelayMs('generic quota error'), null);
});

test('ModelCooldownTracker backs off per model, logs once per window, and clears on success', () => {
  const tracker = new ModelCooldownTracker();
  const key = 'gemini:gemini-4-hydrogen';
  assert.equal(tracker.isCoolingDown(key, 1000), false);

  tracker.markRateLimited(key, '429 rate limit reached', 1000);
  assert.equal(tracker.isCoolingDown(key, 2000), true);
  assert.equal(tracker.remainingSec(key, 1000), 60);
  assert.equal(tracker.consumeLogOnce(key, 2000), true);
  assert.equal(tracker.consumeLogOnce(key, 3000), false);

  // Expires after 60s
  assert.equal(tracker.isCoolingDown(key, 62_000), false);

  // Explicit clear resets immediately
  tracker.markRateLimited(key, '429 again', 70_000);
  assert.equal(tracker.isCoolingDown(key, 71_000), true);
  tracker.clear(key);
  assert.equal(tracker.isCoolingDown(key, 71_000), false);
});
