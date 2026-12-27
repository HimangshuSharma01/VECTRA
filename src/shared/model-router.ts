// Escalating Model Aggregator (Fast Tier -> Capable Tier).
// Runs everyday clicks, navigation, typing, scrolling, and simple Guide steps on fast, widely
// available gemini-3.5-flash-lite — and escalates automatically to gemini-4-hydrogen ONLY when
// the task is complex OR flash-lite fails, stalls, loops, or emits an unverified "done".

export const FAST_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const MID_GEMINI_MODEL = 'gemini-3.5-flash';
export const CAPABLE_GEMINI_MODEL = 'gemini-4-hydrogen';

export interface ModelRouteDecision {
  model: string;
  tier: 'fast' | 'capable';
  reason: string;
}

const AGGREGATOR_ELIGIBLE_RE =
  /^gemini-(?:3(?:\.5)?-flash(?:-lite)?|4-hydrogen)$/i;

const COMPLEX_TASK_RE =
  /\b(code|editor|ide|python|java|c\+\+|javascript|typescript|sql|regex|compile|debug|fix\s+(?:the\s+)?bug|svg|diagram|flowchart|venn|architecture|mind\s*map|algorithm|analyze|compare|multi-step|refactor|write\s+a\s+(?:script|program|function|class))\b/i;

export function isComplexTaskForEscalation(goal: string, planStepCount: number): boolean {
  if (planStepCount >= 3) return true;
  const clean = goal.trim();
  if (!clean) return false;
  if (COMPLEX_TASK_RE.test(clean)) return true;
  return clean.split(/\s+/).length >= 28;
}

export function pickAggregatedGeminiModel(opts: {
  configuredModel: string;
  userGoal: string;
  planStepCount: number;
  lastTurnFailed: boolean;
  noActionStreak: number;
  doneRejectCount: number;
  repeatSkipStreak: number;
  fallbackEnabled: boolean;
}): ModelRouteDecision {
  // Respect explicit opt-out or non-aggregator custom model IDs
  if (!opts.fallbackEnabled || !AGGREGATOR_ELIGIBLE_RE.test(opts.configuredModel.trim())) {
    return {
      model: opts.configuredModel,
      tier: /hydrogen|pro/i.test(opts.configuredModel) ? 'capable' : 'fast',
      reason: 'configured model',
    };
  }

  if (opts.lastTurnFailed) {
    return {
      model: CAPABLE_GEMINI_MODEL,
      tier: 'capable',
      reason: 'escalated after failed step',
    };
  }
  if (opts.noActionStreak >= 1) {
    return {
      model: CAPABLE_GEMINI_MODEL,
      tier: 'capable',
      reason: 'escalated after empty output',
    };
  }
  if (opts.doneRejectCount >= 1) {
    return {
      model: CAPABLE_GEMINI_MODEL,
      tier: 'capable',
      reason: 'escalated after unverified completion',
    };
  }
  if (opts.repeatSkipStreak >= 1) {
    return {
      model: CAPABLE_GEMINI_MODEL,
      tier: 'capable',
      reason: 'escalated to break repeat loop',
    };
  }
  if (isComplexTaskForEscalation(opts.userGoal, opts.planStepCount)) {
    return {
      model: CAPABLE_GEMINI_MODEL,
      tier: 'capable',
      reason: 'complex task',
    };
  }

  return {
    model: FAST_GEMINI_MODEL,
    tier: 'fast',
    reason: 'fast everyday tier',
  };
}
