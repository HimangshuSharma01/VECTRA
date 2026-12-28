// Dual-System Brain + Worker Supervisor Architecture:
//   - System 1 (Fast Worker): gemini-3.5-flash-lite executes ALL everyday browser turns quickly (~0.4-1s each).
//   - Parallel Fast Path:     Unambiguous multi-tab commands ("open YouTube, Gmail, and GitHub") open simultaneously
//                             via chrome.tabs.create in Promise.all without waiting for Hydrogen upfront.
//   - System 2 (Brain/Audit): gemini-4-hydrogen runs ONLY as a lightweight, text-only model
//                             (thinkingLevel='low', capped output tokens, hard 12s timeout, max 2 calls/task):
//                               1. 'plan'    — Turn 1 ONLY for very difficult tasks (IDE/debug/architecture/cross-tab)
//                               2. 'correct' — Mid-task rescue when flash-lite fails, stalls, loops, or emits bad done
//                               3. 'verify'  — Post-execution audit after multi-tab or very difficult tasks to confirm
//                                              everything actually worked!

import { isPureMultiTabOpenGoal } from './protocol';
import type { LlmMessage } from './types';

export const SUPERVISOR_MODEL = 'gemini-4-hydrogen';
export const SUPERVISOR_FALLBACK_MODEL = 'gemini-3.5-flash';
export const SUPERVISOR_TIMEOUT_MS = 4_500;
export const HYDROGEN_WORKER_TIMEOUT_MS = 7_500;
export const CODING_WORKER_TIMEOUT_MS = 30_000;
export const FALLBACK_CODING_TIMEOUT_MS = 18_000;
export const WORKER_TURN_TIMEOUT_MS = 12_000;
export const MAX_SUPERVISOR_CALLS_PER_TASK = 2;

export interface SupervisorAdvice {
  steps?: string[];
  hint?: string;
}

export interface SupervisorAuditResult {
  verified: boolean;
  note?: string;
  hint?: string;
}

const VERY_DIFFICULT_TASK_RE =
  /\b(leetcode|neetcode|hackerrank|codeforces|geeksforgeeks|codewars|atcoder|codechef|coding\s+problem|dynamic\s+programming|(?:medium|hard)\s+problem|debug|refactor|compile|algorithm|full[\s-]?stack|architecture|flowchart|venn|mind\s*map|svg|diagram|split[\s-]?screen|cross[\s-]?tab|spreadsheet\s+formula|regex|sql\s+query|fix\s+(?:the\s+|this\s+)?bug|write\s+(?:a\s+|the\s+)?(?:complete\s+)?(?:script|program|code|function|class|solution)|copy\b.{0,40}\bpaste\b.{0,40}\b(?:send|email|mail|submit|run))\b/i;

/**
 * Stricter than the old aggregator check: reserves upfront Hydrogen planning strictly for
 * VERY difficult tasks. Everyday clicks, searches, single/multi-tab opening, and simple Guide
 * highlights execute instantaneously with ZERO upfront Hydrogen call.
 */
export function isVeryDifficultTask(goal: string, planStepCount: number): boolean {
  const clean = goal.trim();
  if (!clean) return false;
  if (isPureMultiTabOpenGoal(clean)) return false;
  if (VERY_DIFFICULT_TASK_RE.test(clean)) return true;
  if (planStepCount >= 4) return true;
  return clean.split(/\s+/).length >= 36;
}

export function shouldCallSupervisor(opts: {
  enabled: boolean;
  isGeminiActive: boolean;
  step: number;
  callsUsed: number;
  userGoal: string;
  planStepCount: number;
  lastTurnFailed: boolean;
  noActionStreak: number;
  doneRejectCount: number;
  repeatSkipStreak: number;
}): 'plan' | 'correct' | null {
  if (!opts.enabled || !opts.isGeminiActive) return null;
  if (opts.callsUsed >= MAX_SUPERVISOR_CALLS_PER_TASK) return null;

  // Mid-task coaching whenever fast flash-lite stumbles
  if (
    opts.lastTurnFailed ||
    opts.noActionStreak >= 1 ||
    opts.doneRejectCount >= 1 ||
    opts.repeatSkipStreak >= 1
  ) {
    return 'correct';
  }

  // Upfront planning on Turn 1 ONLY for very difficult tasks
  if (opts.step === 1 && isVeryDifficultTask(opts.userGoal, opts.planStepCount)) {
    return 'plan';
  }

  return null;
}

/**
 * Post-execution verification gate ("make the Hydrogen model look for it").
 * Fires once after multi-tab execution or a very difficult / multi-step mutating task finishes,
 * while staying silent on trivial single clicks, pause/play, or single-tab navigation.
 */
