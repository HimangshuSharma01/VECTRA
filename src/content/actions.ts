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

function findEditableFallback(hintEl: Element | null, reason?: string): HTMLElement | null {
  const inputQuery =
    'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, [contenteditable="true"]';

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

  // 4. Look for a visible search input on the page if the target or reason hints at searching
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

  // 4. Last fallback: any visible search input on page
  const anyVisible = Array.from(document.querySelectorAll(inputQuery)).find((node) => {
    if (!isEditableElement(node)) return false;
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
        target.element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        await new Promise((r) => setTimeout(r, 120));
      }
      const r = target.element?.getBoundingClientRect();
      const px = r ? r.left + r.width / 2 : target.point.x;
      const py = r ? r.top + r.height / 2 : target.point.y;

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
      let el = (target.element ?? document.activeElement) as HTMLElement | null;
      if (!isEditableElement(el)) {
        // Smart recovery: if the model targeted a Search button or container wrapper, find its actual input!
        const recovered = findEditableFallback(el, action.reason);
        if (recovered) {
          el = recovered;
        }
      }
      if (!el) return { ok: false, message: 'No input element found to type into' };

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
      const resolved = resolveTargetElement({ id: action.id, x: action.x, y: action.y });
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
      const resolved = resolveTargetElement({ id: action.id, x: action.x, y: action.y });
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

    case 'clear_annotations':
      visualGuide.clearAnnotations();
      return { ok: true, message: 'Cleared visual annotations' };

    default:
      return { ok: false, message: `Action ${action.type} is handled by background worker` };
  }
}
