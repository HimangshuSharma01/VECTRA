import type { ActionExecResult } from '../../shared/types';
import { visualGuide } from '../cursor';
import {
  dispatchKeyCombo,
  isEditableElement,
  markAgentAction,
  setNativeInputValue,
} from './dom-primitives';

export function getCanvasFingerprint(canvas: HTMLCanvasElement): string | null {
  try {
    // Excalidraw renders committed shapes on the static canvas underneath the interactive overlay.
    // Use 256x256 so even small standalone text labels like "NP" produce a distinct hash!
    const renderCanvas =
      document.querySelector<HTMLCanvasElement>('canvas.excalidraw__canvas.static') ?? canvas;
    if (renderCanvas.width === 0 || renderCanvas.height === 0) return null;
    const probe = document.createElement('canvas');
    probe.width = 256;
    probe.height = 256;
    const ctx = probe.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(renderCanvas, 0, 0, 256, 256);
    const data = ctx.getImageData(0, 0, 256, 256).data;
    let hash = 2166136261;
    for (let i = 0; i < data.length; i += 4) {
      hash ^= (data[i]! << 16) ^ (data[i + 1]! << 8) ^ data[i + 2]! ^ (data[i + 3]! << 24);
      hash = Math.imul(hash, 16777619);
    }
    return `${hash >>> 0}:${data.length}`;
  } catch {
    return null;
  }
}

export function findPrimaryCanvas(): HTMLCanvasElement | null {
  const interactiveExcali = document.querySelector<HTMLCanvasElement>(
    'canvas.excalidraw__canvas.interactive'
  );
  if (interactiveExcali) {
    const r = interactiveExcali.getBoundingClientRect();
    if (r.width > 120 && r.height > 120) return interactiveExcali;
  }
  const canvases = Array.from(
    document.querySelectorAll<HTMLCanvasElement>('canvas.excalidraw__canvas, canvas')
  ).filter((c) => {
    const r = c.getBoundingClientRect();
    return r.width > 160 && r.height > 120 && r.bottom > 0 && r.top < window.innerHeight;
  });
  canvases.sort((a, b) => {
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    return rb.width * rb.height - ra.width * ra.height;
  });
  return canvases[0] ?? null;
}

const TOOL_SPEC: Record<string, { labelRe: RegExp; key: string }> = {
  select: { labelRe: /\bselection\b|\bselect\b/i, key: 'v' },
  hand: { labelRe: /\bhand\b|\bpan\b/i, key: 'h' },
  rectangle: { labelRe: /\brectangle\b/i, key: 'r' },
  ellipse: { labelRe: /\bellipse\b|\bcircle\b/i, key: 'o' },
  diamond: { labelRe: /\bdiamond\b/i, key: 'd' },
  arrow: { labelRe: /\barrow\b/i, key: 'a' },
  line: { labelRe: /\bline\b/i, key: 'l' },
  pen: { labelRe: /\bfreedraw\b|\bdraw\b|\bpencil\b|\bpen\b/i, key: 'p' },
  text: { labelRe: /\btext\b/i, key: 't' },
};

export async function dispatchCanvasWheelPan(
  canvas: HTMLCanvasElement,
  totalDeltaX: number,
  totalDeltaY: number
): Promise<void> {
  const r = canvas.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const steps = 6;
  const stepX = totalDeltaX / steps;
  const stepY = totalDeltaY / steps;
  markAgentAction();
  for (let i = 0; i < steps; i++) {
    canvas.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: cx,
        clientY: cy,
        deltaX: stepX,
        deltaY: stepY,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      })
    );
    await new Promise((res) => setTimeout(res, 18));
  }
  await new Promise((res) => setTimeout(res, 80));
}

export function findExcalidrawZoomButton(kind: 'in' | 'out' | 'reset'): HTMLButtonElement | null {
  const selectors: Record<'in' | 'out' | 'reset', string[]> = {
    in: ['button[aria-label*="Zoom in" i]', '[data-testid="zoom-in-button"]', 'button[title*="Zoom in" i]'],
    out: ['button[aria-label*="Zoom out" i]', '[data-testid="zoom-out-button"]', 'button[title*="Zoom out" i]'],
    reset: ['button[aria-label*="Reset zoom" i]', '[data-testid="reset-zoom-button"]', 'button[title*="Reset zoom" i]'],
  };
  for (const sel of selectors[kind]) {
    const btn = document.querySelector<HTMLButtonElement>(sel);
    if (btn) return btn;
  }
  if (kind === 'reset') {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button'));
    const pctBtn = buttons.find((b) => {
      const r = b.getBoundingClientRect();
      if (r.width < 20 || r.height < 16 || r.top < window.innerHeight * 0.65) return false;
      return /^\d{1,3}%$/.test((b.innerText ?? '').trim());
    });
    if (pctBtn) return pctBtn;
  }
  return null;
}

