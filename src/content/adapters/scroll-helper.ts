// Helpers for inner-container scrolling and Google Drive / PDF.js page-preview navigation.
// Ensures VECTRA never reads or scrolls the hidden background page (window.scrollY === 0)
// when a fullscreen PDF viewer or modal dialog covers the screen.

export interface PdfPageIndicator {
  current: number;
  total: number;
  input: HTMLInputElement | null;
}

const DRIVE_PREVIEW_SELECTORS = [
  '.ndfHFb-c4YZDc-cYSp0e-DARUcf',
  '.ndfHFb-c4YZDc-cYSp0e-s2gQvd',
  '.ndfHFb-c4YZDc-Wrql6b',
  '[data-id][role="document"]',
  '#viewerContainer',
];

const OVERLAY_ROOT_SELECTORS = [
  '.ndfHFb-c4YZDc-Wrql6b',
  '[aria-modal="true"]',
  '[role="dialog"]',
  '#viewerContainer',
];

const PRIORITY_SCROLL_SELECTORS = [
  '.ndfHFb-c4YZDc-cYSp0e-DARUcf',
  '.ndfHFb-c4YZDc-cYSp0e-s2gQvd',
  '.kix-appview-editor',
  '.kix-appview-editor-container',
  '#viewerContainer',
  '.notion-scroller',
  '[data-testid="conversation-panel-body"]',
  '[role="main"]',
  'main',
];

export function isDrivePdfPreviewActive(): boolean {
  if (/drive\.google\.com/i.test(location.hostname)) {
    if (document.querySelector('.ndfHFb-c4YZDc-Wrql6b, .ndfHFb-c4YZDc-cYSp0e-DARUcf, input[aria-label*="page" i]')) {
      return true;
    }
    if (detectPdfPageIndicator() !== null) return true;
  }
  return Boolean(document.querySelector('.ndfHFb-c4YZDc-cYSp0e-DARUcf, #viewerContainer'));
}

export function canElementScrollInDir(el: Element | Window, dir: string): boolean {
  if (el === window) {
    const se = document.scrollingElement ?? document.documentElement;
    const maxY = Math.max(0, se.scrollHeight - window.innerHeight);
    const maxX = Math.max(0, se.scrollWidth - window.innerWidth);
    if (dir === 'down' || dir === 'bottom') return se.scrollTop < maxY - 2;
    if (dir === 'up' || dir === 'top') return se.scrollTop > 2;
    if (dir === 'right') return se.scrollLeft < maxX - 2;
    if (dir === 'left') return se.scrollLeft > 2;
    return maxY > 4 || maxX > 4;
  }
  const e = el as HTMLElement;
  const maxY = Math.max(0, e.scrollHeight - e.clientHeight);
  const maxX = Math.max(0, e.scrollWidth - e.clientWidth);
  if (dir === 'down' || dir === 'bottom') return e.scrollTop < maxY - 2;
  if (dir === 'up' || dir === 'top') return e.scrollTop > 2;
  if (dir === 'right') return e.scrollLeft < maxX - 2;
  if (dir === 'left') return e.scrollLeft > 2;
  return maxY > 4 || maxX > 4;
}

function isScrollableOverflow(el: Element, isHoriz: boolean): boolean {
  const st = window.getComputedStyle(el);
  const ov = isHoriz ? st.overflowX : st.overflowY;
  return (
    ov === 'auto' ||
    ov === 'scroll' ||
    ov === 'overlay' ||
    el.matches('.kix-appview-editor, .ndfHFb-c4YZDc-cYSp0e-DARUcf, #viewerContainer')
  );
}

/**
 * Detects a visible PDF page counter such as Google Drive's "Page [1] / 10" or PDF.js "1 of 10".
 */
