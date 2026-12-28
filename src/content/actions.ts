import {
  firstMeaningfulCodeSnippet,
  isCodeSnippetOrIntent,
  normalizeCodeForVerify,
} from '../shared/coding';
import { buildExcalidrawClipboardPayload } from '../shared/excalidraw';
import {
  detectHostOsFromHint,
  getKeyDescriptor,
  normalizeModifiersForOs,
  splitCombinedShortcut,
} from '../shared/keyboard';
import { planCanvasShapesLayout } from '../shared/media';
import { shouldSnapToElementCenter } from '../shared/matching';
import {
  dispatchFullMouseClick,
  findCollapsedRecipientBar,
  findRecipientChips,
  hoverChip,
  removeComposeRecipient,
  type MinimalElement,
} from '../shared/recipient-dom';
import {
  extractDetailTargetHints,
  isMetricOrStatusText,
  normalizeTextForMatch,
  scoreVisualTextCandidate,
} from '../shared/visual-target';
import type { ActionExecResult, AgentAction, ElementRect, MediaAttachment } from '../shared/types';
import { visualGuide } from './cursor';
import { resolveTargetElement } from './dom';

// Used by human-override detector so synthetic actions never trigger pause
let lastAgentActionTimestamp = 0;

export function wasRecentAgentAction(windowMs = 600): boolean {
  return performance.now() - lastAgentActionTimestamp < windowMs;
}

function markAgentAction(): void {
  lastAgentActionTimestamp = performance.now();
}

function normalizedBoxToRect(x: number, y: number, width = 140, height = 44): ElementRect {
  return {
    x: (x / 1000) * window.innerWidth,
    y: (y / 1000) * window.innerHeight,
    w: (width / 1000) * window.innerWidth,
    h: (height / 1000) * window.innerHeight,
  };
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
}

function dispatchKeyCombo(
  target: Element,
  key: string,
  modifiers: Array<'ctrl' | 'shift' | 'alt' | 'meta'> = []
): boolean {
  const desc = getKeyDescriptor(key);
  const init: KeyboardEventInit = {
    key: desc.key,
    code: desc.code,
    keyCode: desc.keyCode,
    which: desc.keyCode,
    bubbles: true,
    cancelable: true,
    ctrlKey: modifiers.includes('ctrl'),
    shiftKey: modifiers.includes('shift'),
    altKey: modifiers.includes('alt'),
    metaKey: modifiers.includes('meta'),
  };
  const notCancelled = target.dispatchEvent(new KeyboardEvent('keydown', init));
  if (desc.key.length === 1 || desc.key === 'Enter') {
    target.dispatchEvent(new KeyboardEvent('keypress', init));
  }
  target.dispatchEvent(new KeyboardEvent('keyup', init));
  return notCancelled;
}

function isEditableElement(el: Element | null): el is HTMLElement {
  if (!el) return false;
  if (el instanceof HTMLInputElement) {
    const nonText = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'hidden']);
    return !nonText.has(el.type.toLowerCase());
  }
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
}

const CODE_EDITOR_SELECTOR = '.ace_editor, .monaco-editor, .cm-editor, .CodeMirror';