export function readExcalidrawZoomPct(): number | null {
  const resetBtn = findExcalidrawZoomButton('reset');
  const txt = `${resetBtn?.innerText ?? ''} ${resetBtn?.getAttribute('aria-label') ?? ''}`;
  const m = /(\d{1,4})\s*%/.exec(txt);
  return m?.[1] ? Number(m[1]) : null;
}

export async function prepareExcalidrawCanvasCenter(canvas: HTMLCanvasElement): Promise<{ cx: number; cy: number }> {
  const zoomPct = readExcalidrawZoomPct();
  // Never paste images or diagrams onto a tiny 10% zoomed-out or overly zoomed-in canvas
  if (zoomPct !== null && (zoomPct < 45 || zoomPct > 180)) {
    const resetBtn = findExcalidrawZoomButton('reset');
    if (resetBtn) {
      markAgentAction();
      resetBtn.click();
      await new Promise((r) => setTimeout(r, 110));
    }
  }
  const r = canvas.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  // Excalidraw pastes clipboard images & scenes at the last pointermove position (defaults to 0,0!)
  markAgentAction();
  canvas.dispatchEvent(new PointerEvent('pointermove', makePointerInit(cx, cy, 0)));
  canvas.dispatchEvent(new MouseEvent('mousemove', makePointerInit(cx, cy, 0)));
  await new Promise((r) => setTimeout(r, 30));
  return { cx, cy };
}

