// Self-healing selector memory.
// Caches anonymized control fingerprints per domain ({ tag, role, labelHash, ariaLabel })
// strictly excluding sensitive/input values, passwords, OTPs, emails, and phone numbers —
// so VECTRA recovers quickly when a site tweaks CSS classes or numeric IDs.

import type { DomElementInfo } from './types';
import { fastHash } from './verifier';

export interface SelectorFingerprint {
  host: string;
  intentKey: string;
  tag: string;
  role?: string;
  ariaLabel?: string;
  name?: string;
  textHash: string;
  successCount: number;
  lastUsedAt: number;
}

export const SELECTOR_MEMORY_KEY = 'vectra_selector_memory_v1';
const MAX_FINGERPRINTS = 120;

export function normalizeIntentKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '')
    .replace(/\d{4,}/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

export function buildSelectorFingerprint(
  url: string,
  intent: string,
  el: DomElementInfo
): SelectorFingerprint | null {
  if (el.sensitive) return null;
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const intentKey = normalizeIntentKey(intent);
  if (!host || !intentKey) return null;
  return {
    host,
    intentKey,
    tag: el.tag,
    role: el.role,
    ariaLabel: el.ariaLabel ? el.ariaLabel.slice(0, 60) : undefined,
    name: el.name ? el.name.slice(0, 40) : undefined,
    textHash: fastHash((el.text || '').toLowerCase().trim()),
    successCount: 1,
    lastUsedAt: Date.now(),
  };
}

export function upsertFingerprint(
  memory: SelectorFingerprint[],
  next: SelectorFingerprint
): SelectorFingerprint[] {
  const existingIdx = memory.findIndex(
    (m) =>
      m.host === next.host &&
      m.intentKey === next.intentKey &&
      m.tag === next.tag &&
      (m.role ?? '') === (next.role ?? '')
  );
  const updated = [...memory];
  if (existingIdx >= 0) {
    const prev = updated[existingIdx]!;
    updated[existingIdx] = {
      ...prev,
      ariaLabel: next.ariaLabel ?? prev.ariaLabel,
      name: next.name ?? prev.name,
      textHash: next.textHash,
      successCount: prev.successCount + 1,
      lastUsedAt: Date.now(),
    };
  } else {
    updated.push(next);
  }
  updated.sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  return updated.slice(0, MAX_FINGERPRINTS);
}

export function matchFromSelectorMemory(
  memory: SelectorFingerprint[],
  url: string,
  intent: string,
  elements: DomElementInfo[]
): DomElementInfo | null {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const intentKey = normalizeIntentKey(intent);
  if (!host || !intentKey) return null;

  const remembered = memory.filter((m) => m.host === host && m.intentKey === intentKey);
  if (remembered.length === 0) return null;

  let bestEl: DomElementInfo | null = null;
  let bestScore = 0;

  for (const el of elements) {
    if (el.sensitive || el.disabled) continue;
    const textHash = fastHash((el.text || '').toLowerCase().trim());
    for (const fp of remembered) {
      let score = 0;
      if (el.tag === fp.tag) score += 20;
      if (fp.role && el.role === fp.role) score += 25;
      if (fp.ariaLabel && el.ariaLabel && el.ariaLabel.toLowerCase() === fp.ariaLabel.toLowerCase()) {
        score += 60;
      }
      if (fp.name && el.name && el.name === fp.name) score += 45;
      if (textHash === fp.textHash && el.text.trim().length > 0) score += 40;
      score += Math.min(15, fp.successCount * 2);
      if (score >= 70 && score > bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }
  }
  return bestEl;
}

export async function loadSelectorMemory(): Promise<SelectorFingerprint[]> {
  try {
    const raw = await chrome.storage.local.get(SELECTOR_MEMORY_KEY);
    return Array.isArray(raw[SELECTOR_MEMORY_KEY]) ? (raw[SELECTOR_MEMORY_KEY] as SelectorFingerprint[]) : [];
  } catch {
    return [];
  }
}

export async function saveSelectorMemory(memory: SelectorFingerprint[]): Promise<void> {
  try {
    await chrome.storage.local.set({ [SELECTOR_MEMORY_KEY]: memory.slice(0, MAX_FINGERPRINTS) });
  } catch {
    // ignore storage errors
  }
}
