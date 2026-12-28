// Helpers for per-tab Shield / Restrict mode so users can work freely in Tab B
// while VECTRA keeps executing on Tab A without reading, screenshotting, or touching Tab B.

const RESTRICT_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:(?:restrict|protect|shield|lock|block|ignore|exclude|isolate)\s+(?:this|the\s+current|my\s+current)\s+tab|(?:don'?t|do\s+not|stop)\s+(?:touch(?:ing)?|interact(?:ing)?\s+with|us(?:e|ing)|read(?:ing)?|control(?:ling)?)\s+(?:this|the\s+current)\s+tab|leave\s+this\s+tab\s+alone)(?:\s+(?:please|now|for\s+me))?[.!?]*$/i;

const UNRESTRICT_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:unrestrict|unprotect|unshield|unlock|allow|enable|resume\s+sharing)\s+(?:this|the\s+current|my\s+current)\s+tab(?:\s+(?:please|now|for\s+me))?[.!?]*$|^you\s+can\s+(?:use|touch|interact\s+with)\s+this\s+tab(?:\s+now)?[.!?]*$/i;

export function parseTabShieldCommand(text: string): 'restrict' | 'unrestrict' | null {
  const clean = text.trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
  if (!clean) return null;
  if (UNRESTRICT_RE.test(clean)) return 'unrestrict';
  if (RESTRICT_RE.test(clean)) return 'restrict';
  return null;
}

export function isTabRestricted(tabId: number | null | undefined, restrictedIds?: number[]): boolean {
  if (typeof tabId !== 'number' || !restrictedIds?.length) return false;
  return restrictedIds.includes(tabId);
}

export function toggleTabRestrictedId(
  tabId: number,
  restrictedIds: number[] = []
): { next: number[]; restricted: boolean } {
  const has = restrictedIds.includes(tabId);
  if (has) {
    return { next: restrictedIds.filter((id) => id !== tabId), restricted: false };
  }
  return { next: [...restrictedIds, tabId], restricted: true };
}
