import { isRestrictedBrowserUrl } from '../shared/safety';
import type { DomSnapshot, VectraSettings } from '../shared/types';

export async function ensureContentScript(tabId: number, tabUrl?: string): Promise<boolean> {
  if (isRestrictedBrowserUrl(tabUrl)) return false;
  try {
    const res = (await chrome.tabs.sendMessage(tabId, { type: 'VECTRA_PING_CONTENT' })) as
      | { ok?: boolean }
      | undefined;
    if (res?.ok) return true;
  } catch {
    // not injected yet — inject below
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
    await new Promise((r) => setTimeout(r, 120));
    return true;
  } catch {
    return false;
  }
}

export async function sendToTab<T = unknown>(tabId: number, message: unknown): Promise<T | null> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  } catch {
    return null;
  }
}

async function compressScreenshot(
  dataUrl: string,
  maxWidth: number,
  quality: number
): Promise<string> {
  try {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const bitmap = await createImageBitmap(blob);
    const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return dataUrl;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const arrayBuffer = await outBlob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return `data:image/jpeg;base64,${btoa(binary)}`;
  } catch {
    return dataUrl;
  }
}

export async function captureTabPerception(
  tab: chrome.tabs.Tab,
  settings: VectraSettings,
  includeScreenshot: boolean
): Promise<{ snapshot: DomSnapshot; screenshotDataUrl?: string }> {
  const tabId = tab.id;
  if (tabId === undefined) {
    throw new Error('No active browser tab found.');
  }
  if (isRestrictedBrowserUrl(tab.url)) {
    throw new Error(
      'Chrome restricts extensions from reading or controlling internal browser pages (chrome://, Web Store, etc.). Switch to any regular website.'
    );
  }

  const ready = await ensureContentScript(tabId, tab.url);
  if (!ready) {
    throw new Error('Could not attach VECTRA to this tab. Reload the page and try again.');
  }

  const snapshot = await sendToTab<DomSnapshot>(tabId, {
    type: 'CONTENT_SNAPSHOT',
    showMarks: includeScreenshot && Boolean(tab.active) && settings.tuning.showSetOfMarks,
    maskPasswords: settings.safety.maskPasswords,
    customSelectors: settings.safety.maskCustomSelectors,
  });

  if (!snapshot) {
    throw new Error('Timed out reading page structure. Please try again.');
  }

  // Skip captureVisibleTab when running on a background tab so we never mix another tab's screenshot
  // with this tab's DOM (lets tasks continue smoothly in the background while user switches pages).
  if (!includeScreenshot || !tab.active) {
    return { snapshot };
  }

  const windowId = tab.windowId;
  // Mask sensitive fields (and optionally draw Set-of-Marks badges) before capture, then always unmask
  try {
    await sendToTab(tabId, {
      type: 'CONTENT_MASK_SENSITIVE',
      maskPasswords: settings.safety.maskPasswords,
      customSelectors: settings.safety.maskCustomSelectors,
      showMarks: settings.tuning.showSetOfMarks,
    });
    const rawDataUrl = await chrome.tabs.captureVisibleTab(windowId, {
      format: 'jpeg',
      quality: Math.round(Math.max(40, Math.min(92, settings.tuning.screenshotQuality * 100))),
    });
    const compressed = await compressScreenshot(
      rawDataUrl,
      settings.tuning.screenshotMaxWidth,
      settings.tuning.screenshotQuality
    );
    return { snapshot, screenshotDataUrl: compressed };
  } catch (err) {
    console.warn('[VECTRA] Screenshot capture failed, continuing DOM-only:', err);
    return { snapshot };
  } finally {
    await sendToTab(tabId, { type: 'CONTENT_UNMASK_SENSITIVE' });
  }
}

/**
 * Lightweight masked frame capture for Gemini Live Duplex streaming.
 * Does NOT rebuild the DOM snapshot, keeping element IDs stable between inspect_page and clicks
 * and avoiding Set-of-Marks badge flicker on screen.
 */
export async function captureMaskedFrame(
  tab: chrome.tabs.Tab,
  settings: VectraSettings,
  maxWidth = 960,
  quality = 0.72
): Promise<string | null> {
  const tabId = tab.id;
  if (tabId === undefined || isRestrictedBrowserUrl(tab.url)) return null;
  const ready = await ensureContentScript(tabId, tab.url);
  if (!ready) return null;

  try {
    await sendToTab(tabId, {
      type: 'CONTENT_MASK_SENSITIVE',
      maskPasswords: settings.safety.maskPasswords,
      customSelectors: settings.safety.maskCustomSelectors,
      showMarks: false,
    });
    const rawDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'jpeg',
      quality: Math.round(Math.max(45, Math.min(92, quality * 100))),
    });
    return await compressScreenshot(rawDataUrl, maxWidth, quality);
  } catch {
    return null;
  } finally {
    await sendToTab(tabId, { type: 'CONTENT_UNMASK_SENSITIVE' });
  }
}

export async function waitForTabComplete(tabId: number, timeoutMs = 12000): Promise<void> {
  const existing = await chrome.tabs.get(tabId).catch(() => null);
  if (existing?.status === 'complete') {
    await new Promise((r) => setTimeout(r, 320));
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      setTimeout(resolve, 350);
    };
    const listener = (updatedId: number, info: chrome.tabs.TabChangeInfo) => {
      if (updatedId === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

export async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab ?? null;
}

export async function listWindowTabs(windowId?: number): Promise<chrome.tabs.Tab[]> {
  return chrome.tabs.query(windowId !== undefined ? { windowId } : { currentWindow: true });
}