function isSearchInput(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'search') return true;
  if (el.getAttribute('role') === 'searchbox') return true;
  const meta = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('placeholder') ?? ''} ${el.getAttribute('aria-placeholder') ?? ''} ${el.getAttribute('name') ?? ''} ${el.id}`.toLowerCase();
  if (/\b(search|query|find)\b/.test(meta)) return true;
  if (el.closest('[role="search"], yt-searchbox, ytd-searchbox')) return true;
  return Boolean(el.closest('header, nav') && el instanceof HTMLInputElement);
}

function isCodeIntent(text?: string, reason?: string): boolean {
  return isCodeSnippetOrIntent(text, reason, location.href);
}

function findCodeEditorContainer(hintEl?: Element | null): HTMLElement | null {
  if (hintEl) {
    if (hintEl.matches(CODE_EDITOR_SELECTOR)) return hintEl as HTMLElement;
    const enclosing = hintEl.closest(CODE_EDITOR_SELECTOR);
    if (enclosing instanceof HTMLElement) return enclosing;
    const nested = hintEl.querySelector(CODE_EDITOR_SELECTOR);
    if (nested instanceof HTMLElement) return nested;
  }
  const active = document.activeElement;
  if (active) {
    const activeEditor = active.closest(CODE_EDITOR_SELECTOR);
    if (activeEditor instanceof HTMLElement) return activeEditor;
  }
  const all = Array.from(document.querySelectorAll<HTMLElement>(CODE_EDITOR_SELECTOR)).filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 120 && r.height > 80 && r.bottom > 0 && r.top < window.innerHeight;
  });
  // Prefer the largest visible code editor on the page
  all.sort((a, b) => {
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    return rb.width * rb.height - ra.width * ra.height;
  });
  return all[0] ?? null;
}

function getCodeEditorKind(container: HTMLElement): string {
  if (container.matches('.ace_editor')) return 'Ace';
  if (container.matches('.monaco-editor')) return 'Monaco';
  if (container.matches('.cm-editor')) return 'CodeMirror 6';
  if (container.matches('.CodeMirror')) return 'CodeMirror';
  return 'code editor';
}

function findCodeEditorInput(container: HTMLElement): HTMLElement | null {
  const candidates = [
    container.querySelector<HTMLElement>('textarea.ace_text-input'),
    container.querySelector<HTMLElement>('textarea.inputarea'),
    container.querySelector<HTMLElement>('.cm-content[contenteditable="true"]'),
    container.querySelector<HTMLElement>('.CodeMirror textarea, textarea'),
    container.querySelector<HTMLElement>('[contenteditable="true"]'),
  ];
  return candidates.find((el): el is HTMLElement => el !== null) ?? null;
}

async function insertIntoCodeEditor(
  container: HTMLElement,
  text: string,
  clear: boolean,
  pressEnter: boolean
): Promise<ActionExecResult> {
  const kind = getCodeEditorKind(container);
  container.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  await new Promise((r) => setTimeout(r, 120));

  const viewportEl =
    container.querySelector<HTMLElement>('.ace_content, .view-lines, .cm-content, .CodeMirror-code') ??
    container;
  const vr = viewportEl.getBoundingClientRect();
  const clickX = vr.left + Math.min(80, Math.max(20, vr.width * 0.25));
  const clickY = vr.top + Math.min(60, Math.max(20, vr.height * 0.25));
  await visualGuide.moveTo(clickX, clickY, `Code (${kind})`);
  markAgentAction();
  visualGuide.typingHalo({ x: vr.left, y: vr.top, w: vr.width, h: vr.height });

  const evtInit: MouseEventInit = { bubbles: true, cancelable: true, view: window, clientX: clickX, clientY: clickY, button: 0 };
  viewportEl.dispatchEvent(new MouseEvent('mousedown', evtInit));
  viewportEl.dispatchEvent(new MouseEvent('mouseup', evtInit));
  viewportEl.click();
  await new Promise((r) => setTimeout(r, 80));

  const input = findCodeEditorInput(container) ?? (isEditableElement(document.activeElement) ? (document.activeElement as HTMLElement) : null);
  if (!input) {
    return {
      ok: false,
      message: `Found ${kind} container but could not locate its editable input. Click inside the editor and try again.`,
    };
  }
  input.focus({ preventScroll: true });

  // Always copy to clipboard as backup
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // ignore clipboard permission errors
  }

  const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
  if (clear) {
    markAgentAction();
    dispatchKeyCombo(input, 'a', [isMac ? 'meta' : 'ctrl']);
    try {
      document.execCommand?.('selectAll', false);
    } catch {
      // ignore
    }
    await new Promise((r) => setTimeout(r, 40));
    markAgentAction();
    dispatchKeyCombo(input, 'Backspace');
    await new Promise((r) => setTimeout(r, 40));
  }

  // Ace, Monaco, and CodeMirror handle synthetic paste events cleanly while preserving newlines/indentation
  let inserted = false;
  const snippet = firstMeaningfulCodeSnippet(text, 22);
  try {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const pasteEvt = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    markAgentAction();
    input.dispatchEvent(pasteEvt);
    await new Promise((r) => setTimeout(r, 140));
    const afterText = normalizeCodeForVerify(
      (container.innerText ?? '') + (input instanceof HTMLTextAreaElement ? input.value : '')
    );
    if (snippet && afterText.includes(snippet)) inserted = true;
  } catch {
    // fall through to execCommand
  }

  if (!inserted) {
    try {
      markAgentAction();
      input.focus({ preventScroll: true });
      document.execCommand?.('insertText', false, text);
      await new Promise((r) => setTimeout(r, 120));
      const afterText = normalizeCodeForVerify(
        (container.innerText ?? '') + (input instanceof HTMLTextAreaElement ? input.value : '')
      );
      if (!snippet || afterText.includes(snippet)) inserted = true;
    } catch {
      // ignore
    }
  }

  if (pressEnter) {
    markAgentAction();
    dispatchKeyCombo(input, 'Enter');
  }

  if (!inserted) {
    return {
      ok: false,
      message: `Could not verify code pasted into ${kind} editor (copied ${text.length} chars to clipboard — press ${isMac ? 'Cmd+V' : 'Ctrl+V'}).`,
    };
  }

  return {
    ok: true,
    message: `Wrote ${text.length} chars into ${kind} code editor`,
  };
}

function findEditableFallback(hintEl: Element | null, reason?: string, text?: string): HTMLElement | null {
  const inputQuery =
    'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, [contenteditable="true"]';

  // 0. If this is clearly code/IDE editing, NEVER fall back to a search bar or random header input
  if (isCodeIntent(text, reason) || hintEl?.closest(CODE_EDITOR_SELECTOR)) {
    const codeEditor = findCodeEditorContainer(hintEl);
    if (codeEditor) {
      return findCodeEditorInput(codeEditor);
    }
    return null;
  }

  if (hintEl) {
    // 1. Inside the clicked element (e.g. a search box wrapper div)
    const nested = hintEl.querySelector(inputQuery);
    if (isEditableElement(nested)) return nested;

    // 2. Inside the enclosing form or search component (e.g. user/model clicked YouTube's Search button!)
    const container = hintEl.closest('form, [role="search"], yt-searchbox, ytd-searchbox, header, nav, #side, aside');
    if (container) {
      const sibling = container.querySelector(inputQuery);
      if (isEditableElement(sibling)) return sibling;
    }
  }

  // 3. Match message compose boxes FIRST when reason implies texting/messaging/replying
  //    (never match "Search or start a new chat" — that belongs in search below!)
  const hintText = `${hintEl?.getAttribute('aria-label') ?? ''} ${hintEl?.getAttribute('aria-placeholder') ?? ''} ${hintEl?.getAttribute('title') ?? ''} ${(hintEl as HTMLElement | null)?.innerText ?? ''} ${reason ?? ''}`;
  if (/message|text|reply|compose|send|chat/i.test(hintText) && !/search|start a new chat|new chat/i.test(hintText)) {
    const composeSelectors = [
      'footer [contenteditable="true"]',
      '#main [contenteditable="true"]',
      '[contenteditable="true"][aria-placeholder*="message" i]',
      '[contenteditable="true"][aria-label*="message" i]',
      '[role="textbox"][aria-placeholder*="message" i]',
      '[role="textbox"][aria-label*="type" i]',
      'textarea[placeholder*="message" i]',
    ];
    for (const sel of composeSelectors) {
      const candidate = document.querySelector(sel);
      if (isEditableElement(candidate)) {
        const r = candidate.getBoundingClientRect();
        if (r.width > 20 && r.height > 10) return candidate;
      }
    }
  }

  // 4. Look for a visible search input on the page ONLY if the target or reason hints at searching
  if (/search|query|find|youtube|whatsapp|start a new chat|new chat/i.test(hintText)) {
    const searchSelectors = [
      '[contenteditable="true"][aria-label*="Search or start a new chat" i]',
      '[contenteditable="true"][aria-label*="Search" i]',
      '[contenteditable="true"][title*="Search" i]',
      '[contenteditable="true"][aria-placeholder*="Search" i]',
      '[contenteditable="true"][data-placeholder*="Search" i]',
      '[contenteditable="true"][data-tab="3"]',
      '[role="textbox"][aria-label*="Search" i]',
      '[role="textbox"][data-tab="3"]',
      'input[aria-label*="Search or start a new chat" i]',
      'input[placeholder*="Search or start a new chat" i]',
      'input[name="search_query"]',
      'input[type="search"]',
      'input[role="combobox"]',
      'input[aria-label*="search" i]',
      'input[placeholder*="search" i]',
      '#side [contenteditable="true"]',
      '#side input[type="text"]',
    ];
    for (const sel of searchSelectors) {
      const candidate = document.querySelector(sel);
      if (isEditableElement(candidate)) {
        const r = candidate.getBoundingClientRect();
        if (r.width > 20 && r.height > 10) return candidate;
      }
    }
  }

  // 5. Last fallback: non-search visible input only (never hijack a header search bar for arbitrary typing)
  const anyVisible = Array.from(document.querySelectorAll(inputQuery)).find((node) => {
    if (!isEditableElement(node) || isSearchInput(node)) return false;
    const r = node.getBoundingClientRect();
    return r.width > 40 && r.height > 12 && r.top >= 0 && r.top < window.innerHeight;
  });
  return isEditableElement(anyVisible ?? null) ? (anyVisible as HTMLElement) : null;
}

function getAssociatedInputLabel(el: Element): string {
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const labelText = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (labelText) return labelText.slice(0, 60);
  }
  if (el instanceof HTMLElement && el.id) {
    try {
      const forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent;
      const cleaned = forLabel?.replace(/\s+/g, ' ').trim();
      if (cleaned) return cleaned.slice(0, 60);
    } catch {
      // ignore selector escaping errors
    }
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    let cur: HTMLElement | null = el.parentElement;
    for (let depth = 0; cur && depth < 2; depth++) {
      const r = cur.getBoundingClientRect();
      if (r.height > 0 && r.height <= 72) {
        const cleaned = (cur.innerText ?? cur.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (cleaned && cleaned.length <= 60) return cleaned;
      }
      cur = cur.parentElement;
    }
  }
  return '';
}

function summarizeEl(el: Element | null): string {
  if (!el) return 'element';
  const text = (
    el.getAttribute('aria-label') ||
    el.getAttribute('aria-placeholder') ||
    el.getAttribute('data-placeholder') ||
    el.getAttribute('placeholder') ||
    el.getAttribute('title') ||
    getAssociatedInputLabel(el) ||
    (el as HTMLElement).innerText ||
    el.tagName
  )
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 60) || el.tagName.toLowerCase();
}

const VIDEO_FS_STYLE_ID = 'vectra-video-fs-style';
let videoFsEscWired = false;

function getFullscreenVideoHost(): HTMLElement | null {
  const yt = document.querySelector<HTMLElement>('#movie_player, .html5-video-player');
  if (yt) return yt;
  const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('video'))
    .filter((v) => {
      const r = v.getBoundingClientRect();
      return r.width >= 180 && r.height >= 100;
    })
    .sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
  const best = videos[0];
  if (!best) return null;
  return (best.closest('[data-a-target="video-player"], .video-player, .vp-video-wrapper') as HTMLElement | null) ?? best;
}

function exitVideoViewportFullscreen(): boolean {
  const hadStyle = Boolean(document.getElementById(VIDEO_FS_STYLE_ID));
  document.getElementById(VIDEO_FS_STYLE_ID)?.remove();
  document.querySelectorAll('[data-vectra-video-fs]').forEach((el) => {
    el.removeAttribute('data-vectra-video-fs');
  });
  return hadStyle;
}

function setVideoViewportFullscreen(mode: 'enter' | 'exit' | 'toggle'): {
  ok: boolean;
  active: boolean;
  message: string;
} {
  const currentlyActive = Boolean(document.getElementById(VIDEO_FS_STYLE_ID));
  const wantEnter = mode === 'enter' ? true : mode === 'exit' ? false : !currentlyActive;
  if (!wantEnter) {
    exitVideoViewportFullscreen();
    return { ok: true, active: false, message: 'Exited video full screen (vectra-fs:off)' };
  }
  const host = getFullscreenVideoHost();
  if (!host) {
    return { ok: false, active: false, message: 'No video player found on this page.' };
  }
  exitVideoViewportFullscreen();
  host.setAttribute('data-vectra-video-fs', '1');
  const style = document.createElement('style');
  style.id = VIDEO_FS_STYLE_ID;
  style.textContent = `
    html, body { overflow: hidden !important; }
    ytd-masthead, #masthead-container, #secondary, #below, tp-yt-app-drawer, #guide { display: none !important; }
    [data-vectra-video-fs="1"] {
      position: fixed !important;
      inset: 0 !important;
      width: 100vw !important;
      height: 100vh !important;
      max-width: none !important;
      max-height: none !important;
      margin: 0 !important;
      padding: 0 !important;
      z-index: 2147483640 !important;
      background: #000000 !important;
    }
    [data-vectra-video-fs="1"] .html5-video-container,
    [data-vectra-video-fs="1"] video,
    video[data-vectra-video-fs="1"] {
      width: 100vw !important;
      height: 100vh !important;
      left: 0 !important;
      top: 0 !important;
      object-fit: contain !important;
    }
  `;
  document.documentElement.appendChild(style);
  if (!videoFsEscWired) {
    videoFsEscWired = true;
    window.addEventListener(
      'keydown',
      (ev) => {
        if (ev.isTrusted && ev.key === 'Escape' && document.getElementById(VIDEO_FS_STYLE_ID)) {
          exitVideoViewportFullscreen();
        }
      },
      true
    );
  }
  return { ok: true, active: true, message: 'Entered video full screen (vectra-fs:on)' };
}

export async function executeContentAction(action: AgentAction): Promise<ActionExecResult> {
  markAgentAction();

  switch (action.type) {
    case 'click':
    case 'double_click': {
      const target = resolveTargetElement(action);
      if (!target.point) {
        return { ok: false, message: `Could not locate target for ${action.type}` };
      }
      // Synthetic clicks on YouTube's fullscreen button are blocked by Chrome's user-gesture rule.
      if (target.element?.closest('.ytp-fullscreen-button')) {
        const fsRes = setVideoViewportFullscreen('toggle');
        return { ok: fsRes.ok, message: fsRes.message };
      }
      if (target.element) {
        const preRect = target.element.getBoundingClientRect();
        const isOffscreen =
          preRect.bottom < 0 ||
          preRect.top > window.innerHeight ||
          preRect.right < 0 ||
          preRect.left > window.innerWidth;
        if (target.matchedBy === 'id' || target.matchedBy === 'label' || isOffscreen) {
          target.element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
          await new Promise((r) => setTimeout(r, 120));
        }
      }
      const r = target.element?.getBoundingClientRect();
      const elRect = r ? { w: r.width, h: r.height } : null;
      const snapCenter = r && shouldSnapToElementCenter({ matchedBy: target.matchedBy, rect: elRect });
      const px = snapCenter ? r.left + r.width / 2 : target.point.x;
      const py = snapCenter ? r.top + r.height / 2 : target.point.y;

      await visualGuide.moveTo(px, py, action.type === 'double_click' ? 'Double-click' : 'Click');
      markAgentAction();
      visualGuide.clickRipple(px, py);

      const rawEl = target.element ?? document.elementFromPoint(px, py);
      if (!rawEl) return { ok: false, message: 'No element at target coordinates' };
      // If clicking directly on a Gmail recipient chip when the action reason/label asks to remove/delete it,
      // invoke removeComposeRecipient() so we hit the actual right-edge "x" icon instead of only selecting the chip blue!
      if (
        action.type === 'click' &&
        /mail\.google\.com/i.test(location.hostname) &&
        /\b(remove|delete|close|x)\b/i.test(`${action.reason ?? ''} ${action.label ?? ''}`)
      ) {
        const composeDialog = rawEl.closest('[role="dialog"], form');
        const onChip = rawEl.closest('.vR, .afV, [data-hovercard-id], [email]');
        if (composeDialog && onChip) {
          const outcome = await removeComposeRecipient({
            dialog: composeDialog as unknown as MinimalElement,
            keyLabel: 'click',
            markAction: markAgentAction,
            clickEl: (btn) => dispatchFullMouseClick(btn),
            hitTestPoint: (hx, hy) => document.elementFromPoint(hx, hy) as unknown as MinimalElement | null,
            sendBackspace: (chip) => {
              hoverChip(chip);
              dispatchKeyCombo(chip as unknown as Element, 'Backspace');
            },
          });
          return { ok: outcome.ok, message: outcome.message };
        }
      }
      // Never claim success clicking blindly onto a cross-origin dialog iframe (e.g. Gmail "Select contacts")
      if (rawEl.tagName === 'IFRAME') {
        let canAccess = false;
        try {
          canAccess = Boolean((rawEl as HTMLIFrameElement).contentDocument);
        } catch {
          canAccess = false;
        }
        if (!canAccess) {
          return {
            ok: false,
            message:
              'Target is inside a cross-origin dialog/iframe (e.g. Select contacts) whose buttons cannot be clicked via DOM — press Escape to close it instead of clicking behind it.',
          };
        }
      }
      // On autocomplete dropdowns (e.g. Gmail To recipients), dispatch on the [role="option"] container
      // so the full contact chip commits instead of leaving raw partial text.
      const optionContainer = rawEl.closest('[role="option"]');
      const el = optionContainer ?? rawEl;

      // If clicking a Gmail/PeopleKit recipient chip remove button, hover parent chip first & track chip count
      const chipContainer = el.closest('.vR, .afV, [data-hovercard-id], [email]');
      const chipScope =
        chipContainer?.closest('tr, .aoD, .aGb, .oL, [name="to"], form, [role="dialog"]') ??
        chipContainer?.parentElement ??
        null;
      const removeHint = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('data-tooltip') ?? ''} ${el.getAttribute('title') ?? ''}`;
      const isChipRemoveClick =
        Boolean(chipContainer) &&
        (el.matches('.vM') ||
          /\b(remove|delete|clear)\b/i.test(removeHint) ||
          (Boolean(el.closest('.vR, .afV')) &&
            el.getAttribute('role') === 'button' &&
            !removeHint.trim()));
      const chipsBeforeClick =
        isChipRemoveClick && chipScope
          ? chipScope.querySelectorAll('.vR, .afV, [data-hovercard-id], [email]').length
          : 0;
      if (isChipRemoveClick && chipContainer) {
        chipContainer.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
        chipContainer.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      }

      // Capture label BEFORE clicking so toggle buttons (Pause↔Play, Mute↔Unmute, Like↔Unlike)
      // report what was actually clicked and its new state — preventing LLMs from toggling back!
      const beforeLabel = summarizeEl(el);

      const button = action.type === 'click' && action.button === 'right' ? 2 : 0;
      const evtInit: MouseEventInit = {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: px,
        clientY: py,
        button,
      };
      el.dispatchEvent(new PointerEvent('pointerdown', { ...evtInit, pointerType: 'mouse' }));
      el.dispatchEvent(new MouseEvent('mousedown', evtInit));
      if (el instanceof HTMLElement) el.focus({ preventScroll: true });
      el.dispatchEvent(new PointerEvent('pointerup', { ...evtInit, pointerType: 'mouse' }));
      el.dispatchEvent(new MouseEvent('mouseup', evtInit));

      if (button === 2) {
        el.dispatchEvent(new MouseEvent('contextmenu', evtInit));
      } else if (action.type === 'double_click') {
        el.dispatchEvent(new MouseEvent('click', evtInit));
        el.dispatchEvent(new MouseEvent('click', { ...evtInit, detail: 2 }));
        el.dispatchEvent(new MouseEvent('dblclick', { ...evtInit, detail: 2 }));
      } else if (el instanceof HTMLElement) {
        el.click();
      } else {
        el.dispatchEvent(new MouseEvent('click', evtInit));
      }

      await new Promise((r) => setTimeout(r, 80));
      // If clicking a search wrapper/icon/placeholder (e.g. WhatsApp "Search or start a new chat")
      // did not transfer focus into the inner editable field, focus and click that editable directly.
      let focusedInnerEditable: HTMLElement | null = null;
      if (
        action.type === 'click' &&
        button === 0 &&
        !isEditableElement(el) &&
        !isEditableElement(document.activeElement)
      ) {
        const editableQuery =
          'input[type="text"], input[type="search"], input[role="textbox"], input:not([type]), [contenteditable="true"]';
        const isCompactWrapper =
          !/^(form|header|nav|main|body|html|section|aside)$/i.test(el.tagName) &&
          Boolean(r && r.height > 0 && r.height < 120);
        let nested: Element | null = isCompactWrapper ? el.querySelector(editableQuery) : null;
        if (!nested && /search or start a new chat|search input textbox|start a new chat/i.test(beforeLabel)) {
          const searchContainer =
            el.closest('[role="search"], yt-searchbox, ytd-searchbox, #side, aside, form') ??
            el.parentElement?.parentElement;
          const candidates = searchContainer ? Array.from(searchContainer.querySelectorAll(editableQuery)) : [];
          nested =
            candidates.find((c) => {
              if (!isEditableElement(c) || c.closest('#main, footer')) return false;
              const cr = c.getBoundingClientRect();
              return cr.width > 20 && cr.height > 10;
            }) ?? null;
        }
        if (isEditableElement(nested)) {
          const nr = nested.getBoundingClientRect();
          if (nr.width > 20 && nr.height > 10) {
            const nx = nr.left + Math.min(24, nr.width / 2);
            const ny = nr.top + nr.height / 2;
            const nInit: MouseEventInit = {
              bubbles: true,
              cancelable: true,
              view: window,
              clientX: nx,
              clientY: ny,
              button: 0,
            };
            markAgentAction();
            nested.dispatchEvent(new PointerEvent('pointerdown', { ...nInit, pointerType: 'mouse' }));
            nested.dispatchEvent(new MouseEvent('mousedown', nInit));
            nested.focus({ preventScroll: true });
            nested.dispatchEvent(new PointerEvent('pointerup', { ...nInit, pointerType: 'mouse' }));
            nested.dispatchEvent(new MouseEvent('mouseup', nInit));
            nested.click();
            focusedInnerEditable = nested;
            await new Promise((res) => setTimeout(res, 40));
          }
        }
      }
      // If clicking a navigation link while a search combobox/input stays focused (e.g. YouTube SPA),
      // dismiss the lingering autocomplete popup so it doesn't cover the new content.
      if (el.closest('a[href]')) {
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active !== el &&
          (active instanceof HTMLInputElement || active.getAttribute('role') === 'combobox')
        ) {
          markAgentAction();
          dispatchKeyCombo(active, 'Escape');
          active.blur();
        }
      }
      const afterLabel = el.isConnected ? summarizeEl(el) : beforeLabel;
      if (isChipRemoveClick && chipScope) {
        const chipsAfterClick = chipScope.querySelectorAll('.vR, .afV, [data-hovercard-id], [email]').length;
        if (chipsAfterClick >= chipsBeforeClick && el.isConnected) {
          return {
            ok: false,
            message: `Clicked "${beforeLabel}", but the recipient chip is still present (${chipsAfterClick} remaining). Focus "To recipients" and press Backspace or remove it manually.`,
          };
        }
        return {
          ok: true,
          message: `Removed recipient chip ("${beforeLabel}") — ${chipsAfterClick} remaining`,
          targetText: beforeLabel,
        };
      }
      const isGmailToLink =
        /mail\.google\.com/i.test(location.hostname) &&
        /^to$/i.test(beforeLabel.trim()) &&
        Boolean(el.closest('[role="dialog"], form'));
      const collapsedParent =
        /mail\.google\.com/i.test(location.hostname)
          ? el.closest('.aoD.hl, .oL.aDm, [aria-label="Recipients" i]')
          : null;
      const expandedDialog = collapsedParent?.closest('[role="dialog"], form');
      const expandedChipCount = expandedDialog
        ? findRecipientChips(expandedDialog as unknown as MinimalElement).length
        : 0;
      const gmailHint = isGmailToLink
        ? ' (opened Select contacts dialog — press Escape to close if you only wanted to edit/remove a recipient)'
        : collapsedParent
          ? expandedChipCount > 0
            ? ` (expanded collapsed To row — ${expandedChipCount} recipient chip(s) now visible; click the chip's "Remove recipient" button or press Backspace)`
            : ' (clicked collapsed Recipients summary — verify whether the To input/chip expanded before pressing Backspace)'
          : '';
      const verb = action.type === 'double_click' ? 'Double-clicked' : 'Clicked';
      const stateChange =
        afterLabel && afterLabel !== beforeLabel ? ` (now "${afterLabel}")` : '';
      const focusNote = focusedInnerEditable ? ' and focused input' : '';

      return {
        ok: true,
        message: `${verb} "${beforeLabel}"${stateChange}${focusNote}${gmailHint}`,
        targetText: beforeLabel,
      };
    }

    case 'hover': {
      const target = resolveTargetElement(action);
      if (!target.point) return { ok: false, message: 'Could not locate hover target' };
      await visualGuide.moveTo(target.point.x, target.point.y, 'Hover');
      markAgentAction();
      const el = target.element ?? document.elementFromPoint(target.point.x, target.point.y);
      if (el) {
        el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: target.point.x, clientY: target.point.y }));
        el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: target.point.x, clientY: target.point.y }));
        el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, clientX: target.point.x, clientY: target.point.y }));
      }
      return { ok: true, message: `Hovered "${summarizeEl(el)}"` };
    }

    case 'type': {
      const target = resolveTargetElement(action);
      const wantsCode = isCodeIntent(action.text, action.reason);
      const codeContainer =
        target.element?.closest(CODE_EDITOR_SELECTOR) instanceof HTMLElement
          ? (target.element.closest(CODE_EDITOR_SELECTOR) as HTMLElement)
          : wantsCode
            ? findCodeEditorContainer(target.element)
            : null;

      // Dedicated Ace / Monaco / CodeMirror path — never leaks code into a Search bar!
      if (codeContainer && (wantsCode || !isSearchInput(target.element))) {
        return await insertIntoCodeEditor(
          codeContainer,
          action.text,
          action.clear !== false,
          Boolean(action.pressEnter)
        );
      }

      const rawTargetEl = (target.element ?? document.activeElement) as HTMLElement | null;
      let el: HTMLElement | null = rawTargetEl;
      if (!isEditableElement(el)) {
        // On Excalidraw, route text into the open wysiwyg textarea — OR deterministically select Text tool,
        // click the canvas, wait for textarea.excalidraw-wysiwyg, type, and commit so "write 'two'" never fails on a <button>!
        const excaliCanvas = document.querySelector<HTMLCanvasElement>('canvas.excalidraw__canvas');
        const excaliTa = document.querySelector<HTMLTextAreaElement>(
          'textarea.excalidraw-wysiwyg, .excalidraw-textEditorContainer textarea'
        );
        if (excaliTa) {
          el = excaliTa;
        } else if (
          excaliCanvas &&
          !wantsCode &&
          !rawTargetEl?.closest('.Modal, [role="dialog"]') &&
          (!rawTargetEl ||
            rawTargetEl === document.body ||
            rawTargetEl === document.documentElement ||
            rawTargetEl.tagName === 'CANVAS' ||
            (rawTargetEl.tagName === 'BUTTON' &&
              (/text/i.test(
                `${rawTargetEl.getAttribute('aria-label') ?? ''} ${rawTargetEl.getAttribute('title') ?? ''} ${rawTargetEl.textContent ?? ''}`
              ) ||
                Boolean(rawTargetEl.closest('.App-toolbar, .layer-ui__wrapper')))))
        ) {
          const cRect = excaliCanvas.getBoundingClientRect();
          const cx = Math.round(cRect.left + cRect.width * 0.5);
          const cy = Math.round(cRect.top + cRect.height * 0.45);
          await selectCanvasTool('text');
          let placed = await typeCanvasLabel(excaliCanvas, cx, cy, action.text, true);
          if (!placed) {
            await selectCanvasTool('selection');
            placed = await typeCanvasLabel(excaliCanvas, cx, cy, action.text, false);
          }
          if (placed) {
            return {
              ok: true,
              message: `Typed "${action.text.slice(0, 60)}" onto Excalidraw canvas`,
            };
          }
        }
        // Smart recovery: find the matching input, refusing to hijack search bars for code
        const recovered = findEditableFallback(rawTargetEl, action.reason, action.text);
        if (recovered) {
          el = recovered;
        }
      }
      if (!el) {
        return {
          ok: false,
          message: wantsCode
            ? 'Could not locate a code editor input — click inside the IDE/editor first.'
            : 'No matching input element found to type into.',
        };
      }
      // Hard anti-hijack guard: refuse to dump code into a search bar or header input
      if (wantsCode && isSearchInput(el)) {
        return {
          ok: false,
          message: `Refused to type code into search input "${summarizeEl(el)}" — select the code editor instead.`,
        };
      }

      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      const rect = el.getBoundingClientRect();
      await visualGuide.moveTo(rect.left + rect.width / 2, rect.top + rect.height / 2, 'Type');
      markAgentAction();
      visualGuide.typingHalo({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
      el.focus({ preventScroll: true });

      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const fieldLabel = summarizeEl(el);
        const cx = rect.left + Math.min(28, Math.max(8, rect.width * 0.25));
        const cy = rect.top + rect.height / 2;
        const clickInit: MouseEventInit = {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: cx,
          clientY: cy,
          button: 0,
        };
        // Click & focus first so SPA search bars (e.g. WhatsApp Web) activate search mode before typing
        markAgentAction();
        el.dispatchEvent(new PointerEvent('pointerdown', { ...clickInit, pointerType: 'mouse' }));
        el.dispatchEvent(new MouseEvent('mousedown', clickInit));
        el.focus({ preventScroll: true });
        el.dispatchEvent(new PointerEvent('pointerup', { ...clickInit, pointerType: 'mouse' }));
        el.dispatchEvent(new MouseEvent('mouseup', clickInit));
        el.dispatchEvent(new MouseEvent('click', clickInit));
        await new Promise((r) => setTimeout(r, 30));

        const nextVal = action.clear !== false ? action.text : `${el.value}${action.text}`;
        const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
        const expected = norm(action.text).slice(0, 30);

        setNativeInputValue(el, nextVal);
        el.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            inputType: action.clear !== false && !action.text ? 'deleteContentBackward' : 'insertText',
            data: action.text,
          })
        );
        el.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 50));

        if (expected && !norm(el.value).includes(expected)) {
          // Fallback for inputs that ignore setter overrides: native select/caret + execCommand
          el.focus({ preventScroll: true });
          if (action.clear !== false) {
            el.select();
          } else {
            const end = el.value.length;
            try {
              el.setSelectionRange(end, end);
            } catch {
              // ignore unsupported input types
            }
          }
          markAgentAction();
          try {
            document.execCommand?.('insertText', false, action.text);
          } catch {
            // ignore
          }
          await new Promise((r) => setTimeout(r, 50));
        }

        if (expected && !norm(el.value).includes(expected)) {
          return {
            ok: false,
            message: `Could not verify "${action.text.slice(0, 40)}" stayed in ${fieldLabel} (value is "${el.value.slice(0, 40)}").`,
          };
        }

        let enterNote = '';
        if (el.matches('textarea.excalidraw-wysiwyg, .excalidraw-textEditorContainer textarea')) {
          await new Promise((r) => setTimeout(r, 60));
          markAgentAction();
          dispatchKeyCombo(el, 'Escape');
          el.blur();
          return {
            ok: true,
            message: `Typed "${action.text.slice(0, 40)}" onto Excalidraw canvas`,
          };
        }

        if (action.pressEnter) {
          await new Promise((r) => setTimeout(r, 60));
          markAgentAction();
          const notCancelled = dispatchKeyCombo(el, 'Enter');
          const form = el.form;
          if (form && notCancelled) {
            try {
              form.requestSubmit();
            } catch {
              // ignore if no submit handler/constraint
            }
          }
          // Only dismiss lingering SPA autocomplete dropdown on YouTube search —
          // never send Escape to WhatsApp/Slack/Gmail/live-filter inputs where Escape CLEARS the search!
          const isYoutubeSearch =
            el instanceof HTMLInputElement &&
            (el.name === 'search_query' || Boolean(el.closest('yt-searchbox, ytd-searchbox')));
          if (isYoutubeSearch) {
            await new Promise((r) => setTimeout(r, 80));
            if (el.isConnected) {
              markAgentAction();
              dispatchKeyCombo(el, 'Escape');
              el.blur();
            }
          } else if (!form) {
            await new Promise((r) => setTimeout(r, 80));
            if (el.isConnected && !el.value.trim() && expected) {
              enterNote = ' (field cleared after Enter — check screen before continuing)';
            }
          }
        }
        return {
          ok: true,
          message: `Typed "${action.text.slice(0, 40)}" into ${fieldLabel}${action.pressEnter ? ' + Enter' : ''}${enterNote}`,
        };
      }

      if (el.isContentEditable) {
        // Click + focus first so Lexical/React editors (e.g. WhatsApp Web) activate internal selection.
        // Never assign el.textContent = '' directly — it destroys Lexical's tracked text node.
        const er = el.getBoundingClientRect();
        const cx = er.left + Math.min(28, Math.max(8, er.width * 0.2));
        const cy = er.top + er.height / 2;
        const clickInit: MouseEventInit = {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: cx,
          clientY: cy,
          button: 0,
        };
        markAgentAction();
        el.dispatchEvent(new PointerEvent('pointerdown', { ...clickInit, pointerType: 'mouse' }));
        el.dispatchEvent(new MouseEvent('mousedown', clickInit));
        el.focus({ preventScroll: true });
        el.dispatchEvent(new PointerEvent('pointerup', { ...clickInit, pointerType: 'mouse' }));
        el.dispatchEvent(new MouseEvent('mouseup', clickInit));
        el.dispatchEvent(new MouseEvent('click', clickInit));
        await new Promise((r) => setTimeout(r, 30));

        const selectEditorContents = (collapseToEnd: boolean) => {
          el.focus({ preventScroll: true });
          const sel = window.getSelection();
          if (!sel) return;
          const range = document.createRange();
          range.selectNodeContents(el);
          if (collapseToEnd) range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        };

        const norm = (s: string) => s.replace(/\u200b/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
        const want = norm(action.text).slice(0, 40);
        const hasText = () => !want || norm(el.textContent ?? '').includes(want);

        if (action.clear !== false) {
          selectEditorContents(false);
          markAgentAction();
          try {
            document.execCommand?.('delete', false);
          } catch {
            // ignore
          }
          await new Promise((r) => setTimeout(r, 20));
        }

        // 1. Native execCommand('insertText') — fires real beforeinput/input for Lexical/Slate/ProseMirror
        selectEditorContents(true);
        markAgentAction();
        try {
          document.execCommand?.('insertText', false, action.text);
        } catch {
          // ignore
        }
        await new Promise((r) => setTimeout(r, 60));

        // 2. Fallback: synthetic plain-text paste event (supported cleanly by Lexical/WhatsApp)
        if (!hasText()) {
          selectEditorContents(true);
          try {
            const dt = new DataTransfer();
            dt.setData('text/plain', action.text);
            const pasteEvt = new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              clipboardData: dt,
            });
            markAgentAction();
            el.dispatchEvent(pasteEvt);
          } catch {
            // ignore
          }
          await new Promise((r) => setTimeout(r, 80));
        }

        // 3. Fallback: beforeinput event + input event
        if (!hasText()) {
          selectEditorContents(true);
          try {
            markAgentAction();
            el.dispatchEvent(
              new InputEvent('beforeinput', {
                bubbles: true,
                cancelable: true,
                inputType: 'insertText',
                data: action.text,
              })
            );
          } catch {
            // ignore
          }
          await new Promise((r) => setTimeout(r, 40));
          const isLexical =
            el.hasAttribute('data-lexical-editor') || Boolean(el.closest('[data-lexical-editor]'));
          if (!hasText() && !isLexical) {
            el.textContent =
              action.clear !== false ? action.text : `${el.textContent ?? ''}${action.text}`;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            await new Promise((r) => setTimeout(r, 40));
          }
        }

        if (!hasText()) {
          return {
            ok: false,
            message: `Could not verify "${action.text.slice(0, 40)}" appeared inside ${summarizeEl(el)} — the editor rejected synthetic typing.`,
          };
        }

        if (action.pressEnter) {
          await new Promise((r) => setTimeout(r, 40));
          markAgentAction();
          dispatchKeyCombo(el, 'Enter');
        }
        return {
          ok: true,
          message: `Typed "${action.text.slice(0, 40)}" into ${summarizeEl(el)}${action.pressEnter ? ' + Enter' : ''}`,
        };
      }

      // Auto-expand YouTube's placeholder comment row ("Add a comment...") into the real contenteditable box
      const ytPlaceholder = el.closest<HTMLElement>('#placeholder-area, #simple-box, ytd-comment-simplebox-renderer');
      if (
        ytPlaceholder &&
        (el.matches('yt-formatted-string, #placeholder-area, #simplebox-placeholder') ||
          /add a comment/i.test(el.textContent ?? ''))
      ) {
        markAgentAction();
        const clickTarget = ytPlaceholder.querySelector<HTMLElement>('#placeholder-area, #simplebox-placeholder') ?? el;
        clickTarget.click();
        await new Promise((r) => setTimeout(r, 240));
        const liveInput =
          ytPlaceholder.querySelector<HTMLElement>('#contenteditable-root[contenteditable="true"]') ??
          document.querySelector<HTMLElement>('ytd-comment-simplebox-renderer #contenteditable-root[contenteditable="true"]');
        if (liveInput) {
          liveInput.focus();
          markAgentAction();
          try {
            document.execCommand('insertText', false, action.text);
          } catch {
            liveInput.textContent = action.text;
          }
          liveInput.dispatchEvent(new InputEvent('input', { bubbles: true, data: action.text }));
          const verified = (liveInput.textContent ?? '').includes(action.text.slice(0, 12));
          if (verified) {
            return {
              ok: true,
              message: `Typed "${action.text.slice(0, 40)}" into YouTube comment box`,
            };
          }
        }
      }

      return { ok: false, message: `Target <${el.tagName.toLowerCase()}> is not editable` };
    }

    case 'select': {
      const target = resolveTargetElement({ id: action.id });
      const el = target.element;
      if (!(el instanceof HTMLSelectElement)) {
        return { ok: false, message: `Element #${action.id} is not a dropdown <select>` };
      }
      const rect = el.getBoundingClientRect();
      await visualGuide.moveTo(rect.left + rect.width / 2, rect.top + rect.height / 2, 'Select');
      markAgentAction();

      const want = action.value.trim().toLowerCase();
      const option =
        Array.from(el.options).find((o) => o.value.toLowerCase() === want) ??
        Array.from(el.options).find((o) => o.text.trim().toLowerCase() === want) ??
        Array.from(el.options).find((o) => o.text.trim().toLowerCase().includes(want));

      if (!option) {
        return { ok: false, message: `Option "${action.value}" not found in dropdown` };
      }
      el.value = option.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, message: `Selected "${option.text}"` };
    }

    case 'scroll': {
      const amount = Math.max(120, Math.min(2000, action.amount ?? Math.round(window.innerHeight * 0.72)));
      visualGuide.scrollIndicator(action.direction);

      // Infinite canvas apps (Excalidraw) ignore window.scrollBy — pan smoothly via native WheelEvent!
      const excaliCanvas = document.querySelector<HTMLCanvasElement>('canvas.excalidraw__canvas');
      if (excaliCanvas) {
        const beforeFp = getCanvasFingerprint(excaliCanvas);
        const dx =
          action.direction === 'right'
            ? amount
            : action.direction === 'left'
              ? -amount
              : 0;
        const dy =
          action.direction === 'down' || action.direction === 'bottom'
            ? amount
            : action.direction === 'up' || action.direction === 'top'
              ? -amount
              : 0;
        await dispatchCanvasWheelPan(excaliCanvas, dx, dy);
        const afterFp = getCanvasFingerprint(excaliCanvas);
        const moved = !beforeFp || !afterFp || beforeFp !== afterFp;
        return moved
          ? { ok: true, message: `Panned canvas ${action.direction} (${amount}px)` }
          : { ok: false, message: `Canvas did not move when panning ${action.direction}` };
      }

      const isHoriz = action.direction === 'left' || action.direction === 'right';
      const canScrollInDir = (el: Element | Window, dir: string): boolean => {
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
      };

      const findPrimaryScrollContainer = (dir: string): Element | null => {
        const prioritySelectors = [
          '.kix-appview-editor',
          '.kix-appview-editor-container',
          '#viewerContainer',
          '.notion-scroller',
          '[data-testid="conversation-panel-body"]',
          '[role="main"]',
          'main',
        ];
        for (const sel of prioritySelectors) {
          for (const node of Array.from(document.querySelectorAll(sel))) {
            const r = node.getBoundingClientRect();
            if (r.width < 180 || r.height < 160 || !canScrollInDir(node, dir)) continue;
            const st = window.getComputedStyle(node);
            const ov = isHoriz ? st.overflowX : st.overflowY;
            if (ov === 'auto' || ov === 'scroll' || ov === 'overlay' || node.matches('.kix-appview-editor')) {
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
          if (r.width < 220 || r.height < 180 || area <= bestArea) continue;
          if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
          const st = window.getComputedStyle(node);
          const ov = isHoriz ? st.overflowX : st.overflowY;
          if (ov !== 'auto' && ov !== 'scroll' && ov !== 'overlay') continue;
          if (!canScrollInDir(node, dir)) continue;
          bestArea = area;
          bestEl = node;
        }
        return bestEl;
      };

      const readPos = (target: Window | Element) => {
        if (target === window) {
          const se = document.scrollingElement ?? document.documentElement;
          return {
            top: se.scrollTop,
            left: se.scrollLeft,
            maxTop: Math.max(0, se.scrollHeight - window.innerHeight),
            maxLeft: Math.max(0, se.scrollWidth - window.innerWidth),
          };
        }
        const e = target as HTMLElement;
        return {
          top: e.scrollTop,
          left: e.scrollLeft,
          maxTop: Math.max(0, e.scrollHeight - e.clientHeight),
          maxLeft: Math.max(0, e.scrollWidth - e.clientWidth),
        };
      };

      const applyScroll = (target: Window | Element, instant: boolean) => {
        const behavior: ScrollBehavior = instant ? 'instant' : 'smooth';
        if (action.direction === 'top') {
          target.scrollTo({ top: 0, behavior });
        } else if (action.direction === 'bottom') {
          const h =
            target === window
              ? (document.scrollingElement ?? document.documentElement).scrollHeight
              : (target as Element).scrollHeight;
          target.scrollTo({ top: h, behavior });
        } else {
          const dx = action.direction === 'right' ? amount : action.direction === 'left' ? -amount : 0;
          const dy = action.direction === 'down' ? amount : action.direction === 'up' ? -amount : 0;
          target.scrollBy({ left: dx, top: dy, behavior });
        }
      };

      const explicit = action.id !== undefined ? resolveTargetElement({ id: action.id }).element : null;
      let explicitScrollable: Element | null = null;
      if (explicit) {
        let cur: Element | null = explicit;
        while (cur && cur !== document.body && cur !== document.documentElement) {
          if (canScrollInDir(cur, action.direction)) {
            explicitScrollable = cur;
            break;
          }
          cur = cur.parentElement;
        }
      }

      const scrollTarget: Window | Element =
        explicitScrollable ??
        (canScrollInDir(window, action.direction) ? window : (findPrimaryScrollContainer(action.direction) ?? window));

      const before = readPos(scrollTarget);
      applyScroll(scrollTarget, false);
      await new Promise((r) => setTimeout(r, 340));
      let after = readPos(scrollTarget);
      let moved = Math.max(Math.abs(after.top - before.top), Math.abs(after.left - before.left));

      if (moved < 4 && canScrollInDir(scrollTarget, action.direction)) {
        applyScroll(scrollTarget, true);
        await new Promise((r) => setTimeout(r, 80));
        after = readPos(scrollTarget);
        moved = Math.max(Math.abs(after.top - before.top), Math.abs(after.left - before.left));
      }

      if (moved < 4 && scrollTarget === window) {
        const inner = findPrimaryScrollContainer(action.direction);
        if (inner) {
          const innerBefore = readPos(inner);
          applyScroll(inner, true);
          await new Promise((r) => setTimeout(r, 120));
          const innerAfter = readPos(inner);
          const innerMoved = Math.max(
            Math.abs(innerAfter.top - innerBefore.top),
            Math.abs(innerAfter.left - innerBefore.left)
          );
          if (innerMoved >= 4) {
            return { ok: true, message: `Scrolled ${action.direction} (${Math.round(innerMoved)}px)` };
          }
        }
      }

      if (moved < 4) {
        const hitEl: Element | null =
          scrollTarget instanceof Element
            ? scrollTarget
            : (document.querySelector('.kix-appview-editor') ??
                document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2));
        if (hitEl) {
          const r = hitEl.getBoundingClientRect();
          const dx = action.direction === 'right' ? amount : action.direction === 'left' ? -amount : 0;
          const dy =
            action.direction === 'down' || action.direction === 'bottom'
              ? amount
              : action.direction === 'up' || action.direction === 'top'
                ? -amount
                : 0;
          hitEl.dispatchEvent(
            new WheelEvent('wheel', {
              bubbles: true,
              cancelable: true,
              deltaX: dx,
              deltaY: dy,
              clientX: r.left + r.width / 2,
              clientY: r.top + r.height / 2,
            })
          );
          await new Promise((res) => setTimeout(res, 140));
          after = readPos(scrollTarget);
          moved = Math.max(Math.abs(after.top - before.top), Math.abs(after.left - before.left));
        }
      }

      if (moved >= 4) {
        return { ok: true, message: `Scrolled ${action.direction} (${Math.round(moved)}px)` };
      }

      const atTop = (action.direction === 'up' || action.direction === 'top') && after.top <= 2;
      const atBottom =
        (action.direction === 'down' || action.direction === 'bottom') && after.top >= after.maxTop - 2;
      if (after.maxTop > 20 && (atTop || atBottom)) {
        return { ok: true, message: `Already at the ${action.direction} of the page/document` };
      }
      return { ok: false, message: `Could not scroll ${action.direction} — no scrollable region moved.` };
    }

    case 'zoom': {
      const excaliCanvas = document.querySelector<HTMLCanvasElement>('canvas.excalidraw__canvas');
      if (!excaliCanvas) {
        return { ok: false, message: 'No Excalidraw canvas on this page.' };
      }
      const dir = action.direction ?? 'fit';
      return await controlExcalidrawCanvasView(excaliCanvas, dir);
    }

    case 'press': {
      const target = (document.activeElement as Element | null) ?? document.body;
      const hostOs = detectHostOsFromHint(
        (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
          navigator.platform,
        navigator.userAgent
      );
      const split = splitCombinedShortcut(action.key, action.modifiers ?? []);
      const inTerminal = Boolean(target.closest('.xterm, .terminal'));
      const mods = normalizeModifiersForOs(split.key, split.modifiers, hostOs, inTerminal);
      const normKey = split.key;
      const lowerKey = normKey.toLowerCase();
      const keyLabel = `${mods.length ? `${mods.join('+')}+` : ''}${normKey === ' ' ? 'Space' : normKey}`;
      const isPlainErase = (normKey === 'Backspace' || normKey === 'Delete') && mods.length === 0;
      const hasPrimaryMod =
        (mods.includes('ctrl') || mods.includes('meta')) && !mods.includes('alt');
      const hasShiftMod = mods.includes('shift');

      // Real execution for Cmd/Ctrl+A, C, X, V, Z, Y because Chrome ignores untrusted synthetic key events!
      if (hasPrimaryMod && !inTerminal && ['a', 'c', 'x', 'v', 'z', 'y'].includes(lowerKey)) {
        const isInputEl = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
        const isEditable = target instanceof HTMLElement && target.isContentEditable;
        const onCanvas = Boolean(document.querySelector('canvas.excalidraw__canvas, canvas'));

        if (lowerKey === 'a' && !hasShiftMod) {
          markAgentAction();
          dispatchKeyCombo(target, normKey, mods);
          if (isInputEl) {
            target.focus({ preventScroll: true });
            target.select();
            return { ok: true, message: `Selected all text (${target.value.length} chars) via ${keyLabel}` };
          }
          if (isEditable) {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(target);
            sel?.removeAllRanges();
            sel?.addRange(range);
            return {
              ok: true,
              message: `Selected all text (${(target.textContent ?? '').length} chars) via ${keyLabel}`,
            };
          }
          if (!onCanvas) {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(document.body);
            sel?.removeAllRanges();
            sel?.addRange(range);
            const len = (sel?.toString() ?? '').length;
            return { ok: true, message: `Selected all page text (${len} chars) via ${keyLabel}` };
          }
          return { ok: true, message: `Sent Select All (${keyLabel})` };
        }

        if (lowerKey === 'c' && !hasShiftMod) {
          markAgentAction();
          dispatchKeyCombo(target, normKey, mods);
          let selected = '';
          if (isInputEl) {
            const s = target.selectionStart ?? 0;
            const e = target.selectionEnd ?? 0;
            selected = target.value.slice(s, e);
          } else {
            selected = window.getSelection()?.toString() ?? '';
          }
          if (selected) {
            try {
              await navigator.clipboard.writeText(selected);
              return { ok: true, message: `Copied ${selected.length} chars via ${keyLabel}` };
            } catch {
              const ok = document.execCommand?.('copy') ?? false;
              return {
                ok,
                message: ok
                  ? `Copied ${selected.length} chars via ${keyLabel}`
                  : `Browser blocked clipboard write while copying ${selected.length} chars`,
              };
            }
          }
          if (onCanvas || document.querySelector('iframe.docs-texteventtarget-iframe')) {
            const ok = document.execCommand?.('copy') ?? true;
            return { ok, message: `Sent Copy (${keyLabel})` };
          }
          return {
            ok: false,
            message: `Nothing selected to copy — select text (${hostOs === 'mac' ? 'Cmd+A' : 'Ctrl+A'}) first.`,
          };
        }

        if (lowerKey === 'x' && !hasShiftMod) {
          markAgentAction();
          dispatchKeyCombo(target, normKey, mods);
          if (isInputEl) {
            const s = target.selectionStart ?? 0;
            const e = target.selectionEnd ?? 0;
            const selected = target.value.slice(s, e);
            if (!selected) {
              return { ok: false, message: 'Nothing selected to cut.' };
            }
            try {
              await navigator.clipboard.writeText(selected);
            } catch {
              document.execCommand?.('copy');
            }
            setNativeInputValue(target, target.value.slice(0, s) + target.value.slice(e));
            target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteByCut' }));
            target.dispatchEvent(new Event('change', { bubbles: true }));
            return { ok: true, message: `Cut ${selected.length} chars via ${keyLabel}` };
          }
          if (isEditable) {
            const selected = window.getSelection()?.toString() ?? '';
            if (!selected) return { ok: false, message: 'Nothing selected to cut.' };
            try {
              await navigator.clipboard.writeText(selected);
            } catch {
              // ignore
            }
            document.execCommand?.('delete', false);
            return { ok: true, message: `Cut ${selected.length} chars via ${keyLabel}` };
          }
          return { ok: false, message: 'Focus an editable input or editor before cutting.' };
        }

        if (lowerKey === 'v' && !hasShiftMod) {
          markAgentAction();
          let clipText = '';
          let canRead = false;
          try {
            const perm = await navigator.permissions?.query({ name: 'clipboard-read' as PermissionName });
            canRead = perm?.state === 'granted';
          } catch {
            canRead = false;
          }
          if (canRead) {
            clipText = await navigator.clipboard.readText().catch(() => '');
          }
          if (clipText) {
            if (isInputEl) {
              const s = target.selectionStart ?? target.value.length;
              const e = target.selectionEnd ?? target.value.length;
              setNativeInputValue(target, target.value.slice(0, s) + clipText + target.value.slice(e));
              target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
              target.dispatchEvent(new Event('change', { bubbles: true }));
              return { ok: true, message: `Pasted ${clipText.length} chars via ${keyLabel}` };
            }
            if (isEditable) {
              target.focus({ preventScroll: true });
              document.execCommand?.('insertText', false, clipText);
              return { ok: true, message: `Pasted ${clipText.length} chars via ${keyLabel}` };
            }
          }
          dispatchKeyCombo(target, normKey, mods);
          const execOk = document.execCommand?.('paste') ?? false;
          if (execOk || onCanvas) {
            return { ok: true, message: `Sent Paste (${keyLabel})` };
          }
          return {
            ok: false,
            message: `Chrome blocked reading clipboard text for ${keyLabel} (use paste_image for images, or grant clipboard permission).`,
          };
        }

        if (lowerKey === 'z' || lowerKey === 'y') {
          const isRedo = lowerKey === 'y' || hasShiftMod;
          markAgentAction();
          const beforeVal = isInputEl ? target.value : isEditable ? (target.textContent ?? '') : '';
          dispatchKeyCombo(target, normKey, mods);
          await new Promise((r) => setTimeout(r, 40));
          const afterVal = isInputEl ? target.value : isEditable ? (target.textContent ?? '') : '';
          if ((isInputEl || isEditable) && afterVal === beforeVal) {
            document.execCommand?.(isRedo ? 'redo' : 'undo', false);
          }
          return { ok: true, message: `${isRedo ? 'Redo' : 'Undo'} (${keyLabel})` };
        }
      }

      // Real Tab / Shift+Tab focus movement across visible controls
      if (normKey === 'Tab' && !hasPrimaryMod && !mods.includes('alt')) {
        markAgentAction();
        dispatchKeyCombo(target, normKey, mods);
        if (document.activeElement === target) {
          const tabbables = Array.from(
            document.querySelectorAll<HTMLElement>(
              'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )
          ).filter((el) => {
            if (el.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) return false;
            const r = el.getBoundingClientRect();
            return r.width > 4 && r.height > 4 && r.bottom > 0 && r.top < window.innerHeight;
          });
          const idx = tabbables.indexOf(target as HTMLElement);
          const nextIdx =
            idx === -1
              ? 0
              : (idx + (hasShiftMod ? -1 : 1) + tabbables.length) % tabbables.length;
          tabbables[nextIdx]?.focus();
        }
        return { ok: true, message: `Pressed ${keyLabel}` };
      }

      // Untrusted synthetic Backspace/Delete key events do NOT mutate inputs in Chrome,
      // so execute the real edit/chip-removal and verify the field actually changed!
      if (isPlainErase && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
        const beforeVal = target.value;
        dispatchKeyCombo(target, action.key, action.modifiers);
        await new Promise((r) => setTimeout(r, 40));

        if (beforeVal.length > 0 && target.value === beforeVal) {
          const start = target.selectionStart ?? beforeVal.length;
          const end = target.selectionEnd ?? beforeVal.length;
          let nextVal = beforeVal;
          if (start !== end) {
            nextVal = beforeVal.slice(0, start) + beforeVal.slice(end);
          } else if (action.key === 'Backspace' && start > 0) {
            nextVal = beforeVal.slice(0, start - 1) + beforeVal.slice(start);
          } else if (action.key === 'Delete' && end < beforeVal.length) {
            nextVal = beforeVal.slice(0, end) + beforeVal.slice(end + 1);
          }
          setNativeInputValue(target, nextVal);
          target.dispatchEvent(
            new InputEvent('input', {
              bubbles: true,
              cancelable: true,
              inputType: action.key === 'Delete' ? 'deleteContentForward' : 'deleteContentBackward',
            })
          );
          target.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 40));
          return {
            ok: target.value !== beforeVal,
            message: target.value
              ? `Pressed ${action.key} (field now "${target.value.slice(0, 40)}")`
              : `Pressed ${action.key} (field is now empty)`,
          };
        }

        // Empty <input> beside a recipient chip (e.g. Gmail Compose "To" field):
        // click the real chip remove ("x") button using full pointer+mouse events and verify removal!
        if (beforeVal.length === 0) {
          const dialog = target.closest('[role="dialog"], form');
          if (dialog && (/mail\.google\.com/i.test(location.hostname) || findRecipientChips(dialog as unknown as MinimalElement).length > 0)) {
            const outcome = await removeComposeRecipient({
              dialog: dialog as unknown as MinimalElement,
              keyLabel: action.key,
              markAction: markAgentAction,
              clickEl: (btn) => dispatchFullMouseClick(btn),
              hitTestPoint: (hx, hy) => document.elementFromPoint(hx, hy) as unknown as MinimalElement | null,
              sendBackspace: () => {
                dispatchKeyCombo(target, action.key, action.modifiers);
                dispatchKeyCombo(target, action.key, action.modifiers);
              },
            });
            return { ok: outcome.ok, message: outcome.message };
          }
          // Try a second Backspace for non-compose inputs and warn honestly
          dispatchKeyCombo(target, action.key, action.modifiers);
          await new Promise((r) => setTimeout(r, 60));
          return {
            ok: false,
            message: `Pressed ${action.key}, but the field was already empty and no recipient chip was found to remove.`,
          };
        }
        return {
          ok: true,
          message: target.value
            ? `Pressed ${action.key} (field now "${target.value.slice(0, 40)}")`
            : `Pressed ${action.key} (field is now empty)`,
        };
      }

      if (isPlainErase && target instanceof HTMLElement && target.isContentEditable) {
        const beforeText = target.textContent ?? '';
        dispatchKeyCombo(target, action.key, action.modifiers);
        await new Promise((r) => setTimeout(r, 40));
        if ((target.textContent ?? '') === beforeText && beforeText.trim().length > 0) {
          markAgentAction();
          try {
            document.execCommand?.(action.key === 'Delete' ? 'forwardDelete' : 'delete', false);
          } catch {
            // ignore
          }
          await new Promise((r) => setTimeout(r, 40));
        }
        const afterText = target.textContent ?? '';
        return {
          ok: true,
          message: afterText.trim()
            ? `Pressed ${action.key} (editor now "${afterText.trim().slice(0, 40)}")`
            : `Pressed ${action.key} (editor is now empty)`,
        };
      }

      // Plain Backspace/Delete when focus is NOT on an editable field (e.g. Gmail's collapsed "To" summary bar
      // or <body> after clicking plain text): expand & remove recipient chip on Compose dialogs, or fail honestly
      // instead of returning a fake ok:true! (Canvas apps like Excalidraw still allow Backspace on selected shapes.)
      if (isPlainErase) {
        const composeDialog =
          target.closest('[role="dialog"], form') ??
          Array.from(document.querySelectorAll('[role="dialog"]')).find((d) => {
            const r = d.getBoundingClientRect();
            return (
              r.width >= 240 &&
              r.height >= 160 &&
              (Boolean(findCollapsedRecipientBar(d as unknown as MinimalElement)) ||
                findRecipientChips(d as unknown as MinimalElement).length > 0)
            );
          }) ??
          null;
        if (
          composeDialog &&
          (/mail\.google\.com/i.test(location.hostname) ||
            Boolean(findCollapsedRecipientBar(composeDialog as unknown as MinimalElement)) ||
            findRecipientChips(composeDialog as unknown as MinimalElement).length > 0)
        ) {
          const outcome = await removeComposeRecipient({
            dialog: composeDialog as unknown as MinimalElement,
            keyLabel,
            markAction: markAgentAction,
            clickEl: (btn) => dispatchFullMouseClick(btn),
            hitTestPoint: (hx, hy) => document.elementFromPoint(hx, hy) as unknown as MinimalElement | null,
            sendBackspace: (chip) => {
              hoverChip(chip);
              dispatchKeyCombo(chip as unknown as Element, action.key, action.modifiers);
            },
          });
          return { ok: outcome.ok, message: outcome.message };
        }
        const hasCanvas = Boolean(document.querySelector('canvas'));
        if (!hasCanvas) {
          return {
            ok: false,
            message: `Pressed ${keyLabel}, but focus is on <${target.tagName.toLowerCase()}> (not an editable input or recipient chip) — nothing was deleted.`,
          };
        }
      }

      // Untrusted synthetic Space/"k" key events do NOT pause/play HTML5 or YouTube videos in Chrome.
      // Drive the real <video> element (or player play/pause button) and verify the state flipped!
      const noMods = mods.length === 0;
      const isVideoToggleKey =
        noMods &&
        !isEditableElement(target) &&
        (normKey === ' ' || normKey.toLowerCase() === 'k');
      if (isVideoToggleKey) {
        const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('video')).filter((v) => {
          const r = v.getBoundingClientRect();
          return r.width >= 120 && r.height >= 80 && r.bottom > 0 && r.top < window.innerHeight;
        });
        videos.sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          return rb.width * rb.height - ra.width * ra.height;
        });
        const video = videos[0];
        if (video) {
          const wasPaused = video.paused;
          markAgentAction();
          if (wasPaused) {
            await video.play().catch(() => {});
          } else {
            video.pause();
          }
          await new Promise((r) => setTimeout(r, 80));
          if (video.paused === wasPaused) {
            const playerBtn =
              document.querySelector<HTMLElement>('.ytp-play-button') ??
              document.querySelector<HTMLElement>(
                wasPaused
                  ? 'button[aria-label^="Play" i], [role="button"][aria-label^="Play" i]'
                  : 'button[aria-label^="Pause" i], [role="button"][aria-label^="Pause" i]'
              );
            if (playerBtn) {
              markAgentAction();
              dispatchFullMouseClick(playerBtn as unknown as MinimalElement);
              await new Promise((r) => setTimeout(r, 80));
            }
          }
          if (video.paused !== wasPaused) {
            return {
              ok: true,
              message: video.paused ? 'Paused video' : 'Resumed playing video',
            };
          }
          return {
            ok: false,
            message: wasPaused ? 'Could not resume video playback' : 'Could not pause video playback',
          };
        }
      }

      // Synthetic 'f' cannot invoke Chrome's requestFullscreen() (requires trusted user gesture).
      // Expand the video player edge-to-edge via fixed CSS and signal background to toggle window fullscreen!
      if (
        noMods &&
        lowerKey === 'f' &&
        !isEditableElement(target) &&
        !target.closest('.monaco-editor, .ace_editor, .CodeMirror, .cm-editor')
      ) {
        const fsRes = setVideoViewportFullscreen('toggle');
        if (fsRes.ok) {
          return { ok: true, message: fsRes.message };
        }
      }

      // Untrusted synthetic Escape does NOT exit browser fullscreen or navigate back in Chrome.
      // Handle fullscreen exit and visible modal/lightbox dismissal directly, and return honest
      // guidance when nothing closed so the agent uses go_back instead of claiming Escape worked!
      if (noMods && normKey === 'Escape') {
        if (exitVideoViewportFullscreen()) {
          return { ok: true, message: 'Exited video full screen (vectra-fs:off)' };
        }
        const hadFullscreen = Boolean(document.fullscreenElement);
        const visibleCenteredModals = Array.from(
          document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="dialog"]')
        ).filter((el) => {
          if (el.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) return false;
          const r = el.getBoundingClientRect();
          if (r.width < 220 || r.height < 140) return false;
          const st = window.getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
          // Exclude bottom-right corner popups (e.g. Gmail Compose drafts) so Escape never closes drafts unexpectedly
          const anchoredBottomRight =
            r.right >= window.innerWidth - 96 &&
            r.bottom >= window.innerHeight - 96 &&
            r.width < window.innerWidth * 0.72;
          return !anchoredBottomRight;
        });
        const closeBtnBefore =
          visibleCenteredModals
            .flatMap((m) =>
              Array.from(
                m.querySelectorAll<HTMLElement>(
                  'button[aria-label*="close" i], [role="button"][aria-label*="close" i], button[aria-label*="dismiss" i], [data-tooltip*="close" i], button[title*="close" i]'
                )
              )
            )
            .find((b) => {
              if (b.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) return false;
              const br = b.getBoundingClientRect();
              if (br.width < 12 || br.height < 12 || br.bottom <= 0 || br.top >= window.innerHeight) return false;
              const st = window.getComputedStyle(b);
              return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) !== 0;
            }) ??
          Array.from(
            document.querySelectorAll<HTMLElement>('button[aria-label="Close" i], [role="button"][aria-label="Close" i]')
          ).find((b) => {
            if (b.closest('[role="dialog"], #vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) return false;
            const br = b.getBoundingClientRect();
            if (br.width < 12 || br.height < 12 || br.bottom <= 0 || br.top >= window.innerHeight) return false;
            const st = window.getComputedStyle(b);
            return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) !== 0;
          });
        const wasEditable = isEditableElement(target);

        markAgentAction();
        dispatchKeyCombo(target, normKey, mods);
        if (target !== document.documentElement) {
          dispatchKeyCombo(document.documentElement, normKey, mods);
        }

        if (hadFullscreen) {
          await document.exitFullscreen().catch(() => {});
          await new Promise((r) => setTimeout(r, 80));
          if (!document.fullscreenElement) {
            return { ok: true, message: 'Exited fullscreen' };
          }
        }

        await new Promise((r) => setTimeout(r, 100));
        if (visibleCenteredModals.length > 0) {
          const stillOpen = visibleCenteredModals.some((m) => {
            if (!m.isConnected) return false;
            const st = window.getComputedStyle(m);
            const r = m.getBoundingClientRect();
            return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
          });
          if (!stillOpen) {
            return { ok: true, message: 'Closed modal dialog via Escape' };
          }
          if (closeBtnBefore && closeBtnBefore.isConnected) {
            markAgentAction();
            dispatchFullMouseClick(closeBtnBefore as unknown as MinimalElement);
            await new Promise((r) => setTimeout(r, 100));
            return { ok: true, message: 'Closed dialog using its Close button' };
          }
        } else if (closeBtnBefore && closeBtnBefore.isConnected && !wasEditable) {
          markAgentAction();
          dispatchFullMouseClick(closeBtnBefore as unknown as MinimalElement);
          await new Promise((r) => setTimeout(r, 100));
          return { ok: true, message: 'Closed overlay using its Close button' };
        }

        if (wasEditable) {
          return { ok: true, message: 'Pressed Escape' };
        }
        return {
          ok: false,
          message:
            'Pressed Escape, but no modal or fullscreen closed (Escape does not navigate back — use {"type":"go_back"} to return to the previous page).',
        };
      }

      dispatchKeyCombo(target, normKey, mods);
      return {
        ok: true,
        message: `Pressed ${keyLabel}`,
      };
    }

    case 'highlight': {
      // 0a. Respect explicit region boxes FIRST (e.g. inside a YouTube livestream/video frame where HUD
      //     counters like "1" elimination have NO DOM text — never let findVisibleTextRects("1") hijack it!)
      const hasExplicitRegion =
        action.id === undefined &&
        action.x !== undefined &&
        action.y !== undefined &&
        (action.width !== undefined || action.height !== undefined);
      if (hasExplicitRegion) {
        const rect = normalizedBoxToRect(action.x!, action.y!, action.width, action.height);
        visualGuide.highlight(rect, action);
        return { ok: true, message: `Highlighted ${action.label || 'region'}` };
      }
      // 1. Exact or split-node visible DOM text match (works on headings, footers, metrics, etc.)
      const cleanLabel = (action.label ?? '')
        .replace(/^(?:found|here|target|located)\s*:\s*/i, '')
        .replace(/^["']|["']$/g, '')
        .trim();
      const searchContext = `${action.detail ?? ''} ${action.reason ?? ''}`.trim();
      // 0. If the popup detail quotes specific visible text or an @handle (e.g. a specific comment/review),
      //    snap straight to that exact visible item instead of falling back to a generic label like "Comments"!
      const detailHints = extractDetailTargetHints(action.detail);
      for (const hint of detailHints) {
        const dMatches = findVisibleTextRects(hint, 4);
        const dHit = dMatches.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? dMatches[0];
        if (!dHit) continue;
        if (dHit.y < 0 || dHit.y + dHit.h > window.innerHeight) {
          window.scrollTo({ top: Math.max(0, window.scrollY + dHit.y - window.innerHeight / 3), behavior: 'smooth' });
          await new Promise((r) => setTimeout(r, 250));
        }
        const refreshed = findVisibleTextRects(hint, 4);
        const exact = refreshed.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? refreshed[0] ?? dHit;
        visualGuide.highlight(exact, action);
        return { ok: true, message: `Highlighted "${hint.slice(0, 40)}"` };
      }
      if (action.id === undefined && cleanLabel) {
        const textMatches = findVisibleTextRects(cleanLabel, 6);
        const inView =
          textMatches.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? textMatches[0];
        if (inView) {
          if (inView.y < 0 || inView.y + inView.h > window.innerHeight) {
            window.scrollTo({ top: Math.max(0, window.scrollY + inView.y - window.innerHeight / 3), behavior: 'smooth' });
            await new Promise((r) => setTimeout(r, 250));
          }
          const refreshed = findVisibleTextRects(cleanLabel, 6);
          const exact =
            refreshed.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? refreshed[0] ?? inView;
          visualGuide.highlight(exact, action);
          return { ok: true, message: `Highlighted "${cleanLabel}"` };
        }
      }
      // 3. Resolve interactive element by id / label / coords
      const resolved = resolveTargetElement({
        id: action.id,
        label: action.label,
        x: action.x,
        y: action.y,
      });
      const elRect = resolved.rect;
      const isHugeMedia =
        action.id === undefined &&
        resolved.element !== null &&
        elRect !== null &&
        (elRect.w > window.innerWidth * 0.45 || elRect.h > window.innerHeight * 0.45);
      const rect =
        !isHugeMedia && elRect
          ? elRect
          : action.x !== undefined && action.y !== undefined
            ? normalizedBoxToRect(action.x, action.y, action.width, action.height)
            : elRect;
      if (rect) {
        if (!isHugeMedia && resolved.element) {
          resolved.element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
          await new Promise((r) => setTimeout(r, 150));
          const r = resolved.element.getBoundingClientRect();
          visualGuide.highlight({ x: r.left, y: r.top, w: r.width, h: r.height }, action);
        } else {
          visualGuide.highlight(rect, action);
        }
        return { ok: true, message: `Highlighted ${action.label || summarizeEl(resolved.element)}` };
      }
      // 4. Universal semantic + spatial fallback across ANY visible text/metric/progressbar/link on the page
      const semQuery = cleanLabel || searchContext;
      if (semQuery) {
        const sem = findSemanticVisualTarget(semQuery, searchContext);
        if (sem) {
          if (sem.rect.y < 0 || sem.rect.y + sem.rect.h > window.innerHeight) {
            sem.el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
            await new Promise((r) => setTimeout(r, 150));
            const r = sem.el.getBoundingClientRect();
            visualGuide.highlight({ x: r.left, y: r.top, w: r.width, h: r.height }, action);
          } else {
            visualGuide.highlight(sem.rect, action);
          }
          return { ok: true, message: `Highlighted "${sem.label}"` };
        }
      }
      const hints = getVisibleMetricHints();
      return {
        ok: false,
        message: `Could not locate element to highlight${hints.length ? `. Try exact text or coords — visible items include: ${hints.join(', ')}` : ''}`,
      };
    }

    case 'arrow': {
      // 0a. If explicit coordinates fall directly over a <video> frame (e.g. pointing at a game HUD / elimination counter),
      //     anchor the arrow directly on that video coordinate instead of snapping to DOM text outside the player!
      if (action.id === undefined && action.x !== undefined && action.y !== undefined) {
        const px = Math.max(0, Math.min(window.innerWidth - 1, (action.x / 1000) * window.innerWidth));
        const py = Math.max(0, Math.min(window.innerHeight - 1, (action.y / 1000) * window.innerHeight));
        const overVideo = Array.from(document.querySelectorAll<HTMLVideoElement>('video')).some((v) => {
          const r = v.getBoundingClientRect();
          return r.width >= 180 && r.height >= 100 && px >= r.left && px <= r.right && py >= r.top && py <= r.bottom;
        });
        if (overVideo) {
          const rect = normalizedBoxToRect(action.x, action.y, 44, 44);
          visualGuide.arrow(rect, action);
          return { ok: true, message: `Pointed arrow to ${action.label || 'video region'}` };
        }
      }
      const cleanLabel = (action.label ?? '')
        .replace(/^(?:found|here|target|located)\s*:\s*/i, '')
        .replace(/^["']|["']$/g, '')
        .trim();
      const searchContext = `${action.detail ?? ''} ${action.reason ?? ''}`.trim();
      // 0. Always prefer exact quoted text or @handles inside action.detail over a paraphrased label
      //    so e.g. "Funny comment" quoting "@author: 'exact text'" points to THAT comment, not "Comments"!
      const detailHints = extractDetailTargetHints(action.detail);
      for (const hint of detailHints) {
        const dMatches = findVisibleTextRects(hint, 4);
        const dHit = dMatches.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? dMatches[0];
        if (!dHit) continue;
        if (dHit.y < 0 || dHit.y + dHit.h > window.innerHeight) {
          window.scrollTo({ top: Math.max(0, window.scrollY + dHit.y - window.innerHeight / 3), behavior: 'smooth' });
          await new Promise((r) => setTimeout(r, 250));
        }
        const refreshed = findVisibleTextRects(hint, 4);
        const exact = refreshed.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? refreshed[0] ?? dHit;
        visualGuide.arrow(exact, action);
        return { ok: true, message: `Pointed arrow to "${hint.slice(0, 40)}"` };
      }
      if (action.id === undefined && cleanLabel) {
        const textMatches = findVisibleTextRects(cleanLabel, 6);
        const inView =
          textMatches.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? textMatches[0];
        if (inView) {
          if (inView.y < 0 || inView.y + inView.h > window.innerHeight) {
            window.scrollTo({ top: Math.max(0, window.scrollY + inView.y - window.innerHeight / 3), behavior: 'smooth' });
            await new Promise((r) => setTimeout(r, 250));
          }
          const refreshed = findVisibleTextRects(cleanLabel, 6);
          const exact =
            refreshed.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? refreshed[0] ?? inView;
          visualGuide.arrow(exact, action);
          return { ok: true, message: `Pointed arrow to "${cleanLabel}"` };
        }
      }
      const resolved = resolveTargetElement({
        id: action.id,
        label: action.label,
        x: action.x,
        y: action.y,
      });
      const elRect = resolved.rect;
      const isHugeMedia =
        action.id === undefined &&
        resolved.element !== null &&
        elRect !== null &&
        (elRect.w > window.innerWidth * 0.45 || elRect.h > window.innerHeight * 0.45);
      const rect =
        !isHugeMedia && elRect
          ? elRect
          : action.x !== undefined && action.y !== undefined
            ? normalizedBoxToRect(action.x, action.y, 44, 44)
            : elRect;
      if (rect) {
        if (!isHugeMedia && resolved.element) {
          resolved.element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
          await new Promise((r) => setTimeout(r, 150));
          const r = resolved.element.getBoundingClientRect();
          visualGuide.arrow({ x: r.left, y: r.top, w: r.width, h: r.height }, action);
        } else {
          visualGuide.arrow(rect, action);
        }
        return { ok: true, message: `Pointed arrow to ${action.label || summarizeEl(resolved.element)}` };
      }
      // Universal semantic + spatial fallback for paraphrased labels across ANY site
      const semQuery = cleanLabel || searchContext;
      if (semQuery) {
        const sem = findSemanticVisualTarget(semQuery, searchContext);
        if (sem) {
          if (sem.rect.y < 0 || sem.rect.y + sem.rect.h > window.innerHeight) {
            sem.el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
            await new Promise((r) => setTimeout(r, 150));
            const r = sem.el.getBoundingClientRect();
            visualGuide.arrow({ x: r.left, y: r.top, w: r.width, h: r.height }, action);
          } else {
            visualGuide.arrow(sem.rect, action);
          }
          return { ok: true, message: `Pointed arrow to "${sem.label}"` };
        }
      }
      const hints = getVisibleMetricHints();
      return {
        ok: false,
        message: `Could not locate element to point to${hints.length ? `. Try exact text or coords — visible items include: ${hints.join(', ')}` : ''}`,
      };
    }

    case 'annotate': {
      const resolved = resolveTargetElement({ id: action.id, x: action.x, y: action.y });
      const rect =
        resolved.rect ??
        (action.x !== undefined && action.y !== undefined
          ? normalizedBoxToRect(action.x, action.y, 10, 10)
          : { x: window.innerWidth / 2 - 80, y: 120, w: 160, h: 20 });
      visualGuide.annotate(rect, action.text, action.step, action.title);
      return { ok: true, message: `Annotated: ${(action.title || action.text).slice(0, 48)}` };
    }

    case 'find_text': {
      const query = action.text.trim();
      if (!query) return { ok: false, message: 'No text provided to locate.' };
      const maxMatches = Math.max(1, Math.min(12, action.maxMatches ?? 6));
      const rects = findVisibleTextRects(query, maxMatches);
      if (rects.length === 0) {
        return {
          ok: false,
          message: `Could not find "${query}" visible on this page. Try scrolling or checking spelling.`,
        };
      }
      const first = rects[0]!;
      // Scroll first match into view if outside the current viewport, then recompute exact rects
      if (first.y < 0 || first.y + first.h > window.innerHeight) {
        window.scrollTo({ top: Math.max(0, window.scrollY + first.y - window.innerHeight / 3), behavior: 'smooth' });
        await new Promise((r) => setTimeout(r, 320));
      }
      const freshRects = findVisibleTextRects(query, maxMatches);
      const list = freshRects.length > 0 ? freshRects : rects;
      for (let i = 0; i < list.length; i++) {
        const r = list[i]!;
        if (i === 0 && action.arrows !== false) {
          visualGuide.arrow(r, {
            label: action.label || `"${query}"`,
            detail:
              action.detail ||
              (list.length > 1
                ? `Found ${list.length} match(es) for "${query}" on this page.`
                : `Located "${query}" right here.`),
            step: 1,
          });
        } else {
          visualGuide.highlight(r, { step: i + 1 });
        }
      }
      return {
        ok: true,
        message: `Found and highlighted ${list.length} match(es) for "${query}"`,
      };
    }

    case 'write_notes': {
      const text = (action.text ?? '').trim();
      if (!text) return { ok: false, message: 'No notes text provided to write' };

      // Always copy to clipboard as a reliable backup on canvas-based editors (Google Docs, etc.)
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // clipboard API may fail without focus/gesture
      }

      // 1. Google Docs special canvas editor target iframe
      const docsIframe = document.querySelector<HTMLIFrameElement>('iframe.docs-texteventtarget-iframe');
      if (docsIframe?.contentDocument) {
        try {
          const canvasEl = document.querySelector<HTMLElement>('.kix-appview-editor, .kix-canvas-tile-content');
          if (canvasEl) {
            const r = canvasEl.getBoundingClientRect();
            await visualGuide.moveTo(r.left + Math.min(200, r.width / 2), r.top + Math.min(180, r.height / 2), 'Write Notes');
            markAgentAction();
            canvasEl.click();
          }
          const targetDoc = docsIframe.contentDocument;
          const targetEl =
            (targetDoc.querySelector('[contenteditable="true"]') as HTMLElement | null) ??
            targetDoc.body;
          targetEl.focus();
          const dt = new DataTransfer();
          dt.setData('text/plain', text);
          const pasteEvt = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          markAgentAction();
          targetEl.dispatchEvent(pasteEvt);
          await new Promise((r) => setTimeout(r, 150));
          return {
            ok: true,
            message: `Inserted ${text.length} chars into Google Docs (also copied to clipboard)`,
          };
        } catch {
          // fall through to generic editor insertion
        }
      }

      // 2. Code editor (Ace, Monaco, CodeMirror) — NEVER dump code/notes into a Search bar!
      const wantsCode = isCodeIntent(text, action.reason);
      const codeContainer = findCodeEditorContainer(
        document.activeElement?.closest(CODE_EDITOR_SELECTOR)
      );
      if (codeContainer && (wantsCode || !isSearchInput(document.activeElement))) {
        return await insertIntoCodeEditor(codeContainer, text, true, false);
      }

      // 3. Focused real non-search editable only (no blind fallback to the first header <input>!)
      const activeEl =
        isEditableElement(document.activeElement) && !isSearchInput(document.activeElement)
          ? (document.activeElement as HTMLElement)
          : null;
      const editable =
        activeEl ??
        Array.from(
          document.querySelectorAll<HTMLElement>('[contenteditable="true"], textarea')
        ).find((node) => {
          if (isSearchInput(node)) return false;
          const r = node.getBoundingClientRect();
          return r.width > 80 && r.height > 40 && r.bottom > 0 && r.top < window.innerHeight;
        }) ??
        null;
      if (editable) {
        if (wantsCode && isSearchInput(editable)) {
          return {
            ok: false,
            message: `Refused to write code into search input "${summarizeEl(editable)}" — click inside the code editor instead.`,
          };
        }
        editable.scrollIntoView({ behavior: 'smooth', block: 'center' });
        editable.focus();
        markAgentAction();
        if (editable instanceof HTMLTextAreaElement || editable instanceof HTMLInputElement) {
          setNativeInputValue(editable, text);
          editable.dispatchEvent(new Event('input', { bubbles: true }));
          editable.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          const dt = new DataTransfer();
          dt.setData('text/plain', text);
          const pasteEvt = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          const handled = !editable.dispatchEvent(pasteEvt);
          if (!handled && !editable.textContent?.includes(text.slice(0, 20))) {
            document.execCommand?.('insertText', false, text);
          }
          editable.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return { ok: true, message: `Wrote ${text.length} chars into ${summarizeEl(editable)}` };
      }

      return {
        ok: false,
        message: 'No active document or code editor found — click inside the editor first (text copied to clipboard).',
      };
    }

    case 'draw_path': {
      const pts = action.points.map(([x, y]) => normToPx(x, y));
      visualGuide.drawPath(pts, { label: action.label, arrows: action.arrows });
      return {
        ok: true,
        message: `Drew directional path overlay (${pts.length} points)${action.label ? `: ${action.label}` : ''}`,
      };
    }

    case 'clear_annotations':
      visualGuide.clearAnnotations();
      return { ok: true, message: 'Cleared visual annotations' };

    case 'drag': {
      const canvas = findPrimaryCanvas();
      if (!canvas) {
        return { ok: false, message: 'No drawing canvas found on this page.' };
      }
      const p1 = normToPx(action.x1, action.y1);
      const p2 = normToPx(action.x2, action.y2);
      const beforeFp = getCanvasFingerprint(canvas);
      // On Excalidraw, dragging with tool omitted/"none" should switch to Selection (V) so we MOVE
      // existing shapes instead of accidentally drawing a duplicate ellipse/rectangle!
      const effectiveTool =
        action.tool === 'select' ||
        ((!action.tool || action.tool === 'none') && canvas.classList.contains('excalidraw__canvas'))
          ? 'select'
          : action.tool;
      if (effectiveTool && effectiveTool !== 'none') {
        await selectCanvasTool(effectiveTool);
      }
      if (action.tool === 'text') {
        if (action.label) {
          const ok = await typeCanvasLabel(canvas, p1.x, p1.y, action.label, true);
          return { ok, message: ok ? `Wrote "${action.label}" on canvas` : 'Could not open canvas text input' };
        }
      }
      await performPointerDragPath(canvas, [p1, p2], action.steps ?? 14);
      if (action.label && (action.tool === 'rectangle' || action.tool === 'ellipse' || action.tool === 'diamond')) {
        await typeCanvasLabel(canvas, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2, action.label, false);
      }
      let afterFp = getCanvasFingerprint(canvas);
      let changed = !beforeFp || !afterFp || beforeFp !== afterFp;
      // On Excalidraw, dragging empty canvas with Select (V) only draws a selection box (does not pan!).
      // If the pointer drag did not move any shape, automatically pan the canvas via native WheelEvent.
      if (
        !changed &&
        canvas.classList.contains('excalidraw__canvas') &&
        (!effectiveTool || effectiveTool === 'select' || effectiveTool === 'none')
      ) {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        await dispatchCanvasWheelPan(canvas, -dx, -dy);
        afterFp = getCanvasFingerprint(canvas);
        changed = !beforeFp || !afterFp || beforeFp !== afterFp;
        if (changed) {
          return { ok: true, message: 'Panned Excalidraw canvas (verified)' };
        }
      }
      return changed
        ? {
            ok: true,
            message: `Drew ${action.tool ?? 'stroke'}${action.label ? ` "${action.label}"` : ''} on canvas (verified)`,
          }
        : {
            ok: false,
            message: 'Canvas did not update after drag — use draw_diagram (SVG) as a reliable fallback or focus the canvas first.',
          };
    }

    case 'draw_stroke': {
      const canvas = findPrimaryCanvas();
      if (!canvas) {
        return { ok: false, message: 'No drawing canvas found on this page.' };
      }
      const beforeFp = getCanvasFingerprint(canvas);
      const pts = action.points.map(([x, y]) => normToPx(x, y));
      await selectCanvasTool(action.tool ?? 'pen');
      await performPointerDragPath(canvas, pts, 3);
      const afterFp = getCanvasFingerprint(canvas);
      const changed = !beforeFp || !afterFp || beforeFp !== afterFp;
      return changed
        ? { ok: true, message: `Drew ${action.tool ?? 'pen'} stroke (${pts.length} points, verified)` }
        : {
            ok: false,
            message: 'Canvas did not update after stroke — try draw_diagram (SVG) or click the canvas first.',
          };
    }

    case 'draw_shapes': {
      const canvas = findPrimaryCanvas();
      if (!canvas) {
        return { ok: false, message: 'No drawing canvas found on this page — emit draw_diagram (SVG) instead.' };
      }

      if (action.clearCanvas) {
        await exitCanvasTextEditor();
        const cr = canvas.getBoundingClientRect();
        const ccx = cr.left + cr.width / 2;
        const ccy = cr.top + cr.height / 2;
        markAgentAction();
        canvas.dispatchEvent(new PointerEvent('pointerdown', makePointerInit(ccx, ccy, 1)));
        canvas.dispatchEvent(new MouseEvent('mousedown', makePointerInit(ccx, ccy, 1)));
        canvas.dispatchEvent(new PointerEvent('pointerup', makePointerInit(ccx, ccy, 0)));
        canvas.dispatchEvent(new MouseEvent('mouseup', makePointerInit(ccx, ccy, 0)));
        await new Promise((r) => setTimeout(r, 60));
        const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
        markAgentAction();
        dispatchKeyCombo(document.activeElement ?? canvas, 'a', [isMac ? 'meta' : 'ctrl']);
        await new Promise((r) => setTimeout(r, 50));
        markAgentAction();
        dispatchKeyCombo(document.activeElement ?? canvas, 'Backspace');
        await new Promise((r) => setTimeout(r, 110));
      }

      const beforeFp = getCanvasFingerprint(canvas);
      const isExcalidraw = canvas.classList.contains('excalidraw__canvas');

      // Fast path on Excalidraw: paste genuine native `excalidraw/clipboard` JSON scene!
      // Creates 100% editable shapes, arrows, and crisp non-overlapping labels in ~40ms
      // with zero synthetic pointer drag bugs or stray hotkeys.
      if (isExcalidraw) {
        try {
          await exitCanvasTextEditor();
          await prepareExcalidrawCanvasCenter(canvas);
          const payload = buildExcalidrawClipboardPayload(
            action.shapes,
            window.innerWidth,
            window.innerHeight
          );
          if (payload.elements.length > 0) {
            const dt = new DataTransfer();
            dt.setData('text/plain', JSON.stringify(payload));
            const pasteEvt = new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              clipboardData: dt,
            });
            markAgentAction();
            canvas.focus?.({ preventScroll: true });
            canvas.dispatchEvent(pasteEvt);
            await new Promise((r) => setTimeout(r, 200));
            const afterPasteFp = getCanvasFingerprint(canvas);
            if (beforeFp && afterPasteFp && beforeFp !== afterPasteFp) {
              await exitCanvasTextEditor();
              await selectCanvasTool('select');
              const fitRes = await controlExcalidrawCanvasView(canvas, 'fit');
              return {
                ok: true,
                message: `${action.clearCanvas ? 'Cleared canvas & pasted' : 'Placed'} ${payload.elements.length} editable Excalidraw element(s) (${fitRes.ok ? 'auto-fitted to view' : 'verified native scene'})`,
              };
            }
          }
        } catch {
          // Fall through cleanly to synthetic pointer drawing
        }
      }

      const layout = planCanvasShapesLayout(action.shapes);
      let drawn = 0;
      let labeled = 0;
      const deferredTopLabels: Array<{ x: number; y: number; label: string }> = [];

      for (const item of layout) {
        const { shape, labelMode, labelX, labelY } = item;
        if (shape.kind === 'stroke' && shape.points && shape.points.length >= 2) {
          await selectCanvasTool('pen');
          await performPointerDragPath(
            canvas,
            shape.points.map(([x, y]) => normToPx(x, y)),
            3
          );
          drawn++;
          continue;
        }
        if (shape.x1 === undefined || shape.y1 === undefined) continue;
        const p1 = normToPx(Math.max(0, Math.min(1000, shape.x1)), Math.max(0, Math.min(1000, shape.y1)));
        if (shape.kind === 'text') {
          if (shape.label) {
            await selectCanvasTool('text');
            if (await typeCanvasLabel(canvas, p1.x, p1.y, shape.label, true)) {
              labeled++;
              drawn++;
            }
          }
          continue;
        }
        if (shape.x2 === undefined || shape.y2 === undefined) continue;
        const p2 = normToPx(Math.max(0, Math.min(1000, shape.x2)), Math.max(0, Math.min(1000, shape.y2)));
        await selectCanvasTool(shape.kind);
        await performPointerDragPath(canvas, [p1, p2], shape.kind === 'arrow' || shape.kind === 'line' ? 12 : 14);
        drawn++;

        if (labelMode === 'top_standalone' && shape.label && labelX !== undefined && labelY !== undefined) {
          deferredTopLabels.push({ x: labelX, y: labelY, label: shape.label });
        } else if (
          labelMode === 'bound' &&
          shape.label &&
          (shape.kind === 'rectangle' || shape.kind === 'ellipse' || shape.kind === 'diamond')
        ) {
          const ok = await typeCanvasLabel(canvas, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2, shape.label, false);
          if (ok) labeled++;
        }
        await new Promise((r) => setTimeout(r, 70));
      }

      // Draw enclosing outer-shape labels (e.g. "NP" above "P") as standalone top text so inner shapes NEVER hide them!
      for (const lbl of deferredTopLabels) {
        const pt = normToPx(Math.max(10, Math.min(990, lbl.x)), Math.max(10, Math.min(990, lbl.y)));
        await selectCanvasTool('text');
        if (await typeCanvasLabel(canvas, pt.x, pt.y, lbl.label, true)) {
          labeled++;
        }
      }

      // Leave Excalidraw cleanly in Selection mode with no stray open text box & fitted to view
      await exitCanvasTextEditor();
      if (canvas.classList.contains('excalidraw__canvas')) {
        await selectCanvasTool('select');
        await controlExcalidrawCanvasView(canvas, 'fit');
      }

      const afterFp = getCanvasFingerprint(canvas);
      const changed = !beforeFp || !afterFp || beforeFp !== afterFp;
      const textOnly = action.shapes.every((s) => s.kind === 'text');
      if (drawn === 0 || !changed) {
        return {
          ok: false,
          message: textOnly
            ? 'Could not confirm the new text label on canvas — retry draw_shapes with kind "text" at clear coordinates (do NOT paste an SVG diagram over the existing drawing).'
            : 'Canvas pixels did not update after draw_shapes — emit {"type":"draw_diagram","title":"...","svg":"...","paste":true} to render and paste a crisp diagram immediately.',
        };
      }
      return {
        ok: true,
        message: `${action.clearCanvas ? 'Cleared canvas & drew' : 'Drew'} ${drawn} native shape(s)${labeled > 0 ? ` with ${labeled} label(s)` : ''} on canvas (verified)`,
      };
    }

    default:
      return { ok: false, message: `Action ${action.type} is handled by background worker` };
  }
}