export function detectPdfPageIndicator(): PdfPageIndicator | null {
  // 1. Input-based counter (Google Drive preview, PDF.js, OneDrive, Dropbox)
  const inputs = Array.from(
    document.querySelectorAll<HTMLInputElement>(
      'input[aria-label*="page" i], input#pageNumber, input[title*="page" i]'
    )
  );
  for (const input of inputs) {
    if (input.closest('#vectra-overlay-root, #vectra-annotations-root')) continue;
    const r = input.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cur = parseInt((input.value || '').trim(), 10);
    if (!Number.isFinite(cur) || cur < 1) continue;
    // Look in up to 3 ancestors for "/ 10" or "of 10"
    let scope: Element | null = input.parentElement;
    for (let depth = 0; depth < 3 && scope; depth++) {
      const txt = (scope.textContent || '').replace(/\s+/g, ' ').trim();
      const m = /(?:\/|of)\s*(\d{1,5})\b/i.exec(txt);
      if (m?.[1]) {
        const total = parseInt(m[1], 10);
        if (total >= 2 && cur <= total) {
          return { current: cur, total, input };
        }
      }
      scope = scope.parentElement;
    }
  }

  // 2. Text-only toolbar counter ("Page 1 / 10" or "Page 1 of 10")
  const nodes = Array.from(
    document.querySelectorAll('div, span, p, [role="status"], [aria-label*="page" i]')
  );
  for (const node of nodes) {
    if (node.closest('#vectra-overlay-root, #vectra-annotations-root')) continue;
    const r = node.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.top > 140) continue;
    const label = `${node.getAttribute('aria-label') ?? ''} ${(node.textContent || '').replace(/\s+/g, ' ').trim()}`;
    if (label.length > 60) continue;
    const m = /\bPage\s+(\d{1,5})\s*(?:\/|of)\s*(\d{1,5})\b/i.exec(label);
    if (m?.[1] && m?.[2]) {
      const cur = parseInt(m[1], 10);
      const total = parseInt(m[2], 10);
      if (total >= 2 && cur >= 1 && cur <= total) {
        return { current: cur, total, input: null };
      }
    }
  }

  return null;
}

/**
 * Finds the widest/largest scrollable container inside the topmost open modal / Drive PDF viewer.
 * Automatically ignores narrow left-side thumbnail strips (width < 240px).
 */
export function findOverlayScrollContainer(dir: string, isHoriz: boolean): Element | null {
  let bestEl: Element | null = null;
  let bestScore = 0;

  for (const rootSel of OVERLAY_ROOT_SELECTORS) {
    for (const root of Array.from(document.querySelectorAll(rootSel))) {
      if (root.closest('#vectra-overlay-root, #vectra-annotations-root')) continue;
      const rr = root.getBoundingClientRect();
      if (rr.width < window.innerWidth * 0.35 || rr.height < window.innerHeight * 0.35) continue;
      const cands = [
        root,
        ...Array.from(root.querySelectorAll('div, section, main, article, [role="document"], [role="region"]')),
      ];
      for (const el of cands) {
        if (el.closest('#vectra-overlay-root, #vectra-annotations-root')) continue;
        const r = el.getBoundingClientRect();
        // Exclude narrow side thumbnail rails (e.g. Google Drive's ~120px page thumbnail strip)
        if (r.width < 260 || r.height < 200) continue;
        if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
        if (!isScrollableOverflow(el, isHoriz)) continue;
        const htmlEl = el as HTMLElement;
        const maxRange = isHoriz
          ? Math.max(0, htmlEl.scrollWidth - htmlEl.clientWidth)
          : Math.max(0, htmlEl.scrollHeight - htmlEl.clientHeight);
        if (dir === 'any') {
          if (maxRange <= 20) continue;
        } else if (!canElementScrollInDir(el, dir)) {
          continue;
        }
        // Favor wide central PDF panes over tall narrow strips
        const score = r.width * r.width * 0.01 + r.width * r.height * 0.001;
        if (score > bestScore) {
          bestScore = score;
          bestEl = el;
        }
      }
    }
  }
  return bestEl;
}

export function findPrimaryScrollContainer(dir: string, isHoriz: boolean): Element | null {
  const overlayEl = findOverlayScrollContainer(dir, isHoriz);
  if (overlayEl) return overlayEl;

  for (const sel of PRIORITY_SCROLL_SELECTORS) {
    for (const node of Array.from(document.querySelectorAll(sel))) {
      const r = node.getBoundingClientRect();
      if (r.width < 220 || r.height < 180) continue;
      if (dir === 'any') {
        const htmlEl = node as HTMLElement;
        const maxRange = isHoriz
          ? Math.max(0, htmlEl.scrollWidth - htmlEl.clientWidth)
          : Math.max(0, htmlEl.scrollHeight - htmlEl.clientHeight);
        if (maxRange <= 20) continue;
      } else if (!canElementScrollInDir(node, dir)) {
        continue;
      }
      if (isScrollableOverflow(node, isHoriz)) {
        return node;
      }
    }
  }

  let bestEl: Element | null = null;
  let bestArea = 0;
  const all = document.querySelectorAll('div, section, main, article, [role="region"], [role="document"]');
  for (const node of Array.from(all)) {
    if (node.closest('#vectra-overlay-root, #vectra-annotations-root')) continue;
    const r = node.getBoundingClientRect();
    const area = r.width * r.height;
    if (r.width < 240 || r.height < 180 || area <= bestArea) continue;
    if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
    const st = window.getComputedStyle(node);
    const ov = isHoriz ? st.overflowX : st.overflowY;
    if (ov !== 'auto' && ov !== 'scroll' && ov !== 'overlay') continue;
    if (dir === 'any') {
      const htmlEl = node as HTMLElement;
      const maxRange = isHoriz
        ? Math.max(0, htmlEl.scrollWidth - htmlEl.clientWidth)
        : Math.max(0, htmlEl.scrollHeight - htmlEl.clientHeight);
      if (maxRange <= 20) continue;
    } else if (!canElementScrollInDir(node, dir)) {
      continue;
    }
    bestArea = area;
    bestEl = node;
  }
  return bestEl;
}

