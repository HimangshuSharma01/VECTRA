import type { ExecutionMetrics } from './types';

export function createEmptyMetrics(): ExecutionMetrics {
  return {
    totalActions: 0,
    verifiedActions: 0,
    failedActions: 0,
    safetyGatesTriggered: 0,
    humanHandoffsTriggered: 0,
    autoModeSwitches: 0,
    maskedFieldsCount: 0,
    deterministicOps: 0,
    totalLatencyMs: 0,
  };
}

export const DETERMINISTIC_ACTION_TYPES = new Set([
  'solve_maze',
  'find_text',
  'draw_diagram',
  'draw_shapes',
  'zoom',
]);

export function recordActionMetric(
  metrics: ExecutionMetrics,
  actionType: string,
  ok: boolean,
  latencyMs: number
): ExecutionMetrics {
  const next: ExecutionMetrics = { ...metrics };
  next.totalActions += 1;
  if (ok) next.verifiedActions += 1;
  else next.failedActions += 1;
  if (DETERMINISTIC_ACTION_TYPES.has(actionType)) {
    next.deterministicOps += 1;
  }
  if (Number.isFinite(latencyMs) && latencyMs > 0) {
    next.totalLatencyMs += Math.round(latencyMs);
  }
  return next;
}

export function getAverageLatencyMs(metrics: ExecutionMetrics): number {
  if (metrics.totalActions <= 0) return 0;
  return Math.round(metrics.totalLatencyMs / metrics.totalActions);
}

export function getVerificationRatePct(metrics: ExecutionMetrics): number {
  if (metrics.totalActions <= 0) return 0;
  return Math.round((metrics.verifiedActions / metrics.totalActions) * 100);
}