function findVisibleTextRects(query: string, maxMatches: number): ElementRect[] {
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

function findSemanticVisualTarget(
  query: string,
  contextText: string
): { el: Element; rect: ElementRect; label: string } | null {
  const selector =
    'a, button, span, div, p, h1, h2, h3, h4, h5, h6, label, td, th, li, time, progress, meter, [role="progressbar"], [role="meter"], [role="status"], [aria-label]';
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  let best: { el: Element; rect: ElementRect; label: string; score: number } | null = null;

  for (const el of document.querySelectorAll(selector)) {
    if (el.closest('#vectra-overlay-root, #vectra-annotations-root, #vectra-mask-root')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.width > 460 || r.height > 140) continue;
    if (r.right <= 0 || r.left >= viewport.width) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) continue;

    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
    const ariaLabel = el.getAttribute('aria-label') ?? undefined;
    const title = el.getAttribute('title') ?? el.getAttribute('data-tooltip') ?? undefined;
    const href = el instanceof HTMLAnchorElement ? el.href : undefined;
    const role = el.getAttribute('role') ?? (el.tagName === 'PROGRESS' || el.tagName === 'METER' ? el.tagName.toLowerCase() : undefined);
    if (!text && !ariaLabel && !title && role !== 'progressbar' && role !== 'meter') continue;

    const isLeaf = el.children.length === 0 || el.tagName === 'A' || el.tagName === 'BUTTON' || role === 'progressbar' || role === 'meter';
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

function getVisibleMetricHints(): string[] {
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

function normToPx(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(4, Math.min(window.innerWidth - 4, (x / 1000) * window.innerWidth)),
    y: Math.max(4, Math.min(window.innerHeight - 4, (y / 1000) * window.innerHeight)),
  };
}

function getCanvasFingerprint(canvas: HTMLCanvasElement): string | null {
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

function findPrimaryCanvas(): HTMLCanvasElement | null {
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

async function dispatchCanvasWheelPan(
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

function findExcalidrawZoomButton(kind: 'in' | 'out' | 'reset'): HTMLButtonElement | null {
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

function readExcalidrawZoomPct(): number | null {
  const resetBtn = findExcalidrawZoomButton('reset');
  const txt = `${resetBtn?.innerText ?? ''} ${resetBtn?.getAttribute('aria-label') ?? ''}`;
  const m = /(\d{1,4})\s*%/.exec(txt);
  return m?.[1] ? Number(m[1]) : null;
}

async function prepareExcalidrawCanvasCenter(canvas: HTMLCanvasElement): Promise<{ cx: number; cy: number }> {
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

async function clickExcalidrawContextMenuItem(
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

function dispatchShiftDigitShortcut(canvas: HTMLCanvasElement, digit: '1' | '2'): void {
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

async function controlExcalidrawCanvasView(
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

async function exitCanvasTextEditor(): Promise<void> {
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

async function selectCanvasTool(tool: string): Promise<void> {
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

function makePointerInit(x: number, y: number, buttons: number): PointerEventInit {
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

async function performPointerDragPath(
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

async function typeCanvasLabel(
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

async function dataUrlToPngBlob(dataUrl: string, svgFallback?: string): Promise<Blob> {
  // Rasterize SVGs (or non-PNG images) via an HTML canvas so ClipboardItem('image/png') & Excalidraw accept them universally
  const needsRasterize =
    dataUrl.startsWith('data:image/svg+xml') ||
    !dataUrl.startsWith('data:image/png');

  if (!needsRasterize) {
    const resp = await fetch(dataUrl);
    return await resp.blob();
  }

  return await new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const w = Math.max(1, img.naturalWidth || 1200);
      const h = Math.max(1, img.naturalHeight || 720);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not create canvas context for PNG conversion'));
        return;
      }
      if (dataUrl.startsWith('data:image/svg+xml')) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas PNG export returned empty blob'));
      }, 'image/png');
    };
    img.onerror = () => {
      if (svgFallback) {
        resolve(new Blob([svgFallback], { type: 'image/svg+xml' }));
      } else {
        reject(new Error('Failed to decode generated image for pasting'));
      }
    };
    img.src = dataUrl;
  });
}

export function findTargetImageInfo(target: {
  id?: number;
  label?: string;
  x?: number;
  y?: number;
}): { ok: boolean; url?: string; alt?: string; message?: string } {
  const resolved = resolveTargetElement(target);
  let img: HTMLImageElement | null = null;
  if (resolved.element instanceof HTMLImageElement) {
    img = resolved.element;
  } else if (resolved.element) {
    img = resolved.element.querySelector('img');
  }
  if (!img) {
    // Pick the largest visible non-icon image on the page (prefers the latest generated image in Gemini/ChatGPT!)
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('img')).filter((el) => {
      if (!el.currentSrc && !el.src) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 120 && r.height >= 120 && r.bottom > 0 && r.top < window.innerHeight;
    });
    imgs.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    img = imgs[0] ?? null;
  }
  const url = img?.currentSrc || img?.src || '';
  if (!img || !url) {
    return { ok: false, message: 'No visible image found on this page to copy.' };
  }
  return { ok: true, url, alt: img.alt || 'image' };
}

/**
 * Copies a generated/fetched image or SVG diagram to the clipboard as PNG and (unless copyOnly)
 * dispatches a native ClipboardEvent('paste') into Excalidraw / Google Docs / Gmail / chat composers.
 */
export async function pasteImageIntoPage(opts: {
  dataUrl: string;
  filename: string;
  svg?: string;
  copyOnly?: boolean;
}): Promise<ActionExecResult> {
  let blob: Blob;
  try {
    blob = await dataUrlToPngBlob(opts.dataUrl, opts.svg);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Could not prepare image for pasting.',
    };
  }

  const isPng = blob.type === 'image/png';
  // Do NOT call navigator.clipboard.write() on the webpage origin during copy/paste —
  // that triggers Chrome's per-site "Copy to clipboard: Allow / Deny" popup!
  // Instead, VECTRA stores the image in extension memory (Side Panel Copy uses chrome-extension://
  // with "clipboardWrite" permission) and pastes directly via synthetic ClipboardEvent('paste').
  if (opts.copyOnly) {
    return {
      ok: true,
      message: 'Copied image into VECTRA memory (no site clipboard prompt) — ready to paste into Gmail, Docs, or any app.',
    };
  }

  // Pick the best paste destination (never hijack a header search input)
  let targetEl: HTMLElement | null = null;
  let targetLabel = 'page';

  const docsIframe = document.querySelector<HTMLIFrameElement>('iframe.docs-texteventtarget-iframe');
  if (docsIframe?.contentDocument) {
    targetEl =
      (docsIframe.contentDocument.querySelector('[contenteditable="true"]') as HTMLElement | null) ??
      docsIframe.contentDocument.body;
    targetLabel = 'Google Docs';
  } else {
    const gmailBody = document.querySelector<HTMLElement>(
      '[role="textbox"][aria-label*="Message Body" i], [contenteditable="true"][aria-label*="Message Body" i], [contenteditable="true"][g_editable="true"]'
    );
    const bestCanvas = gmailBody ? null : findPrimaryCanvas();
    if (gmailBody) {
      gmailBody.focus({ preventScroll: true });
      targetEl = gmailBody;
      targetLabel = 'Gmail message body';
    } else if (bestCanvas) {
      const isExcaliPaste = bestCanvas.classList.contains('excalidraw__canvas');
      let cx: number;
      let cy: number;
      if (isExcaliPaste) {
        // Reset tiny zoom (e.g. 10%) and fire pointermove at center so Excalidraw never pastes at (0,0)!
        const center = await prepareExcalidrawCanvasCenter(bestCanvas);
        cx = center.cx;
        cy = center.cy;
      } else {
        const r = bestCanvas.getBoundingClientRect();
        cx = r.left + r.width / 2;
        cy = r.top + r.height / 2;
      }
      await visualGuide.moveTo(cx, cy, 'Paste Image');
      markAgentAction();
      bestCanvas.dispatchEvent(new PointerEvent('pointermove', makePointerInit(cx, cy, 0)));
      bestCanvas.dispatchEvent(new MouseEvent('mousemove', makePointerInit(cx, cy, 0)));
      bestCanvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
      bestCanvas.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
      bestCanvas.focus?.({ preventScroll: true });
      targetEl = bestCanvas;
      targetLabel = isExcaliPaste ? 'Excalidraw canvas' : 'canvas';
    } else if (isEditableElement(document.activeElement) && !isSearchInput(document.activeElement)) {
      targetEl = document.activeElement as HTMLElement;
      targetLabel = summarizeEl(targetEl);
    } else {
      const editor = Array.from(
        document.querySelectorAll<HTMLElement>('[contenteditable="true"], textarea')
      ).find((el) => {
        if (isSearchInput(el)) return false;
        const r = el.getBoundingClientRect();
        return r.width > 60 && r.height > 20 && r.bottom > 0 && r.top < window.innerHeight;
      });
      if (editor) {
        editor.focus({ preventScroll: true });
        targetEl = editor;
        targetLabel = summarizeEl(editor);
      } else {
        targetEl = (document.activeElement as HTMLElement | null) ?? document.body;
      }
    }
  }

  try {
    const dt = new DataTransfer();
    const fileName = isPng ? opts.filename.replace(/\.svg$/i, '.png') : opts.filename;
    dt.items.add(new File([blob], fileName, { type: blob.type || 'image/png' }));
    if (opts.svg) {
      dt.setData('image/svg+xml', opts.svg);
    }
    const pasteEvt = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    markAgentAction();
    targetEl.dispatchEvent(pasteEvt);
    await new Promise((r) => setTimeout(r, targetLabel === 'Excalidraw canvas' ? 280 : 180));
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Could not dispatch paste event.',
    };
  }

  if (targetLabel === 'Excalidraw canvas' && targetEl instanceof HTMLCanvasElement) {
    const focusRes = await controlExcalidrawCanvasView(targetEl, 'selection');
    return {
      ok: true,
      message: `Pasted image centered in Excalidraw (${focusRes.message})`,
    };
  }

  return {
    ok: true,
    message: `Pasted image into ${targetLabel} (also available in Side Panel Copy/Download card)`,
  };
}

function attachmentToFile(att: MediaAttachment): File | null {
  const safeName = (att.name || `vectra-${att.kind}`).replace(/[\\/:*?"<>|]+/g, '_');
  const dataUrl =
    att.dataUrl ||
    (att.kind === 'video' && att.frames?.[0] ? att.frames[0] : undefined);
  if (dataUrl) {
    const match = /^data:([^;,]+)?(?:;base64)?,(.*)$/i.exec(dataUrl);
    if (!match) return null;
    const mime = match[1] || att.mimeType || 'application/octet-stream';
    const raw = match[2] ?? '';
    const binary = atob(raw);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const extFallback =
      mime.includes('png')
        ? '.png'
        : mime.includes('jpeg') || mime.includes('jpg')
          ? '.jpg'
          : mime.includes('pdf')
            ? '.pdf'
            : mime.includes('webm')
              ? '.webm'
              : '';
    const finalName = /\.[a-z0-9]{2,5}$/i.test(safeName) ? safeName : `${safeName}${extFallback}`;
    return new File([bytes], finalName, { type: mime });
  }
  if (att.textContent !== undefined) {
    const mime = att.mimeType || 'text/plain';
    const finalName = /\.[a-z0-9]{2,5}$/i.test(safeName) ? safeName : `${safeName}.txt`;
    return new File([att.textContent], finalName, { type: mime });
  }
  return null;
}

function fileMatchesAccept(file: File, acceptAttr: string): number {
  const acc = acceptAttr.trim().toLowerCase();
  if (!acc || acc === '*' || acc === '*/*') return 1;
  const parts = acc.split(',').map((p) => p.trim()).filter(Boolean);
  const type = (file.type || '').toLowerCase();
  const ext = `.${(file.name.split('.').pop() || '').toLowerCase()}`;
  let best = 0;
  for (const part of parts) {
    if (part === type || part === ext) return 4;
    if (part.endsWith('/*') && type.startsWith(part.slice(0, -1))) best = Math.max(best, 3);
    if (part === '*' || part === '*/*') best = Math.max(best, 1);
  }
  return best;
}

function assignFilesToInput(input: HTMLInputElement, files: File[]): boolean {
  try {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    input.files = dt.files;
    markAgentAction();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Universally attaches, uploads, pastes, or drops user-provided files (images, Lens snaps,
 * PDFs, text docs, and short video clips) into Gmail, WhatsApp, Excalidraw, Google Docs,
 * Slack, Discord, Notion, or any page containing an <input type="file"> or dropzone.
 */
export async function attachFilesIntoPage(
  attachments: MediaAttachment[]
): Promise<ActionExecResult> {
  if (!attachments.length) {
    return { ok: false, message: 'No uploaded or captured file is queued to attach.' };
  }

  const files = attachments
    .map(attachmentToFile)
    .filter((f): f is File => f !== null);
  if (files.length === 0) {
    return { ok: false, message: 'Could not convert the queued attachment(s) into uploadable files.' };
  }
  const namesSummary = files.map((f) => f.name).join(', ');
  const host = location.hostname.toLowerCase();
  const allImages = files.every((f) => f.type.startsWith('image/'));

  // 1. Excalidraw: paste images directly centered onto the canvas (with 10% zoom reset + focus!)
  if (host.includes('excalidraw.com') && allImages && attachments[0]?.dataUrl) {
    return await pasteImageIntoPage({
      dataUrl: attachments[0].dataUrl,
      filename: files[0]!.name,
    });
  }

  // 2. Gmail Compose: prefer the real <input type="file"> inside the open compose dialog so ANY
  //    image, PDF, doc, or video attaches as a genuine Gmail attachment with chip verification!
  if (host.includes('mail.google.com')) {
    const composeDialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], .M9, .AD'))
      .filter((d) => {
        const r = d.getBoundingClientRect();
        return r.width > 200 && r.height > 150;
      });
    const composeScope = composeDialogs[composeDialogs.length - 1] ?? document.body;
    const beforeChipCount = composeScope.querySelectorAll(
      '[aria-label*="Remove attachment" i], .vI, .dL, .a1'
    ).length;
    const firstStem = files[0]!.name.replace(/\.[^.]+$/, '').toLowerCase().slice(0, 14);
    const beforeBodyText = (composeScope.innerText ?? '').toLowerCase();
    // Guard against attaching the exact same file twice if already present in compose!
    if (firstStem && beforeChipCount > 0 && beforeBodyText.includes(firstStem)) {
      return {
        ok: true,
        message: `Already attached "${files[0]!.name}" in Gmail compose — skipping duplicate upload`,
      };
    }

    const gmailInputs = Array.from(
      composeScope.querySelectorAll<HTMLInputElement>('input[type="file"]')
    );
    const preferred =
      gmailInputs.find((i) => /filedata/i.test(i.name)) ??
      gmailInputs[0] ??
      document.querySelector<HTMLInputElement>('input[type="file"][name="Filedata"]');
    if (preferred && assignFilesToInput(preferred, files)) {
      // Poll up to 2.5s for Gmail's attachment chip/progress bar to appear — NEVER fall back to
      // pasting inline after assignFilesToInput already fired change, or Gmail attaches it TWICE!
      const deadline = Date.now() + 2500;
      let confirmed = false;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 250));
        const afterChipCount = composeScope.querySelectorAll(
          '[aria-label*="Remove attachment" i], .vI, .dL, .a1, [role="progressbar"]'
        ).length;
        const bodyText = (composeScope.innerText ?? '').toLowerCase();
        if (afterChipCount > beforeChipCount || (firstStem && bodyText.includes(firstStem))) {
          confirmed = true;
          break;
        }
      }
      return {
        ok: true,
        message: confirmed
          ? `Attached ${files.length} file(s) to Gmail email (${namesSummary})`
          : `Uploaded ${files.length} file(s) to Gmail compose (${namesSummary}) — wait a moment for chip before sending`,
      };
    }
    if (allImages && attachments[0]?.dataUrl) {
      return await pasteImageIntoPage({
        dataUrl: attachments[0].dataUrl,
        filename: files[0]!.name,
      });
    }
  }

  // 3. WhatsApp Web: match the file MIME type to WhatsApp's photo/video vs document file input
  if (host.includes('web.whatsapp.com')) {
    const waInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
    if (waInputs.length > 0) {
      const scored = waInputs
        .map((input) => ({
          input,
          score: fileMatchesAccept(files[0]!, input.getAttribute('accept') ?? ''),
        }))
        .sort((a, b) => b.score - a.score);
      const chosen = scored[0]?.input;
      if (chosen && assignFilesToInput(chosen, files)) {
        await new Promise((r) => setTimeout(r, 600));
        return {
          ok: true,
          message: `Loaded ${namesSummary} into WhatsApp preview — verify before sending`,
        };
      }
    }
  }

  // 4. Google Docs: paste images directly into the editor iframe
  if (host.includes('docs.google.com') && allImages && attachments[0]?.dataUrl) {
    return await pasteImageIntoPage({
      dataUrl: attachments[0].dataUrl,
      filename: files[0]!.name,
    });
  }

  // 5. Generic <input type="file"> on any website (Slack, Discord, GitHub, Forms, etc.)
  const allFileInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'))
    .filter((el) => !el.disabled);
  if (allFileInputs.length > 0) {
    const activeModal = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"]')).pop();
    const ranked = allFileInputs
      .map((input) => {
        const acceptScore = fileMatchesAccept(files[0]!, input.getAttribute('accept') ?? '');
        const modalBoost = activeModal?.contains(input) ? 5 : 0;
        const multiBoost = files.length > 1 && input.multiple ? 2 : 0;
        return { input, score: acceptScore + modalBoost + multiBoost };
      })
      .sort((a, b) => b.score - a.score);
    const targetInput = ranked[0]?.input;
    if (targetInput && ranked[0]!.score > 0 && assignFilesToInput(targetInput, files)) {
      await new Promise((r) => setTimeout(r, 500));
      return {
        ok: true,
        message: `Uploaded ${files.length} file(s) via page file input (${namesSummary})`,
      };
    }
  }

  // 6. Universal paste + drag-and-drop fallback (Discord, Slack, Notion, Excalidraw-likes, dropzones)
  const dropTarget =
    findPrimaryCanvas() ??
    (isEditableElement(document.activeElement) && !isSearchInput(document.activeElement)
      ? (document.activeElement as HTMLElement)
      : null) ??
    Array.from(
      document.querySelectorAll<HTMLElement>('[contenteditable="true"], textarea, main, [role="main"]')
    ).find((el) => {
      if (isSearchInput(el)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 80 && r.height > 40 && r.bottom > 0 && r.top < window.innerHeight;
    }) ??
    document.body;

  try {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    dropTarget.focus?.({ preventScroll: true });
    markAgentAction();
    dropTarget.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    await new Promise((r) => setTimeout(r, 120));
    const r = dropTarget.getBoundingClientRect();
    const dragInit: DragEventInit = {
      bubbles: true,
      cancelable: true,
      dataTransfer: dt,
      clientX: r.left + r.width / 2,
      clientY: r.top + r.height / 2,
    };
    markAgentAction();
    dropTarget.dispatchEvent(new DragEvent('dragenter', dragInit));
    dropTarget.dispatchEvent(new DragEvent('dragover', dragInit));
    dropTarget.dispatchEvent(new DragEvent('drop', dragInit));
    await new Promise((r) => setTimeout(r, 250));
    return {
      ok: true,
      message: `Dropped/pasted ${files.length} file(s) (${namesSummary}) onto ${summarizeEl(dropTarget)}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Could not attach ${namesSummary}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