export function shouldAuditWithHydrogen(opts: {
  enabled: boolean;
  isGeminiActive: boolean;
  callsUsed: number;
  alreadyAudited: boolean;
  userGoal: string;
  planStepCount: number;
  tabsOpenedCount?: number;
  mutatedAny: boolean;
}): boolean {
  if (!opts.enabled || !opts.isGeminiActive) return false;
  if (opts.alreadyAudited) return false;
  if (opts.callsUsed >= MAX_SUPERVISOR_CALLS_PER_TASK) return false;
  if ((opts.tabsOpenedCount ?? 0) >= 2) return true;
  if (isVeryDifficultTask(opts.userGoal, opts.planStepCount)) return true;
  return opts.planStepCount >= 3 && opts.mutatedAny;
}

export function buildSupervisorPlanMessages(opts: {
  userGoal: string;
  url: string;
  title: string;
  compactElements: string;
}): LlmMessage[] {
  return [
    {
      role: 'system',
      text: 'You are the planning brain supervising a fast browser worker (flash-lite) on a very difficult task. Return ONLY one compact JSON object: {"steps":["short step 1","short step 2"],"hint":"one concrete instruction so the worker succeeds immediately"}. Max 6 steps. No prose.',
    },
    {
      role: 'user',
      text: `GOAL: ${opts.userGoal}\nPAGE: ${opts.title} (${opts.url})\nELEMENTS:\n${opts.compactElements.slice(0, 1400)}`,
    },
  ];
}

export function buildSupervisorCorrectionMessages(opts: {
  userGoal: string;
  url: string;
  recentLog: string[];
  compactElements: string;
}): LlmMessage[] {
  return [
    {
      role: 'system',
      text: 'You are supervising a fast browser worker (flash-lite) that just stumbled. Give ONE short, concrete corrective hint referencing exact element IDs or actions so it fixes the mistake immediately. Return ONLY JSON: {"hint":"..."}. No prose.',
    },
    {
      role: 'user',
      text: `GOAL: ${opts.userGoal}\nURL: ${opts.url}\nRECENT ATTEMPTS:\n${opts.recentLog.slice(-4).join('\n')}\nELEMENTS:\n${opts.compactElements.slice(0, 1400)}`,
    },
  ];
}

export function buildSupervisorAuditMessages(opts: {
  userGoal: string;
  summary: string;
  openTabs: Array<{ title: string; url: string; status?: string }>;
  recentLog: string[];
  compactElements?: string;
}): LlmMessage[] {
  const tabsText =
    opts.openTabs.length > 0
      ? opts.openTabs
          .slice(0, 10)
          .map((t, i) => `${i + 1}. ${t.title || '(loading)'} — ${t.url}${t.status ? ` [${t.status}]` : ''}`)
          .join('\n')
      : '(none)';
  const parts = [
    `GOAL: ${opts.userGoal}`,
    `CLAIMED RESULT: ${opts.summary}`,
    `OPEN TABS:\n${tabsText}`,
    `RECENT LOG:\n${opts.recentLog.slice(-5).join('\n') || '(none)'}`,
  ];
  if (opts.compactElements) {
    parts.push(`ACTIVE PAGE ELEMENTS:\n${opts.compactElements.slice(0, 1000)}`);
  }
  return [
    {
      role: 'system',
      text: 'You are the final verification auditor (Hydrogen). Check strictly from OPEN TABS, RECENT LOG, and ACTIVE PAGE ELEMENTS whether the user GOAL actually succeeded (for multi-tab requests, confirm every requested site is present in OPEN TABS). Return ONLY JSON: {"verified":true,"note":"short confirmation"} or {"verified":false,"note":"what is missing","hint":"exact next action to fix it"}. No prose.',
    },
    { role: 'user', text: parts.join('\n') },
  ];
}

export function parseSupervisorReply(rawText: string): SupervisorAdvice | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1)) as {
      steps?: unknown;
      hint?: unknown;
    };
    const steps = Array.isArray(obj.steps)
      ? obj.steps
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s) => s.trim().slice(0, 120))
          .slice(0, 6)
      : undefined;
    const hint =
      typeof obj.hint === 'string' && obj.hint.trim().length > 0
        ? obj.hint.trim().slice(0, 260)
        : undefined;
    if (!steps?.length && !hint) return null;
    return { steps: steps?.length ? steps : undefined, hint };
  } catch {
    return null;
  }
}

export function parseSupervisorAudit(rawText: string): SupervisorAuditResult | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1)) as {
      verified?: unknown;
      note?: unknown;
      hint?: unknown;
    };
    if (typeof obj.verified !== 'boolean') return null;
    const note =
      typeof obj.note === 'string' && obj.note.trim().length > 0
        ? obj.note.trim().slice(0, 200)
        : undefined;
    const hint =
      typeof obj.hint === 'string' && obj.hint.trim().length > 0
        ? obj.hint.trim().slice(0, 260)
        : undefined;
    return { verified: obj.verified, note, hint };
  } catch {
    return null;
  }
}
