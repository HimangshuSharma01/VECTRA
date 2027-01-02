import { isSensitiveFieldHint } from '../../shared/safety';
import {
  isMetricOrStatusText,
  normalizeTextForMatch,
  scoreVisualTextCandidate,
} from '../../shared/visual-target';
import type { ElementRect } from '../../shared/types';

function readSafeFieldValue(el: Element): string {
  if (!(el instanceof HTMLInputElement) && !(el instanceof HTMLTextAreaElement)) return '';
  if (el instanceof HTMLInputElement && (el.type === 'password' || el.type === 'hidden')) return '';
  if (
    isSensitiveFieldHint({
      type: el instanceof HTMLInputElement ? el.type : 'textarea',
      name: el.name,
      id: el.id,
      autocomplete: el.autocomplete,
      ariaLabel: el.getAttribute('aria-label') ?? undefined,
      placeholder: el.placeholder,
    })
  ) {
    return '';
  }
  return (el.value || '').replace(/\s+/g, ' ').trim();
}

export function findVisibleTextRects(query: string, maxMatches: number): ElementRect[] {
  const lowerQ = query.toLowerCase();
  const useWordBoundary = query.length <= 5 && /^[a-z0-9]+$/i.test(query);
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordRe = useWordBoundary ? new RegExp(`\\b${escaped}\\b`, 'i') : null;
  const results: ElementRect[] = [];

  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const tag = parent.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG' || tag === 'TEXTAREA') {
        return NodeFilter.FILTER_REJECT;
      }
      if (parent.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) {
        return NodeFilter.FILTER_REJECT;
      }
      const style = window.getComputedStyle(parent);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
        return NodeFilter.FILTER_REJECT;
      }
      const val = node.nodeValue ?? '';
      if (!val.toLowerCase().includes(lowerQ)) return NodeFilter.FILTER_REJECT;
      if (wordRe && !wordRe.test(val)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let node: Node | null;
  while ((node = walker.nextNode()) && results.length < maxMatches) {
    const val = node.nodeValue ?? '';
    const lowerVal = val.toLowerCase();
    let searchFrom = 0;
    while (searchFrom < val.length && results.length < maxMatches) {
      const idx = lowerVal.indexOf(lowerQ, searchFrom);
      if (idx === -1) break;
      searchFrom = idx + Math.max(1, query.length);
      if (wordRe) {
        const before = idx > 0 ? val[idx - 1]! : ' ';
        const after = idx + query.length < val.length ? val[idx + query.length]! : ' ';
        if (/[a-z0-9]/i.test(before) || /[a-z0-9]/i.test(after)) continue;
      }
      try {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + query.length);
        const rects = range.getClientRects();
        for (const r of rects) {
          if (r.width >= 4 && r.height >= 4 && r.right > 0 && r.left < window.innerWidth) {
            results.push({ x: r.left, y: r.top, w: r.width, h: r.height });
            break;
          }
        }
      } catch {
        // ignore invalid range
      }
    }
  }
  // Also match visible non-sensitive <input> / <textarea> values (e.g. Google Docs "Untitled document",
  // Jira/GitHub/Notion titles, Gmail Subject, search boxes) — TreeWalker cannot see input .value!
  if (results.length < maxMatches && lowerQ.length >= 2) {
    const fields = document.querySelectorAll('input:not([type="hidden"]):not([type="password"]), textarea');
    for (const el of fields) {
      if (results.length >= maxMatches) break;
      if (el.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) continue;
      const val = readSafeFieldValue(el);
      if (!val) continue;
      const lv = val.toLowerCase();
      if (!lv.includes(lowerQ)) continue;
      if (wordRe && !wordRe.test(val)) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 8 && r.height >= 8 && r.right > 0 && r.left < window.innerWidth) {
        results.push({ x: r.left, y: r.top, w: r.width, h: r.height });
      }
    }
  }
  // Split-node fallback: match phrases spanning inline tags (e.g. <span>0%</span> of <span>15 GB</span> used)
  if (results.length === 0 && lowerQ.length >= 3) {
    const els = document.querySelectorAll('a, button, span, div, p, h1, h2, h3, h4, h5, h6, label, td, th, li, time');
    let bestEl: Element | null = null;
    let bestLen = Infinity;
    for (const el of els) {
      if (el.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.width > 460 || r.height > 120) continue;
      if (r.right <= 0 || r.left >= window.innerWidth || r.bottom <= 0 || r.top >= window.innerHeight) continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) continue;
      const norm = normalizeTextForMatch(el.textContent ?? '');
      if (!norm || !norm.includes(lowerQ)) continue;
      if (norm.length < bestLen) {
        bestLen = norm.length;
        bestEl = el;
      }
    }
    if (bestEl) {
      const r = bestEl.getBoundingClientRect();
      results.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    }
  }
  return results;
}

export function findSemanticVisualTarget(
  query: string,
  contextText: string
): { el: Element; rect: ElementRect; label: string } | null {
  const selector =
    'a, button, input:not([type="hidden"]):not([type="password"]), textarea, span, div, p, h1, h2, h3, h4, h5, h6, label, td, th, li, time, progress, meter, [role="progressbar"], [role="meter"], [role="status"], [aria-label], [data-tooltip]';
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  let best: { el: Element; rect: ElementRect; label: string; score: number } | null = null;

  for (const el of document.querySelectorAll(selector)) {
    if (el.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.width > 460 || r.height > 140) continue;
    if (r.right <= 0 || r.left >= viewport.width) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) continue;

    const fieldVal = readSafeFieldValue(el);
    const text = (fieldVal || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    const ariaLabel = el.getAttribute('aria-label') ?? undefined;
    const title =
      el.getAttribute('title') ?? el.getAttribute('data-tooltip') ?? el.getAttribute('data-title') ?? undefined;
    const href = el instanceof HTMLAnchorElement ? el.href : undefined;
    const role = el.getAttribute('role') ?? (el.tagName === 'PROGRESS' || el.tagName === 'METER' ? el.tagName.toLowerCase() : undefined);
    if (!text && !ariaLabel && !title && role !== 'progressbar' && role !== 'meter') continue;

    const isLeaf =
      el.children.length === 0 ||
      el.tagName === 'A' ||
      el.tagName === 'BUTTON' ||
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      role === 'progressbar' ||
      role === 'meter';
    const score = scoreVisualTextCandidate(
      query,
      {
        text,
        ariaLabel,
        title,
        href,
        role,
        tag: el.tagName.toLowerCase(),
        rect: { x: r.left, y: r.top, w: r.width, h: r.height },
        viewport,
        isLeaf,
      },
      contextText
    );
    if (score >= 48 && (!best || score > best.score)) {
      best = {
        el,
        rect: { x: r.left, y: r.top, w: r.width, h: r.height },
        label: (text || ariaLabel || title || role || 'element').slice(0, 60),
        score,
      };
    }
  }
  return best ? { el: best.el, rect: best.rect, label: best.label } : null;
}

export function getVisibleMetricHints(): string[] {
  const hints: string[] = [];
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('a, button, span, div, [role="progressbar"], [role="meter"]')) {
    if (hints.length >= 6) break;
    if (el.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 10 || r.width > 340 || r.height > 72) continue;
    if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
    const t = (el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 50 || seen.has(t) || !isMetricOrStatusText(t)) continue;
    seen.add(t);
    hints.push(`"${t}"`);
  }
  return hints;
}
