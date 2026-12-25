// Pure, dependency-free DOM helpers for safely removing email recipient chips
// (classic Gmail .vR/.vM, modern PeopleKit .afV/[data-hovercard-id], and collapsed .aoD.hl headers).
// Kept free of chrome/window globals at module load so Node unit tests execute the exact same code.

export const RECIPIENT_CHIP_SELECTOR = '.vR, .afV, [data-hovercard-id], [email]';

export const CHIP_REMOVE_SELECTOR = [
  '.vM',
  '.afW',
  '.afV [role="button"]',
  '.afV button',
  '[data-hovercard-id] [role="button"]',
  '[data-hovercard-id] button',
  '[data-tooltip*="remove" i]',
  '[data-tooltip*="delete" i]',
  '[data-tooltip*="clear" i]',
  '[role="button"][aria-label*="remove" i]',
  '[role="button"][aria-label*="delete" i]',
  'button[aria-label*="remove" i]',
  'button[aria-label*="delete" i]',
  '[aria-label^="remove " i]',
  '[aria-label^="delete " i]',
].join(', ');

export const COLLAPSED_RECIPIENT_BAR_SELECTOR = '.aoD.hl, .oL.aDm, [aria-label="Recipients" i]';

export interface MinimalElement {
  tagName: string;
  isConnected?: boolean;
  textContent: string | null;
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): Iterable<MinimalElement>;
  querySelector(selector: string): MinimalElement | null;
  closest(selector: string): MinimalElement | null;
  matches(selector: string): boolean;
  dispatchEvent(event: Event): boolean;
  click?(): void;
  focus?(opts?: { preventScroll?: boolean }): void;
  getBoundingClientRect?(): { left: number; top: number; width: number; height: number; bottom: number };
}

export interface RemoveRecipientOutcome {
  ok: boolean;
  attempted: boolean;
  expandedHeader: boolean;
  beforeCount: number;
  afterCount: number;
  message: string;
}

function isBodyElement(el: MinimalElement): boolean {
  const ce = el.getAttribute('contenteditable');
  if (ce === 'true' || ce === '') return true;
  return Boolean(el.closest('[contenteditable="true"], [role="textbox"]'));
}

export function findRecipientChips(scope: MinimalElement): MinimalElement[] {
  const all = Array.from(scope.querySelectorAll(RECIPIENT_CHIP_SELECTOR)).filter(
    (el) => !isBodyElement(el)
  );
  // Deduplicate nested chip wrappers (e.g. .vR containing span[email] or [data-hovercard-id])
  return all.filter((el) => {
    const parent = el.closest('[role="dialog"], form');
    if (!parent && !el.matches('.vR, .afV')) return false;
    return !all.some((other) => other !== el && isAncestor(other, el, scope));
  });
}

function getParentEl(node: MinimalElement): MinimalElement | null {
  return (node as unknown as { parentElement?: MinimalElement | null }).parentElement ?? null;
}

/**
 * Climbs from an inner span[email] up to the full rounded pill container (bounded to <= 54px tall
 * and <= 480px wide) so sibling "x" buttons on the right edge of the chip are always included.
 */
export function getChipPillContainer(chip: MinimalElement, stopAt: MinimalElement): MinimalElement {
  let best = chip;
  let cur = getParentEl(chip);
  let hops = 0;
  while (cur && cur !== stopAt && hops < 4) {
    if (cur.matches('tr, td, form, [role="dialog"], [role="listbox"], .aoD, .aGb')) break;
    const r = cur.getBoundingClientRect?.();
    if (!r) break;
    if (r.height > 54 || r.width > 480) break;
    const text = (cur.textContent ?? '').trim();
    if (text.length <= 120) {
      best = cur;
    }
    cur = getParentEl(cur);
    hops++;
  }
  return best;
}

function isAncestor(maybeAnc: MinimalElement, node: MinimalElement, stopAt: MinimalElement): boolean {
  let cur = getParentEl(node);
  let hops = 0;
  while (cur && cur !== stopAt && hops < 8) {
    if (cur === maybeAnc) return true;
    cur = getParentEl(cur);
    hops++;
  }
  return false;
}

