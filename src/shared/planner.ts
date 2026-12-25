import type { PlanStep } from './types';

const ACTION_VERB_SPLIT_RE =
  /(?:\s+\band\s+|,\s+)(?=(?:then\s+)?(?:give\s+me\s+a\s+guide|guide\s+me|walk\s+me\s+through|teach\s+me|show\s+me\s+how|show\s+me\s+the\s+guide|help\s+me\s+through|click|press|type|write|paste|copy|clear|select|open|go\s+to|navigate|search|scroll|zoom|solve|trace|highlight|point|locate|explain|show|mark|circle|underline|annotate|find|fill|delete|remove|download|upload|take|prepare|create|place|ask|draw|generate|paint|sketch|run|compile|submit|send|split|save|verify|check|close|switch|reload)\b)/i;

const SEQUENTIAL_SPLIT_RE =
  /(?:;\s*|\s*,\s*then\s+|\s+\band\s+then\s+|\s+\bafter\s+that\s*,?\s+|\s+\bthen\s+|\s+\bfinally\s*,?\s+|\s+\bnext\s*,?\s+|(?:^|\s)step\s+\d+\s*[:.)-]?\s*)/i;

function cleanStepText(raw: string): string {
  return raw
    .replace(/^\s*(?:first|initially|to start|and|then|next|after that|finally|lastly)\b[\s,:-]*/i, '')
    .replace(/^\s*\d+\s*[:.)]\s*/, '')
    .replace(/[\s.;,]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function capitalize(s: string): string {
  if (!s) return s;
  return s[0]!.toUpperCase() + s.slice(1);
}

/**
 * Splits a natural-language user request into an ordered list of N concrete steps.
 * Atomic single commands return [goal] (N = 1). Compound requests (e.g.
 * "first copy, then paste into IDE, and run") return multiple ordered steps.
 */
export function decomposeGoalIntoSteps(goal: string): string[] {
  const normalized = goal.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  // Preserve numbered/explicit multi-line steps if present
  const lineParts = goal
    .split(/\n+/)
    .map((l) => cleanStepText(l))
    .filter((l) => l.length >= 3);
  if (lineParts.length > 1) {
    return lineParts.slice(0, 12).map(capitalize);
  }

  // Split first on strong sequential markers, then on "and <action verb>"
  const stage1 = normalized.split(SEQUENTIAL_SPLIT_RE);
  const rawSteps: string[] = [];

  for (const part of stage1) {
    const trimmed = cleanStepText(part);
    if (!trimmed) continue;
    const subParts = trimmed.split(ACTION_VERB_SPLIT_RE);
    for (const sub of subParts) {
      const cleaned = cleanStepText(sub);
      if (cleaned.length < 3) continue;
      // Avoid breaking short button/action pairs like "Compile and Run"
      const wordCount = cleaned.split(/\s+/).length;
      if (wordCount <= 1 && rawSteps.length > 0 && /^(run|compile|paste|send|submit|save|check)$/i.test(cleaned)) {
        rawSteps[rawSteps.length - 1] = `${rawSteps[rawSteps.length - 1]} and ${cleaned}`;
      } else {
        rawSteps.push(cleaned);
      }
    }
  }

  const deduped: string[] = [];
  for (const step of rawSteps) {
    if (step.length < 3) continue;
    // Merge trailing fragment like "it" or "run it" cleanly only if overly vague? Keep "Run it" as valid step!
    deduped.push(capitalize(step));
  }

  if (deduped.length <= 1) {
    return [capitalize(normalized)];
  }
  return deduped.slice(0, 12);
}

export function getPlanProgress(planSteps: PlanStep[]): {
  completed: number;
  total: number;
  currentStepNumber: number;
  pending: Array<{ stepNumber: number; text: string }>;
  allDone: boolean;
} {
  const total = planSteps.length;
  let completed = 0;
  let firstPending = -1;
  const pending: Array<{ stepNumber: number; text: string }> = [];

  for (let i = 0; i < planSteps.length; i++) {
    const item = planSteps[i]!;
    if (item.done) {
      completed++;
    } else {
      if (firstPending === -1) firstPending = i;
      pending.push({ stepNumber: i + 1, text: item.text });
    }
  }

  return {
    completed,
    total,
    currentStepNumber: firstPending === -1 ? total : firstPending + 1,
    pending,
    allDone: total === 0 || pending.length === 0,
  };
}

export function formatPlanForPrompt(
  planSteps: PlanStep[],
  resolveMode?: (stepText: string) => 'drive' | 'guide' | null
): string {
  if (planSteps.length === 0) return '';
  const progress = getPlanProgress(planSteps);
  const lines = [
    `TASK PLAN (${progress.completed}/${progress.total} completed — DO NOT emit "done" until EVERY step is finished and verified on screen!):`,
  ];
  const resolvedModes = resolveMode ? planSteps.map((s) => resolveMode(s.text)) : [];
  const hasMixedModes =
    resolvedModes.includes('drive') && resolvedModes.includes('guide');
  for (let i = 0; i < planSteps.length; i++) {
    const item = planSteps[i]!;
    const tag = item.done
      ? '[DONE]'
      : i + 1 === progress.currentStepNumber
        ? '[CURRENT]'
        : '[PENDING]';
    const m = hasMixedModes ? resolvedModes[i] : null;
    const modeTag = m ? ` [${m.toUpperCase()}]` : '';
    lines.push(`${tag}${modeTag} ${i + 1}. ${item.text}`);
  }
  return lines.join('\n');
}
