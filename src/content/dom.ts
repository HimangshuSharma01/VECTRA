import { formatCodingProblemContext, isCodingProblemUrl } from '../shared/coding';
import { distanceToRect, scoreLabelMatch } from '../shared/matching';
import { isSensitiveFieldHint, redactSecrets } from '../shared/safety';
import { isMetricOrStatusText } from '../shared/visual-target';
import type { DomElementInfo, DomSnapshot, ElementRect } from '../shared/types';
import { detectPdfPageIndicator, findPrimaryScrollContainer } from './adapters/scroll-helper';

const MASK_ROOT_ID = 'vectra-mask-root';
const IGNORED_HOST_IDS = new Set([
  'vectra-overlay-root',
  'vectra-annotations-root',
  'vectra-mask-root',
]);

const INTERACTIVE_SELECTOR = [
  'a[href]',
  'button',
  'input',
  'textarea',
  'select',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="searchbox"]',
  '[role="textbox"]',
  '[role="listitem"]',
  '[role="row"]',
  '[role="gridcell"]',
  '[role="progressbar"]',
  '[role="meter"]',
  'progress',
  'meter',
  '.vM',
  '.afW',
  '.afV [role="button"]',
  '.afV button',
  '[data-hovercard-id] [role="button"]',
  '[data-hovercard-id] button',
  '[data-tooltip*="remove" i]',
  '[data-tooltip*="delete" i]',
  '[role="button"][aria-label*="remove" i]',
  '[role="button"][aria-label*="delete" i]',
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '.ace_editor',
  '.monaco-editor',
  '.cm-editor',
  '.CodeMirror',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

let indexedElements = new Map<number, Element>();
let lastMarks: Array<{ id: number; rect: ElementRect }> = [];
let maskHost: HTMLDivElement | null = null;

export function getIndexedElement(id: number): Element | undefined {
  const el = indexedElements.get(id);
  if (el && el.isConnected) return el;
  return undefined;
}

const CLICKABLE_ANCESTOR_SELECTOR = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'textarea',
  'select',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="searchbox"]',
  '[role="textbox"]',
  '[contenteditable="true"]',
  '[contenteditable=""]',
].join(',');

function getAssociatedLabelText(el: Element): string {
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.replace(/\s+/g, ' ').trim() || '')
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' ').slice(0, 120);
  }
  const id = (el as HTMLElement).id;
  if (id) {
    try {
      const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      const txt = lbl?.textContent?.replace(/\s+/g, ' ').trim();
      if (txt) return txt.slice(0, 120);
    } catch {
      // ignore invalid CSS escape
    }
  }
  const parentLbl = el.closest('label');
  const pTxt = parentLbl?.textContent?.replace(/\s+/g, ' ').trim();
  return pTxt ? pTxt.slice(0, 120) : '';
}

function isNonSensitiveTextValueField(el: Element): el is HTMLInputElement | HTMLTextAreaElement {
  if (!(el instanceof HTMLInputElement) && !(el instanceof HTMLTextAreaElement)) return false;
  if (el instanceof HTMLInputElement) {
    if (el.type === 'password' || el.type === 'hidden') return false;
  }
  return !isSensitiveFieldHint({
    type: el instanceof HTMLInputElement ? el.type : 'textarea',
    name: el.name,
    id: el.id,
    autocomplete: el.autocomplete,
    ariaLabel: el.getAttribute('aria-label') ?? undefined,
    placeholder: el.placeholder,
  });
}

function getElementMatchStrings(el: Element): string[] {
  const candidates: string[] = [];
  const aria = el.getAttribute('aria-label');
  const title = el.getAttribute('title');
  const tooltip = el.getAttribute('data-tooltip') || el.getAttribute('data-title');
  const placeholder =
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
      ? el.placeholder
      : el.getAttribute('aria-placeholder') || el.getAttribute('data-placeholder');
  const readable = getReadableText(el);
  if (aria) candidates.push(aria);
  if (title) candidates.push(title);
  if (tooltip) candidates.push(tooltip);
  if (placeholder) candidates.push(placeholder);
  if (readable) candidates.push(readable);
  if (
    el instanceof HTMLInputElement &&
    (el.type === 'button' || el.type === 'submit' || el.type === 'reset') &&
    el.value
  ) {
    candidates.push(el.value);
  }
  // Include live .value of non-sensitive text/search/title inputs & textareas
  // (e.g. Google Docs "Untitled document", Jira/GitHub/Notion/Figma titles, Gmail Subject!)
  if (isNonSensitiveTextValueField(el)) {
    const val = (el.value || '').trim();
    if (val && val.length <= 160) {
      candidates.push(val);
    }
    const assoc = getAssociatedLabelText(el);
    if (assoc) candidates.push(assoc);
  }
  return candidates;
}

export function getElementLabelScore(el: Element, targetLabel: string): number {
  return getBestLabelScore(el, targetLabel);
}

function getBestLabelScore(el: Element, targetLabel: string): number {
  const strings = getElementMatchStrings(el);
  let best = 0;
  for (const s of strings) {
    const score = scoreLabelMatch(targetLabel, s);
    if (score > best) best = score;
  }
  return best;
}

