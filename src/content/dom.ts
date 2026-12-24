import { distanceToRect, scoreLabelMatch } from '../shared/matching';
import { isSensitiveFieldHint, redactSecrets } from '../shared/safety';
import type { DomElementInfo, DomSnapshot, ElementRect } from '../shared/types';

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

function getElementMatchStrings(el: Element): string[] {
  const candidates: string[] = [];
  const aria = el.getAttribute('aria-label');
  const title = el.getAttribute('title');
  const placeholder =
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
      ? el.placeholder
      : el.getAttribute('aria-placeholder') || el.getAttribute('data-placeholder');
  const readable = getReadableText(el);
  if (aria) candidates.push(aria);
  if (title) candidates.push(title);
  if (placeholder) candidates.push(placeholder);
  if (readable) candidates.push(readable);
  if (el instanceof HTMLInputElement && (el.type === 'button' || el.type === 'submit' || el.type === 'reset') && el.value) {
    candidates.push(el.value);
  }
  return candidates;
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

function findBestElementByLabel(
  label: string,
  hintPoint?: { x: number; y: number }
): Element | null {
  const candidates = collectVisibleInteractiveElements();
  let bestEl: Element | null = null;
  let bestScore = 0;

  for (const el of candidates) {
    if (isDisabledElement(el)) continue;
    const r = el.getBoundingClientRect();
    if (!isVisibleInViewport(el, r)) continue;
    let score = getBestLabelScore(el, label);
    if (score < 35) continue;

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

  return bestEl;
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

    // 1. Prefer a compact clickable element directly under (px, py) or its clickable ancestor
    for (const hit of hits) {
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
  if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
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
  for (const sel of customSelectors) {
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
  return raw.replace(/\s+/g, ' ').trim().slice(0, 120);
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

function scoreElementPriority(el: DomElementInfo): number {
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
    if (/(search|submit|play|watch|open|apply|next|continue)/.test(hint) && !/voice/.test(hint)) return 68;
    if (el.text || el.ariaLabel) return 45;
    return 20;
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

      const sensitive = opts.maskPasswords && isSensitiveElement(el, opts.customSelectors);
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

      const role = isCodeEditor ? 'code_editor' : (el.getAttribute('role') ?? undefined);
      const ariaLabel =
        el.getAttribute('aria-label') ??
        el.getAttribute('title') ??
        (isCodeEditor ? 'Code editor / IDE' : undefined);
      const placeholder =
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
          ? el.placeholder
          : undefined) ||
        el.getAttribute('aria-placeholder') ||
        el.getAttribute('data-placeholder') ||
        undefined;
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

  // Sort high-value elements (search inputs, forms, buttons, main video/content links) first
  rawEntries.sort((a, b) => scoreElementPriority(b.info) - scoreElementPriority(a.info));

  const elements: DomElementInfo[] = [];
  for (let i = 0; i < Math.min(rawEntries.length, 180); i++) {
    const entry = rawEntries[i]!;
    const id = i + 1;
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
  const combinedExcerpt = [...extraNotes, textParts.join(' ')].filter(Boolean).join('\n\n');

  return {
    url: location.href,
    title: document.title,
    origin: location.origin,
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
      scrollHeight: Math.round(document.documentElement.scrollHeight),
      scrollWidth: Math.round(document.documentElement.scrollWidth),
    },
    elements,
    pageTextExcerpt: redactSecrets(combinedExcerpt.slice(0, 3600)),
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
    for (const sel of customSelectors) {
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

  const sensitiveRects = opts.maskPasswords ? getSensitiveRects(opts.customSelectors) : [];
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