export function findDrivePreviewFocusTarget(): Element | null {
  for (const sel of DRIVE_PREVIEW_SELECTORS) {
    for (const el of Array.from(document.querySelectorAll(sel))) {
      const r = el.getBoundingClientRect();
      if (r.width >= 260 && r.height >= 200) return el;
    }
  }
  const midEl = document.elementFromPoint(window.innerWidth * 0.45, window.innerHeight * 0.5);
  return midEl && !midEl.closest('#vectra-overlay-root, #vectra-annotations-root') ? midEl : null;
}

/**
 * Fallback navigation for JS-virtualized PDF viewers (such as Google Drive's PDF preview)
 * when container scrollBy / WheelEvent didn't move: sets the Page [X] / N input, clicks the
 * matching left-strip page thumbnail, or sends PageDown / PageUp.
 */
export async function tryAdvancePdfPage(
  dir: string,
  pdf: PdfPageIndicator
): Promise<{ moved: boolean; current: number; total: number }> {
  const targetPage =
    dir === 'top'
      ? 1
      : dir === 'bottom'
        ? pdf.total
        : dir === 'up'
          ? Math.max(1, pdf.current - 1)
          : Math.min(pdf.total, pdf.current + 1);
  if (targetPage === pdf.current) {
    return { moved: false, current: pdf.current, total: pdf.total };
  }

  // 1. Page input box ("Page [1] / 10")
  if (pdf.input) {
    try {
      pdf.input.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(pdf.input, String(targetPage));
      else pdf.input.value = String(targetPage);
      pdf.input.dispatchEvent(new Event('input', { bubbles: true }));
      pdf.input.dispatchEvent(new Event('change', { bubbles: true }));
      for (const evType of ['keydown', 'keypress', 'keyup'] as const) {
        pdf.input.dispatchEvent(
          new KeyboardEvent(evType, {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true,
          })
        );
      }
      await new Promise((r) => setTimeout(r, 280));
      const after = detectPdfPageIndicator();
      if (after && after.current !== pdf.current) {
        return { moved: true, current: after.current, total: after.total };
      }
    } catch {
      // continue to thumbnail / keyboard fallback
    }
  }

  // 2. Left thumbnail rail button ("Page 2", or thumbnail item matching targetPage)
  const thumbSelectors = [
    `[aria-label="Page ${targetPage}" i]`,
    `[aria-label*="Page ${targetPage} " i]`,
    `[data-page-number="${targetPage}"]`,
  ];
  for (const sel of thumbSelectors) {
    const thumb = document.querySelector<HTMLElement>(sel);
    if (thumb && !thumb.closest('#vectra-overlay-root, #vectra-annotations-root')) {
      thumb.scrollIntoView({ block: 'nearest' });
      thumb.click();
      await new Promise((r) => setTimeout(r, 280));
      const after = detectPdfPageIndicator();
      if (after && after.current !== pdf.current) {
        return { moved: true, current: after.current, total: after.total };
      }
    }
  }

  // 3. Dispatch PageDown / PageUp / Home / End on the central PDF pane
  const pane = findDrivePreviewFocusTarget();
  if (pane) {
    const key =
      dir === 'top' ? 'Home' : dir === 'bottom' ? 'End' : dir === 'up' ? 'PageUp' : 'PageDown';
    const keyCode = key === 'Home' ? 36 : key === 'End' ? 35 : key === 'PageUp' ? 33 : 34;
    if (pane instanceof HTMLElement) pane.focus({ preventScroll: true });
    for (const evType of ['keydown', 'keyup'] as const) {
      pane.dispatchEvent(
        new KeyboardEvent(evType, {
          key,
          code: key,
          keyCode,
          which: keyCode,
          bubbles: true,
          cancelable: true,
        })
      );
    }
    await new Promise((r) => setTimeout(r, 260));
    const after = detectPdfPageIndicator();
    if (after && after.current !== pdf.current) {
      return { moved: true, current: after.current, total: after.total };
    }
  }

  return { moved: false, current: pdf.current, total: pdf.total };
}
