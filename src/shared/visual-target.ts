// General, site-agnostic semantic & spatial visual target matcher.
// Lets Guide-mode highlight/arrow locate arbitrary on-screen labels, metrics, percentages,
// prices, dates, storage bars, progress bars, and split-node text across ANY website —
// even when the model paraphrases the label instead of copying the exact literal text.

export interface SpatialHint {
  vertical?: 'top' | 'bottom';
  horizontal?: 'left' | 'right';
}

export interface VisualCandidate {
  text: string;
  ariaLabel?: string;
  title?: string;
  href?: string;
  role?: string;
  tag?: string;
  rect?: { x: number; y: number; w: number; h: number };
  viewport?: { width: number; height: number };
  isLeaf?: boolean;
}

const GENERIC_FILLER_WORDS = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'with', 'and', 'or',
  'is', 'are', 'was', 'be', 'it', 'its', 'this', 'that', 'your', 'my', 'our', 'here',
  'show', 'shown', 'point', 'out', 'locate', 'find', 'highlight', 'mark', 'circle', 'arrow',
  'where', 'please', 'can', 'you', 'me', 'clearly', 'visible', 'properly', 'screen', 'page',
  'window', 'section', 'area', 'part', 'region', 'box', 'item', 'element', 'thing', 'label',
  'text', 'written', 'corner', 'side', 'edge', 'near', 'next', 'top', 'bottom', 'left', 'right',
  'middle', 'center', 'upper', 'lower', 'very', 'just', 'so',
]);

interface ConceptRule {
  trigger: RegExp;
  matchText: RegExp;
  matchRole?: RegExp;
  matchHref?: RegExp;
  weight: number;
}

const CONCEPT_RULES: ConceptRule[] = [
  {
    trigger: /\b(percent|percentage|pct|ratio)\b|%/i,
    matchText: /\d+(?:\.\d+)?\s*%/,
    matchRole: /^(progressbar|meter)$/i,
    weight: 52,
  },
  {
    trigger: /\b(storage|disk|quota|space|capacity|memory|drive)\b/i,
    matchText: /\b\d+(?:\.\d+)?\s*(?:b|kb|mb|gb|tb|pb)\b|\b(?:storage|quota|used|free|available)\b/i,
    matchRole: /^(progressbar|meter)$/i,
    matchHref: /(storage|quota|one\.google\.com|drive)/i,
    weight: 48,
  },
  {
    trigger: /\b(usage|used|utilization|consumption)\b/i,
    matchText: /\b(?:used|usage|remaining|left|of\s+\d+)\b|\d+(?:\.\d+)?\s*%/i,
    matchRole: /^(progressbar|meter)$/i,
    weight: 38,
  },
  {
    trigger: /\b(progress|meter|loading|bar|gauge)\b/i,
    matchText: /\d+(?:\.\d+)?\s*%/,
    matchRole: /^(progressbar|meter)$/i,
    weight: 44,
  },
  {
    trigger: /\b(price|cost|amount|total|fee|bill|charge|salary|budget|balance)\b/i,
    matchText: /[$₹€£¥]\s*\d|\b\d+(?:[.,]\d{2})?\s*(?:usd|inr|eur|gbp)\b|\b(?:total|subtotal|price|amount)\b/i,
    weight: 46,
  },
  {
    trigger: /\b(date|time|timestamp|updated|activity|when|ago|schedule|deadline)\b/i,
    matchText: /\b\d{1,2}:\d{2}\b|\b(?:ago|today|yesterday|am|pm|activity|updated)\b|\b\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b/i,
    weight: 38,
  },
  {
    trigger: /\b(email|mail|address|recipient|sender)\b/i,
    matchText: /[\w.+-]+@[\w-]+\.[\w.-]+/,
    weight: 40,
  },
  {
    trigger: /\b(version|build|release)\b/i,
    matchText: /\bv?\d+\.\d+(?:\.\d+)?\b/i,
    weight: 34,
  },
  {
    trigger: /\b(rating|stars?|score|review)\b/i,
    matchText: /\b\d(?:\.\d)?\s*(?:\/\s*(?:5|10|100)|stars?|pts?)\b/i,
    weight: 38,
  },
];

export function extractSpatialHint(text: string): SpatialHint {
  const hint: SpatialHint = {};
  if (/\b(top|upper|header|toolbar)\b/i.test(text)) hint.vertical = 'top';
  else if (/\b(bottom|lower|footer)\b/i.test(text)) hint.vertical = 'bottom';

  if (/\b(left|sidebar)\b/i.test(text)) hint.horizontal = 'left';
  else if (/\b(right)\b/i.test(text)) hint.horizontal = 'right';
  return hint;
}

