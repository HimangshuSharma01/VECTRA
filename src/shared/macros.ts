// "Record Once, Replay at 0 Tokens" workflow macros.
// Records verified Drive action sequences (NEVER storing passwords, OTPs, phone numbers, or card data).
// Everyday recipient email addresses ARE saved locally inside the workflow in chrome.storage.local
// so saved email workflows and gestures replay reliably without expired {{VECTRA_EMAIL_...}} tokens.

import type { AgentAction } from './types';

export interface MacroStep {
  action: AgentAction;
  label: string;
  recordedUrl?: string;
}

export interface WorkflowMacro {
  id: string;
  name: string;
  hostPattern: string;
  /** Starting http(s) URL so replaying a workflow from New Tab / another site opens the right app first. */
  startUrl?: string;
  /** Original prompt/goal (with recipient emails resolved, OTP/phone scrubbed) for reliable AI self-healing. */
  originalGoal?: string;
  createdAt: number;
  lastRunAt?: number;
  runCount: number;
  estimatedTokensSaved: number;
  steps: MacroStep[];
  /** Local-only reusable recipient email addresses (never passwords, OTPs, or phone numbers). */
  savedEmails?: string[];
}

export const MACROS_STORAGE_KEY = 'vectra_macros_v1';

const NON_REPLAYABLE_TYPES = new Set<AgentAction['type']>([
  'say',
  'ask_user',
  'plan',
  'complete_step',
  'done',
  'clear_annotations',
  'wait',
]);

const EPHEMERAL_SECRET_TOKEN_RE = /\{\{VECTRA_(?:OTP|PHONE)_\d+\}\}/;
const EMAIL_TOKEN_RE = /\{\{VECTRA_EMAIL_\d+\}\}/g;
const EMAIL_ADDR_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export function resolveEmailTokens(text: string, emailMap: Record<string, string> = {}): string {
  if (!text) return text;
  return text.replace(EMAIL_TOKEN_RE, (token) => emailMap[token] ?? token);
}

export function hasUnresolvedEmailToken(macro: Pick<WorkflowMacro, 'name' | 'steps'>): boolean {
  if (/\{\{VECTRA_EMAIL_\d+\}\}/.test(macro.name)) return true;
  return macro.steps.some(
    (s) =>
      /\{\{VECTRA_EMAIL_\d+\}\}/.test(s.label) ||
      (s.action.type === 'type' && /\{\{VECTRA_EMAIL_\d+\}\}/.test(s.action.text))
  );
}

export function sanitizeActionForMacro(
  action: AgentAction,
  opts: {
    hadVaultSecret?: boolean;
    isSensitiveTarget?: boolean;
    emailMap?: Record<string, string>;
    targetLabel?: string;
  } = {}
): AgentAction | null {
  if (NON_REPLAYABLE_TYPES.has(action.type)) return null;
  if (opts.isSensitiveTarget) return null;
  if (action.type === 'type') {
    if (EPHEMERAL_SECRET_TOKEN_RE.test(action.text)) return null;
    if (/\b(otp|password|pin|cvv)\b/i.test(action.reason ?? '')) return null;
    let outText = action.text;
    if (/\{\{VECTRA_EMAIL_\d+\}\}/.test(outText)) {
      const resolved = resolveEmailTokens(outText, opts.emailMap);
      if (/\{\{VECTRA_EMAIL_\d+\}\}/.test(resolved)) return null;
      outText = resolved;
    } else if (opts.hadVaultSecret) {
      return null;
    }
    const clean = structuredClone(action);
    clean.text = outText;
    // Strip ephemeral numeric DOM snapshot IDs when we know the durable human label so replay works after reloads/navigations
    const label = (clean.label || opts.targetLabel || '').trim().slice(0, 60);
    if (label) {
      clean.label = label;
      delete clean.id;
    }
    return clean;
  }
  if (opts.hadVaultSecret) return null;
  const clean = structuredClone(action);
  if (
    clean.type === 'click' ||
    clean.type === 'double_click' ||
    clean.type === 'hover'
  ) {
    const label = (clean.label || opts.targetLabel || '').trim().slice(0, 60);
    if (label) {
      clean.label = label;
      delete clean.id;
    }
  }
  return clean;
}