function isDisabledElement(el: Element): boolean {
  return Boolean((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true');
}

function isCompactClickableRect(r: DOMRect): boolean {
  return r.width >= 4 && r.height >= 4 && r.width <= window.innerWidth * 0.75 && r.height <= window.innerHeight * 0.5;
}

function getElementRectInViewport(el: Element): ElementRect {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

function collectVisibleInteractiveElements(): Element[] {
  if (indexedElements.size > 0) {
    const connected: Element[] = [];
    for (const el of indexedElements.values()) {
      if (el.isConnected) connected.push(el);
    }
    if (connected.length > 0) return connected;
  }
  const roots: Array<{ root: Document | ShadowRoot; offsetX: number; offsetY: number; inIframe: boolean }> = [];
  collectRoots(document, roots);
  const found: Element[] = [];
  const seen = new Set<Element>();
  for (const { root } of roots) {
    try {
      for (const el of root.querySelectorAll(INTERACTIVE_SELECTOR)) {
        if (seen.has(el) || isElementInsideVECTRA(el)) continue;
        seen.add(el);
        found.push(el);
      }
    } catch {
      // ignore selector error
    }
  }
  return found;
}

const RECIPIENT_CHIP_SELECTOR = '.vR, .afV, [data-hovercard-id], [email]';

function getChipRemoveLabel(el: Element): string | undefined {
  const chip = el.closest(RECIPIENT_CHIP_SELECTOR);
  if (!chip) return undefined;
  const rawAria = (el.getAttribute('aria-label') || el.getAttribute('data-tooltip') || el.getAttribute('title') || '').trim();
  const isRemoveControl =
    el.matches('.vM, .afW') ||
    /\b(remove|delete|clear)\b/i.test(rawAria) ||
    (Boolean(el.closest('.vR, .afV')) &&
      (el.getAttribute('role') === 'button' || el.tagName === 'BUTTON') &&
      !rawAria &&
      el.getBoundingClientRect().width <= 38);
  if (!isRemoveControl) return undefined;
  const who = (
    chip.getAttribute('data-name') ||
    chip.getAttribute('data-hovercard-id') ||
    chip.getAttribute('email') ||
    (chip as HTMLElement).innerText ||
    ''
  )
    .replace(/\s+/g, ' ')
    .replace(/[×✕x]$/i, '')
    .trim()
    .slice(0, 48);
  return who ? `Remove recipient ${who}` : rawAria || 'Remove recipient chip';
}

function isCrossOriginIframe(el: Element): el is HTMLIFrameElement {
  if (el.tagName !== 'IFRAME') return false;
  try {
    return !(el as HTMLIFrameElement).contentDocument;
  } catch {
    return true;
  }
}

function getOpenCenteredModal(): Element | null {
  const candidates = Array.from(document.querySelectorAll('[aria-modal="true"], [role="dialog"]'));
  for (let i = candidates.length - 1; i >= 0; i--) {
    const el = candidates[i]!;
    if (isElementInsideVECTRA(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 260 || r.height < 180) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) continue;
    if (el.getAttribute('aria-modal') === 'true') return el;
    // Exclude bottom-right corner popups like Gmail's "New Message" compose window
    const anchoredBottomRight =
      r.right >= window.innerWidth - 96 &&
      r.bottom >= window.innerHeight - 96 &&
      r.width < window.innerWidth * 0.72;
    if (anchoredBottomRight) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (Math.abs(cx - window.innerWidth / 2) < window.innerWidth * 0.25 && Math.abs(cy - window.innerHeight / 2) < window.innerHeight * 0.25) {
      return el;
    }
  }
  return null;
}

function getCenteredCrossOriginModalIframe(): HTMLIFrameElement | null {
  const frames = Array.from(document.querySelectorAll('iframe'));
  for (let i = frames.length - 1; i >= 0; i--) {
    const frame = frames[i]!;
    if (isElementInsideVECTRA(frame) || !isCrossOriginIframe(frame)) continue;
    const r = frame.getBoundingClientRect();
    if (r.width < 260 || r.height < 180) continue;
    const style = window.getComputedStyle(frame);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const hint = `${frame.title} ${frame.getAttribute('aria-label') ?? ''} ${frame.src}`;
    const looksModal =
      Boolean(frame.closest('[aria-modal="true"], [role="dialog"]')) ||
      /(contact|picker|dialog|modal|select)/i.test(hint);
    if (looksModal && Math.abs(cx - window.innerWidth / 2) < window.innerWidth * 0.28 && Math.abs(cy - window.innerHeight / 2) < window.innerHeight * 0.28) {
      return frame;
    }
  }
  return null;
}

function findBestElementByLabel(
  label: string,
  hintPoint?: { x: number; y: number }
): Element | null {
  const indexed = collectVisibleInteractiveElements();
  const activeModal = getOpenCenteredModal();
  const scorePool = (candidates: Element[]): { el: Element | null; score: number } => {
    let bestEl: Element | null = null;
    let bestScore = 0;

    for (const el of candidates) {
      if (isDisabledElement(el)) continue;
      const r = el.getBoundingClientRect();
      if (!isVisibleInViewport(el, r)) continue;
      let score = getBestLabelScore(el, label);
      const chipRemove = getChipRemoveLabel(el);
      if (chipRemove) {
        const chipScore = scoreLabelMatch(label, chipRemove);
        if (chipScore > score) score = chipScore;
      }
      if (score < 35) continue;

      // Strongly prefer elements inside an active centered modal over covered background rows
      if (activeModal) {
        score += activeModal.contains(el) ? 120 : -120;
      }

      // Slight preference for dedicated semantic controls over large row wrappers
      if (el.matches('a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"]')) {
        score += 8;
      }
      if (r.width > window.innerWidth * 0.5 && r.height > 160) {
        score -= 18;
      }
      // Use (x, y) as a proximity tiebreaker when duplicate labels exist (e.g. multiple Play / Like buttons)
      if (hintPoint) {
        const dist = Math.hypot(r.left + r.width / 2 - hintPoint.x, r.top + r.height / 2 - hintPoint.y);
        score += Math.max(0, 35 - dist / 12);
      }

      if (score > bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }
    return { el: bestEl, score: bestScore };
  };

  const first = scorePool(indexed);
  if (first.el && first.score >= 70) return first.el;

  // Live DOM fallback across ALL visible inputs/buttons/links/headings in case the element
  // wasn't in the snapshot index (e.g. Google Docs title input, dynamic SPA controls, new modals).
  const liveNodes = Array.from(
    document.querySelectorAll(
      'input:not([type="hidden"]), textarea, button, a[href], select, [role="button"], [role="link"], [role="tab"], [role="textbox"], [data-tooltip], [title]'
    )
  ).filter((el) => !isElementInsideVECTRA(el));
  const second = scorePool(liveNodes);
  if (second.el && second.score > first.score) return second.el;
  return first.el;
}

function deepElementsFromPoint(x: number, y: number): Element[] {
  const stack: Element[] = [];
  const seen = new Set<Element>();

  const collectAt = (root: Document | ShadowRoot, px: number, py: number, depth: number): void => {
    if (depth > 6) return;
    let hits: Element[] = [];
    try {
      hits = root.elementsFromPoint(px, py);
    } catch {
      const single = root.elementFromPoint(px, py);
      if (single) hits = [single];
    }
    for (const el of hits) {
      if (isElementInsideVECTRA(el) || seen.has(el)) continue;
      seen.add(el);
      if (el.shadowRoot) {
        collectAt(el.shadowRoot, px, py, depth + 1);
      }
      if (el.tagName === 'IFRAME') {
        try {
          const frame = el as HTMLIFrameElement;
          const doc = frame.contentDocument;
          if (doc) {
            const fr = frame.getBoundingClientRect();
            collectAt(doc, px - fr.left, py - fr.top, depth + 1);
          }
        } catch {
          // cross-origin iframe
        }
      }
      stack.push(el);
    }
  };

  collectAt(document, x, y, 0);
  return stack;
}

function findNearestInteractive(px: number, py: number, maxDistancePx = 28): Element | null {
  const candidates = collectVisibleInteractiveElements();
  let bestEl: Element | null = null;
  let bestDist = maxDistancePx;
  let bestArea = Infinity;

  for (const el of candidates) {
    if (isDisabledElement(el)) continue;
    const r = el.getBoundingClientRect();
    if (!isVisibleInViewport(el, r) || !isCompactClickableRect(r)) continue;
    const dist = distanceToRect(px, py, r);
    if (dist > maxDistancePx) continue;
    const area = r.width * r.height;
    if (dist < bestDist - 0.5 || (Math.abs(dist - bestDist) <= 0.5 && area < bestArea)) {
      bestDist = dist;
      bestArea = area;
      bestEl = el;
    }
  }
  return bestEl;
}

export function resolveTargetElement(target: {
  id?: number;
  label?: string;
  x?: number;
  y?: number;
}): {
  element: Element | null;
  point: { x: number; y: number } | null;
  rect: ElementRect | null;
  matchedBy: 'id' | 'label' | 'coord' | 'none';
} {
  const hintPoint =
    target.x !== undefined && target.y !== undefined
      ? {
          x: Math.max(0, Math.min(window.innerWidth - 1, (target.x / 1000) * window.innerWidth)),
          y: Math.max(0, Math.min(window.innerHeight - 1, (target.y / 1000) * window.innerHeight)),
        }
      : undefined;

  if (target.id !== undefined) {
    const el = getIndexedElement(target.id);
    if (el) {
      // Guard against stale/shifted IDs when the caller also supplies a label
      const labelMatches = !target.label || getBestLabelScore(el, target.label) >= 35;
      if (labelMatches) {
        const rect = getElementRectInViewport(el);
        return {
          element: el,
          rect,
          point: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
          matchedBy: 'id',
        };
      }
    }
  }

  if (target.label && target.label.trim()) {
    const byLabel = findBestElementByLabel(target.label.trim(), hintPoint);
    if (byLabel) {
      const rect = getElementRectInViewport(byLabel);
      return {
        element: byLabel,
        rect,
        point: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
        matchedBy: 'label',
      };
    }
  }

  if (hintPoint) {
    const { x: px, y: py } = hintPoint;
    const hits = deepElementsFromPoint(px, py);

    // 1. Stop at a topmost cross-origin iframe so clicks NEVER drill through modals (e.g. Gmail "Select contacts")
    //    into covered inbox/draft rows behind it!
    const topHit = hits[0];
    if (topHit && isCrossOriginIframe(topHit)) {
      const r = topHit.getBoundingClientRect();
      return {
        element: topHit,
        point: { x: px, y: py },
        rect: { x: r.left, y: r.top, w: r.width, h: r.height },
        matchedBy: 'coord',
      };
    }

    // 2. Prefer a compact clickable element directly under (px, py) or its clickable ancestor
    for (const hit of hits) {
      if (isCrossOriginIframe(hit)) {
        const r = hit.getBoundingClientRect();
        return {
          element: hit,
          point: { x: px, y: py },
          rect: { x: r.left, y: r.top, w: r.width, h: r.height },
          matchedBy: 'coord',
        };
      }
      const clickable = hit.matches(CLICKABLE_ANCESTOR_SELECTOR)
        ? hit
        : hit.closest(CLICKABLE_ANCESTOR_SELECTOR);
      if (clickable && !isElementInsideVECTRA(clickable)) {
        const r = clickable.getBoundingClientRect();
        if (isCompactClickableRect(r)) {
          return {
            element: clickable,
            point: { x: px, y: py },
            rect: { x: r.left, y: r.top, w: r.width, h: r.height },
            matchedBy: 'coord',
          };
        }
      }
    }

    // 2. If coordinates landed in padding/whitespace right beside a button/link, snap within 28px
    const nearby = findNearestInteractive(px, py, 28);
    if (nearby) {
      const rect = getElementRectInViewport(nearby);
      return {
        element: nearby,
        point: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
        rect,
        matchedBy: 'coord',
      };
    }

    // 3. Fallback for canvases, video players, and custom widgets
    const rawEl = hits[0] ?? null;
    const r = rawEl?.getBoundingClientRect();
    return {
      element: rawEl,
      point: { x: px, y: py },
      rect: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null,
      matchedBy: 'coord',
    };
  }

  return { element: null, point: null, rect: null, matchedBy: 'none' };
}

function isElementInsideVECTRA(el: Element): boolean {
  let cur: Node | null = el;
  while (cur) {
    if (cur instanceof Element && IGNORED_HOST_IDS.has(cur.id)) return true;
    const parent: Node | null = cur.parentNode;
    if (parent instanceof ShadowRoot) {
      cur = parent.host;
    } else {
      cur = parent;
    }
  }
  return false;
}

function isVisibleInViewport(el: Element, rect: DOMRect): boolean {
  if (rect.width < 4 || rect.height < 4) return false;
  if (
    rect.bottom <= 0 ||
    rect.right <= 0 ||
    rect.top >= window.innerHeight ||
    rect.left >= window.innerWidth
  ) {
    return false;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return false;
  }
  // Gmail recipient chip "x" controls can have opacity:0 until hovered; still expose them so clicking works
  if (parseFloat(style.opacity) === 0 && !getChipRemoveLabel(el)) {
    return false;
  }
  return true;
}

function isSensitiveElement(el: Element, customSelectors: string[]): boolean {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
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
      return true;
    }
  }
  for (const sel of customSelectors ?? []) {
    try {
      if (sel && el.matches(sel)) return true;
    } catch {
      // ignore invalid user selector
    }
  }
  return false;
}

function getReadableText(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (el instanceof HTMLInputElement) {
    if (el.type === 'button' || el.type === 'submit' || el.type === 'reset') {
      return (el.value || aria || '').trim();
    }
    return '';
  }
  const raw = (el as HTMLElement).innerText ?? el.textContent ?? '';
  const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (cleaned) return cleaned;
  // Expose image thumbnails (e.g. Google Images cards) via their nested <img alt="...">
  const imgAlt = el.querySelector('img[alt]')?.getAttribute('alt')?.replace(/\s+/g, ' ').trim();
  if (imgAlt) return imgAlt.slice(0, 120);
  return '';
}

function collectRoots(root: Document | ShadowRoot, out: Array<{ root: Document | ShadowRoot; offsetX: number; offsetY: number; inIframe: boolean }>, offsetX = 0, offsetY = 0, inIframe = false, depth = 0): void {
  if (depth > 4) return;
  out.push({ root, offsetX, offsetY, inIframe });
  const all = root.querySelectorAll('*');
  for (const el of all) {
    if (IGNORED_HOST_IDS.has(el.id)) continue;
    if (el.shadowRoot) {
      collectRoots(el.shadowRoot, out, offsetX, offsetY, inIframe, depth + 1);
    }
    if (el.tagName === 'IFRAME') {
      try {
        const frame = el as HTMLIFrameElement;
        const doc = frame.contentDocument;
        if (doc) {
          const r = frame.getBoundingClientRect();
          collectRoots(doc, out, offsetX + r.left, offsetY + r.top, true, depth + 1);
        }
      } catch {
        // cross-origin iframe
      }
    }
  }
}

function scoreElementPriority(el: DomElementInfo, rawEl?: Element): number {
  const hint = `${el.tag} ${el.type ?? ''} ${el.role ?? ''} ${el.ariaLabel ?? ''} ${el.placeholder ?? ''} ${el.name ?? ''}`.toLowerCase();
  const textLower = el.text.toLowerCase();
  const hrefLower = (el.href ?? '').toLowerCase();

  // Real code editors (Ace, Monaco, CodeMirror) take top priority so models never dump code into Search bars
  if (el.role === 'code_editor') return 130;
  // Search boxes & message compose inputs always come first so small models never miss them
  if (el.tag === 'input' || el.tag === 'textarea' || el.role === 'searchbox' || el.role === 'combobox' || el.editable) {
    if (/(type a message|write a message|send a message|compose|reply|chat message)/.test(hint)) return 125;
    if (/(search|query|find|ask)/.test(hint)) return 120;
    return 95;
  }
  if (el.tag === 'select') return 75;

  // Strongly deprioritize sidebar/navigation noise (e.g. YouTube subscribed channels feed)
  if (el.inNav || textLower.includes('new content available')) {
    return 8;
  }

  // Strongly promote actual video/playlist/result links in main content
  if ((el.tag === 'a' || el.role === 'link') && (hrefLower.includes('/watch?v=') || hrefLower.includes('/playlist?list='))) {
    if (el.text.length >= 6) return 105;
    return 35;
  }

  if (el.tag === 'button' || el.role === 'button') {
    if (/remove recipient/i.test(hint)) return 118;
    const locator = (rawEl?.getAttribute('data-e2e-locator') ?? '').toLowerCase();
    if (
      locator.includes('console-run') ||
      locator.includes('console-submit') ||
      (/\b(run|submit|test result|testcase)\b/i.test(textLower) &&
        isCodingProblemUrl(location.href))
    ) {
      return 116;
    }
    if (/(search|submit|play|watch|open|apply|next|continue|remove)/.test(hint) && !/voice/.test(hint)) return 68;
    if (el.text || el.ariaLabel) return 45;
    return 20;
  }
  // Progress bars, meters, and metric/status links (storage %, prices, quotas, activity) stay visible
  // instead of getting pushed past the snapshot cap by repetitive table rows!
  if (
    el.role === 'progressbar' ||
    el.role === 'meter' ||
    el.tag === 'progress' ||
    el.tag === 'meter'
  ) {
    return 88;
  }
  if (isMetricOrStatusText(`${el.text} ${el.ariaLabel ?? ''}`)) {
    return 78;
  }
  if (el.tag === 'a' || el.role === 'link') {
    if (el.text.length >= 12 && el.text.length <= 120) return 65;
    if (el.text.length >= 3) return 40;
    return 15;
  }
  return el.text ? 20 : 5;
}

export function buildDomSnapshot(opts: {
  maskPasswords: boolean;
  customSelectors: string[];
}): DomSnapshot {
  indexedElements = new Map<number, Element>();
  lastMarks = [];
  const rawEntries: Array<{ el: Element; info: DomElementInfo }> = [];
  const seen = new Set<Element>();
  let maskedCount = 0;

  const roots: Array<{ root: Document | ShadowRoot; offsetX: number; offsetY: number; inIframe: boolean }> = [];
  collectRoots(document, roots);

  for (const { root, offsetX, offsetY, inIframe } of roots) {
    let nodes: NodeListOf<Element>;
    try {
      nodes = root.querySelectorAll(INTERACTIVE_SELECTOR);
    } catch {
      continue;
    }

    for (const el of nodes) {
      if (seen.has(el) || isElementInsideVECTRA(el)) continue;
      seen.add(el);

      const rawRect = el.getBoundingClientRect();
      const absRect = new DOMRect(rawRect.left + offsetX, rawRect.top + offsetY, rawRect.width, rawRect.height);
      if (!isVisibleInViewport(el, absRect)) continue;

      const tag = el.tagName.toLowerCase();
      const inputType = el instanceof HTMLInputElement ? el.type.toLowerCase() : undefined;
      if (inputType === 'hidden') continue;

      const isCodeEditor = el.matches('.ace_editor, .monaco-editor, .cm-editor, .CodeMirror');
      // Skip huge wrapper containers that concatenate whole sidebars/lists into one blob
      if (
        !isCodeEditor &&
        tag !== 'input' &&
        tag !== 'textarea' &&
        tag !== 'select' &&
        tag !== 'a' &&
        tag !== 'button' &&
        ((el.getAttribute('role') === null && absRect.width > window.innerWidth * 0.75 && absRect.height > window.innerHeight * 0.5) ||
          ((el.getAttribute('role') === 'row' || el.getAttribute('role') === 'listitem' || el.getAttribute('role') === 'gridcell') &&
            absRect.height > 140))
      ) {
        continue;
      }

      const sensitive = opts.maskPasswords && isSensitiveElement(el, opts.customSelectors ?? []);
      if (sensitive) maskedCount++;

      let value: string | undefined;
      let checked: boolean | undefined;
      if (el instanceof HTMLInputElement) {
        if (el.type === 'checkbox' || el.type === 'radio') {
          checked = el.checked;
        } else if (sensitive) {
          value = '[REDACTED]';
        } else if (el.value) {
          value = redactSecrets(el.value.slice(0, 80));
        }
      } else if (el instanceof HTMLTextAreaElement) {
        value = sensitive ? '[REDACTED]' : el.value ? redactSecrets(el.value.slice(0, 80)) : undefined;
      } else if (el instanceof HTMLSelectElement) {
        value = el.options[el.selectedIndex]?.text || el.value || undefined;
      } else if ((el as HTMLElement).isContentEditable) {
        const t = el.textContent?.trim();
        if (t) value = redactSecrets(t.slice(0, 80));
      }

      const rect: ElementRect = {
        x: Math.round(absRect.left),
        y: Math.round(absRect.top),
        w: Math.round(absRect.width),
        h: Math.round(absRect.height),
      };

      const role = isCodeEditor ? 'code_editor' : (el.getAttribute('role') ?? (getChipRemoveLabel(el) ? 'button' : undefined));
      const chipRemoveLabel = getChipRemoveLabel(el);
      let ariaLabel =
        chipRemoveLabel ??
        el.getAttribute('aria-label') ??
        el.getAttribute('title') ??
        el.getAttribute('data-tooltip') ??
        (isCodeEditor ? 'Code editor / IDE' : undefined);
      const placeholder =
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
          ? el.placeholder
          : undefined) ||
        el.getAttribute('aria-placeholder') ||
        el.getAttribute('data-placeholder') ||
        undefined;
      if (!ariaLabel && !placeholder && (tag === 'input' || tag === 'textarea')) {
        const labelledBy = el.getAttribute('aria-labelledby');
        if (labelledBy) {
          const t = labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (t) ariaLabel = t.slice(0, 60);
        }
        if (!ariaLabel && el instanceof HTMLElement && el.id) {
          try {
            const fl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent;
            const cleaned = fl?.replace(/\s+/g, ' ').trim();
            if (cleaned) ariaLabel = cleaned.slice(0, 60);
          } catch {
            // ignore
          }
        }
        if (!ariaLabel) {
          let cur: HTMLElement | null = el.parentElement;
          for (let depth = 0; cur && depth < 2; depth++) {
            const cr = cur.getBoundingClientRect();
            if (cr.height > 0 && cr.height <= 72) {
              const cleaned = (cur.innerText ?? cur.textContent ?? '').replace(/\s+/g, ' ').trim();
              if (cleaned && cleaned.length <= 60) {
                ariaLabel = cleaned;
                break;
              }
            }
            cur = cur.parentElement;
          }
        }
      }
      const name = el.getAttribute('name') ?? undefined;
      const href = el instanceof HTMLAnchorElement ? el.href.slice(0, 120) : undefined;
      const disabled =
        (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true'
          ? true
          : undefined;
      const readable = redactSecrets(getReadableText(el));
      if (
        !isCodeEditor &&
        !readable &&
        !ariaLabel &&
        !placeholder &&
        !name &&
        tag !== 'input' &&
        tag !== 'textarea' &&
        tag !== 'select'
      ) {
        continue;
      }
      const inNav = Boolean(
        !isCodeEditor &&
          el.closest(
            'nav, aside, [role="navigation"], ytd-guide-renderer, ytd-mini-guide-renderer, tp-yt-app-drawer, #guide, #secondary'
          )
      );

      rawEntries.push({
        el,
        info: {
          id: 0,
          tag,
          role,
          type: inputType,
          text: readable,
          ariaLabel: ariaLabel ? redactSecrets(ariaLabel) : undefined,
          placeholder,
          name,
          href,
          value,
          checked,
          disabled,
          editable: isCodeEditor || (el as HTMLElement).isContentEditable ? true : undefined,
          sensitive: sensitive || undefined,
          inIframe: inIframe || undefined,
          inNav: inNav || undefined,
          rect,
        },
      });
    }
  }

  // Sort high-value elements first, and prioritize active centered modal elements over covered background rows
  const openModal = getOpenCenteredModal();
  const modalIframe = getCenteredCrossOriginModalIframe();
  rawEntries.sort((a, b) => {
    const modA = openModal ? (openModal.contains(a.el) ? 200 : -200) : 0;
    const modB = openModal ? (openModal.contains(b.el) ? 200 : -200) : 0;
    return scoreElementPriority(b.info, b.el) + modB - (scoreElementPriority(a.info, a.el) + modA);
  });

  // Cap repetitive list/table rows so unique buttons, footers, metrics, and progress bars
  // across dashboards/inboxes/tables are never truncated out of the snapshot!
  const elements: DomElementInfo[] = [];
  let rowCount = 0;
  for (let i = 0; i < rawEntries.length && elements.length < 180; i++) {
    const entry = rawEntries[i]!;
    const isRow =
      entry.info.role === 'row' ||
      entry.info.role === 'listitem' ||
      entry.info.role === 'gridcell';
    const isInsideModal = Boolean(openModal && openModal.contains(entry.el));
    if (isRow && !isInsideModal && rowCount >= 55 && !isMetricOrStatusText(entry.info.text)) {
      continue;
    }
    if (isRow) rowCount++;
    const id = elements.length + 1;
    entry.info.id = id;
    indexedElements.set(id, entry.el);
    lastMarks.push({ id, rect: entry.info.rect });
    elements.push(entry.info);
  }

  // Extract concise visible text excerpt (excluding scripts/styles/VECTRA UI)
  const textParts: string[] = [];
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const tag = parent.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG') {
        return NodeFilter.FILTER_REJECT;
      }
      if (isElementInsideVECTRA(parent)) return NodeFilter.FILTER_REJECT;
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const r = parent.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > window.innerHeight) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let totalLen = 0;
  let current: Node | null;
  while ((current = walker.nextNode()) && totalLen < 2400) {
    const t = (current.nodeValue ?? '').replace(/\s+/g, ' ').trim();
    if (t.length < 2) continue;
    textParts.push(t);
    totalLen += t.length + 1;
  }

  // Enrich excerpt with YouTube video title, description, and any open transcript segments
  const extraNotes: string[] = [];
  if (location.hostname.includes('youtube.com') && location.pathname === '/watch') {
    const titleEl = document.querySelector('h1.ytd-watch-metadata, ytd-watch-metadata h1');
    if (titleEl?.textContent?.trim()) extraNotes.push(`VIDEO TITLE: ${titleEl.textContent.trim()}`);
    const descEl = document.querySelector('#description-inner, ytd-text-inline-expander');
    if (descEl?.textContent?.trim()) {
      extraNotes.push(`DESCRIPTION: ${descEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 1200)}`);
    }
    const segs = Array.from(document.querySelectorAll('ytd-transcript-segment-renderer .segment-text'))
      .map((n) => n.textContent?.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 120);
    if (segs.length > 0) {
      extraNotes.push(`TRANSCRIPT: ${segs.join(' ').slice(0, 1800)}`);
    }
  }
  // Enrich excerpt with full Coding / LeetCode problem statement, language, starter code, and test results
  if (isCodingProblemUrl(location.href)) {
    const titleEl = document.querySelector(
      '[data-cy="question-title"], a[href*="/problems/"].no-underline, .text-title-large, h1, h3[class*="title"]'
    );
    const diffEl = document.querySelector(
      '[diff], [class*="text-difficulty-"], [class*="difficulty"], .text-olive, .text-yellow, .text-pink'
    );
    const descEl = document.querySelector(
      '[data-track-load="description_content"], .elfjS, [data-key="description-content"], [class*="question-content"], [class*="problem-statement"]'
    );
    const langBtn = Array.from(document.querySelectorAll('button')).find((b) => {
      const r = b.getBoundingClientRect();
      if (r.width < 28 || r.height < 16 || r.bottom <= 0 || r.top >= window.innerHeight) return false;
      const t = (b.innerText ?? '').replace(/\s+/g, ' ').trim();
      return /^(C\+\+|Java|Python3|Python|JavaScript|TypeScript|C#|C|Go|Rust|Kotlin|Swift|Ruby|PHP|Scala|Dart|MySQL|MS SQL Server|Oracle|PostgreSQL|Pandas)$/i.test(
        t
      );
    });
    const lineNodes = Array.from(
      document.querySelectorAll('.monaco-editor .view-line, .ace_editor .ace_line, .cm-editor .cm-line')
    ).slice(0, 120);
    const starterCode = lineNodes
      .map((n) => (n.textContent ?? '').replace(/\u00a0/g, ' '))
      .join('\n')
      .trim();
    const consoleEl = document.querySelector(
      '[data-e2e-locator="console-result"], [data-track-load="testcase_panel"], [data-layout-path*="console"], .console-content'
    );
    let testResult = '';
    if (consoleEl) {
      const rawRes = (consoleEl as HTMLElement).innerText ?? '';
      if (rawRes.trim()) testResult = rawRes.trim();
    } else {
      const resultNode = Array.from(document.querySelectorAll('div, span')).find((n) => {
        const t = (n as HTMLElement).innerText?.trim() ?? '';
        return /^(Accepted|Wrong Answer|Runtime Error|Compile Error|Time Limit Exceeded|Memory Limit Exceeded|Pending|Judging)$/i.test(
          t
        );
      });
      if (resultNode?.parentElement) {
        testResult = ((resultNode.parentElement.parentElement as HTMLElement | null)?.innerText ??
          (resultNode.parentElement as HTMLElement).innerText ??
          '')
          .trim()
          .slice(0, 2400);
      }
    }
    const codingBlock = formatCodingProblemContext({
      title: titleEl?.textContent?.replace(/\s+/g, ' ').trim() || document.title,
      difficulty: diffEl?.textContent?.replace(/\s+/g, ' ').trim(),
      language: langBtn?.innerText?.replace(/\s+/g, ' ').trim(),
      description: (descEl as HTMLElement | null)?.innerText ?? descEl?.textContent ?? '',
      starterCode,
      testResult,
    });
    if (codingBlock) {
      extraNotes.push(codingBlock);
    }
  }
  const modalNote = modalIframe
    ? 'CROSS-ORIGIN MODAL OPEN (e.g. Select contacts dialog inside an iframe) — its internal buttons cannot be clicked via DOM. Press {"type":"press","key":"Escape"} to close it; NEVER click inbox/draft rows behind it.'
    : openModal
      ? 'MODAL DIALOG OPEN — interact ONLY with controls inside the open dialog (or press Escape to close it); do NOT click background rows.'
      : '';
  const pdfInfo = detectPdfPageIndicator();
  if (pdfInfo) {
    extraNotes.push(
      `PDF VIEWER: Currently on page ${pdfInfo.current} of ${pdfInfo.total}${
        pdfInfo.current < pdfInfo.total
          ? ` (${pdfInfo.total - pdfInfo.current} more page(s) below — NOT at the end of the file! Scroll down or advance to page ${pdfInfo.current + 1}.)`
          : ' (last page).'
      }`
    );
  }
  const innerScroll =
    window.scrollY <= 2 &&
    (document.documentElement.scrollHeight <= window.innerHeight + 20 || pdfInfo !== null)
      ? (findPrimaryScrollContainer('any', false) as HTMLElement | null)
      : null;
  const effScrollX = innerScroll ? Math.round(innerScroll.scrollLeft) : Math.round(window.scrollX);
  const effScrollY = innerScroll ? Math.round(innerScroll.scrollTop) : Math.round(window.scrollY);
  const effScrollHeight = innerScroll
    ? Math.round(innerScroll.scrollHeight)
    : Math.round(document.documentElement.scrollHeight);
  const effScrollWidth = innerScroll
    ? Math.round(innerScroll.scrollWidth)
    : Math.round(document.documentElement.scrollWidth);

  const isCodingPage = isCodingProblemUrl(location.href);
  const combinedExcerpt = [modalNote, ...extraNotes, isCodingPage ? '' : textParts.join(' ')]
    .filter(Boolean)
    .join('\n\n');

  return {
    url: location.href,
    title: document.title,
    origin: location.origin,
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: effScrollX,
      scrollY: effScrollY,
      scrollHeight: effScrollHeight,
      scrollWidth: effScrollWidth,
    },
    elements,
    pageTextExcerpt: redactSecrets(combinedExcerpt.slice(0, isCodingPage ? 10500 : 3600)),
    maskedCount,
    timestamp: Date.now(),
  };
}