export function extractMeaningfulTokens(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/['"`]/g, '')
    .split(/[^a-z0-9%$₹€£]+/)
    .filter((t) => t.length >= 2 && !GENERIC_FILLER_WORDS.has(t));
}

export function normalizeTextForMatch(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function scoreVisualTextCandidate(
  query: string,
  candidate: VisualCandidate,
  contextText = ''
): number {
  const cleanQ = normalizeTextForMatch(query);
  const fullIntent = `${query} ${contextText}`.trim();
  const hayRaw = [candidate.text, candidate.ariaLabel, candidate.title]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const hay = hayRaw.toLowerCase();
  if (!hay && !candidate.role) return 0;

  let score = 0;
  let hasContentSignal = false;

  // 1. Exact phrase match on compact element (strongest signal!)
  if (cleanQ && cleanQ.length >= 2 && !GENERIC_FILLER_WORDS.has(cleanQ)) {
    if (hay === cleanQ) {
      score += 180;
      hasContentSignal = true;
    } else if (hay.includes(cleanQ)) {
      score += 120;
      hasContentSignal = true;
      // Prefer tighter wrappers whose text is close in length to the query
      score += Math.max(0, 28 - Math.floor((hay.length - cleanQ.length) / 6));
    }
  }

  // 2. Meaningful token overlap across query + context
  const queryTokens = extractMeaningfulTokens(query);
  const ctxTokens = contextText ? extractMeaningfulTokens(contextText) : [];
  const allTokens = Array.from(new Set([...queryTokens, ...ctxTokens]));
  let tokenHits = 0;
  for (const tok of allTokens) {
    if (hay.includes(tok) || (candidate.href ?? '').toLowerCase().includes(tok)) {
      tokenHits++;
      score += queryTokens.includes(tok) ? 30 : 18;
      hasContentSignal = true;
    }
  }
  if (queryTokens.length >= 2 && tokenHits === queryTokens.length) {
    score += 36;
  }

  // 3. Domain-free concept & value-pattern rules (percentages, storage, prices, dates, meters...)
  let conceptHits = 0;
  for (const rule of CONCEPT_RULES) {
    if (!rule.trigger.test(fullIntent)) continue;
    const textMatch = rule.matchText.test(hayRaw);
    const roleMatch = Boolean(rule.matchRole && candidate.role && rule.matchRole.test(candidate.role));
    const hrefMatch = Boolean(rule.matchHref && candidate.href && rule.matchHref.test(candidate.href));
    if (textMatch || roleMatch || hrefMatch) {
      conceptHits++;
      hasContentSignal = true;
      score += rule.weight;
      if (textMatch && (roleMatch || hrefMatch)) score += 16;
    }
  }

  // Require at least one real lexical or concept match (spatial position alone must NEVER match!)
  if (!hasContentSignal) return 0;

  // 4. Spatial hint bonus ("bottom left", "top right", etc.) acts as a clean tiebreaker
  const spatial = extractSpatialHint(fullIntent);
  if (candidate.rect && candidate.viewport && (spatial.vertical || spatial.horizontal)) {
    const cx = candidate.rect.x + candidate.rect.w / 2;
    const cy = candidate.rect.y + candidate.rect.h / 2;
    const vw = Math.max(1, candidate.viewport.width);
    const vh = Math.max(1, candidate.viewport.height);
    if (spatial.vertical === 'top') score += cy < vh * 0.42 ? 26 : -14;
    if (spatial.vertical === 'bottom') score += cy > vh * 0.58 ? 26 : -14;
    if (spatial.horizontal === 'left') score += cx < vw * 0.42 ? 22 : -12;
    if (spatial.horizontal === 'right') score += cx > vw * 0.58 ? 22 : -12;
  }

  // 5. Prefer tight leaf nodes and compact boxes over huge container divs
  if (candidate.isLeaf) score += 14;
  if (candidate.rect) {
    if (candidate.rect.w > 440 || candidate.rect.h > 130) score -= 45;
    else if (candidate.rect.w <= 280 && candidate.rect.h <= 64) score += 10;
  }
  if (hayRaw.length > 90) score -= 22;
  if (conceptHits >= 2) score += 20;

  return score;
}

export function isMetricOrStatusText(text: string): boolean {
  if (!text) return false;
  return (
    /\d+(?:\.\d+)?\s*%/.test(text) ||
    /\b\d+(?:\.\d+)?\s*(?:kb|mb|gb|tb|pb)\b/i.test(text) ||
    /[$₹€£¥]\s*\d/.test(text) ||
    /\b(?:last account activity|updated|quota|storage)\b/i.test(text)
  );
}

/**
 * Extracts high-specificity literal targets quoted inside a Guide callout's "detail" text
 * (e.g. quoted comment/article text, @handles, prices, percentages) so arrow/highlight always
 * locks onto the exact item the popup describes instead of falling back to a generic section
 * header like "Comments" when action.label is paraphrased (e.g. "Funny comment").
 */
export function extractDetailTargetHints(detail?: string | null): string[] {
  if (!detail) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const clean = raw.trim().replace(/\s+/g, ' ');
    if (clean.length < 4) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  // 1. Quoted snippets (single, double, or curly quotes — works for English, Hindi/Devanagari, etc.)
  const quoteRe = /['‘“"]([^'’”"]{4,120})['’”"]/g;
  let m: RegExpExecArray | null;
  while ((m = quoteRe.exec(detail)) !== null) {
    const q = (m[1] ?? '').trim();
    if (!q) continue;
    push(q);
    if (q.length > 34) {
      push(q.slice(0, 32).replace(/\s+\S*$/, ''));
    }
  }

  // 2. Social @handles (uniquely pinpoints the exact comment/post/author row)
  const handleRe = /@[a-zA-Z0-9._-]{3,40}/g;
  while ((m = handleRe.exec(detail)) !== null) {
    push(m[0]);
  }

  // 3. Explicit prices or percentages
  const metricRe = /(?:[$₹€£¥]\s*\d[\d,]*(?:\.\d+)?|\b\d+(?:\.\d+)?\s*%)/g;
  while ((m = metricRe.exec(detail)) !== null) {
    push(m[0]);
  }

  return out.slice(0, 8);
}
