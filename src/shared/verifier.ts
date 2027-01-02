// Universal before/after state-diff verifier.
// Compares compact, PII-free signatures of DOM state before and after each mutating action
// so VECTRA detects silent no-ops across ANY site instead of blindly trusting synthetic dispatches.

import type { ActionExecResult, AgentAction, DomSnapshot } from './types';

export interface PageStateSignature {
  url: string;
  titleHash: string;
  scrollX: number;
  scrollY: number;
  elementCount: number;
  textHash: string;
  valuesHash: string;
}

export interface VerificationResult {
  verified: boolean;
  confidence: 'high' | 'medium' | 'low';
  signal: string;
}

export function fastHash(input: string): string {
  // FNV-1a 32-bit hash (fast, synchronous, zero raw text retained)
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function computeStateSignature(snapshot: DomSnapshot): PageStateSignature {
  const nonSensitiveValues = snapshot.elements
    .filter((e) => !e.sensitive && e.value !== undefined)
    .map((e) => `${e.id}:${e.value}`)
    .join('|');
  return {
    url: snapshot.url,
    titleHash: fastHash(snapshot.title),
    scrollX: snapshot.viewport.scrollX,
    scrollY: snapshot.viewport.scrollY,
    elementCount: snapshot.elements.length,
    textHash: fastHash(snapshot.pageTextExcerpt),
    valuesHash: fastHash(nonSensitiveValues),
  };
}

export function diffStateSignatures(
  before: PageStateSignature,
  after: PageStateSignature
): string[] {
  const diffs: string[] = [];
  if (before.url !== after.url) diffs.push('url_changed');
  if (before.titleHash !== after.titleHash) diffs.push('title_changed');
  if (Math.abs(before.scrollY - after.scrollY) >= 8 || Math.abs(before.scrollX - after.scrollX) >= 8) {
    diffs.push('scroll_moved');
  }
  if (before.valuesHash !== after.valuesHash) diffs.push('value_changed');
  if (before.elementCount !== after.elementCount) diffs.push('dom_count_changed');
  if (before.textHash !== after.textHash) diffs.push('text_changed');
  return diffs;
}

export function verifyActionEffect(
  action: AgentAction,
  before: PageStateSignature | null,
  after: PageStateSignature | null,
  execResult: ActionExecResult
): VerificationResult {
  if (!execResult.ok) {
    return { verified: false, confidence: 'high', signal: 'exec_failed' };
  }
  if (!before || !after) {
    return { verified: true, confidence: 'low', signal: 'no_snapshot' };
  }
  const diffs = diffStateSignatures(before, after);
  if (diffs.length > 0) {
    return { verified: true, confidence: 'high', signal: diffs.join(',') };
  }
  // Scroll explicitly reports pixel delta or PDF page step even when outer window.scrollY stays 0
  if (action.type === 'scroll' && /\(\d+px\)/.test(execResult.message)) {
    return { verified: true, confidence: 'high', signal: 'inner_scroll_delta' };
  }
  if (action.type === 'scroll' && /(?:to|on)\s+page\s+\d+\s+of\s+\d+/i.test(execResult.message)) {
    return { verified: true, confidence: 'high', signal: 'pdf_page_changed' };
  }
  // Navigation actions must change URL or title
  if (action.type === 'navigate' || action.type === 'go_back' || action.type === 'go_forward') {
    return { verified: false, confidence: 'medium', signal: 'no_nav_change' };
  }
  // Mutating clicks/types/presses that caused zero observable state change get flagged for review
  if (action.type === 'click' || action.type === 'type' || action.type === 'select' || action.type === 'press') {
    return { verified: false, confidence: 'medium', signal: 'no_dom_delta' };
  }
  return { verified: true, confidence: 'medium', signal: 'unchanged_allowed' };
}