function getSensitiveRects(customSelectors: string[]): ElementRect[] {
  const rects: ElementRect[] = [];
  const candidates = new Set<Element>();
  const roots: Array<{ root: Document | ShadowRoot; offsetX: number; offsetY: number; inIframe: boolean }> = [];
  collectRoots(document, roots);

  for (const { root, offsetX, offsetY } of roots) {
    root
      .querySelectorAll(
        'input[type="password"], input[autocomplete*="cc-"], input[autocomplete*="password"], input[autocomplete="one-time-code"]'
      )
      .forEach((el) => {
        if (!candidates.has(el) && !isElementInsideVECTRA(el)) {
          candidates.add(el);
          const r = el.getBoundingClientRect();
          const abs = new DOMRect(r.left + offsetX, r.top + offsetY, r.width, r.height);
          if (isVisibleInViewport(el, abs)) {
            rects.push({ x: abs.left, y: abs.top, w: abs.width, h: abs.height });
          }
        }
      });
    root.querySelectorAll('input, textarea').forEach((el) => {
      if (!candidates.has(el) && !isElementInsideVECTRA(el) && isSensitiveElement(el, customSelectors)) {
        candidates.add(el);
        const r = el.getBoundingClientRect();
        const abs = new DOMRect(r.left + offsetX, r.top + offsetY, r.width, r.height);
        if (isVisibleInViewport(el, abs)) {
          rects.push({ x: abs.left, y: abs.top, w: abs.width, h: abs.height });
        }
      }
    });
    for (const sel of customSelectors ?? []) {
      try {
        if (!sel) continue;
        root.querySelectorAll(sel).forEach((el) => {
          if (!candidates.has(el) && !isElementInsideVECTRA(el)) {
            candidates.add(el);
            const r = el.getBoundingClientRect();
            const abs = new DOMRect(r.left + offsetX, r.top + offsetY, r.width, r.height);
            if (isVisibleInViewport(el, abs)) {
              rects.push({ x: abs.left, y: abs.top, w: abs.width, h: abs.height });
            }
          }
        });
      } catch {
        // ignore invalid selector
      }
    }
  }
  return rects;
}

