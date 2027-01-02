import { buildMxGraphClipboardXml, isDrawIoUrl, matchDrawIoLogicGateXml } from '../shared/drawio';
import { buildExcalidrawClipboardPayload } from '../shared/excalidraw';
import {
  detectHostOsFromHint,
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
import { extractDetailTargetHints } from '../shared/visual-target';
import type { ActionExecResult, AgentAction } from '../shared/types';
import { visualGuide } from './cursor';
import { getElementLabelScore, resolveTargetElement } from './dom';
import {
  clearExcalidrawCanvas,
  controlExcalidrawCanvasView,
  dispatchCanvasWheelPan,
  exitCanvasTextEditor,
  findPrimaryCanvas,
  getCanvasFingerprint,
  makePointerInit,
  performPointerDragPath,
  prepareExcalidrawCanvasCenter,
  selectCanvasTool,
  typeCanvasLabel,
} from './adapters/canvas-excalidraw';
import {
  findCodeEditorContainer,
  findCodeEditorInput,
  findEditableFallback,
  insertIntoCodeEditor,
} from './adapters/code-editors';
import {
  isGoogleDocsPage,
  controlGoogleDocsZoom,
  resizeImageInGoogleDocs,
} from './adapters/docs-media';
import {
  canElementScrollInDir,
  detectPdfPageIndicator,
  findDrivePreviewFocusTarget,
  findOverlayScrollContainer,
  findPrimaryScrollContainer as findBestScrollContainer,
  isDrivePdfPreviewActive,
  tryAdvancePdfPage,
} from './adapters/scroll-helper';
import {
  CODE_EDITOR_SELECTOR,
  dispatchKeyCombo,
  isCodeIntent,
  isEditableElement,
  isSearchInput,
  markAgentAction,
  normalizedBoxToRect,
  normToPx,
  setNativeInputValue,
  summarizeEl,
} from './adapters/dom-primitives';
import {
  clickMapZoomButton,
  exitVideoViewportFullscreen,
  setVideoViewportFullscreen,
} from './adapters/maps-video';
import {
  findSemanticVisualTarget,
  findVisibleTextRects,
  getVisibleMetricHints,
} from './adapters/visual-query';

export { wasRecentAgentAction } from './adapters/dom-primitives';
export { attachFilesIntoPage, findTargetImageInfo, pasteImageIntoPage } from './adapters/docs-media';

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
      const pdfBefore = !isHoriz ? detectPdfPageIndicator() : null;
      const driveActive = !isHoriz && (pdfBefore !== null || isDrivePdfPreviewActive());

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
          if (canElementScrollInDir(cur, action.direction)) {
            explicitScrollable = cur;
            break;
          }
          cur = cur.parentElement;
        }
      }

      // Always prefer an active fullscreen modal / Google Drive PDF preview pane BEFORE window
      // so we never scroll the hidden Drive file list behind the preview!
      const overlayScrollable = findOverlayScrollContainer(action.direction, isHoriz);
      const scrollTarget: Window | Element =
        explicitScrollable ??
        overlayScrollable ??
        (!driveActive && canElementScrollInDir(window, action.direction)
          ? window
          : (findBestScrollContainer(action.direction, isHoriz) ?? window));

      const before = readPos(scrollTarget);
      applyScroll(scrollTarget, false);
      await new Promise((r) => setTimeout(r, 340));
      let after = readPos(scrollTarget);
      let moved = Math.max(Math.abs(after.top - before.top), Math.abs(after.left - before.left));

      if (moved < 4 && canElementScrollInDir(scrollTarget, action.direction)) {
        applyScroll(scrollTarget, true);
        await new Promise((r) => setTimeout(r, 80));
        after = readPos(scrollTarget);
        moved = Math.max(Math.abs(after.top - before.top), Math.abs(after.left - before.left));
      }

      if (moved < 4 && scrollTarget === window) {
        const inner = findBestScrollContainer(action.direction, isHoriz);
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
            const pdfAfter = !isHoriz ? detectPdfPageIndicator() : null;
            const pageNote = pdfAfter ? ` (page ${pdfAfter.current} of ${pdfAfter.total})` : '';
            return { ok: true, message: `Scrolled ${action.direction} (${Math.round(innerMoved)}px)${pageNote}` };
          }
        }
      }

      if (moved < 4) {
        const hitEl: Element | null =
          scrollTarget instanceof Element
            ? scrollTarget
            : (findDrivePreviewFocusTarget() ??
                document.querySelector('.kix-appview-editor') ??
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
          await new Promise((res) => setTimeout(res, 180));
          after = readPos(scrollTarget);
          moved = Math.max(Math.abs(after.top - before.top), Math.abs(after.left - before.left));
        }
      }

      if (moved >= 4) {
        const pdfAfter = !isHoriz ? detectPdfPageIndicator() : null;
        const pageNote = pdfAfter ? ` (page ${pdfAfter.current} of ${pdfAfter.total})` : '';
        return { ok: true, message: `Scrolled ${action.direction} (${Math.round(moved)}px)${pageNote}` };
      }

      // Check whether a virtualized PDF viewer (like Google Drive preview) still has more pages!
      if (!isHoriz && pdfBefore) {
        const hasMore =
          action.direction === 'down' || action.direction === 'bottom'
            ? pdfBefore.current < pdfBefore.total
            : action.direction === 'up' || action.direction === 'top'
              ? pdfBefore.current > 1
              : false;
        if (hasMore) {
          const pageStep = await tryAdvancePdfPage(action.direction, pdfBefore);
          if (pageStep.moved) {
            return {
              ok: true,
              message: `Scrolled PDF ${action.direction} to page ${pageStep.current} of ${pageStep.total}`,
            };
          }
          return {
            ok: false,
            message: `PDF is still on page ${pdfBefore.current} of ${pdfBefore.total} (NOT at the end of the file). Click page ${Math.min(pdfBefore.total, pdfBefore.current + 1)} in the left thumbnail strip or inside the PDF viewer first.`,
          };
        }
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
      if (excaliCanvas) {
        const dir = action.direction ?? 'fit';
        return await controlExcalidrawCanvasView(excaliCanvas, dir);
      }
      if (isGoogleDocsPage()) {
        return await controlGoogleDocsZoom(action.direction ?? 'out', action.factor);
      }
      const mapZoomRes = await clickMapZoomButton(action.direction);
      if (mapZoomRes) return mapZoomRes;
      return { ok: false, message: 'No Excalidraw canvas, Google Docs zoom bar, or map zoom widget on this page.' };
    }

    case 'resize_image': {
      if (isGoogleDocsPage()) {
        return await resizeImageInGoogleDocs({
          direction: action.direction,
          widthInches: action.widthInches,
          percent: action.percent,
        });
      }
      return { ok: false, message: 'Image resizing is supported on Google Docs (select the image first).' };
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
      if (cleanLabel) {
        const textMatches = findVisibleTextRects(cleanLabel, 6);
        const inView =
          textMatches.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? textMatches[0];
        if (inView && action.id === undefined) {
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
      // Guard across ALL websites: if the caller named a specific target (e.g. "Untitled document"),
      // NEVER blindly highlight a DIFFERENT labeled button (e.g. "Bulleted list") just because guessed (x, y) landed on it!
      if (
        resolved.matchedBy === 'coord' &&
        cleanLabel &&
        resolved.element &&
        resolved.element.tagName !== 'CANVAS' &&
        resolved.element.tagName !== 'VIDEO' &&
        resolved.element.tagName !== 'IMG'
      ) {
        const altMatches = findVisibleTextRects(cleanLabel, 4);
        const altInView =
          altMatches.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? altMatches[0];
        if (altInView) {
          visualGuide.highlight(altInView, action);
          return { ok: true, message: `Highlighted "${cleanLabel}"` };
        }
        const hitName = (
          resolved.element.getAttribute('aria-label') ||
          resolved.element.getAttribute('title') ||
          resolved.element.getAttribute('data-tooltip') ||
          ''
        ).trim();
        if (hitName && getElementLabelScore(resolved.element, cleanLabel) < 35) {
          const sem = findSemanticVisualTarget(cleanLabel, searchContext);
          if (sem) {
            visualGuide.highlight(sem.rect, action);
            return { ok: true, message: `Highlighted "${sem.label}"` };
          }
          return {
            ok: false,
            message: `Refused wrong highlight target: coordinates landed on "${hitName}" instead of "${cleanLabel}". Use the exact element id or visible text.`,
          };
        }
      }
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
      // Guard across ALL websites: if the caller passed a stale/wrong id alongside a real target label
      // (e.g. "Untitled document"), NEVER fall through to guessed coords sitting on a DIFFERENT labeled button
      // (e.g. "Bulleted list")! Snap to the real matching input/text/control or refuse honestly.
      if (
        resolved.matchedBy === 'coord' &&
        cleanLabel &&
        resolved.element &&
        resolved.element.tagName !== 'CANVAS' &&
        resolved.element.tagName !== 'VIDEO' &&
        resolved.element.tagName !== 'IMG'
      ) {
        const altMatches = findVisibleTextRects(cleanLabel, 4);
        const altInView =
          altMatches.find((m) => m.y >= 0 && m.y + m.h <= window.innerHeight) ?? altMatches[0];
        if (altInView) {
          visualGuide.arrow(altInView, action);
          return { ok: true, message: `Pointed arrow to "${cleanLabel}"` };
        }
        const hitName = (
          resolved.element.getAttribute('aria-label') ||
          resolved.element.getAttribute('title') ||
          resolved.element.getAttribute('data-tooltip') ||
          ''
        ).trim();
        if (hitName && getElementLabelScore(resolved.element, cleanLabel) < 35) {
          const sem = findSemanticVisualTarget(cleanLabel, searchContext);
          if (sem) {
            visualGuide.arrow(sem.rect, action);
            return { ok: true, message: `Pointed arrow to "${sem.label}"` };
          }
          return {
            ok: false,
            message: `Refused wrong arrow target: coordinates landed on "${hitName}" instead of "${cleanLabel}". Use the exact element id or visible text.`,
          };
        }
      }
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
      let rects = findVisibleTextRects(query, maxMatches);
      // On YouTube playlists/courses, jump straight to off-screen matching video titles (above OR below viewport)
      if (rects.length === 0 && /(?:^|\.)youtube\.com$/i.test(location.hostname)) {
        const qLow = query.toLowerCase();
        const anchors = Array.from(
          document.querySelectorAll<HTMLAnchorElement>(
            'ytd-playlist-video-renderer a#video-title, ytd-playlist-panel-video-renderer a#wc-endpoint, a.yt-lockup-metadata-view-model__title, a.yt-lockup-metadata-view-model-wiz__title, ytd-rich-item-renderer a#video-title-link'
          )
        );
        const matchEl = anchors.find((a) => {
          const t = (a.getAttribute('title') || a.textContent || '').toLowerCase();
          return t.includes(qLow);
        });
        if (matchEl) {
          matchEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          await new Promise((r) => setTimeout(r, 380));
          rects = findVisibleTextRects(query, maxMatches);
          if (rects.length === 0) {
            const mr = matchEl.getBoundingClientRect();
            if (mr.width > 0 && mr.height > 0) {
              rects = [{ x: mr.left, y: mr.top, w: mr.width, h: mr.height }];
            }
          }
        }
      }
      if (rects.length === 0) {
        return {
          ok: false,
          message: `Could not find "${query}" on this page. Check the full playlist index or try scrolling up/down.`,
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

    case 'clear_canvas': {
      const canvas = findPrimaryCanvas();
      if (!canvas) {
        return {
          ok: false,
          message: 'No whiteboard canvas found on this page.',
        };
      }
      const cleared = await clearExcalidrawCanvas(canvas);
      return cleared.ok
        ? { ok: true, message: cleared.alreadyEmpty ? 'Canvas is already clear.' : 'Cleared Excalidraw canvas.' }
        : { ok: false, message: 'Could not clear the canvas — click the canvas and try again.' };
    }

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
      // On Excalidraw, newly pasted diagrams remain group-selected as ONE block!
      // When moving a single element/label (e.g. "move Matrix down"), press Escape first
      // so we deselect the group instead of dragging the entire diagram together!
      const isExcaliDrag = canvas.classList.contains('excalidraw__canvas');
      const dragDesc = `${action.reason ?? ''} ${action.label ?? ''}`.toLowerCase();
      const wantsWholeGroup = /\b(whole|entire|all|everything|group|full\s+diagram|all\s+shapes|entire\s+drawing)\b/.test(
        dragDesc
      );
      if (isExcaliDrag && effectiveTool === 'select' && !wantsWholeGroup) {
        markAgentAction();
        dispatchKeyCombo(document.activeElement ?? canvas, 'Escape');
        await new Promise((r) => setTimeout(r, 60));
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
      // Native editable vector shapes on draw.io / diagrams.net via `<mxGraphModel>` XML clipboard paste!
      // (draw.io uses mxGraph SVG rather than HTML <canvas>, so never fall back to pasting flat PNG images.)
      const drawIoContainer =
        isDrawIoUrl(location.href) || Boolean(document.querySelector('.geDiagramContainer'))
          ? document.querySelector<HTMLElement>('.geDiagramContainer, .mxGraphContainer') ?? document.body
          : null;
      if (drawIoContainer && !document.querySelector('canvas.excalidraw__canvas')) {
        const dr = drawIoContainer.getBoundingClientRect();
        const cx = Math.max(80, Math.round(dr.left + dr.width / 2));
        const cy = Math.max(80, Math.round(dr.top + dr.height / 2));
        await visualGuide.moveTo(cx, cy, 'Draw on draw.io');
        markAgentAction();
        drawIoContainer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
        drawIoContainer.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
        drawIoContainer.focus?.({ preventScroll: true });
        await new Promise((r) => setTimeout(r, 80));

        if (action.clearCanvas) {
          const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
          dispatchKeyCombo(document.activeElement ?? drawIoContainer, 'a', [isMac ? 'meta' : 'ctrl']);
          await new Promise((r) => setTimeout(r, 60));
          dispatchKeyCombo(document.activeElement ?? drawIoContainer, 'Backspace');
          await new Promise((r) => setTimeout(r, 90));
        }

        const beforeSvgNodes = drawIoContainer.querySelectorAll('svg g').length;
        const logicGate = matchDrawIoLogicGateXml(`${action.reason ?? ''} ${action.shapes.map((s) => s.label ?? '').join(' ')}`);
        const built = logicGate
          ? { xml: logicGate.xml, cellCount: 1, label: logicGate.label }
          : { ...buildMxGraphClipboardXml(action.shapes, Math.max(800, dr.width || 1200), Math.max(520, dr.height || 720)), label: `${action.shapes.length} shape(s)` };

        const mxfileXml = `<mxfile><diagram name="Page-1">${built.xml}</diagram></mxfile>`;
        const dt = new DataTransfer();
        dt.items.add(new File([mxfileXml], 'vectra-diagram.drawio', { type: 'application/xml' }));
        markAgentAction();
        drawIoContainer.dispatchEvent(
          new DragEvent('dragover', {
            bubbles: true,
            cancelable: true,
            clientX: cx,
            clientY: cy,
            dataTransfer: dt,
          })
        );
        drawIoContainer.dispatchEvent(
          new DragEvent('drop', {
            bubbles: true,
            cancelable: true,
            clientX: cx,
            clientY: cy,
            dataTransfer: dt,
          })
        );
        await new Promise((r) => setTimeout(r, 420));
        const afterSvgNodes = drawIoContainer.querySelectorAll('svg g').length;
        if (afterSvgNodes > beforeSvgNodes) {
          return {
            ok: true,
            message: `Placed editable native draw.io ${built.label} (${afterSvgNodes - beforeSvgNodes} new mxGraph group(s), verified vector shapes)`,
          };
        }
        return {
          ok: false,
          message: `draw.io did not render the dropped XML (${built.label}) — make sure a blank diagram tab is active and unlocked.`,
        };
      }

      const canvas = findPrimaryCanvas();
      if (!canvas) {
        return { ok: false, message: 'No drawing canvas found on this page — emit draw_diagram (SVG) instead.' };
      }

      if (action.clearCanvas) {
        await clearExcalidrawCanvas(canvas);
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
              // Deselect newly pasted group so a follow-up single-label drag ("move Matrix down")
              // moves ONLY that element instead of dragging the entire diagram!
              markAgentAction();
              dispatchKeyCombo(document.activeElement ?? canvas, 'Escape');
              await new Promise((r) => setTimeout(r, 50));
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
        markAgentAction();
        dispatchKeyCombo(document.activeElement ?? canvas, 'Escape');
        await new Promise((r) => setTimeout(r, 50));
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
