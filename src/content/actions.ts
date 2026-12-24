import { shouldSnapToElementCenter } from '../shared/matching';
import type { ActionExecResult, AgentAction, ElementRect } from '../shared/types';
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
  const init: KeyboardEventInit = {
    key,
    code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
    bubbles: true,
    cancelable: true,
    ctrlKey: modifiers.includes('ctrl'),
    shiftKey: modifiers.includes('shift'),
    altKey: modifiers.includes('alt'),
    metaKey: modifiers.includes('meta'),
  };
  const notCancelled = target.dispatchEvent(new KeyboardEvent('keydown', init));
  if (key.length === 1 || key === 'Enter') {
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
  if (reason && /\b(code|editor|ide|solution|script|python|java|cpp|c\+\+|javascript|typescript|program|function|class|snippet)\b/i.test(reason)) {
    return true;
  }
  if (!text) return false;
  if (text.includes('\n') && /(def |class |import |from |return |function |const |let |#include|public\s+static|System\.out|console\.log|print\(|for\s+\w+\s+in|if\s*\(|while\s*\()/.test(text)) {
    return true;
  }
  return /\b(class\s+\w+:|def\s+\w+\(|from\s+\w+\s+import|import\s+\w+|#include\s*<|public\s+class\s+\w+)/.test(text);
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
  const snippet = text.trim().split('\n')[0]?.trim().slice(0, 20) ?? '';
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
    await new Promise((r) => setTimeout(r, 120));
    const afterText = (container.innerText ?? '') + (input instanceof HTMLTextAreaElement ? input.value : '');
    if (snippet && afterText.includes(snippet)) inserted = true;
  } catch {
    // fall through to execCommand
  }

  if (!inserted) {
    try {
      markAgentAction();
      input.focus({ preventScroll: true });
      document.execCommand?.('insertText', false, text);
      await new Promise((r) => setTimeout(r, 100));
      const afterText = (container.innerText ?? '') + (input instanceof HTMLTextAreaElement ? input.value : '');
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
    const container = hintEl.closest('form, [role="search"], yt-searchbox, ytd-searchbox, header, nav');
    if (container) {
      const sibling = container.querySelector(inputQuery);
      if (isEditableElement(sibling)) return sibling;
    }
  }

  // 3. Match message compose boxes FIRST when reason implies texting/messaging/replying
  const hintText = `${hintEl?.getAttribute('aria-label') ?? ''} ${hintEl?.getAttribute('aria-placeholder') ?? ''} ${(hintEl as HTMLElement | null)?.innerText ?? ''} ${reason ?? ''}`;
  if (/message|text|reply|compose|send|chat/i.test(hintText) && !/search/i.test(hintText)) {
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
  if (/search|query|find|youtube/i.test(hintText)) {
    const searchSelectors = [
      'input[name="search_query"]',
      'input[type="search"]',
      'input[role="combobox"]',
      'input[aria-label*="search" i]',
      'input[placeholder*="search" i]',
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

function summarizeEl(el: Element | null): string {
  if (!el) return 'element';
  const text = (
    el.getAttribute('aria-label') ||
    el.getAttribute('aria-placeholder') ||
    el.getAttribute('data-placeholder') ||
    el.getAttribute('placeholder') ||
    el.getAttribute('title') ||
    (el as HTMLElement).innerText ||
    el.tagName
  )
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 60) || el.tagName.toLowerCase();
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

      const el = target.element ?? document.elementFromPoint(px, py);
      if (!el) return { ok: false, message: 'No element at target coordinates' };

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
      const verb = action.type === 'double_click' ? 'Double-clicked' : 'Clicked';
      const stateChange =
        afterLabel && afterLabel !== beforeLabel ? ` (now "${afterLabel}")` : '';

      return {
        ok: true,
        message: `${verb} "${beforeLabel}"${stateChange}`,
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

      let el = (target.element ?? document.activeElement) as HTMLElement | null;
      if (!isEditableElement(el)) {
        // Smart recovery: find the matching input, refusing to hijack search bars for code
        const recovered = findEditableFallback(el, action.reason, action.text);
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
        const nextVal = action.clear !== false ? action.text : `${el.value}${action.text}`;
        setNativeInputValue(el, nextVal);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (action.pressEnter) {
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
          // Dismiss autocomplete / search suggestion dropdowns on SPAs (YouTube, Google, Amazon, etc.)
          await new Promise((r) => setTimeout(r, 80));
          if (el.isConnected) {
            markAgentAction();
            dispatchKeyCombo(el, 'Escape');
            el.blur();
          }
        }
        return {
          ok: true,
          message: `Typed "${action.text.slice(0, 40)}" into ${summarizeEl(el)}${action.pressEnter ? ' + Enter' : ''}`,
        };
      }

      if (el.isContentEditable) {
        if (action.clear !== false) {
          el.textContent = '';
        }
        document.execCommand?.('insertText', false, action.text);
        if (!el.textContent?.includes(action.text)) {
          el.textContent = (el.textContent ?? '') + action.text;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        if (action.pressEnter) {
          markAgentAction();
          dispatchKeyCombo(el, 'Enter');
        }
        return { ok: true, message: `Typed "${action.text.slice(0, 40)}" into editor` };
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

      const container = action.id !== undefined ? resolveTargetElement({ id: action.id }).element : null;
      const scrollTarget: Window | Element =
        container && (container.scrollHeight > container.clientHeight || container.scrollWidth > container.clientWidth)
          ? container
          : window;

      if (action.direction === 'top') {
        scrollTarget.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (action.direction === 'bottom') {
        const h =
          scrollTarget === window
            ? document.documentElement.scrollHeight
            : (scrollTarget as Element).scrollHeight;
        scrollTarget.scrollTo({ top: h, behavior: 'smooth' });
      } else {
        const dx = action.direction === 'right' ? amount : action.direction === 'left' ? -amount : 0;
        const dy = action.direction === 'down' ? amount : action.direction === 'up' ? -amount : 0;
        scrollTarget.scrollBy({ left: dx, top: dy, behavior: 'smooth' });
      }
      await new Promise((r) => setTimeout(r, 340));
      return { ok: true, message: `Scrolled ${action.direction}` };
    }

    case 'press': {
      const target = (document.activeElement as Element | null) ?? document.body;
      dispatchKeyCombo(target, action.key, action.modifiers);
      return {
        ok: true,
        message: `Pressed ${action.modifiers?.length ? `${action.modifiers.join('+')}+` : ''}${action.key}`,
      };
    }

    case 'highlight': {
      const resolved = resolveTargetElement({
        id: action.id,
        label: action.label,
        x: action.x,
        y: action.y,
      });
      const rect =
        resolved.rect ??
        (action.x !== undefined && action.y !== undefined
          ? normalizedBoxToRect(action.x, action.y, action.width, action.height)
          : null);
      if (!rect) return { ok: false, message: 'Could not locate element to highlight' };
      if (resolved.element) {
        resolved.element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        await new Promise((r) => setTimeout(r, 150));
        const r = resolved.element.getBoundingClientRect();
        visualGuide.highlight({ x: r.left, y: r.top, w: r.width, h: r.height }, action);
      } else {
        visualGuide.highlight(rect, action);
      }
      return { ok: true, message: `Highlighted ${action.label || summarizeEl(resolved.element)}` };
    }

    case 'arrow': {
      const resolved = resolveTargetElement({
        id: action.id,
        label: action.label,
        x: action.x,
        y: action.y,
      });
      const rect =
        resolved.rect ??
        (action.x !== undefined && action.y !== undefined
          ? normalizedBoxToRect(action.x, action.y, 120, 44)
          : null);
      if (!rect) return { ok: false, message: 'Could not locate element to point to' };
      if (resolved.element) {
        resolved.element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        await new Promise((r) => setTimeout(r, 150));
        const r = resolved.element.getBoundingClientRect();
        visualGuide.arrow({ x: r.left, y: r.top, w: r.width, h: r.height }, action);
      } else {
        visualGuide.arrow(rect, action);
      }
      return { ok: true, message: `Pointed arrow to ${action.label || summarizeEl(resolved.element)}` };
    }

    case 'annotate': {
      const resolved = resolveTargetElement({ id: action.id, x: action.x, y: action.y });
      const rect =
        resolved.rect ??
        (action.x !== undefined && action.y !== undefined
          ? normalizedBoxToRect(action.x, action.y, 10, 10)
          : { x: window.innerWidth / 2 - 80, y: 120, w: 160, h: 20 });
      visualGuide.annotate(rect, action.text, action.step);
      return { ok: true, message: `Annotated: ${action.text.slice(0, 48)}` };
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

    case 'clear_annotations':
      visualGuide.clearAnnotations();
      return { ok: true, message: 'Cleared visual annotations' };

    default:
      return { ok: false, message: `Action ${action.type} is handled by background worker` };
  }
}
