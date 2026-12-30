import {
  firstMeaningfulCodeSnippet,
  normalizeCodeForVerify,
} from '../../shared/coding';
import type { ActionExecResult } from '../../shared/types';
import { visualGuide } from '../cursor';
import {
  CODE_EDITOR_SELECTOR,
  dispatchKeyCombo,
  isCodeIntent,
  isEditableElement,
  isSearchInput,
  markAgentAction,
} from './dom-primitives';

export function findCodeEditorContainer(hintEl?: Element | null): HTMLElement | null {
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

export function getCodeEditorKind(container: HTMLElement): string {
  if (container.matches('.ace_editor')) return 'Ace';
  if (container.matches('.monaco-editor')) return 'Monaco';
  if (container.matches('.cm-editor')) return 'CodeMirror 6';
  if (container.matches('.CodeMirror')) return 'CodeMirror';
  return 'code editor';
}

export function findCodeEditorInput(container: HTMLElement): HTMLElement | null {
  const candidates = [
    // Modern Monaco (0.52+, e.g. mermaid.live) uses .native-edit-context while .ime-text-area is only a decoy!
    container.querySelector<HTMLElement>('.native-edit-context'),
    container.querySelector<HTMLElement>('textarea.ace_text-input'),
    container.querySelector<HTMLElement>('textarea.inputarea'),
    container.querySelector<HTMLElement>('.cm-content[contenteditable="true"]'),
    container.querySelector<HTMLElement>('.CodeMirror textarea, textarea:not(.ime-text-area)'),
    container.querySelector<HTMLElement>('[contenteditable="true"]'),
  ];
  return candidates.find((el): el is HTMLElement => el !== null) ?? null;
}

export function getRenderedCodeEditorText(container: HTMLElement): string {
  const rendered = container.querySelector<HTMLElement>(
    '.view-lines, .ace_content, .cm-content, .CodeMirror-code'
  );
  // NEVER trust hidden textarea.inputarea / textarea.ime-text-area .value as proof of editor updates!
  return (rendered?.innerText ?? container.innerText ?? '').replace(/\u00a0/g, ' ');
}

export async function insertIntoCodeEditor(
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

  const input =
    findCodeEditorInput(container) ??
    (isEditableElement(document.activeElement) ? (document.activeElement as HTMLElement) : null);
  if (!input) {
    return {
      ok: false,
      message: `Found ${kind} container but could not locate its editable input. Click inside the editor and try again.`,
    };
  }
  const isNativeEditCtx = input.classList.contains('native-edit-context');
  input.focus({ preventScroll: true });
  await new Promise((r) => setTimeout(r, 50));

  // Always copy to clipboard as backup
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // ignore clipboard permission errors
  }

  const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
  const selectAllAndClear = async () => {
    markAgentAction();
    input.focus({ preventScroll: true });
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'a',
        code: 'KeyA',
        keyCode: 65,
        metaKey: isMac,
        ctrlKey: !isMac,
        bubbles: true,
        cancelable: true,
      })
    );
    input.dispatchEvent(
      new KeyboardEvent('keyup', {
        key: 'a',
        code: 'KeyA',
        keyCode: 65,
        metaKey: isMac,
        ctrlKey: !isMac,
        bubbles: true,
        cancelable: true,
      })
    );
    if (!isNativeEditCtx) {
      try {
        document.execCommand?.('selectAll', false);
      } catch {
        // ignore
      }
    }
    await new Promise((r) => setTimeout(r, 50));
    markAgentAction();
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Backspace',
        code: 'Backspace',
        keyCode: 8,
        bubbles: true,
        cancelable: true,
      })
    );
    await new Promise((r) => setTimeout(r, 50));
  };

  if (clear) {
    await selectAllAndClear();
  }

  const snippet = firstMeaningfulCodeSnippet(text, 22);
  const tryVerify = (): boolean => {
    const renderedAfter = normalizeCodeForVerify(getRenderedCodeEditorText(container));
    return Boolean(snippet && renderedAfter.includes(snippet));
  };

  // Ace, Monaco (both legacy textarea.inputarea and modern .native-edit-context), and CodeMirror
  // handle synthetic paste events cleanly while preserving newlines and indentation.
  let inserted = false;
  try {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const pasteEvt = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    markAgentAction();
    input.focus({ preventScroll: true });
    input.dispatchEvent(pasteEvt);
    await new Promise((r) => setTimeout(r, 220));
    inserted = tryVerify();
  } catch {
    // fall through
  }

  // Fallback for CodeMirror/legacy editors: execCommand insertText — verified strictly against rendered lines!
  if (!inserted && !isNativeEditCtx) {
    try {
      markAgentAction();
      input.focus({ preventScroll: true });
      if (clear) await selectAllAndClear();
      document.execCommand?.('insertText', false, text);
      await new Promise((r) => setTimeout(r, 180));
      inserted = tryVerify();
    } catch {
      // ignore
    }
  }

  // Last-resort fallback if paste hit the wrong inner node on Monaco/Ace: dispatch paste on viewportEl
  if (!inserted && viewportEl !== input) {
    try {
      if (clear) await selectAllAndClear();
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      markAgentAction();
      viewportEl.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })
      );
      await new Promise((r) => setTimeout(r, 220));
      inserted = tryVerify();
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
      message: `Could not verify code changed inside ${kind} visible editor (copied ${text.length} chars to clipboard — press ${isMac ? 'Cmd+V' : 'Ctrl+V'}).`,
    };
  }

  return {
    ok: true,
    message: `Wrote ${text.length} chars into ${kind} code editor (verified visible buffer updated)`,
  };
}

export function findEditableFallback(hintEl: Element | null, reason?: string, text?: string): HTMLElement | null {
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