export async function clickExcalidrawContextMenuItem(
  canvas: HTMLCanvasElement,
  labelPattern: RegExp
): Promise<boolean> {
  const r = canvas.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  markAgentAction();
  canvas.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: cx,
      clientY: cy,
      button: 2,
    })
  );
  await new Promise((res) => setTimeout(res, 110));

  const items = Array.from(
    document.querySelectorAll<HTMLElement>(
      '.context-menu button, .context-menu [role="menuitem"], .context-menu-item, [role="menuitem"]'
    )
  ).filter((el) => !el.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root'));
  const target = items.find((el) => labelPattern.test((el.innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim()));
  if (target) {
    markAgentAction();
    target.click();
    await new Promise((res) => setTimeout(res, 140));
    return true;
  }
  markAgentAction();
  dispatchKeyCombo(document.activeElement ?? canvas, 'Escape');
  await new Promise((res) => setTimeout(res, 60));
  return false;
}

export function dispatchShiftDigitShortcut(canvas: HTMLCanvasElement, digit: '1' | '2'): void {
  const key = digit === '1' ? '!' : '@';
  const keyCode = digit === '1' ? 49 : 50;
  const init: KeyboardEventInit = {
    key,
    code: `Digit${digit}`,
    keyCode,
    which: keyCode,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  };
  markAgentAction();
  canvas.dispatchEvent(new KeyboardEvent('keydown', init));
  canvas.dispatchEvent(new KeyboardEvent('keyup', init));
}

export async function controlExcalidrawCanvasView(
  canvas: HTMLCanvasElement,
  mode: 'in' | 'out' | 'reset' | 'fit' | 'selection'
): Promise<ActionExecResult> {
  await exitCanvasTextEditor();
  const beforePct = readExcalidrawZoomPct();
  const beforeFp = getCanvasFingerprint(canvas);

  if (mode === 'reset') {
    const btn = findExcalidrawZoomButton('reset');
    if (btn) {
      markAgentAction();
      btn.click();
      await new Promise((r) => setTimeout(r, 120));
      const pct = readExcalidrawZoomPct();
      return { ok: true, message: `Reset Excalidraw canvas zoom to ${pct ?? 100}%` };
    }
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
    markAgentAction();
    dispatchKeyCombo(canvas, '0', [isMac ? 'meta' : 'ctrl']);
    await new Promise((r) => setTimeout(r, 120));
    return { ok: true, message: `Reset Excalidraw canvas zoom (${readExcalidrawZoomPct() ?? 100}%)` };
  }

  if (mode === 'in' || mode === 'out') {
    const btn = findExcalidrawZoomButton(mode);
    if (btn) {
      markAgentAction();
      btn.click();
      await new Promise((r) => setTimeout(r, 100));
      return {
        ok: true,
        message: `Zoomed Excalidraw canvas ${mode} (${readExcalidrawZoomPct() ?? '?'}%)`,
      };
    }
    const r = canvas.getBoundingClientRect();
    markAgentAction();
    canvas.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
        ctrlKey: true,
        deltaY: mode === 'in' ? -240 : 240,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      })
    );
    await new Promise((r) => setTimeout(r, 120));
    return { ok: true, message: `Zoomed Excalidraw canvas ${mode} (${readExcalidrawZoomPct() ?? '?'}%)` };
  }

  const changedSinceStart = () => {
    const afterPct = readExcalidrawZoomPct();
    const afterFp = getCanvasFingerprint(canvas);
    return (
      (beforePct !== null && afterPct !== null && afterPct !== beforePct) ||
      Boolean(beforeFp && afterFp && afterFp !== beforeFp)
    );
  };

  if (mode === 'selection') {
    dispatchShiftDigitShortcut(canvas, '2');
    await new Promise((r) => setTimeout(r, 140));
    if (changedSinceStart()) {
      return {
        ok: true,
        message: `Focused selected object on Excalidraw (${readExcalidrawZoomPct() ?? '?'}% zoom)`,
      };
    }
    const clickedSel = await clickExcalidrawContextMenuItem(canvas, /^zoom\s+to\s+selection$/i);
    if (clickedSel && changedSinceStart()) {
      return {
        ok: true,
        message: `Focused selected object on Excalidraw (${readExcalidrawZoomPct() ?? '?'}% zoom)`,
      };
    }
    // Nothing selected or already centered — fall back automatically to Zoom to Fit so all content is visible!
  }

  dispatchShiftDigitShortcut(canvas, '1');
  await new Promise((r) => setTimeout(r, 150));
  if (!changedSinceStart()) {
    await clickExcalidrawContextMenuItem(canvas, /^zoom\s+to\s+fit$/i);
    await new Promise((r) => setTimeout(r, 120));
  }
  const finalPct = readExcalidrawZoomPct();
  return {
    ok: true,
    message:
      mode === 'selection'
        ? `Centered canvas content in view${finalPct !== null ? ` (${finalPct}% zoom)` : ''}`
        : `Fitted entire Excalidraw drawing into view${finalPct !== null ? ` (${finalPct}% zoom)` : ''}`,
  };
}

export async function exitCanvasTextEditor(): Promise<void> {
  const excaliTa = document.querySelector<HTMLTextAreaElement>('textarea.excalidraw-wysiwyg');
  const active = document.activeElement;
  const target =
    excaliTa ??
    (active instanceof HTMLTextAreaElement ||
    active instanceof HTMLInputElement ||
    (active instanceof HTMLElement && active.isContentEditable)
      ? active
      : null);
  if (target) {
    markAgentAction();
    dispatchKeyCombo(target, 'Escape');
    target.blur();
    await new Promise((r) => setTimeout(r, 90));
  }
}

export async function clearExcalidrawCanvas(
  canvas: HTMLCanvasElement
): Promise<{ ok: boolean; alreadyEmpty: boolean }> {
  await exitCanvasTextEditor();
  const beforeFp = getCanvasFingerprint(canvas);
  const cr = canvas.getBoundingClientRect();
  const ccx = cr.left + cr.width / 2;
  const ccy = cr.top + cr.height / 2;
  markAgentAction();
  canvas.dispatchEvent(new PointerEvent('pointerdown', makePointerInit(ccx, ccy, 1)));
  canvas.dispatchEvent(new MouseEvent('mousedown', makePointerInit(ccx, ccy, 1)));
  canvas.dispatchEvent(new PointerEvent('pointerup', makePointerInit(ccx, ccy, 0)));
  canvas.dispatchEvent(new MouseEvent('mouseup', makePointerInit(ccx, ccy, 0)));
  canvas.focus?.({ preventScroll: true });
  await new Promise((r) => setTimeout(r, 45));

  const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
  const target = document.activeElement ?? canvas;
  markAgentAction();
  dispatchKeyCombo(target, 'a', [isMac ? 'meta' : 'ctrl']);
  await new Promise((r) => setTimeout(r, 40));
  markAgentAction();
  dispatchKeyCombo(target, 'Backspace');
  await new Promise((r) => setTimeout(r, 90));

  let afterFp = getCanvasFingerprint(canvas);
  if (beforeFp && afterFp && beforeFp === afterFp) {
    markAgentAction();
    dispatchKeyCombo(document.activeElement ?? canvas, 'Delete');
    await new Promise((r) => setTimeout(r, 80));
    afterFp = getCanvasFingerprint(canvas);
  }
  const changed = !beforeFp || !afterFp || beforeFp !== afterFp;
  return { ok: true, alreadyEmpty: !changed };
}