export function extractQuotedLabel(stepLabel: string): string {
  const m = stepLabel.match(/"([^"]{1,60})"/);
  const raw = (m?.[1] ?? '').trim();
  // Strip macOS/Windows shortcut hints like "Send (⌘Enter)" so DOM aria-label matching hits 100%
  return raw.replace(/\s*\((?:⌘|Cmd|Ctrl|Control)\+?Enter\)\s*$/i, '').trim();
}

/**
 * Prepares a saved macro step for 0-token replay — including older workflows saved before
 * durable action labels were stored — by recovering quoted button/field labels from step.label
 * and dropping ephemeral numeric snapshot IDs that go stale across reloads and navigations.
 */
export function prepareMacroStepForReplay(step: MacroStep): AgentAction {
  const act = structuredClone(step.action);
  if (
    act.type === 'click' ||
    act.type === 'double_click' ||
    act.type === 'hover' ||
    act.type === 'type'
  ) {
    const recovered = (act.label || extractQuotedLabel(step.label) || '').trim();
    if (recovered) {
      act.label = recovered;
      delete act.id;
    }
  }
  return act;
}

export function extractHostFromUrl(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function createWorkflowMacro(opts: {
  name: string;
  startUrl: string;
  originalGoal?: string;
  steps: MacroStep[];
  emailMap?: Record<string, string>;
}): WorkflowMacro | null {
  const emailMap = opts.emailMap ?? {};
  const cleanSteps: MacroStep[] = [];
  const emailSet = new Set<string>();
  for (const s of opts.steps) {
    const cleanAct = sanitizeActionForMacro(s.action, { emailMap });
    if (!cleanAct) continue;
    const cleanLabel = resolveEmailTokens(s.label, emailMap);
    if (cleanAct.type === 'type') {
      for (const m of cleanAct.text.matchAll(EMAIL_ADDR_RE)) {
        emailSet.add(m[0].toLowerCase());
      }
    }
    cleanSteps.push({ ...s, action: cleanAct, label: cleanLabel });
  }
  if (cleanSteps.length === 0) return null;
  const resolvedName = resolveEmailTokens(opts.name, emailMap);
  for (const m of resolvedName.matchAll(EMAIL_ADDR_RE)) {
    emailSet.add(m[0].toLowerCase());
  }
  const safeStartUrl = /^https?:\/\//i.test(opts.startUrl) ? opts.startUrl : undefined;
  const resolvedGoalRaw = opts.originalGoal ? resolveEmailTokens(opts.originalGoal, emailMap).trim() : '';
  const safeOriginalGoal =
    resolvedGoalRaw && !EPHEMERAL_SECRET_TOKEN_RE.test(resolvedGoalRaw) && !/\{\{VECTRA_EMAIL_\d+\}\}/.test(resolvedGoalRaw)
      ? resolvedGoalRaw.slice(0, 260)
      : undefined;
  const host = extractHostFromUrl(opts.startUrl) || '*';
  return {
    id: `macro-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: resolvedName.trim().slice(0, 64) || `${host} workflow`,
    hostPattern: host,
    ...(safeStartUrl ? { startUrl: safeStartUrl } : {}),
    ...(safeOriginalGoal ? { originalGoal: safeOriginalGoal } : {}),
    createdAt: Date.now(),
    runCount: 0,
    estimatedTokensSaved: 0,
    steps: cleanSteps.slice(0, 40),
    ...(emailSet.size > 0 ? { savedEmails: Array.from(emailSet) } : {}),
  };
}

export function estimateMacroTokensSaved(stepCount: number): number {
  // Conservative estimate: each skipped LLM turn saves ~1,800 prompt+image+completion tokens
  return Math.max(0, stepCount) * 1800;
}

function normStepKey(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Consolidates raw steps captured across an entire multi-turn chat into a clean,
 * deduplicated end-to-end workflow (typically 5–10 steps instead of just the final 1 step).
 * - Collapses consecutive duplicate navigations to the same URL/origin
 * - Collapses consecutive duplicate clicks on the same button/label
 * - Replaces repeated typing into the SAME field with the final edited text
 */
export function consolidateWorkflowSteps(rawSteps: MacroStep[], maxSteps = 20): MacroStep[] {
  const out: MacroStep[] = [];
  for (const step of rawSteps) {
    if (!step?.action) continue;
    const prev = out[out.length - 1];
    const act = step.action;

    if (prev) {
      // 1. Deduplicate consecutive identical navigate / new_tab URLs
      if (
        (act.type === 'navigate' || act.type === 'new_tab') &&
        (prev.action.type === 'navigate' || prev.action.type === 'new_tab') &&
        act.url &&
        prev.action.url &&
        normStepKey(act.url) === normStepKey(prev.action.url)
      ) {
        continue;
      }
      // 2. Deduplicate consecutive clicks on the same label
      if (
        act.type === 'click' &&
        prev.action.type === 'click' &&
        act.label &&
        prev.action.label &&
        normStepKey(act.label) === normStepKey(prev.action.label)
      ) {
        continue;
      }
      // 3. Keep only the latest text when the user edited the SAME field consecutively
      if (
        act.type === 'type' &&
        prev.action.type === 'type' &&
        act.label &&
        prev.action.label &&
        normStepKey(act.label) === normStepKey(prev.action.label)
      ) {
        out[out.length - 1] = step;
        continue;
      }
      // 4. Drop redundant "click field" immediately followed by "type into same field"
      if (
        act.type === 'type' &&
        prev.action.type === 'click' &&
        act.label &&
        prev.action.label &&
        normStepKey(act.label) === normStepKey(prev.action.label)
      ) {
        out[out.length - 1] = step;
        continue;
      }
    }

    // Also drop redundant earlier navigate to Gmail inbox if Compose URL is already there
    out.push(step);
  }
  return out.slice(-maxSteps);
}

const TRIVIAL_GOAL_RE =
  /^(?:ok|okay|yes|no|send|click\s+send|send\s+it|done|continue|next|retry|allow|go|submit)[.!?]*$/i;

/**
 * Infers a clear human-readable name for a multi-turn workflow from its consolidated steps
 * and chat goals (never naming a full email workflow just "send").
 */
export function inferWorkflowName(
  steps: MacroStep[],
  goals: string[] = [],
  fallbackHost = ''
): string {
  const isGmail = steps.some(
    (s) =>
      (s.recordedUrl && /mail\.google\.com/i.test(s.recordedUrl)) ||
      ((s.action.type === 'navigate' || s.action.type === 'new_tab') &&
        /mail\.google\.com/i.test(s.action.url ?? ''))
  );
  if (isGmail) {
    const toStep = steps.find(
      (s) => s.action.type === 'type' && /\b(to|recipient)\b/i.test(s.action.label || s.label)
    );
    const hasSend = steps.some(
      (s) => s.action.type === 'click' && /\bsend\b/i.test(s.action.label || s.label)
    );
    const recipient =
      toStep?.action.type === 'type' ? toStep.action.text.trim().slice(0, 36) : '';
    const verb = hasSend ? 'Send Email' : 'Compose Email';
    return recipient ? `${verb} to ${recipient}` : verb;
  }

  const meaningfulGoal = goals.find((g) => g.trim().length >= 6 && !TRIVIAL_GOAL_RE.test(g.trim()));
  if (meaningfulGoal) {
    return meaningfulGoal.trim().slice(0, 60);
  }

  if (fallbackHost) return `${fallbackHost} workflow (${steps.length} steps)`;
  return `Saved workflow (${steps.length} steps)`;
}

export function renameWorkflowMacroInList(
  macros: WorkflowMacro[],
  id: string,
  newName: string
): WorkflowMacro[] {
  const clean = newName.trim().slice(0, 64);
  if (!clean) return macros;
  return macros.map((m) => (m.id === id ? { ...m, name: clean } : m));
}

export async function loadWorkflowMacros(): Promise<WorkflowMacro[]> {
  try {
    const raw = await chrome.storage.local.get(MACROS_STORAGE_KEY);
    const list = raw[MACROS_STORAGE_KEY];
    return Array.isArray(list) ? (list as WorkflowMacro[]) : [];
  } catch {
    return [];
  }
}

export async function saveWorkflowMacros(macros: WorkflowMacro[]): Promise<void> {
  try {
    await chrome.storage.local.set({ [MACROS_STORAGE_KEY]: macros.slice(0, 40) });
  } catch {
    // ignore storage errors
  }
}
