import {
  dispatchFullMouseClick,
  findCollapsedRecipientBar,
  type MinimalElement,
} from '../../shared/recipient-dom';
import type { ActionExecResult } from '../../shared/types';
import { visualGuide } from '../cursor';
import { dispatchKeyCombo, markAgentAction, setNativeInputValue } from './dom-primitives';

function isVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function findSubjectInput(): HTMLInputElement | null {
  const candidates = document.querySelectorAll<HTMLInputElement>(
    'input[name="subjectbox"], input[aria-label*="Subject" i], input[placeholder*="Subject" i]'
  );
  for (const el of candidates) {
    if (isVisible(el)) return el;
  }
  return null;
}

function findBodyInput(): HTMLElement | null {
  const selectors = [
    '[role="textbox"][aria-label*="Message Body" i]',
    '[contenteditable="true"][aria-label*="Message Body" i]',
    '[contenteditable="true"][g_editable="true"]',
    'textarea[aria-label*="Message Body" i]',
  ];
  for (const sel of selectors) {
    const els = document.querySelectorAll<HTMLElement>(sel);
    for (const el of els) {
      if (isVisible(el)) return el;
    }
  }
  return null;
}

function findToInput(): HTMLInputElement | HTMLTextAreaElement | null {
  const selectors = [
    'input[aria-label*="To recipients" i]',
    'input[peoplekit-id]',
    'input[aria-label="To" i]',
    'input[aria-label*="Add recipients" i]',
    'textarea[name="to"]',
    'input[name="to"]',
    'input[placeholder*="To" i]',
  ];
  for (const sel of selectors) {
    const els = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(sel);
    for (const el of els) {
      if (isVisible(el)) return el;
    }
  }
  return null;
}

function findComposeButton(): HTMLElement | null {
  const sels = [
    'div[gh="cm"]',
    '[role="button"][aria-label*="Compose" i]',
    'button[aria-label*="Compose" i]',
    '#composeBtn',
  ];
  for (const sel of sels) {
    const el = document.querySelector<HTMLElement>(sel);
    if (isVisible(el)) return el;
  }
  const byText = Array.from(document.querySelectorAll<HTMLElement>('[role="button"], button')).find(
    (el) => isVisible(el) && /^compose$/i.test((el.textContent || '').trim())
  );
  return byText ?? null;
}

function stripBidi(s: string): string {
  return s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
}

function findSendButton(): HTMLElement | null {
  const dialog = findBodyInput()?.closest('[role="dialog"], .AD, .M9, #composeDialog');
  const roots: Array<ParentNode> = dialog ? [dialog, document] : [document];
  const sels = [
    'div.aoO[role="button"]',
    '[role="button"][aria-label*="Send" i][data-tooltip*="Send" i]',
    '[role="button"][data-tooltip*="Send" i]',
    '[role="button"][aria-label*="Send" i]',
    'button[aria-label*="Send" i]',
  ];
  for (const root of roots) {
    for (const sel of sels) {
      const els = root.querySelectorAll<HTMLElement>(sel);
      for (const el of els) {
        const label = stripBidi(
          `${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-tooltip') || ''} ${el.textContent || ''}`
        );
        if (
          isVisible(el) &&
          /\bsend\b/i.test(label) &&
          !/\b(schedule|more send|undo|sent|send feedback)\b/i.test(label)
        ) {
          return el;
        }
      }
    }
    const byText = Array.from(root.querySelectorAll<HTMLElement>('[role="button"], button')).find(
      (el) => isVisible(el) && /^send$/i.test(stripBidi(el.textContent || ''))
    );
    if (byText) return byText;
  }
  return null;
}

/**
 * Deterministically opens Gmail Compose (if closed) and fills To / Subject / Body in ~0.4–1.0s
 * with zero LLM round-trips and zero dependency on saved workflows or selector memory.
 */
