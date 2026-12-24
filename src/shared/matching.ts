function normalizeLabelText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Scores how well a DOM element's label/text matches a requested target label.
 * Returns 0 for no meaningful match, up to 120 for an exact normalized match.
 */
export function scoreLabelMatch(targetLabel: string, candidateText: string): number {
  const q = normalizeLabelText(targetLabel);
  const c = normalizeLabelText(candidateText);
  if (!q || !c) return 0;

  if (c === q) return 120;
  // Avoid matching tiny queries ("a", "go") inside huge unrelated sentences
  if (q.length <= 2) {
    return new RegExp(`\\b${escapeRegExp(q)}\\b`).test(c) ? 70 : 0;
  }
  if (c.startsWith(q)) return Math.max(82, 98 - Math.min(16, (c.length - q.length) / 3));
  if (new RegExp(`\\b${escapeRegExp(q)}\\b`).test(c)) {
    return Math.max(66, 84 - Math.min(18, (c.length - q.length) / 4));
  }
  if (c.includes(q)) return 58;
  // Reverse containment handles slightly verbose labels like "Play button" vs "Play"
  if (c.length >= 4 && q.includes(c)) return 46;

  const qTokens = q.split(' ').filter((t) => t.length >= 2);
  if (qTokens.length === 0) return 0;
  const cTokenSet = new Set(c.split(' '));
  let matched = 0;
  for (const tok of qTokens) {
    if (cTokenSet.has(tok) || c.includes(tok)) matched++;
  }
  if (matched === 0) return 0;
  if (matched === qTokens.length) return 52;
  const ratio = matched / qTokens.length;
  return ratio >= 0.5 ? Math.round(ratio * 42) : 0;
}

/**
 * Returns the shortest Euclidean distance from point (px, py) to a rectangle (0 if inside).
 */
export function distanceToRect(
  px: number,
  py: number,
  rect: { left: number; top: number; right: number; bottom: number }
): number {
  const dx = px < rect.left ? rect.left - px : px > rect.right ? px - rect.right : 0;
  const dy = py < rect.top ? rect.top - py : py > rect.bottom ? py - rect.bottom : 0;
  return Math.hypot(dx, dy);
}

/**
 * Decides whether a click should snap to the resolved element's center
 * or keep the caller's exact coordinates (to avoid clicking the center of giant wrappers/canvases).
 */
export function shouldSnapToElementCenter(opts: {
  matchedBy: 'id' | 'label' | 'coord' | 'none';
  rect?: { w: number; h: number } | null;
}): boolean {
  if (!opts.rect) return false;
  if (opts.matchedBy === 'id' || opts.matchedBy === 'label') return true;
  return opts.matchedBy === 'coord' && opts.rect.w <= 360 && opts.rect.h <= 120;
}
