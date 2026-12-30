import { computeDocsTargetWidth, pickNextDocsZoomPct } from '../../shared/docs-helpers';
import type { ActionExecResult, MediaAttachment } from '../../shared/types';
import { visualGuide } from '../cursor';
import { resolveTargetElement } from '../dom';
import {
  controlExcalidrawCanvasView,
  findPrimaryCanvas,
  makePointerInit,
  prepareExcalidrawCanvasCenter,
} from './canvas-excalidraw';
import {
  dispatchKeyCombo,
  isEditableElement,
  isSearchInput,
  markAgentAction,
  summarizeEl,
} from './dom-primitives';

export async function dataUrlToPngBlob(
  dataUrl: string,
  svgFallback?: string,
  maxWidthPx?: number
): Promise<Blob> {
  // Rasterize SVGs, non-PNG images, or oversized images (when maxWidthPx is given, e.g. Google Docs)
  // via an HTML canvas so pasted images fit cleanly inside the document width without overflowing.
  const needsRasterize =
    Boolean(maxWidthPx && maxWidthPx > 0) ||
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
      const natW = Math.max(1, img.naturalWidth || 1200);
      const natH = Math.max(1, img.naturalHeight || 720);
      const scale = maxWidthPx && maxWidthPx > 0 && natW > maxWidthPx ? maxWidthPx / natW : 1;
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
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

export function isGoogleDocsPage(): boolean {
  return (
    location.hostname.toLowerCase().includes('docs.google.com') &&
    (location.pathname.includes('/document/') ||
      Boolean(document.querySelector('iframe.docs-texteventtarget-iframe')))
  );
}

export async function controlGoogleDocsZoom(
  direction: 'in' | 'out' | 'reset' | 'fit' | 'selection',
  factor?: number
): Promise<ActionExecResult> {
  const findZoomInput = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>(
      '#zoomSelect input, .docs-toolbar-zoom-combobox input, input.goog-toolbar-combo-button-input[aria-label*="Zoom" i], [role="combobox"][aria-label*="Zoom" i] input, input[aria-label="Zoom"]'
    );
  const input = findZoomInput();
  if (input) {
    const curMatch = (input.value || '').match(/(\d+(?:\.\d+)?)/);
    const currentPct = curMatch?.[1] ? Number(curMatch[1]) : 100;
    const targetVal = pickNextDocsZoomPct(currentPct, direction, factor);

    markAgentAction();
    input.focus({ preventScroll: true });
    input.select?.();
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (nativeSetter) {
      nativeSetter.call(input, targetVal);
    } else {
      input.value = targetVal;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    dispatchKeyCombo(input, 'Enter');
    await new Promise((r) => setTimeout(r, 120));
    input.blur();

    // Restore focus cleanly to the Docs editor iframe
    const docsIframe = document.querySelector<HTMLIFrameElement>('iframe.docs-texteventtarget-iframe');
    docsIframe?.contentWindow?.focus?.();
    return {
      ok: true,
      message: `Adjusted Google Docs document zoom to ${targetVal} (browser tab zoom unchanged)`,
    };
  }

  // Dropdown fallback if Google Docs renders Zoom as a non-input combobox button
  const combo = document.querySelector<HTMLElement>(
    '#zoomSelect [role="button"], #zoomSelect, .docs-toolbar-zoom-combobox, [role="combobox"][aria-label*="Zoom" i]'
  );
  if (combo) {
    const curMatch = (combo.textContent || '').match(/(\d+(?:\.\d+)?)/);
    const currentPct = curMatch?.[1] ? Number(curMatch[1]) : 100;
    const targetVal = pickNextDocsZoomPct(currentPct, direction, factor);
    markAgentAction();
    combo.click();
    await new Promise((r) => setTimeout(r, 160));
    const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"], .goog-menuitem'))
      .find((el) => (el.textContent || '').trim().toLowerCase() === targetVal.toLowerCase());
    if (item) {
      markAgentAction();
      item.click();
      await new Promise((r) => setTimeout(r, 120));
      return {
        ok: true,
        message: `Adjusted Google Docs document zoom to ${targetVal} (browser tab zoom unchanged)`,
      };
    }
  }

  return {
    ok: false,
    message: 'Could not find the Google Docs Zoom toolbar box (browser tab zoom was NOT changed).',
  };
}

export async function resizeImageInGoogleDocs(opts: {
  direction?: 'smaller' | 'larger' | 'fit';
  widthInches?: number;
  percent?: number;
}): Promise<ActionExecResult> {
  const findWidthInput = (): HTMLInputElement | null => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLInputElement>(
        'input[aria-label*="Width" i], input[aria-label*="width" i]'
      )
    );
    return (
      candidates.find((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 20 && r.height > 12;
      }) ?? null
    );
  };

  let widthInput = findWidthInput();
  if (!widthInput) {
    const imgOptsBtn = document.querySelector<HTMLElement>(
      '[aria-label*="Image options" i], [data-tooltip*="Image options" i], .docs-toolbar-image-options-button'
    );
    if (!imgOptsBtn) {
      return {
        ok: false,
        message: 'Select the image inside Google Docs first (click the image), then say "resize smaller" or "fit to page".',
      };
    }
    markAgentAction();
    imgOptsBtn.click();
    await new Promise((r) => setTimeout(r, 320));
    widthInput = findWidthInput();
  }

  if (!widthInput) {
    // Expand "Size & rotation" accordion inside Image options sidebar if collapsed
    const sizeHeader = Array.from(document.querySelectorAll<HTMLElement>('[role="button"], button, .docs-sidebar-section-header'))
      .find((el) => /size\s*&\s*rotation/i.test(el.textContent || el.getAttribute('aria-label') || ''));
    if (sizeHeader) {
      markAgentAction();
      sizeHeader.click();
      await new Promise((r) => setTimeout(r, 220));
      widthInput = findWidthInput();
    }
  }

  if (!widthInput) {
    return {
      ok: false,
      message: 'Opened Google Docs Image options, but could not locate the Width input. Expand "Size & rotation" and try again.',
    };
  }

  const curNum = parseFloat((widthInput.value || '').replace(/[^0-9.]/g, '')) || 6.0;
  const targetInches = computeDocsTargetWidth(curNum, opts);
  markAgentAction();
  widthInput.focus({ preventScroll: true });
  widthInput.select?.();
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (nativeSetter) {
    nativeSetter.call(widthInput, String(targetInches));
  } else {
    widthInput.value = String(targetInches);
  }
  widthInput.dispatchEvent(new Event('input', { bubbles: true }));
  widthInput.dispatchEvent(new Event('change', { bubbles: true }));
  dispatchKeyCombo(widthInput, 'Enter');
  await new Promise((r) => setTimeout(r, 140));
  return {
    ok: true,
    message: `Resized Google Docs image width from ${curNum} in to ${targetInches} in.`,
  };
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
  placement?: 'end' | 'start' | 'cursor';
  maxWidth?: number;
}): Promise<ActionExecResult> {
  const isDocs = isGoogleDocsPage();
  const maxWidthPx = opts.maxWidth ?? (isDocs && !opts.copyOnly ? 620 : undefined);
  let blob: Blob;
  try {
    blob = await dataUrlToPngBlob(opts.dataUrl, opts.svg, maxWidthPx);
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
    docsIframe.contentWindow?.focus?.();
    targetEl.focus?.({ preventScroll: true });
    await new Promise((r) => setTimeout(r, 60));

    // Move the real Google Docs text caret (window scrolling does NOT move the Docs caret!).
    const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
    if (opts.placement === 'end') {
      markAgentAction();
      dispatchKeyCombo(targetEl, isMac ? 'ArrowDown' : 'End', [isMac ? 'meta' : 'ctrl']);
      await new Promise((r) => setTimeout(r, 90));
      markAgentAction();
      dispatchKeyCombo(targetEl, 'Enter');
      await new Promise((r) => setTimeout(r, 50));
      markAgentAction();
      dispatchKeyCombo(targetEl, 'Enter');
      await new Promise((r) => setTimeout(r, 80));
    } else if (opts.placement === 'start') {
      markAgentAction();
      dispatchKeyCombo(targetEl, isMac ? 'ArrowUp' : 'Home', [isMac ? 'meta' : 'ctrl']);
      await new Promise((r) => setTimeout(r, 80));
      markAgentAction();
      dispatchKeyCombo(targetEl, 'Enter');
      await new Promise((r) => setTimeout(r, 70));
    }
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
    await new Promise((r) =>
      setTimeout(r, targetLabel === 'Google Docs' ? 500 : targetLabel === 'Excalidraw canvas' ? 280 : 180)
    );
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

export function attachmentToFile(att: MediaAttachment): File | null {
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

export function fileMatchesAccept(file: File, acceptAttr: string): number {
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

export function assignFilesToInput(input: HTMLInputElement, files: File[]): boolean {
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

