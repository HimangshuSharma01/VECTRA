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
export const SUPERVISOR_HELIUM_MODEL = 'gemini-helium';
export const SUPERVISOR_FALLBACK_MODEL = 'gemini-3.5-flash';
export const SUPERVISOR_TIMEOUT_MS = 4_500;
export const SUPERVISOR_TOTAL_BUDGET_MS = 6_000;
export const BG_AUDIT_TIMEOUT_MS = 25_000;
export const ADVISOR_CODING_TIMEOUT_MS = 32_000;
export const ADVISOR_CODING_MAX_TOKENS = 4_096;
export const HYDROGEN_WORKER_TIMEOUT_MS = 25_000;
export const CODING_FIRST_TRY_TIMEOUT_MS = 28_000;
export const CODING_WORKER_TIMEOUT_MS = 35_000;
export const HEAVY_EDIT_TIMEOUT_MS = 35_000;
export const FALLBACK_CODING_TIMEOUT_MS = 28_000;
export const WORKER_TURN_TIMEOUT_MS = 25_000;
export const MAX_SUPERVISOR_CALLS_PER_TASK = 2;

const HEAVY_DIAGRAM_OR_CODE_HOST_RE =
  /(?:mermaid\.live|diagrams\.net|draw\.io|excalidraw\.com|tldraw\.com|codepen\.io|jsfiddle\.net|dillinger\.io|stackedit\.io|regex101\.com|jsonlint\.com|jsoncrack\.com|typescriptlang\.org\/play|play\.rust-lang\.org|go\.dev\/play|babylonjs\.com|threejs\.org\/editor|photopea\.com)/i;

const HEAVY_DIAGRAM_OR_CODE_GOAL_RE =
  /\b(mermaid|architecture|comprehensive|e-?commerce|flowchart|sequence\s+diagram|er\s+diagram|uml|circuit|logic\s+gate|(?:and|or|not|nand|nor|xor)\s+gate|svg|draw\s+(?:a|the|an)|update\s+(?:the\s+)?(?:mermaid|code|diagram)|entire\s+(?:code|diagram|editor|file))\b/i;

/** Returns true for complex code/Mermaid/diagram generation turns that genuinely need >8s. */
export function isHeavyDiagramOrCodeEdit(url?: string | null, goal?: string | null): boolean {
  if (url && HEAVY_DIAGRAM_OR_CODE_HOST_RE.test(url)) return true;
  if (goal && HEAVY_DIAGRAM_OR_CODE_GOAL_RE.test(goal)) return true;
  return false;
}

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

const SIMPLE_OPEN_OR_VIEW_RE =
  /^\s*(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|first|now|then|vectra)\s+)*(?:open|go\s+to|click|show|view|find|zoom|resize|minimize|fit|scroll|switch\s+to)\b/i;

const CREATION_OR_HARD_VERB_RE =
  /\b(draw|create|sketch|build|design|generate|write|solve|debug|refactor|compile|export|split|svg|copy\b.{0,40}\bpaste|leetcode|hackerrank|codeforces|neetcode|coding\s+problem|medium\s+problem|hard\s+problem|algorithm|sql|regex|formula)\b/i;

/**
 * Stricter than the old aggregator check: reserves upfront Hydrogen planning strictly for
 * VERY difficult tasks. Everyday clicks, searches, single/multi-tab opening, zooming, and
 * opening a doc named "maze diagram" execute instantaneously with ZERO upfront Hydrogen call.
 */
export function isVeryDifficultTask(goal: string, planStepCount: number): boolean {
  const clean = goal.trim();
  if (!clean) return false;
  if (isPureMultiTabOpenGoal(clean)) return false;
  // Opening/viewing/zooming a file or doc (e.g. "open the maze diagram") is NEVER a hard task!
  if (SIMPLE_OPEN_OR_VIEW_RE.test(clean) && !CREATION_OR_HARD_VERB_RE.test(clean) && planStepCount <= 3) {
    return false;
  }
  if (VERY_DIFFICULT_TASK_RE.test(clean)) return true;
  if (planStepCount >= 4) return true;
  return clean.split(/\s+/).length >= 36;
}

/**
 * Hydrogen stays strictly as a backend supervisor/verifier and only steps into the
 * foreground worker seat for coding problem editors or when Flash-Lite already stumbled
 * on a heavy editing/diagram task.
 */
export function isHydrogenWorkerAllowed(opts: {
  onProblemEditor: boolean;
  isHeavyEdit: boolean;
  flashFailed: boolean;
}): boolean {
  return opts.onProblemEditor || (opts.isHeavyEdit && opts.flashFailed);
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
  allowUpfrontPlan?: boolean;
}): 'plan' | 'correct' | null {
  if (!opts.enabled || !opts.isGeminiActive) return null;
  if (opts.callsUsed >= MAX_SUPERVISOR_CALLS_PER_TASK) return null;

  // Mid-task coaching only when Flash-Lite actually failed or got stuck for 2+ turns
  // (avoids stalling fast UI work on a single transient hiccup).
  if (
    opts.lastTurnFailed ||
    opts.noActionStreak >= 2 ||
    opts.doneRejectCount >= 2 ||
    opts.repeatSkipStreak >= 2
  ) {
    return 'correct';
  }

  // Upfront Turn 1 Hydrogen planning is disabled by default so Flash-Lite always starts immediately;
  // Hydrogen supervises asynchronously in the background once work completes.
  if (opts.allowUpfrontPlan && opts.step === 1 && isVeryDifficultTask(opts.userGoal, opts.planStepCount)) {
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

/**
 * Text-only advisor prompt sent to Helium/Hydrogen ONLY when Flash-Lite's coding solution
 * failed test cases or errored. The advisor returns the diagnosed bug + complete corrected
 * code so Flash-Lite can paste it back into the editor and re-verify.
 */
export function buildCodingAdvisorMessages(opts: {
  userGoal: string;
  url: string;
  problemExcerpt: string;
  recentLog: string[];
}): LlmMessage[] {
  return [
    {
      role: 'system',
      text: 'You are VECTRA\'s backend coding advisor (Helium/Hydrogen). The fast Flash-Lite worker attempted the problem and hit failing tests or an error. Diagnose the exact bug or complexity bottleneck and return concise reasoning PLUS the complete corrected code (exact class/method signature and language required). Output plain text — Flash-Lite will paste it into the editor and re-run the tests.',
    },
    {
      role: 'user',
      text: [
        `GOAL: ${opts.userGoal}`,
        `URL: ${opts.url}`,
        opts.recentLog.length ? `RECENT ATTEMPTS:\n${opts.recentLog.slice(-6).join('\n')}` : '',
        `PROBLEM & TEST OUTPUT:\n${opts.problemExcerpt.slice(0, 7500)}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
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
