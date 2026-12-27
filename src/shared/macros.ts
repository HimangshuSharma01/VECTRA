// "Record Once, Replay at 0 Tokens" workflow macros.
// Records verified Drive action sequences (NEVER storing secrets, passwords, OTPs, or vaulted text)
// so repeatable tasks run deterministically in milliseconds at 0 LLM tokens, and self-heal via LLM if a step fails.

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
  createdAt: number;
  lastRunAt?: number;
  runCount: number;
  estimatedTokensSaved: number;
  steps: MacroStep[];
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

export function sanitizeActionForMacro(
  action: AgentAction,
  opts: { hadVaultSecret?: boolean; isSensitiveTarget?: boolean } = {}
): AgentAction | null {
  if (NON_REPLAYABLE_TYPES.has(action.type)) return null;
  if (opts.hadVaultSecret || opts.isSensitiveTarget) return null;
  if (action.type === 'type') {
    if (/\{\{VECTRA_(OTP|PHONE|EMAIL)_\d+\}\}/.test(action.text)) return null;
    if (/\b(otp|password|pin|cvv)\b/i.test(action.reason ?? '')) return null;
  }
  return structuredClone(action);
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
  steps: MacroStep[];
}): WorkflowMacro | null {
  const cleanSteps = opts.steps.filter((s) => sanitizeActionForMacro(s.action) !== null);
  if (cleanSteps.length === 0) return null;
  const host = extractHostFromUrl(opts.startUrl) || '*';
  return {
    id: `macro-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: opts.name.trim().slice(0, 64) || `${host} workflow`,
    hostPattern: host,
    createdAt: Date.now(),
    runCount: 0,
    estimatedTokensSaved: 0,
    steps: cleanSteps.slice(0, 40),
  };
}

export function estimateMacroTokensSaved(stepCount: number): number {
  // Conservative estimate: each skipped LLM turn saves ~1,800 prompt+image+completion tokens
  return Math.max(0, stepCount) * 1800;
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