export async function selectCanvasTool(tool: string): Promise<void> {
  const spec = TOOL_SPEC[tool];
  if (!spec) return;
  await exitCanvasTextEditor();

  // 1. Prefer Excalidraw's exact toolbar test-id / radio input when present
  const testIdMatch = document.querySelector<HTMLElement>(
    `[data-testid="toolbar-${tool}"], input[type="radio"][aria-label*="${tool}" i]`
  );
  if (testIdMatch) {
    markAgentAction();
    testIdMatch.click();
    await new Promise((r) => setTimeout(r, 60));
    const selected =
      testIdMatch.getAttribute('aria-checked') === 'true' ||
      testIdMatch.classList.contains('active') ||
      (testIdMatch instanceof HTMLInputElement && testIdMatch.checked);
    if (selected) return;
  }

  // 2. Prefer clicking the real toolbar button/radio (works even if synthetic keydown is ignored)
  const controls = Array.from(
    document.querySelectorAll<HTMLElement>('button, [role="radio"], [role="button"], label')
  );
  const match = controls.find((el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 16 || r.height < 16 || r.width > 120 || r.height > 80) return false;
    if (r.bottom <= 0 || r.top >= window.innerHeight) return false;
    const hint = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`;
    return spec.labelRe.test(hint);
  });
  if (match) {
    markAgentAction();
    match.click();
    await new Promise((r) => setTimeout(r, 60));
    return;
  }

  // 3. Fallback to Excalidraw keyboard shortcut — NEVER fire single-letter hotkey while text editor is still open!
  if (document.querySelector('textarea.excalidraw-wysiwyg')) {
    return;
  }
  markAgentAction();
  dispatchKeyCombo(document.body, spec.key);
  await new Promise((r) => setTimeout(r, 60));
}

export function makePointerInit(x: number, y: number, buttons: number): PointerEventInit {
  return {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX: x,
    clientY: y,
    screenX: Math.round(x + window.screenX),
    screenY: Math.round(y + window.screenY),
    button: 0,
    buttons,
    width: 1,
    height: 1,
    pressure: buttons > 0 ? 0.5 : 0,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
  };
}

export async function performPointerDragPath(
  canvas: HTMLCanvasElement,
  points: Array<{ x: number; y: number }>,
  stepsPerSegment = 12
): Promise<void> {
  if (points.length < 2) return;
  const first = points[0]!;
  await visualGuide.moveTo(first.x, first.y, 'Draw');
  markAgentAction();

  canvas.dispatchEvent(new PointerEvent('pointermove', makePointerInit(first.x, first.y, 0)));
  canvas.dispatchEvent(new MouseEvent('mousemove', makePointerInit(first.x, first.y, 0)));
  canvas.dispatchEvent(new PointerEvent('pointerdown', makePointerInit(first.x, first.y, 1)));
  canvas.dispatchEvent(new MouseEvent('mousedown', makePointerInit(first.x, first.y, 1)));
  await new Promise((r) => setTimeout(r, 18));

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const segSteps = Math.max(2, Math.min(24, stepsPerSegment));
    for (let s = 1; s <= segSteps; s++) {
      const t = s / segSteps;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      markAgentAction();
      canvas.dispatchEvent(new PointerEvent('pointermove', makePointerInit(px, py, 1)));
      canvas.dispatchEvent(new MouseEvent('mousemove', makePointerInit(px, py, 1)));
      if (s % 2 === 0 || s === segSteps) {
        await new Promise((r) => setTimeout(r, 10));
      }
    }
  }

  const last = points[points.length - 1]!;
  markAgentAction();
  canvas.dispatchEvent(new PointerEvent('pointerup', makePointerInit(last.x, last.y, 0)));
  canvas.dispatchEvent(new MouseEvent('mouseup', makePointerInit(last.x, last.y, 0)));
  await visualGuide.moveTo(last.x, last.y, '');
  await new Promise((r) => setTimeout(r, 70));
}

export async function typeCanvasLabel(
  canvas: HTMLCanvasElement,
  cx: number,
  cy: number,
  label: string,
  isStandaloneText: boolean
): Promise<boolean> {
  const findEditor = (): HTMLElement | null => {
    const excaliTa = document.querySelector<HTMLTextAreaElement>('textarea.excalidraw-wysiwyg');
    if (excaliTa) return excaliTa;
    const active = document.activeElement;
    if (
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLInputElement ||
      (active instanceof HTMLElement && active.isContentEditable)
    ) {
      return active;
    }
    return null;
  };

  const waitForEditor = async (timeoutMs = 360): Promise<HTMLElement | null> => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ed = findEditor();
      if (ed) return ed;
      await new Promise((r) => setTimeout(r, 45));
    }
    return findEditor();
  };

  let editor: HTMLElement | null = null;
  if (isStandaloneText) {
    markAgentAction();
    canvas.dispatchEvent(new PointerEvent('pointermove', makePointerInit(cx, cy, 0)));
    canvas.dispatchEvent(new PointerEvent('pointerdown', makePointerInit(cx, cy, 1)));
    canvas.dispatchEvent(new MouseEvent('mousedown', makePointerInit(cx, cy, 1)));
    canvas.dispatchEvent(new PointerEvent('pointerup', makePointerInit(cx, cy, 0)));
    canvas.dispatchEvent(new MouseEvent('mouseup', makePointerInit(cx, cy, 0)));
    canvas.dispatchEvent(new MouseEvent('click', makePointerInit(cx, cy, 0)));
    editor = await waitForEditor(360);
    if (!editor) {
      // Retry once with double-click in case Excalidraw ignored the first single click
      markAgentAction();
      canvas.dispatchEvent(new MouseEvent('click', { ...makePointerInit(cx, cy, 0), detail: 1 }));
      canvas.dispatchEvent(new MouseEvent('click', { ...makePointerInit(cx, cy, 0), detail: 2 }));
      canvas.dispatchEvent(new MouseEvent('dblclick', { ...makePointerInit(cx, cy, 0), detail: 2 }));
      editor = await waitForEditor(260);
    }
  } else {
    // Excalidraw opens bound text inside the just-drawn shape on Enter
    markAgentAction();
    dispatchKeyCombo(document.activeElement ?? canvas, 'Enter');
    editor = await waitForEditor(180);
    if (!editor) {
      markAgentAction();
      canvas.dispatchEvent(new PointerEvent('pointermove', makePointerInit(cx, cy, 0)));
      canvas.dispatchEvent(new PointerEvent('pointerdown', makePointerInit(cx, cy, 1)));
      canvas.dispatchEvent(new MouseEvent('mousedown', makePointerInit(cx, cy, 1)));
      canvas.dispatchEvent(new PointerEvent('pointerup', makePointerInit(cx, cy, 0)));
      canvas.dispatchEvent(new MouseEvent('mouseup', makePointerInit(cx, cy, 0)));
      canvas.dispatchEvent(new MouseEvent('click', { ...makePointerInit(cx, cy, 0), detail: 1 }));
      canvas.dispatchEvent(new MouseEvent('click', { ...makePointerInit(cx, cy, 0), detail: 2 }));
      canvas.dispatchEvent(new MouseEvent('dblclick', { ...makePointerInit(cx, cy, 0), detail: 2 }));
      editor = await waitForEditor(280);
    }
  }

  if (!editor) return false;
  markAgentAction();
  editor.focus({ preventScroll: true });
  if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
    setNativeInputValue(editor, label);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    editor.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    document.execCommand?.('insertText', false, label);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }
  await new Promise((r) => setTimeout(r, 60));
  markAgentAction();
  dispatchKeyCombo(editor, 'Escape');
  editor.blur();
  await new Promise((r) => setTimeout(r, 60));
  return true;
}