export async function applyCaptureMasks(opts: {
  maskPasswords: boolean;
  customSelectors: string[];
  showMarks: boolean;
}): Promise<void> {
  clearCaptureMasks();

  const sensitiveRects = opts.maskPasswords ? getSensitiveRects(opts.customSelectors ?? []) : [];
  const marks = opts.showMarks ? lastMarks : [];

  if (sensitiveRects.length === 0 && marks.length === 0) {
    return;
  }

  const host = document.createElement('div');
  host.id = MASK_ROOT_ID;
  host.style.cssText =
    'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483647;';
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = `
    .mask {
      position: fixed;
      background: #000000;
      border: 1.5px solid #ffffff;
      border-radius: 6px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #ffffff;
      font: 600 10px/1 -apple-system, BlinkMacSystemFont, sans-serif;
      letter-spacing: 0.04em;
      box-sizing: border-box;
    }
    .som {
      position: fixed;
      background: #000000;
      color: #ffffff;
      border: 1px solid #ffffff;
      font: 700 10px/1 -apple-system, BlinkMacSystemFont, sans-serif;
      padding: 2px 4px;
      border-radius: 4px;
      box-shadow: 0 1px 4px rgba(0,0,0,0.65);
      transform: translate(-2px, -2px);
      white-space: nowrap;
    }
    .som-box {
      position: fixed;
      border: 1.5px solid rgba(255, 255, 255, 0.78);
      border-radius: 3px;
      box-sizing: border-box;
    }
  `;
  shadow.appendChild(style);

  for (const r of sensitiveRects) {
    const div = document.createElement('div');
    div.className = 'mask';
    div.style.left = `${r.x - 1}px`;
    div.style.top = `${r.y - 1}px`;
    div.style.width = `${r.w + 2}px`;
    div.style.height = `${r.h + 2}px`;
    div.textContent = r.w >= 72 ? '••• MASKED' : '•••';
    shadow.appendChild(div);
  }

  for (const m of marks) {
    const box = document.createElement('div');
    box.className = 'som-box';
    box.style.left = `${m.rect.x}px`;
    box.style.top = `${m.rect.y}px`;
    box.style.width = `${m.rect.w}px`;
    box.style.height = `${m.rect.h}px`;
    shadow.appendChild(box);

    const tag = document.createElement('div');
    tag.className = 'som';
    tag.style.left = `${Math.max(2, m.rect.x)}px`;
    tag.style.top = `${Math.max(2, m.rect.y)}px`;
    tag.textContent = String(m.id);
    shadow.appendChild(tag);
  }

  document.documentElement.appendChild(host);
  maskHost = host;

  // Wait two compositor frames so Chrome's screenshot definitely captures the privacy mask
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
}

export function clearCaptureMasks(): void {
  if (maskHost) {
    maskHost.remove();
    maskHost = null;
  }
  const existing = document.getElementById(MASK_ROOT_ID);
  if (existing) existing.remove();
}
