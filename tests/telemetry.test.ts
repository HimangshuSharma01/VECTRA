import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEmptyMetrics,
  getAverageLatencyMs,
  getVerificationRatePct,
  recordActionMetric,
} from '../src/shared/telemetry';

test('telemetry tracks real verified actions, failures, deterministic ops, and avg latency', () => {
  let m = createEmptyMetrics();
  assert.equal(getAverageLatencyMs(m), 0);
  assert.equal(getVerificationRatePct(m), 0);

  m = recordActionMetric(m, 'solve_maze', true, 40);
  m = recordActionMetric(m, 'draw_shapes', true, 60);
  m = recordActionMetric(m, 'click', true, 200);
  m = recordActionMetric(m, 'type', false, 100);

  assert.equal(m.totalActions, 4);
  assert.equal(m.verifiedActions, 3);
  assert.equal(m.failedActions, 1);
  assert.equal(m.deterministicOps, 2);
  assert.equal(getAverageLatencyMs(m), 100);
  assert.equal(getVerificationRatePct(m), 75);
});
