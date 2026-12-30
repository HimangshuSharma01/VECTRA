import { getKeyDescriptor } from '../../shared/keyboard';
import { isCodeSnippetOrIntent } from '../../shared/coding';
import type { ElementRect } from '../../shared/types';

// Used by human-override detector so synthetic actions never trigger pause
let lastAgentActionTimestamp = 0;

export function wasRecentAgentAction(windowMs = 600): boolean {
  return performance.now() - lastAgentActionTimestamp < windowMs;
}

export function markAgentAction(): void {
  lastAgentActionTimestamp = performance.now();
}

export function normalizedBoxToRect(x: number, y: number, width = 140, height = 44): ElementRect {
  return {
    x: (x / 1000) * window.innerWidth,
    y: (y / 1000) * window.innerHeight,
    w: (width / 1000) * window.innerWidth,
    h: (height / 1000) * window.innerHeight,
  };
}

export function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
}

export function dispatchKeyCombo(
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

export function isEditableElement(el: Element | null): el is HTMLElement {
  if (!el) return false;
  if (el instanceof HTMLInputElement) {
    const nonText = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'hidden']);
    return !nonText.has(el.type.toLowerCase());
  }
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
}

export const CODE_EDITOR_SELECTOR = '.ace_editor, .monaco-editor, .cm-editor, .CodeMirror';

export function isSearchInput(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'search') return true;
  if (el.getAttribute('role') === 'searchbox') return true;
  const meta = `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('placeholder') ?? ''} ${el.getAttribute('aria-placeholder') ?? ''} ${el.getAttribute('name') ?? ''} ${el.id}`.toLowerCase();
  if (/\b(search|query|find)\b/.test(meta)) return true;
  if (el.closest('[role="search"], yt-searchbox, ytd-searchbox')) return true;
  return Boolean(el.closest('header, nav') && el instanceof HTMLInputElement);
}

export function isCodeIntent(text?: string, reason?: string): boolean {
  return isCodeSnippetOrIntent(text, reason, location.href);
}

export function getAssociatedInputLabel(el: Element): string {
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

export function summarizeEl(el: Element | null): string {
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

export function normToPx(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(4, Math.min(window.innerWidth - 4, (x / 1000) * window.innerWidth)),
    y: Math.max(4, Math.min(window.innerHeight - 4, (y / 1000) * window.innerHeight)),
  };
}