export function findChipRemoveButton(chipOrRow: MinimalElement): MinimalElement | null {
  const candidates = Array.from(chipOrRow.querySelectorAll(CHIP_REMOVE_SELECTOR));
  const usable = candidates.filter((btn) => {
    if (!btn.getBoundingClientRect) return true;
    const r = btn.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    return r.width >= 6 && r.height >= 6;
  });
  if (usable.length > 0) return usable[usable.length - 1] ?? null;

  // Inspect compact elements inside the pill: explicit "x" glyph, trailing SVG icon, or rightmost small box
  const pillRect = chipOrRow.getBoundingClientRect?.();
  const inner = Array.from(chipOrRow.querySelectorAll('button, [role="button"], span, div, i, svg'));
  let rightmostEl: MinimalElement | null = null;
  let rightmostScore = -1;

  for (const el of inner) {
    const lbl = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('data-tooltip') ?? ''} ${el.getAttribute('title') ?? ''}`.trim();
    const txt = (el.textContent ?? '').replace(/\s+/g, '').trim();
    const isCloseGlyph = /^[×✕✖xX]$/.test(txt);
    const isRemoveLabel = /\b(remove|delete|clear|close)\b/i.test(lbl);
    if (lbl && !isRemoveLabel) continue;

    const r = el.getBoundingClientRect?.();
    if (!r) {
      if (isCloseGlyph || isRemoveLabel) return el;
      continue;
    }
    if (r.width < 6 || r.height < 6 || r.width > 38 || r.height > 38) continue;

    let score = 0;
    if (isRemoveLabel) score += 100;
    if (isCloseGlyph) score += 80;
    if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') score += 40;
    if (el.tagName === 'SVG') score += 25;
    if (pillRect && pillRect.width >= 60) {
      const rightEdge = r.left + r.width;
      const pillRight = pillRect.left + pillRect.width;
      const nearRight = pillRight - rightEdge <= 24 && r.left >= pillRect.left + pillRect.width * 0.55;
      if (!nearRight && !isCloseGlyph && !isRemoveLabel) continue;
      if (nearRight) score += 50 + Math.max(0, 24 - (pillRight - rightEdge));
    } else if (!isCloseGlyph && !isRemoveLabel) {
      continue;
    }

    if (score > rightmostScore) {
      rightmostScore = score;
      rightmostEl = el;
    }
  }
  return rightmostEl;
}

function describeChipForDiagnostics(pill: MinimalElement): string {
  const cls = pill.getAttribute('class') ?? '';
  const childTags = Array.from(pill.querySelectorAll('div, span, button, svg, i'))
    .slice(0, 8)
    .map((c) => {
      const a = c.getAttribute('aria-label') || c.getAttribute('data-tooltip') || c.getAttribute('role') || '';
      const cl = c.getAttribute('class') || '';
      return `${c.tagName.toLowerCase()}${cl ? `.${cl.split(/\s+/)[0]}` : ''}${a ? `[${a.slice(0, 18)}]` : ''}`;
    })
    .join(', ');
  return `<${pill.tagName.toLowerCase()}${cls ? `.${cls.split(/\s+/)[0]}` : ''}> children: ${childTags || 'none'}`;
}

export function countEmailLikeChips(scope: MinimalElement): number {
  const chips = findRecipientChips(scope);
  if (chips.length > 0) return chips.length;
  const text = (scope.textContent ?? '').trim();
  const matches = text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g);
  return matches ? new Set(matches.map((m) => m.toLowerCase())).size : 0;
}

export function findCollapsedRecipientBar(dialog: MinimalElement): MinimalElement | null {
  const bar = dialog.querySelector(COLLAPSED_RECIPIENT_BAR_SELECTOR);
  if (bar) {
    const r = bar.getBoundingClientRect?.();
    if (!r || (r.width > 20 && r.height > 10)) return bar;
  }
  // Fallback when Gmail changes obfuscated class names: find a compact single-line
  // non-editable summary row containing an email address (never the message body!).
  const emailRe = /[\w.+-]+@[\w-]+\.[\w.-]+/;
  for (const el of Array.from(dialog.querySelectorAll('div, span'))) {
    const ce = el.getAttribute('contenteditable');
    if (ce === 'true' || ce === '' || el.closest('[contenteditable="true"], [role="textbox"]')) continue;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 120 || !emailRe.test(text)) continue;
    if (/subject|dear\b|regards/i.test(text)) continue;
    const r = el.getBoundingClientRect?.();
    if (r && (r.width < 60 || r.height < 14 || r.height > 56)) continue;
    return el;
  }
  return null;
}

function getTargetHeaderScope(dialog: MinimalElement): MinimalElement {
  return dialog.querySelector('tr.bzf, [name="to"]') ?? dialog;
}

/**
 * Dispatches full pointer + mouse + click sequence because Google Closure / Gmail PeopleKit
 * frequently binds chip removal and header expansion to mousedown/pointerdown rather than .click().
 */
export function dispatchFullMouseClick(
  el: MinimalElement,
  eventFactories?: {
    pointer?: (type: string) => Event;
    mouse?: (type: string) => Event;
  }
): void {
  const makePointer =
    eventFactories?.pointer ??
    ((type: string) =>
      typeof PointerEvent === 'function'
        ? new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0 })
        : new Event(type, { bubbles: true, cancelable: true }));
  const makeMouse =
    eventFactories?.mouse ??
    ((type: string) =>
      typeof MouseEvent === 'function'
        ? new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })
        : new Event(type, { bubbles: true, cancelable: true }));

  el.dispatchEvent(makePointer('pointerdown'));
  el.dispatchEvent(makeMouse('mousedown'));
  el.focus?.({ preventScroll: true });
  el.dispatchEvent(makePointer('pointerup'));
  el.dispatchEvent(makeMouse('mouseup'));
  if (typeof el.click === 'function') {
    el.click();
  } else {
    el.dispatchEvent(makeMouse('click'));
  }
}

export function hoverChip(chip: MinimalElement): void {
  const makeMouse = (type: string, bubbles: boolean) =>
    typeof MouseEvent === 'function'
      ? new MouseEvent(type, { bubbles, cancelable: false })
      : new Event(type, { bubbles, cancelable: false });
  chip.dispatchEvent(makeMouse('mouseenter', false));
  chip.dispatchEvent(makeMouse('mouseover', true));
}

export async function removeComposeRecipient(opts: {
  dialog: MinimalElement;
  keyLabel: string;
  waitMs?: (ms: number) => Promise<void>;
  sendBackspace?: (target: MinimalElement) => void;
  markAction?: () => void;
  clickEl?: (el: MinimalElement, coords?: { x: number; y: number }) => void;
  hitTestPoint?: (x: number, y: number) => MinimalElement | null;
}): Promise<RemoveRecipientOutcome> {
  const wait = opts.waitMs ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const click = opts.clickEl ?? ((el: MinimalElement) => dispatchFullMouseClick(el));
  const mark = opts.markAction ?? (() => {});
  let expandedHeader = false;

  // Step 1: If Gmail collapsed the To row into a summary bar (.aoD.hl / .oL.aDm), expand it first!
  let chips = findRecipientChips(getTargetHeaderScope(opts.dialog));
  if (chips.length === 0) chips = findRecipientChips(opts.dialog);
  if (chips.length === 0) {
    const collapsed = findCollapsedRecipientBar(opts.dialog);
    if (collapsed) {
      mark();
      click(collapsed);
      expandedHeader = true;
      await wait(160);
      chips = findRecipientChips(getTargetHeaderScope(opts.dialog));
      if (chips.length === 0) chips = findRecipientChips(opts.dialog);
    }
  }

  // Always measure across the full compose dialog if header scope didn't hold chips
  const measureScope =
    findRecipientChips(getTargetHeaderScope(opts.dialog)).length > 0
      ? getTargetHeaderScope(opts.dialog)
      : opts.dialog;
  const beforeCount = findRecipientChips(measureScope).length;

  if (beforeCount === 0) {
    return {
      ok: false,
      attempted: expandedHeader,
      expandedHeader,
      beforeCount: 0,
      afterCount: 0,
      message: expandedHeader
        ? `Expanded the collapsed Recipients row, but no recipient chip was found. Click the recipient chip's "x" button directly.`
        : `No recipient chip found to remove in this compose dialog.`,
    };
  }

  // Step 2: Climb from inner span[email] to the full rounded pill so sibling "x" buttons are included
  const chipList = findRecipientChips(measureScope);
  const targetChip = chipList[chipList.length - 1]!;
  const pill = getChipPillContainer(targetChip, opts.dialog);
  hoverChip(pill);
  hoverChip(targetChip);
  await wait(40);

  const removeBtn =
    findChipRemoveButton(pill) ??
    findChipRemoveButton(targetChip) ??
    findChipRemoveButton(measureScope);

  if (removeBtn) {
    mark();
    click(removeBtn);
    await wait(100);
    const afterCount = findRecipientChips(measureScope).length;
    if (afterCount < beforeCount) {
      return {
        ok: true,
        attempted: true,
        expandedHeader,
        beforeCount,
        afterCount,
        message: `Removed recipient chip (${afterCount} left)${expandedHeader ? ' after expanding collapsed To row' : ''}`,
      };
    }
  }

  // Step 3: Geometry hit-test on the right edge of the blue chip pill where Gmail draws the "x" icon
  const pillRect = pill.getBoundingClientRect?.();
  if (opts.hitTestPoint && pillRect && pillRect.width >= 60 && pillRect.height >= 16 && pillRect.height <= 56) {
    const cy = pillRect.top + pillRect.height / 2;
    for (const inset of [14, 10, 19, 24]) {
      const hx = pillRect.left + pillRect.width - inset;
      const hit = opts.hitTestPoint(hx, cy);
      if (!hit || hit === pill || hit.matches('tr, td, form, [role="dialog"]')) continue;
      mark();
      click(hit, { x: hx, y: cy });
      await wait(100);
      const afterCount = findRecipientChips(measureScope).length;
      if (afterCount < beforeCount) {
        return {
          ok: true,
          attempted: true,
          expandedHeader,
          beforeCount,
          afterCount,
          message: `Removed recipient chip via right-edge "x" click (${afterCount} left)`,
        };
      }
    }
  }

  // Step 4: Fallback — try Backspace on the chip if provided, and verify count dropped
  if (opts.sendBackspace) {
    mark();
    opts.sendBackspace(pill);
    await wait(80);
    const afterCount = findRecipientChips(measureScope).length;
    if (afterCount < beforeCount) {
      return {
        ok: true,
        attempted: true,
        expandedHeader,
        beforeCount,
        afterCount,
        message: `Removed recipient chip via ${opts.keyLabel} (${afterCount} left)`,
      };
    }
  }

  const finalCount = findRecipientChips(measureScope).length;
  return {
    ok: false,
    attempted: true,
    expandedHeader,
    beforeCount,
    afterCount: finalCount,
    message: `Could not remove recipient chip (${finalCount} still present). Chip DOM: ${describeChipForDiagnostics(pill)}`,
  };
}