export async function fillGmailCompose(opts: {
  to?: string;
  subject?: string;
  body?: string;
}): Promise<ActionExecResult> {
  if (!findSubjectInput() && !findBodyInput()) {
    const composeBtn = findComposeButton();
    if (!composeBtn) {
      return { ok: false, message: 'Could not find the Gmail Compose button on this page.' };
    }
    const r = composeBtn.getBoundingClientRect();
    await visualGuide.moveTo(r.left + r.width / 2, r.top + r.height / 2, 'Compose');
    markAgentAction();
    dispatchFullMouseClick(composeBtn as unknown as MinimalElement);
    for (let i = 0; i < 35; i++) {
      if (findSubjectInput() || findBodyInput()) break;
      await new Promise((res) => setTimeout(res, 80));
    }
  }

  const filled: string[] = [];

  if (opts.to) {
    let toEl = findToInput();
    if (!toEl) {
      const collapsed = findCollapsedRecipientBar(document as unknown as Parameters<typeof findCollapsedRecipientBar>[0]);
      if (collapsed) {
        markAgentAction();
        dispatchFullMouseClick(collapsed as unknown as MinimalElement);
        await new Promise((r) => setTimeout(r, 120));
        toEl = findToInput();
      }
    }
    if (toEl) {
      markAgentAction();
      toEl.focus({ preventScroll: true });
      setNativeInputValue(toEl, opts.to);
      toEl.dispatchEvent(new Event('input', { bubbles: true }));
      toEl.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      markAgentAction();
      dispatchKeyCombo(toEl, 'Enter');
      await new Promise((r) => setTimeout(r, 80));
      filled.push(`To: ${opts.to}`);
    }
  }

  if (opts.subject) {
    const subjEl = findSubjectInput();
    if (subjEl) {
      markAgentAction();
      subjEl.focus({ preventScroll: true });
      setNativeInputValue(subjEl, opts.subject);
      subjEl.dispatchEvent(new Event('input', { bubbles: true }));
      subjEl.dispatchEvent(new Event('change', { bubbles: true }));
      filled.push(`Subject: "${opts.subject.slice(0, 40)}"`);
    }
  }

  if (opts.body) {
    const bodyEl = findBodyInput();
    if (bodyEl) {
      markAgentAction();
      bodyEl.focus({ preventScroll: true });
      if (bodyEl instanceof HTMLTextAreaElement || bodyEl instanceof HTMLInputElement) {
        setNativeInputValue(bodyEl, opts.body);
        bodyEl.dispatchEvent(new Event('input', { bubbles: true }));
        bodyEl.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        // Bulk insertText fills long bodies instantly instead of typing char-by-char
        let ok = false;
        try {
          document.execCommand?.('selectAll', false);
          ok = Boolean(document.execCommand?.('insertText', false, opts.body));
        } catch {
          ok = false;
        }
        if (!ok || !(bodyEl.innerText || '').trim()) {
          bodyEl.textContent = opts.body;
        }
        bodyEl.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: opts.body }));
      }
      filled.push(`Body (${opts.body.length} chars)`);
    }
  }

  if (filled.length === 0) {
    return { ok: false, message: 'Gmail compose dialog opened, but could not locate To/Subject/Body fields.' };
  }

  return {
    ok: true,
    message: `Draft filled instantly (${filled.join(' · ')})`,
  };
}

/**
 * Clicks Gmail's Send button directly in < 150ms (works on both inbox popups and standalone ?view=cm&fs=1).
 * Falls back to Gmail's native Cmd+Enter / Ctrl+Enter send shortcut if the button DOM is customized.
 */
export async function clickGmailSendButton(): Promise<ActionExecResult> {
  const sendBtn = findSendButton();
  if (sendBtn) {
    const r = sendBtn.getBoundingClientRect();
    await visualGuide.moveTo(r.left + r.width / 2, r.top + r.height / 2, 'Send');
    markAgentAction();
    dispatchFullMouseClick(sendBtn as unknown as MinimalElement);
    return { ok: true, message: 'Clicked Gmail Send button.' };
  }
  const bodyEl = findBodyInput();
  if (bodyEl) {
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
    markAgentAction();
    bodyEl.focus({ preventScroll: true });
    dispatchKeyCombo(bodyEl, 'Enter', [isMac ? 'meta' : 'ctrl']);
    return {
      ok: true,
      message: `Triggered Gmail Send shortcut (${isMac ? 'Cmd+Enter' : 'Ctrl+Enter'}).`,
    };
  }
  return { ok: false, message: 'Could not find the Send button inside the active Gmail compose dialog.' };
}
