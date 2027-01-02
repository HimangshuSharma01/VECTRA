import {
  BUILTIN_ACTION_LABELS,
  normalizeBuiltinAction,
  normalizeGestureKind,
  parseControlModeCommand,
  parseGestureBindCommand,
  parseRememberLastRunCommand,
} from '../shared/gesture-control';
import { testProviderConnection } from '../shared/llm';
import {
  buildLiveSystemInstruction,
  resolveLiveCapabilities,
  shouldUseGeminiLiveForSettings,
  shouldUseOpenAiRealtimeForSettings,
} from '../shared/live-provider';
import { parseRememberCommand } from '../shared/personal-memory';
import {
  isEnterQuietModeCommand,
  matchResumeFromQuietPhrase,
  normalizeTranslateLang,
  parseActionModeCommand,
  parseLiveTranslateCommand,
  parseTranslationRequest,
} from '../shared/quiet-mode';
import {
  isBlankOrNewTabUrl,
  isRestrictedBrowserUrl,
  isVoiceStopCommand,
  matchVoiceConfirmDecision,
} from '../shared/safety';
import { loadSettings, updateSettings } from '../shared/storage';
import type { ExtMessage, OffscreenEvent, VectraSettings } from '../shared/types';
import { AgentOrchestrator } from './agent';
import { captureMaskedFrame, captureTabPerception, ensureContentScript, getActiveTab, sendToTab } from './capture';

let creatingOffscreen: Promise<void> | null = null;
let liveFrameTimer: ReturnType<typeof setInterval> | null = null;
let liveFrameInFlight = false;
let liveFramePending = false;
let geminiInputBuffer = '';
let geminiInputTimer: ReturnType<typeof setTimeout> | null = null;
let geminiOutBuffer = '';
let geminiOutTimer: ReturnType<typeof setTimeout> | null = null;
let liveCaptionBuffer = '';
let liveCaptionResetTimer: ReturnType<typeof setTimeout> | null = null;
let liveCaptionDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let liveCaptionAbort: AbortController | null = null;
let liveMicWanted = false;
let liveReconnectAttempts = 0;
let liveReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let quietInputResetTimer: ReturnType<typeof setTimeout> | null = null;
const MAX_LIVE_RECONNECTS = 4;
let lastActionFrameToLiveAt = 0;
let globalCameraWanted = false;
let globalVideoRecording = false;
let globalVideoFrames: string[] = [];
let globalVideoStartedAt = 0;
let globalVideoLastGrabAt = 0;
let globalVideoTimer: ReturnType<typeof setTimeout> | null = null;
let globalVideoTabId: number | null = null;

function clearLiveReconnectTimer(): void {
  if (liveReconnectTimer) {
    clearTimeout(liveReconnectTimer);
    liveReconnectTimer = null;
  }
}

function scheduleGeminiLiveReconnect(reason?: string): void {
  if (!liveMicWanted || liveReconnectTimer) return;
  const isFatal =
    Boolean(reason) &&
    /not-allowed|permission|invalid.*key|api key|401|403|unauthorized|quota|resource[\s_-]?exhausted|429|policy/i.test(
      reason ?? ''
    );
  if (isFatal) {
    liveMicWanted = false;
    void orchestrator.updateVoiceState(false, false, reason, false);
    return;
  }
  if (liveReconnectAttempts >= MAX_LIVE_RECONNECTS) {
    liveMicWanted = false;
    void orchestrator.updateVoiceState(
      false,
      false,
      reason || 'Live voice disconnected — click the mic button to reconnect.',
      false
    );
    return;
  }
  const delayMs = Math.min(6000, 1200 * Math.pow(2, liveReconnectAttempts));
  liveReconnectAttempts += 1;
  liveReconnectTimer = setTimeout(async () => {
    liveReconnectTimer = null;
    if (!liveMicWanted || orchestrator.getState().isVoiceActive) return;
    const settings = await loadSettings();
    if (!shouldUseGeminiLive(settings, true) && !shouldUseOpenAiRealtimeForSettings(settings, true)) {
      liveMicWanted = false;
      void orchestrator.updateVoiceState(false, false, undefined, false);
      return;
    }
    const tab = await getActiveTab();
    await startVoice(tab, settings.voice.sttEngine, { preferLive: true, isReconnect: true });
  }, delayMs);
}

async function ensureOffscreenDocument(): Promise<void> {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (existingContexts.length > 0) return;

  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: [
          chrome.offscreen.Reason.USER_MEDIA,
          chrome.offscreen.Reason.AUDIO_PLAYBACK,
        ],
        justification: 'Microphone capture (Whisper / Gemini Live duplex voice) and TTS audio playback.',
      })
      .finally(() => {
        creatingOffscreen = null;
      });
  }
  await creatingOffscreen;
}

function shouldUseGeminiLive(settings: VectraSettings, preferLive = false): boolean {
  return shouldUseGeminiLiveForSettings(settings, preferLive);
}

async function speakText(text: string, interrupt = false): Promise<void> {
  if (orchestrator.getState().quietMode) return;
  const settings = await loadSettings();
  if (settings.voice.ttsEngine === 'off' || !text.trim()) return;

  // In Gemini Live or OpenAI Realtime mode, audio replies come natively over the live duplex socket
  if (
    (shouldUseGeminiLive(settings) || shouldUseOpenAiRealtimeForSettings(settings)) &&
    orchestrator.getState().isVoiceActive
  ) {
    return;
  }

  if (settings.voice.ttsEngine === 'openai') {
    const openaiKey = settings.providers.openai.apiKey.trim();
    if (openaiKey) {
      await ensureOffscreenDocument();
      await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_SPEAK_OPENAI',
        text,
        apiKey: openaiKey,
        baseUrl: settings.providers.openai.baseUrl,
        model: settings.voice.openaiTtsModel,
        voice: settings.voice.openaiTtsVoice,
      });
      return;
    }
  }

  // Fallback / default: Browser speechSynthesis via active tab content script (or side panel listener)
  const tab = await getActiveTab();
  if (tab?.id !== undefined && !isRestrictedBrowserUrl(tab.url)) {
    await sendToTab(tab.id, {
      type: 'VECTRA_SPEAK',
      text,
      interrupt,
    });
  }
}

async function stopSpeaking(): Promise<void> {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    });
    if (contexts.length > 0) {
      await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_AUDIO' });
    }
  } catch {
    // ignore
  }
  const tab = await getActiveTab();
  if (tab?.id !== undefined && !isRestrictedBrowserUrl(tab.url)) {
    await sendToTab(tab.id, { type: 'VECTRA_STOP_SPEAKING' });
  }
}

function stopLiveFramePump(): void {
  if (liveFrameTimer) {
    clearInterval(liveFrameTimer);
    liveFrameTimer = null;
  }
  liveFramePending = false;
}

async function pushLiveFrameNow(force = false): Promise<void> {
  if (liveFrameInFlight) {
    if (force) liveFramePending = true;
    return;
  }
  liveFrameInFlight = true;
  try {
    const settings = await loadSettings();
    const state = orchestrator.getState();
    if (settings.safety.domOnlyMode || !state.isVoiceActive || state.actionCameraActive) return;
    if (
      !force &&
      (state.status === 'acting' ||
        state.status === 'thinking' ||
        state.status === 'awaiting_confirm')
    ) {
      return;
    }
    const tab = await getActiveTab();
    if (!tab?.id || isRestrictedBrowserUrl(tab.url) || orchestrator.isTabProtected(tab.id)) return;
    // Crisp 960px JPEG (0.72 quality) without Set-of-Marks badges or DOM index churn
    const maxWidth = Math.min(Math.max(settings.tuning.screenshotMaxWidth, 960), 1280);
    const dataUrl = await captureMaskedFrame(tab, settings, maxWidth, 0.72);
    if (!dataUrl) return;
    const base64 = dataUrl.split(',')[1];
    if (!base64) return;
    await chrome.runtime.sendMessage({ type: 'OFFSCREEN_GEMINI_SEND_FRAME', jpegBase64: base64 });
  } catch {
    // ignore transient frame error
  } finally {
    liveFrameInFlight = false;
    if (liveFramePending) {
      liveFramePending = false;
      void pushLiveFrameNow(true);
    }
  }
}

function startLiveFramePump(intervalMs = 2200): void {
  stopLiveFramePump();
  const safeInterval = Math.max(1000, Math.min(8000, intervalMs));
  liveFrameTimer = setInterval(() => {
    void pushLiveFrameNow(false);
  }, safeInterval);
}

let cameraFrameWaiters: Array<(dataUrl: string | null) => void> = [];

function resolveCameraFrameWaiters(dataUrl: string | null): void {
  if (cameraFrameWaiters.length === 0) return;
  const waiters = cameraFrameWaiters;
  cameraFrameWaiters = [];
  for (const w of waiters) w(dataUrl);
}

function waitForCameraFrame(timeoutMs = 3500): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (val: string | null) => {
      if (done) return;
      done = true;
      resolve(val);
    };
    const timer = setTimeout(() => {
      cameraFrameWaiters = cameraFrameWaiters.filter((w) => w !== finish);
      finish(null);
    }, timeoutMs);
    cameraFrameWaiters.push((val) => {
      clearTimeout(timer);
      finish(val);
    });
  });
}

const orchestrator = new AgentOrchestrator(
  speakText,
  stopSpeaking,
  async () => {
    await openActionMode({ startCamera: true, tab: await getActiveTab() });
    return await waitForCameraFrame(3500);
  },
  async (job, attachments) => {
    await ensureOffscreenDocument();
    const res = (await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_PROCESS_MEDIA_JOB',
      job,
      attachments,
    })) as
      | {
          ok: boolean;
          message: string;
          outputName?: string;
          mimeType?: string;
          dataUrl?: string;
          width?: number;
          height?: number;
          bytesBefore?: number;
          bytesAfter?: number;
          pageCount?: number;
        }
      | undefined;
    return res ?? { ok: false, message: 'Offscreen processor did not respond.' };
  }
);
const initPromise = orchestrator.init();

const GOOGLE_START_URL = 'https://www.google.com/';
let pendingMiniChatTabId: number | null = null;

// Always route toolbar icon clicks directly to the floating Mini Chat dock.
// Chrome blocks content scripts on chrome://newtab and other internal pages, so redirect New Tab -> Google search (or open Google in a new tab from settings/extensions).
void chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: false }).catch(() => {});

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  } catch {
    // ignore on browsers without sidePanel behavior option
  }
});

chrome.action.onClicked.addListener(async (tab) => {
  await initPromise;
  const targetTab = tab?.id !== undefined ? tab : await getActiveTab();
  if (!targetTab?.id || isRestrictedBrowserUrl(targetTab.url)) {
    islandHandoffActive = true;
    closeOpenSidePanels();
    try {
      let googleTabId: number | undefined;
      if (targetTab?.id !== undefined && isBlankOrNewTabUrl(targetTab.url)) {
        const updated = await chrome.tabs.update(targetTab.id, { url: GOOGLE_START_URL, active: true });
        googleTabId = updated?.id ?? targetTab.id;
      } else {
        const created = await chrome.tabs.create({ url: GOOGLE_START_URL, active: true });
        googleTabId = created.id;
      }
      if (googleTabId !== undefined) {
        pendingMiniChatTabId = googleTabId;
        await orchestrator.setOverlayVisible(true, googleTabId);
        return;
      }
    } catch {
      // Fall back to Side Panel only if Chrome refuses tab navigation/creation
    }
    if (targetTab?.windowId !== undefined) {
      await chrome.sidePanel.open({ windowId: targetTab.windowId }).catch(() => {});
    }
    return;
  }
  const wasVisible = orchestrator.getState().overlayVisible;
  islandHandoffActive = true;
  await ensureContentScript(targetTab.id, targetTab.url);
  await orchestrator.setOverlayVisible(true, targetTab.id);
  closeOpenSidePanels();
  if (!wasVisible) {
    await sendToTab(targetTab.id, { type: 'CONTENT_FOCUS_INPUT' });
  } else {
    const res = await sendToTab<{ ok?: boolean }>(targetTab.id, {
      type: 'CONTENT_TOGGLE_MINI_CHAT',
    });
    if (!res?.ok) {
      await sendToTab(targetTab.id, { type: 'CONTENT_FOCUS_INPUT' });
    }
  }
});

let lastActivatedTabId: number | null = null;

chrome.tabs.onActivated.addListener(async (info) => {
  await initPromise;
  const state = orchestrator.getState();
  // Immediately clear the white border & floating rail on the tab the user just left
  if (lastActivatedTabId !== null && lastActivatedTabId !== info.tabId) {
    const prevId = lastActivatedTabId;
    const isRunningBgTaskOnPrev =
      state.activeTabId === prevId &&
      (state.status === 'acting' || state.status === 'thinking' || state.status === 'awaiting_confirm');
    if (!isRunningBgTaskOnPrev) {
      void sendToTab(prevId, { type: 'CONTENT_SET_OVERLAY', visible: false });
      void sendToTab(prevId, {
        type: 'CONTENT_STATE_SYNC',
        state: { ...state, status: 'idle', overlayVisible: false },
      });
    }
  }
  lastActivatedTabId = info.tabId;

  const tab = await chrome.tabs.get(info.tabId).catch(() => null);
  if (!tab) return;
  orchestrator.syncActiveTabMeta(info.tabId, tab.url, false, tab.title, tab.favIconUrl);
  if (isRestrictedBrowserUrl(tab.url)) return;
  const freshState = orchestrator.getState();
  if (freshState.overlayVisible) {
    await ensureContentScript(info.tabId, tab.url);
    await sendToTab(info.tabId, { type: 'CONTENT_SET_OVERLAY', visible: true });
    await sendToTab(info.tabId, {
      type: 'CONTENT_STATE_SYNC',
      state: { ...freshState, activeTabProtected: orchestrator.isTabProtected(info.tabId) },
    });
  } else {
    void sendToTab(info.tabId, { type: 'CONTENT_SET_OVERLAY', visible: false });
    void sendToTab(info.tabId, {
      type: 'CONTENT_STATE_SYNC',
      state: { ...freshState, activeTabProtected: orchestrator.isTabProtected(info.tabId) },
    });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  orchestrator.onTabClosed(tabId);
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  await initPromise;
  const tab = await getActiveTab();
  if (!tab?.id) return;
  orchestrator.syncActiveTabMeta(tab.id, tab.url, false, tab.title, tab.favIconUrl);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  const isSpaMetaChange =
    changeInfo.title !== undefined ||
    changeInfo.url !== undefined ||
    changeInfo.favIconUrl !== undefined;
  if (changeInfo.status !== 'complete' && !isSpaMetaChange) return;
  await initPromise;
  if (tab.active) {
    orchestrator.syncActiveTabMeta(tabId, tab.url, false, tab.title, tab.favIconUrl);
  }
  if (changeInfo.status !== 'complete') return;
  const state = orchestrator.getState();
  if (pendingMiniChatTabId === tabId && !isRestrictedBrowserUrl(tab.url)) {
    pendingMiniChatTabId = null;
    islandHandoffActive = true;
    await ensureContentScript(tabId, tab.url);
    await orchestrator.setOverlayVisible(true, tabId);
    const synced = orchestrator.getState();
    await sendToTab(tabId, { type: 'CONTENT_SET_OVERLAY', visible: true });
    await sendToTab(tabId, { type: 'CONTENT_STATE_SYNC', state: synced });
    await sendToTab(tabId, { type: 'CONTENT_FOCUS_INPUT' });
  } else if (state.overlayVisible && state.activeTabId === tabId && !isRestrictedBrowserUrl(tab.url)) {
    await ensureContentScript(tabId, tab.url);
    await sendToTab(tabId, { type: 'CONTENT_SET_OVERLAY', visible: true });
    await sendToTab(tabId, { type: 'CONTENT_STATE_SYNC', state });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  await initPromise;
  const tab = await getActiveTab();
  if (command === 'toggle-overlay') {
    const next = !orchestrator.getState().overlayVisible;
    if (next) {
      islandHandoffActive = true;
      await orchestrator.setOverlayVisible(true, tab?.id);
      closeOpenSidePanels();
    } else {
      islandHandoffActive = false;
      await orchestrator.setOverlayVisible(false, tab?.id);
    }
  } else if (command === 'toggle-voice') {
    await handleVoiceToggle(tab);
  } else if (command === 'toggle-sidepanel') {
    if (tab?.windowId !== undefined) {
      await chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    }
  } else if (command === 'stop-agent') {
    await orchestrator.stop('Stopped via keyboard shortcut.');
  }
});

async function handleVoiceToggle(tab: chrome.tabs.Tab | null): Promise<void> {
  const settings = await loadSettings();
  const isActive = orchestrator.getState().isVoiceActive;

  if (isActive) {
    await stopVoice(settings.voice.sttEngine);
  } else {
    await startVoice(tab, settings.voice.sttEngine);
  }
}

async function isSidePanelOpen(): Promise<boolean> {
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.SIDE_PANEL],
    });
    return contexts.length > 0;
  } catch {
    return false;
  }
}

async function startVoice(
  tab: chrome.tabs.Tab | null,
  engine: 'webspeech' | 'whisper' | 'gemini-live' | 'openai-realtime',
  opts?: { preferLive?: boolean; isReconnect?: boolean }
): Promise<void> {
  const settings = await loadSettings();
  const caps = resolveLiveCapabilities(settings, Boolean(opts?.preferLive));
  const useGeminiLive = caps.liveEngine === 'gemini-live';
  const useOpenAiRealtime = caps.liveEngine === 'openai-realtime';
  if (
    settings.enterprisePolicy?.disableCloudAudio &&
    (engine === 'gemini-live' || engine === 'openai-realtime' || engine === 'whisper')
  ) {
    liveMicWanted = false;
    clearLiveReconnectTimer();
    await orchestrator.updateVoiceState(
      false,
      false,
      'Cloud audio streaming is disabled by Enterprise Policy. Use Browser Web Speech or type instead.',
      false
    );
    return;
  }
  if (useGeminiLive) {
    const key = settings.providers.gemini.apiKey.trim();
    if (!key) {
      liveMicWanted = false;
      clearLiveReconnectTimer();
      await orchestrator.updateVoiceState(
        false,
        false,
        'Gemini Live Duplex requires a Gemini API key in Settings.',
        false
      );
      return;
    }
    liveMicWanted = true;
    clearLiveReconnectTimer();
    if (!opts?.isReconnect) {
      liveReconnectAttempts = 0;
    }
    // Keep existing live socket intact instead of tearing down and losing state/translation mid-session
    if (!opts?.isReconnect && orchestrator.getState().isVoiceActive) {
      await chrome.runtime
        .sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: Boolean(orchestrator.getState().quietMode) })
        .catch(() => {});
      await chrome.runtime
        .sendMessage({
          type: 'OFFSCREEN_SET_TRANSLATE_LANG',
          lang: orchestrator.getState().translateLang || 'off',
        })
        .catch(() => {});
      return;
    }
    await ensureOffscreenDocument();
    await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_START_GEMINI_LIVE',
      apiKey: key,
      model: settings.voice.geminiLiveModel,
      voiceName: settings.voice.geminiLiveVoice,
      enableTools: true,
      systemInstruction: buildLiveSystemInstruction({
        translateLang: orchestrator.getState().translateLang,
      }),
    });
    await chrome.runtime
      .sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: Boolean(orchestrator.getState().quietMode) })
      .catch(() => {});
    await chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_SET_TRANSLATE_LANG',
        lang: orchestrator.getState().translateLang || 'off',
      })
      .catch(() => {});
    startLiveFramePump(settings.voice.geminiLiveFrameIntervalMs);
    return;
  }

  if (useOpenAiRealtime) {
    const key = settings.providers.openai.apiKey.trim();
    if (!key) {
      liveMicWanted = false;
      clearLiveReconnectTimer();
      await orchestrator.updateVoiceState(
        false,
        false,
        'OpenAI Realtime Live requires an OpenAI API key in Settings.',
        false
      );
      return;
    }
    liveMicWanted = true;
    clearLiveReconnectTimer();
    if (!opts?.isReconnect) {
      liveReconnectAttempts = 0;
    }
    if (!opts?.isReconnect && orchestrator.getState().isVoiceActive) {
      await chrome.runtime
        .sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: Boolean(orchestrator.getState().quietMode) })
        .catch(() => {});
      await chrome.runtime
        .sendMessage({
          type: 'OFFSCREEN_SET_TRANSLATE_LANG',
          lang: orchestrator.getState().translateLang || 'off',
        })
        .catch(() => {});
      return;
    }
    await ensureOffscreenDocument();
    await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_START_OPENAI_REALTIME',
      apiKey: key,
      baseUrl: settings.providers.openai.baseUrl,
      model: settings.voice.openaiRealtimeModel || 'gpt-4o-realtime-preview',
      voiceName: settings.voice.openaiTtsVoice || 'coral',
      enableTools: true,
      systemInstruction: buildLiveSystemInstruction({
        translateLang: orchestrator.getState().translateLang,
        providerLabel: 'OpenAI Realtime',
      }),
    });
    await chrome.runtime
      .sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: Boolean(orchestrator.getState().quietMode) })
      .catch(() => {});
    await chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_SET_TRANSLATE_LANG',
        lang: orchestrator.getState().translateLang || 'off',
      })
      .catch(() => {});
    return;
  }

  if (caps.liveEngine === 'whisper' || (engine === 'whisper' && settings.providers.openai.apiKey.trim())) {
    const key = settings.providers.openai.apiKey.trim();
    if (!key) {
      await orchestrator.updateVoiceState(
        false,
        false,
        'OpenAI Whisper STT requires an OpenAI API key in Settings (or switch to free Browser Web Speech).'
      );
      return;
    }
    await ensureOffscreenDocument();
    await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_START_WHISPER',
      apiKey: key,
      baseUrl: settings.providers.openai.baseUrl,
      model: settings.voice.whisperModel,
      lang: settings.voice.speechLang,
    });
    return;
  }

  // Default: free streaming Web Speech API.
  // Prefer running inside the Side Panel (extension origin) so Chrome asks for mic
  // permission ONCE globally instead of on every website — and works even on chrome://newtab!
  if (await isSidePanelOpen()) {
    await chrome.runtime.sendMessage({ type: 'SIDEPANEL_VOICE_CONTROL', command: 'start' }).catch(() => {});
    return;
  }

  // Fallback when Side Panel is closed: run inside active tab content script
  const activeTab = tab ?? (await getActiveTab());
  if (!activeTab?.id || isRestrictedBrowserUrl(activeTab.url)) {
    await orchestrator.updateVoiceState(
      false,
      false,
      'Open the VECTRA Side Panel to use voice without per-site mic prompts.'
    );
    return;
  }
  await ensureContentScript(activeTab.id, activeTab.url);
  await orchestrator.setOverlayVisible(true, activeTab.id);
  await sendToTab(activeTab.id, { type: 'CONTENT_VOICE_CONTROL', command: 'start' });
}

async function stopVoice(_engine?: 'webspeech' | 'whisper' | 'gemini-live' | 'openai-realtime'): Promise<void> {
  liveMicWanted = false;
  liveReconnectAttempts = 0;
  clearLiveReconnectTimer();
  if (quietInputResetTimer) {
    clearTimeout(quietInputResetTimer);
    quietInputResetTimer = null;
  }
  stopLiveFramePump();
  // Always stop all offscreen capture engines so toggling mic OFF works even if
  // provider / duplex / sttEngine changed while a session was active.
  await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_GEMINI_LIVE' }).catch(() => {});
  await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_OPENAI_REALTIME' }).catch(() => {});
  await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_WHISPER' }).catch(() => {});
  if (await isSidePanelOpen()) {
    await chrome.runtime.sendMessage({ type: 'SIDEPANEL_VOICE_CONTROL', command: 'stop' }).catch(() => {});
  }
  const tab = await getActiveTab();
  if (tab?.id !== undefined) {
    await sendToTab(tab.id, { type: 'CONTENT_VOICE_CONTROL', command: 'stop' });
  }
  await orchestrator.updateVoiceState(false, false, undefined, false);
}

function clearLiveCaptionTimers(): void {
  if (liveCaptionDebounceTimer) {
    clearTimeout(liveCaptionDebounceTimer);
    liveCaptionDebounceTimer = null;
  }
  if (liveCaptionResetTimer) {
    clearTimeout(liveCaptionResetTimer);
    liveCaptionResetTimer = null;
  }
  if (liveCaptionAbort) {
    liveCaptionAbort.abort();
    liveCaptionAbort = null;
  }
  liveCaptionBuffer = '';
}

function scheduleLiveCaptionTranslation(rawText: string, immediate = false): void {
  const targetLang = orchestrator.getState().translateLang;
  if (!targetLang || targetLang === 'off') return;
  const clean = rawText.trim();
  if (!clean) return;
  // Never waste translation calls on control phrases themselves
  if (
    isEnterQuietModeCommand(clean) ||
    parseActionModeCommand(clean) !== null ||
    parseLiveTranslateCommand(clean) !== null
  ) {
    return;
  }
  orchestrator.setLiveCaptionSource(clean);
  if (liveCaptionDebounceTimer) {
    clearTimeout(liveCaptionDebounceTimer);
    liveCaptionDebounceTimer = null;
  }
  const run = () => {
    liveCaptionDebounceTimer = null;
    if (liveCaptionAbort) liveCaptionAbort.abort();
    const ctrl = new AbortController();
    liveCaptionAbort = ctrl;
    void orchestrator.translateForLiveCaption(clean, targetLang, ctrl.signal);
  };
  if (immediate) {
    run();
  } else {
    liveCaptionDebounceTimer = setTimeout(run, 260);
  }
}

async function setTranslateLangAndNotify(rawLang: string, autoStartVoice = true): Promise<string> {
  const lang = normalizeTranslateLang(rawLang) ?? 'off';
  clearLiveCaptionTimers();
  await orchestrator.setTranslateLang(lang);
  await chrome.runtime
    .sendMessage({ type: 'OFFSCREEN_SET_TRANSLATE_LANG', lang })
    .catch(() => {});
  if (lang !== 'off' && autoStartVoice && !orchestrator.getState().isVoiceActive) {
    const settings = await loadSettings();
    const tab = await getActiveTab();
    await startVoice(tab, settings.voice.sttEngine, { preferLive: true });
  }
  return lang;
}

async function startGlobalCameraFromBg(): Promise<void> {
  globalCameraWanted = true;
  const activeTab = await getActiveTab();
  if (activeTab?.id !== undefined) lastActivatedTabId = activeTab.id;
  await ensureOffscreenDocument();
  await chrome.runtime.sendMessage({ type: 'OFFSCREEN_START_CAMERA' }).catch(() => {});
}

async function stopGlobalCameraFromBg(): Promise<void> {
  globalCameraWanted = false;
  stopGesturePoll();
  if (globalVideoRecording) {
    await finishGlobalVideoRecording(false);
  }
  await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_CAMERA' }).catch(() => {});
  await orchestrator.setActionCameraActive(false);
}

async function finishGlobalVideoRecording(sendCaptured = true): Promise<void> {
  if (globalVideoTimer) {
    clearTimeout(globalVideoTimer);
    globalVideoTimer = null;
  }
  if (!globalVideoRecording) return;
  const frames = [...globalVideoFrames];
  const elapsedSec = Math.max(1, Math.round((Date.now() - globalVideoStartedAt) / 1000));
  const targetTabId = globalVideoTabId ?? lastActivatedTabId ?? (await getActiveTab())?.id ?? null;
  globalVideoRecording = false;
  globalVideoFrames = [];
  globalVideoLastGrabAt = 0;
  globalVideoTabId = null;

  if (!globalCameraWanted) {
    await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_CAMERA' }).catch(() => {});
    await orchestrator.setActionCameraActive(false);
  }
  if (sendCaptured && targetTabId !== null) {
    if (frames.length > 0) {
      const clipName = `clip-${elapsedSec}s.webm`;
      orchestrator.addUserAttachment({
        id: `video-${Date.now()}`,
        kind: 'video',
        name: clipName,
        mimeType: 'video/webm',
        frames,
      });
      await sendToTab(targetTabId, {
        type: 'CONTENT_CAMERA_CAPTURED',
        kind: 'video',
        frames,
        name: clipName,
        mimeType: 'video/webm',
      });
    } else {
      await sendToTab(targetTabId, {
        type: 'CONTENT_CAMERA_CAPTURED',
        kind: 'video',
        name: 'clip.webm',
        mimeType: 'video/webm',
        error: 'No camera frames captured — allow Camera access once and retry.',
      });
    }
  }
}

async function openActionMode(opts?: {
  translateLang?: string;
  tab?: chrome.tabs.Tab | null;
  startCamera?: boolean;
}): Promise<{ ok: boolean; message: string }> {
  const translateLang = opts?.translateLang ? (normalizeTranslateLang(opts.translateLang) ?? undefined) : undefined;
  const validLang = translateLang && translateLang !== 'off' ? translateLang : undefined;
  const activeTab = opts?.tab ?? (await getActiveTab());
  if (activeTab?.id !== undefined) lastActivatedTabId = activeTab.id;

  if (validLang) {
    await setTranslateLangAndNotify(validLang, false);
  }
  await orchestrator.setActionLiveOpen(true);
  orchestrator.setPendingActionLiveOpen({
    ...(validLang ? { translateLang: validLang } : {}),
    requestedAt: Date.now(),
  });
  if (opts?.startCamera !== false) {
    await startGlobalCameraFromBg();
  }

  const panelOpen = await isSidePanelOpen();
  const overlayOn = orchestrator.getState().overlayVisible;
  if (panelOpen) {
    await chrome.runtime
      .sendMessage({
        type: 'SIDEPANEL_ACTION_CONTROL',
        command: 'open',
        ...(validLang ? { translateLang: validLang } : {}),
      })
      .catch(() => {});
  }
  if (overlayOn && activeTab?.id !== undefined && !isRestrictedBrowserUrl(activeTab.url)) {
    await ensureContentScript(activeTab.id, activeTab.url);
    await sendToTab(activeTab.id, {
      type: 'CONTENT_ACTION_CONTROL',
      command: 'open',
      ...(validLang ? { translateLang: validLang } : {}),
    });
  }
  // Ensure live voice / translation captions run immediately (avoid duplicate connect if already reconnecting)
  if (!orchestrator.getState().isVoiceActive && !orchestrator.getState().liveReconnecting) {
    const settings = await loadSettings();
    await startVoice(activeTab, settings.voice.sttEngine, { preferLive: true });
  }
  if (!panelOpen && !overlayOn && activeTab?.id !== undefined) {
    if (!isRestrictedBrowserUrl(activeTab.url)) {
      islandHandoffActive = true;
      await ensureContentScript(activeTab.id, activeTab.url);
      await orchestrator.setOverlayVisible(true, activeTab.id);
      await sendToTab(activeTab.id, {
        type: 'CONTENT_ACTION_CONTROL',
        command: 'open',
        ...(validLang ? { translateLang: validLang } : {}),
      });
    } else if (activeTab.windowId !== undefined) {
      try {
        await chrome.sidePanel.open({ windowId: activeTab.windowId });
      } catch {
        orchestrator.setStatus(
          orchestrator.getState().isVoiceActive ? 'listening' : 'idle',
          validLang
            ? `Action voice + ${validLang} captions ready — click the VECTRA toolbar icon to open the camera view.`
            : 'Action voice ready — click the VECTRA toolbar icon to open the camera view.'
        );
        return {
          ok: true,
          message:
            'Action voice started. Click the VECTRA toolbar icon or toggle the notch to view the Action Live camera & captions.',
        };
      }
    }
  }
  return {
    ok: true,
    message: validLang
      ? `Opened Action Live with live ${validLang} captions.`
      : 'Opened Action Live mode.',
  };
}

let gesturePollTimer: ReturnType<typeof setInterval> | null = null;
let localGestureAvailable: boolean | null = null;

function startGesturePoll(): void {
  if (gesturePollTimer) return;
  // Fallback ONLY when local MediaPipe Hands isn't available:
  // poll at 4.5s (~13 RPM max) so Control mode stays inside Gemini 3.5 Flash-Lite's 15 RPM limit!
  gesturePollTimer = setInterval(() => {
    void orchestrator.classifyLatestCameraGesture();
  }, 4500);
}

function stopGesturePoll(): void {
  if (gesturePollTimer) {
    clearInterval(gesturePollTimer);
    gesturePollTimer = null;
  }
}

async function setControlModeAndSync(enabled: boolean, tab?: chrome.tabs.Tab | null): Promise<{ ok: boolean; message: string }> {
  if (enabled) {
    await openActionMode({ startCamera: true, tab: tab ?? (await getActiveTab()) });
    await orchestrator.setControlMode(true);
    await ensureOffscreenDocument();
    await chrome.runtime
      .sendMessage({ type: 'OFFSCREEN_SET_CONTROL_MODE', enabled: true })
      .catch(() => {});
    // Prefer zero-API-call local MediaPipe Hands; only start cloud polling if local init explicitly failed
    if (localGestureAvailable === false) {
      startGesturePoll();
    } else {
      stopGesturePoll();
    }
    return {
      ok: true,
      message:
        localGestureAvailable === false
          ? 'Control mode ON (cloud fallback) — show thumbs up, victory (2 fingers), or your bound gestures.'
          : 'Control mode ON (on-device MediaPipe, 0 API calls) — show thumbs up, victory (2 fingers), or your bound gestures.',
    };
  }
  stopGesturePoll();
  await chrome.runtime
    .sendMessage({ type: 'OFFSCREEN_SET_CONTROL_MODE', enabled: false })
    .catch(() => {});
  await orchestrator.setControlMode(false);
  return { ok: true, message: 'Control mode OFF.' };
}

async function closeActionMode(): Promise<{ ok: boolean; message: string }> {
  stopGesturePoll();
  await orchestrator.setControlMode(false);
  orchestrator.setPendingActionLiveOpen(null);
  clearLiveCaptionTimers();
  await orchestrator.setActionLiveOpen(false);
  await stopGlobalCameraFromBg();
  if (await isSidePanelOpen()) {
    await chrome.runtime
      .sendMessage({ type: 'SIDEPANEL_ACTION_CONTROL', command: 'close' })
      .catch(() => {});
  }
  const activeTab = await getActiveTab();
  if (activeTab?.id !== undefined && !isRestrictedBrowserUrl(activeTab.url)) {
    await sendToTab(activeTab.id, { type: 'CONTENT_ACTION_CONTROL', command: 'close' });
  }
  await setTranslateLangAndNotify('off', false);
  // Keep continuous Live mic ON until the user clicks the Mic button off!
  orchestrator.setStatus(
    orchestrator.getState().isVoiceActive ? 'listening' : 'idle',
    orchestrator.getState().isVoiceActive ? 'Closed Action Live — mic still live.' : 'Closed Action Live.'
  );
  return { ok: true, message: 'Closed Action Live mode.' };
}

async function handleLiveControlText(
  text: string,
  tab: chrome.tabs.Tab | null
): Promise<boolean> {
  if (parseRememberLastRunCommand(text)) {
    const res = await orchestrator.rememberWhatUserDid();
    if (!res.ok) {
      orchestrator.setStatus(orchestrator.getState().status, res.message);
    }
    return true;
  }
  const controlCmd = parseControlModeCommand(text);
  if (controlCmd) {
    await setControlModeAndSync(controlCmd.command === 'open', tab);
    return true;
  }
  const bindCmd = parseGestureBindCommand(text, orchestrator.getMacrosSummary());
  if (bindCmd) {
    await orchestrator.addGestureBinding(bindCmd);
    return true;
  }
  const memCmd = parseRememberCommand(text, tab?.url ?? orchestrator.getState().activeUrl);
  if (memCmd) {
    if (memCmd.kind === 'spelling') {
      await orchestrator.addSpellingRule(memCmd.wrong, memCmd.right);
    } else {
      await orchestrator.addSiteNote(memCmd.host, memCmd.note);
    }
    return true;
  }
  const actionCmd = parseActionModeCommand(text);
  if (actionCmd) {
    if (actionCmd.command === 'open') {
      await openActionMode({ translateLang: actionCmd.translateLang, tab });
    } else {
      await closeActionMode();
    }
    return true;
  }
  const transLang = parseLiveTranslateCommand(text);
  if (transLang !== null) {
    if (transLang === 'off') {
      await setTranslateLangAndNotify('off', false);
    } else {
      await openActionMode({ translateLang: transLang, tab });
    }
    return true;
  }
  return false;
}

function isAgentRunning(): boolean {
  const s = orchestrator.getState().status;
  return s === 'thinking' || s === 'acting' || s === 'guiding' || s === 'awaiting_confirm';
}

async function handleOffscreenEvent(event: OffscreenEvent): Promise<void> {
  switch (event.kind) {
    case 'whisper_started':
      await orchestrator.updateVoiceState(true);
      break;
    case 'whisper_stopped':
      await orchestrator.updateVoiceState(false);
      break;
    case 'whisper_transcript': {
      await orchestrator.updateVoiceState(false);
      const t = event.text.trim();
      if (!t) break;
      if (isEnterQuietModeCommand(t)) {
        await orchestrator.setQuietMode(true);
        await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: true }).catch(() => {});
        break;
      }
      if (orchestrator.getState().quietMode) {
        const wake = matchResumeFromQuietPhrase(t);
        if (!wake.resumed) break;
        await orchestrator.setQuietMode(false);
        await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: false }).catch(() => {});
        if (wake.command) await orchestrator.startPrompt(wake.command, undefined, 'voice');
        break;
      }
      if (isVoiceStopCommand(t)) {
        await orchestrator.stop('Stopped by voice.');
      } else if (await handleLiveControlText(t, await getActiveTab())) {
        break;
      } else {
        scheduleLiveCaptionTranslation(t, true);
        await orchestrator.startPrompt(t, undefined, 'voice');
      }
      break;
    }
    case 'whisper_error':
      if (event.error.toLowerCase().includes('permission') || event.error.toLowerCase().includes('notallowed')) {
        await chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') });
      }
      await orchestrator.updateVoiceState(false, false, event.error);
      break;
    case 'tts_started':
      await orchestrator.updateVoiceState(orchestrator.getState().isVoiceActive, true);
      break;
    case 'tts_ended':
      await orchestrator.updateVoiceState(orchestrator.getState().isVoiceActive, false);
      break;
    case 'tts_error':
      await orchestrator.updateVoiceState(orchestrator.getState().isVoiceActive, false, event.error);
      break;
    case 'gemini_connected':
    case 'openai_rt_connected':
      liveReconnectAttempts = 0;
      clearLiveReconnectTimer();
      await orchestrator.updateVoiceState(true, false, undefined, false);
      await chrome.runtime
        .sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: Boolean(orchestrator.getState().quietMode) })
        .catch(() => {});
      await chrome.runtime
        .sendMessage({
          type: 'OFFSCREEN_SET_TRANSLATE_LANG',
          lang: orchestrator.getState().translateLang || 'off',
        })
        .catch(() => {});
      if (event.kind === 'gemini_connected') {
        void pushLiveFrameNow(true);
      }
      break;
    case 'gemini_disconnected':
    case 'openai_rt_disconnected':
      if (event.kind === 'gemini_disconnected') stopLiveFramePump();
      if (liveMicWanted) {
        await orchestrator.updateVoiceState(false, false, undefined, true);
        scheduleGeminiLiveReconnect(event.reason);
      } else {
        await orchestrator.updateVoiceState(false, false, event.reason, false);
      }
      break;
    case 'gemini_interrupted':
    case 'openai_rt_interrupted':
      await orchestrator.updateVoiceState(true, false);
      break;
    case 'gemini_transcript_in':
    case 'openai_rt_transcript_in': {
      const chunk = orchestrator.applySpellings(event.text);
      if (!chunk.trim()) break;
      if (orchestrator.hasPendingConfirmation()) {
        const chunkDecision = matchVoiceConfirmDecision(chunk);
        if (chunkDecision) {
          geminiInputBuffer = '';
          if (geminiInputTimer) clearTimeout(geminiInputTimer);
          orchestrator.resolvePendingConfirmationByVoice(chunkDecision);
          break;
        }
      }
      if (isAgentRunning() && isVoiceStopCommand(chunk)) {
        geminiInputBuffer = '';
        if (geminiInputTimer) clearTimeout(geminiInputTimer);
        await orchestrator.stop('Stopped — marked done by you.');
        break;
      }
      geminiInputBuffer = `${geminiInputBuffer} ${chunk}`.replace(/\s+/g, ' ').trim();

      // Feed live translated captions continuously even when Quiet Mode silences voice replies!
      const activeTransLang = orchestrator.getState().translateLang;
      if (activeTransLang && activeTransLang !== 'off') {
        liveCaptionBuffer = `${liveCaptionBuffer} ${chunk}`.replace(/\s+/g, ' ').trim();
        if (liveCaptionBuffer.length > 180) {
          liveCaptionBuffer = liveCaptionBuffer.slice(-140).replace(/^\S*\s+/, '');
        }
        scheduleLiveCaptionTranslation(liveCaptionBuffer, false);
        if (liveCaptionResetTimer) clearTimeout(liveCaptionResetTimer);
        liveCaptionResetTimer = setTimeout(() => {
          liveCaptionBuffer = '';
          liveCaptionResetTimer = null;
        }, 3200);
      }

      if (!orchestrator.getState().quietMode) {
        orchestrator.setInterimTranscript(geminiInputBuffer);
      }

      // Always-available Quiet Mode gate (no Wake button required!)
      if (isEnterQuietModeCommand(geminiInputBuffer)) {
        geminiInputBuffer = '';
        if (geminiInputTimer) clearTimeout(geminiInputTimer);
        await orchestrator.setQuietMode(true);
        await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: true }).catch(() => {});
        break;
      }
      if (orchestrator.getState().quietMode) {
        // Prevent old quiet-mode sentences from sticking around and blocking future "Hey Vectra" wakes.
        if (geminiInputBuffer.length > 90) {
          geminiInputBuffer = geminiInputBuffer.slice(-80).replace(/^\S*\s+/, '');
        }
        if (quietInputResetTimer) clearTimeout(quietInputResetTimer);
        quietInputResetTimer = setTimeout(() => {
          geminiInputBuffer = '';
          quietInputResetTimer = null;
        }, 2500);
        const chunkWake = matchResumeFromQuietPhrase(chunk);
        const wake = chunkWake.resumed ? chunkWake : matchResumeFromQuietPhrase(geminiInputBuffer);
        if (wake.resumed) {
          geminiInputBuffer = '';
          if (geminiInputTimer) clearTimeout(geminiInputTimer);
          if (quietInputResetTimer) {
            clearTimeout(quietInputResetTimer);
            quietInputResetTimer = null;
          }
          await orchestrator.setQuietMode(false);
          await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: false }).catch(() => {});
          if (wake.command) {
            const handled = await handleLiveControlText(wake.command, await getActiveTab());
            if (!handled) {
              void orchestrator.startPrompt(wake.command, undefined, 'voice');
            }
          }
        }
        break;
      }

      // Instant voice control for Action Live mode, Control mode, and Live Translation captions
      if (
        parseActionModeCommand(geminiInputBuffer) !== null ||
        parseControlModeCommand(geminiInputBuffer) !== null ||
        parseLiveTranslateCommand(geminiInputBuffer) !== null
      ) {
        const cmdText = geminiInputBuffer;
        geminiInputBuffer = '';
        if (geminiInputTimer) clearTimeout(geminiInputTimer);
        await handleLiveControlText(cmdText, await getActiveTab());
        break;
      }

      if (orchestrator.hasPendingConfirmation()) {
        const bufferedDecision = matchVoiceConfirmDecision(geminiInputBuffer);
        if (bufferedDecision) {
          geminiInputBuffer = '';
          if (geminiInputTimer) clearTimeout(geminiInputTimer);
          orchestrator.resolvePendingConfirmationByVoice(bufferedDecision);
          break;
        }
      }
      if (isAgentRunning() && isVoiceStopCommand(geminiInputBuffer)) {
        geminiInputBuffer = '';
        if (geminiInputTimer) clearTimeout(geminiInputTimer);
        await orchestrator.stop('Stopped — marked done by you.');
        break;
      }
      if (geminiInputTimer) clearTimeout(geminiInputTimer);
      geminiInputTimer = setTimeout(async () => {
        const utterance = geminiInputBuffer.trim();
        geminiInputBuffer = '';
        geminiInputTimer = null;
        if (!utterance) return;
        if (await handleLiveControlText(utterance, await getActiveTab())) return;
        const currentSettings = await loadSettings();
        // When live caption translation is active, keep captions updated without hijacking into chat replies
        if (orchestrator.getState().translateLang && orchestrator.getState().translateLang !== 'off') {
          return;
        }
        // When native Gemini Live tool calling is active, let direct translation shortcuts still log cleanly in chat
        const trans = parseTranslationRequest(utterance);
        if (trans?.sourceText) {
          void orchestrator.startPrompt(utterance, undefined, 'voice');
          return;
        }
        if (shouldUseGeminiLive(currentSettings) || shouldUseOpenAiRealtimeForSettings(currentSettings)) return;
        if (
          /\b(click|press|scroll|type|open|go to|navigate|search|fill|select|highlight|show me|point to|where is|find)\b/i.test(
            utterance
          )
        ) {
          void orchestrator.startPrompt(utterance, undefined, 'voice');
        }
      }, 1800);
      break;
    }
    case 'gemini_tool_call':
    case 'openai_rt_tool_call': {
      let res: Record<string, unknown>;
      if (event.name === 'set_action_mode') {
        const action = typeof event.args.action === 'string' ? event.args.action.toLowerCase() : 'open';
        const translateLang =
          typeof event.args.translateLang === 'string' ? event.args.translateLang : undefined;
        res =
          action === 'close'
            ? await closeActionMode()
            : await openActionMode({ translateLang, tab: await getActiveTab() });
      } else if (event.name === 'set_control_mode') {
        const enabled = Boolean(event.args.enabled);
        res = await setControlModeAndSync(enabled, await getActiveTab());
      } else if (event.name === 'bind_gesture') {
        const rawG = typeof event.args.gesture === 'string' ? event.args.gesture : '';
        const rawT = typeof event.args.actionOrWorkflow === 'string' ? event.args.actionOrWorkflow : '';
        const gesture = normalizeGestureKind(rawG);
        if (!gesture || !rawT) {
          res = { ok: false, message: 'Specify both a hand gesture and an action or workflow name.' };
        } else {
          const macro = orchestrator
            .getMacrosSummary()
            .find((m) => m.name.toLowerCase().includes(rawT.toLowerCase()) || rawT.toLowerCase().includes(m.name.toLowerCase()));
          if (macro) {
            await orchestrator.addGestureBinding({
              gesture,
              targetKind: 'workflow',
              targetId: macro.id,
              label: macro.name,
            });
            res = { ok: true, message: `Bound ${gesture} to workflow "${macro.name}".` };
          } else {
            const builtin = normalizeBuiltinAction(rawT);
            if (builtin) {
              await orchestrator.addGestureBinding({
                gesture,
                targetKind: 'action',
                targetId: builtin,
                label: BUILTIN_ACTION_LABELS[builtin],
              });
              res = { ok: true, message: `Bound ${gesture} to "${BUILTIN_ACTION_LABELS[builtin]}".` };
            } else if (rawT.trim().split(/\s+/).length >= 3) {
              const promptText = rawT.trim();
              const shortLabel = promptText.length > 42 ? `${promptText.slice(0, 39).trim()}...` : promptText;
              await orchestrator.addGestureBinding({
                gesture,
                targetKind: 'task',
                targetId: 'task',
                label: shortLabel,
                taskPrompt: promptText,
              });
              res = { ok: true, message: `Bound ${gesture} to AI workflow task "${shortLabel}".` };
            } else {
              res = { ok: false, message: `Could not find action or workflow matching "${rawT}".` };
            }
          }
        }
      } else if (event.name === 'set_translate_language') {
        const lang = typeof event.args.language === 'string' ? event.args.language : 'off';
        const applied = await setTranslateLangAndNotify(lang, true);
        if (applied !== 'off') {
          await openActionMode({ translateLang: applied, tab: await getActiveTab() });
        }
        res = {
          ok: true,
          message:
            applied === 'off'
              ? 'Live translation captions turned off.'
              : `Live translation captions enabled (${applied}).`,
        };
      } else {
        res = await orchestrator.executeLiveToolCall(event.name, event.args);
      }
      if (event.kind === 'openai_rt_tool_call') {
        await chrome.runtime
          .sendMessage({
            type: 'OFFSCREEN_OPENAI_RT_TOOL_RESPONSE',
            callId: event.id,
            response: res,
          })
          .catch(() => {});
      } else {
        await chrome.runtime
          .sendMessage({
            type: 'OFFSCREEN_GEMINI_TOOL_RESPONSE',
            id: event.id,
            name: event.name,
            response: res,
          })
          .catch(() => {});
        if (
          event.name !== 'inspect_page' &&
          event.name !== 'clear_annotations' &&
          event.name !== 'set_action_mode' &&
          event.name !== 'set_translate_language'
        ) {
          void pushLiveFrameNow(true);
        }
      }
      break;
    }
    case 'gemini_transcript_out':
    case 'openai_rt_transcript_out': {
      const text = event.text.trim();
      const st = orchestrator.getState();
      if (st.quietMode) break;
      if (text && (st.status === 'listening' || st.status === 'idle')) {
        geminiOutBuffer = `${geminiOutBuffer} ${text}`.replace(/\s+/g, ' ').trim();
        orchestrator.setStatus(st.status, geminiOutBuffer.slice(-140));
        if (geminiOutTimer) clearTimeout(geminiOutTimer);
        geminiOutTimer = setTimeout(() => {
          const finalOut = geminiOutBuffer.trim();
          geminiOutBuffer = '';
          geminiOutTimer = null;
          if (!finalOut) return;
          const liveState = orchestrator.getState();
          if (
            liveState.actionCameraActive ||
            (liveState.translateLang && liveState.translateLang !== 'off') ||
            finalOut.length >= 8
          ) {
            orchestrator.addLiveAssistantEntry(finalOut);
          }
        }, 1400);
      }
      break;
    }
    case 'camera_started':
      await orchestrator.setActionCameraActive(true);
      break;
    case 'local_gesture_status':
      localGestureAvailable = event.available;
      if (event.available) {
        stopGesturePoll();
      } else if (orchestrator.getState().controlModeEnabled) {
        startGesturePoll();
      }
      break;
    case 'local_gesture':
      await orchestrator.handleLocalGesture(event.gesture, event.confidence, event.latencyMs);
      break;
    case 'camera_stopped':
      orchestrator.setLatestCameraFrame(null);
      resolveCameraFrameWaiters(null);
      await orchestrator.setActionCameraActive(false);
      break;
    case 'camera_frame': {
      orchestrator.setLatestCameraFrame(event.dataUrl);
      resolveCameraFrameWaiters(event.dataUrl);
      const targetTabId = lastActivatedTabId ?? orchestrator.getState().activeTabId;
      if (targetTabId !== null && orchestrator.getState().overlayVisible) {
        void sendToTab(targetTabId, { type: 'CONTENT_CAMERA_FRAME', dataUrl: event.dataUrl });
      }
      if (globalVideoRecording) {
        const now = Date.now();
        if (globalVideoFrames.length < 4 && now - globalVideoLastGrabAt >= 2800) {
          globalVideoFrames.push(event.dataUrl);
          globalVideoLastGrabAt = now;
          if (globalVideoFrames.length >= 4) {
            void finishGlobalVideoRecording(true);
          }
        }
      }
      break;
    }
    case 'camera_snap': {
      const targetTabId = lastActivatedTabId ?? (await getActiveTab())?.id ?? null;
      const att: import('../shared/types').MediaAttachment = {
        id: `lens-${Date.now()}`,
        kind: 'image',
        name: `photo-${new Date().toLocaleTimeString()}.jpg`,
        mimeType: 'image/jpeg',
        dataUrl: event.dataUrl,
      };
      orchestrator.addUserAttachment(att);
      if (event.attachOnly) {
        if (targetTabId !== null) {
          await sendToTab(targetTabId, {
            type: 'CONTENT_CAMERA_CAPTURED',
            kind: 'image',
            dataUrl: event.dataUrl,
            name: att.name,
            mimeType: 'image/jpeg',
          });
        }
      } else {
        void orchestrator.startPrompt(
          event.prompt || 'Identify what is in this photo (brand, model, details, and key info) like Google Lens.',
          undefined,
          'text',
          [att]
        );
      }
      break;
    }
    case 'camera_error': {
      globalCameraWanted = false;
      await orchestrator.setActionCameraActive(false);
      if (globalVideoRecording) {
        await finishGlobalVideoRecording(false);
      }
      if (event.needsPermission) {
        await chrome.tabs.create({ url: chrome.runtime.getURL('camera.html') });
      }
      const targetTabId = lastActivatedTabId ?? (await getActiveTab())?.id ?? null;
      if (targetTabId !== null) {
        void sendToTab(targetTabId, {
          type: 'CONTENT_TOAST',
          text: event.error,
          tone: 'warn',
        });
      }
      orchestrator.setStatus(orchestrator.getState().status, event.error);
      break;
    }
    case 'gemini_error':
    case 'openai_rt_error':
      if (event.kind === 'gemini_error') stopLiveFramePump();
      if (event.error.toLowerCase().includes('permission') || event.error.toLowerCase().includes('notallowed')) {
        liveMicWanted = false;
        clearLiveReconnectTimer();
        await chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') });
        await orchestrator.updateVoiceState(false, false, event.error, false);
      } else if (liveMicWanted && !/invalid.*key|api key|401|403|unauthorized|quota.*exceeded/i.test(event.error)) {
        await orchestrator.updateVoiceState(false, false, undefined, true);
        scheduleGeminiLiveReconnect(event.error);
      } else {
        liveMicWanted = false;
        clearLiveReconnectTimer();
        await orchestrator.updateVoiceState(false, false, event.error, false);
      }
      break;
  }
}

const openSidePanels = new Set<chrome.runtime.Port>();
let islandHandoffActive = false;

function closeOpenSidePanels(): void {
  for (const port of openSidePanels) {
    try {
      port.postMessage({ type: 'SIDEPANEL_CLOSE' });
    } catch {
      // ignore disconnected ports
    }
  }
}

async function handleSidePanelClosed(): Promise<void> {
  // Brief settle delay avoids false cleanup on service-worker reconnects or multi-window switches
  await new Promise((r) => setTimeout(r, 150));
  if (openSidePanels.size > 0 || (await isSidePanelOpen())) return;
  await initPromise;
  // When the user intentionally switched from Side Panel -> Dynamic Island, keep the Island alive!
  if (islandHandoffActive && orchestrator.getState().overlayVisible) {
    return;
  }
  islandHandoffActive = false;
  await stopVoice();
  await orchestrator.dismissAll({ stopTask: false });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'vectra-sidepanel') return;
  openSidePanels.add(port);
  islandHandoffActive = false;
  // Keep screen clean: when the full Side Panel chatbot opens, tuck the Dynamic Island away
  void initPromise.then(() => {
    if (orchestrator.getState().overlayVisible) {
      void orchestrator.setOverlayVisible(false);
    }
  });
  port.onDisconnect.addListener(() => {
    openSidePanels.delete(port);
    if (openSidePanels.size === 0) {
      void handleSidePanelClosed();
    }
  });
});

chrome.runtime.onMessage.addListener((rawMsg: ExtMessage, sender, sendResponse) => {
  // Handle Side Panel opening synchronously BEFORE any await so Chrome preserves the user-gesture token!
  if (rawMsg.type === 'VECTRA_OPEN_SIDEPANEL') {
    const windowId = sender.tab?.windowId;
    const tabId = sender.tab?.id;
    islandHandoffActive = false;
    const openAttempt =
      windowId !== undefined
        ? chrome.sidePanel.open({ windowId }).catch((err) => {
            if (tabId !== undefined) {
              return chrome.sidePanel.open({ tabId });
            }
            throw err;
          })
        : tabId !== undefined
          ? chrome.sidePanel.open({ tabId })
          : Promise.reject(new Error('No active browser window found.'));

    void openAttempt
      .then(async () => {
        await initPromise;
        await orchestrator.setOverlayVisible(false);
        sendResponse({ ok: true });
      })
      .catch((err) => {
        sendResponse({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Press Alt+Shift+S (or use Chrome’s Side Panel icon) to open the Side Panel.',
        });
      });
    return true;
  }

  void (async () => {
    await initPromise;
    try {
      switch (rawMsg.type) {
        case 'VECTRA_GET_STATE': {
          const settings = await loadSettings();
          sendResponse({ state: orchestrator.getState(), settings });
          return;
        }
        case 'VECTRA_RUN_PROMPT': {
          if (isEnterQuietModeCommand(rawMsg.text)) {
            await orchestrator.setQuietMode(true);
            await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: true }).catch(() => {});
            sendResponse({ ok: true });
            return;
          }
          if (orchestrator.getState().quietMode) {
            const wake = matchResumeFromQuietPhrase(rawMsg.text);
            if (wake.resumed) {
              await orchestrator.setQuietMode(false);
              await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: false }).catch(() => {});
              if (wake.command) {
                const handled = await handleLiveControlText(wake.command, sender.tab ?? null);
                if (!handled) {
                  void orchestrator.startPrompt(wake.command, rawMsg.mode, rawMsg.source ?? 'text', rawMsg.attachments);
                }
              }
              sendResponse({ ok: true });
              return;
            }
          }
          if (!rawMsg.attachments?.length && (await handleLiveControlText(rawMsg.text, sender.tab ?? null))) {
            sendResponse({ ok: true });
            return;
          }
          if (rawMsg.source === 'voice' && orchestrator.hasPendingConfirmation()) {
            const decision = matchVoiceConfirmDecision(rawMsg.text);
            if (decision) {
              orchestrator.resolvePendingConfirmationByVoice(decision);
              sendResponse({ ok: true });
              return;
            }
          }
          if (isVoiceStopCommand(rawMsg.text) && isAgentRunning()) {
            await orchestrator.stop('Stopped — marked done by you.');
            sendResponse({ ok: true });
            return;
          }
          void orchestrator.startPrompt(
            rawMsg.text,
            rawMsg.mode,
            rawMsg.source ?? 'text',
            rawMsg.attachments,
            sender.tab ?? null
          );
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_STOP': {
          await orchestrator.stop(rawMsg.reason || 'Stopped.');
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_PAUSE': {
          await orchestrator.pause(rawMsg.reason);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SET_MODE': {
          await updateSettings((s) => ({ ...s, mode: rawMsg.mode }));
          await orchestrator.setMode(rawMsg.mode);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_TOGGLE_OVERLAY': {
          const next =
            rawMsg.visible !== undefined ? rawMsg.visible : !orchestrator.getState().overlayVisible;
          const tabId = sender.tab?.id ?? (await getActiveTab())?.id;
          if (next && rawMsg.closeSidePanel) {
            islandHandoffActive = true;
            await orchestrator.setOverlayVisible(true, tabId);
            closeOpenSidePanels();
          } else {
            if (!next) islandHandoffActive = false;
            await orchestrator.setOverlayVisible(next, tabId);
          }
          sendResponse({ ok: true, visible: next });
          return;
        }
        case 'VECTRA_SET_DOCK_ANCHOR': {
          await orchestrator.setDockAnchor(rawMsg.anchor);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_OPEN_OPTIONS': {
          await chrome.runtime.openOptionsPage();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_OPEN_WORKFLOWS': {
          const base = chrome.runtime.getURL('workflows.html');
          const url = rawMsg.macroId
            ? `${base}?id=${encodeURIComponent(rawMsg.macroId)}`
            : base;
          const existing = await chrome.tabs.query({ url: `${base}*` });
          const first = existing[0];
          if (first?.id !== undefined) {
            await chrome.tabs.update(first.id, { url, active: true });
            if (first.windowId !== undefined) {
              await chrome.windows.update(first.windowId, { focused: true }).catch(() => {});
            }
          } else {
            await chrome.tabs.create({ url, active: true });
          }
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_MACROS_UPDATED': {
          await orchestrator.reloadMacros();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_OPEN_MIC_PERMISSION': {
          await chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') });
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_OPEN_CAMERA_PERMISSION': {
          await chrome.tabs.create({ url: chrome.runtime.getURL('camera.html') });
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_CLEAR_HISTORY': {
          await orchestrator.clearHistory();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_CLEAR_ANNOTATIONS': {
          await orchestrator.clearAnnotations();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_DISMISS_ALL': {
          islandHandoffActive = false;
          closeOpenSidePanels();
          await stopGlobalCameraFromBg();
          await orchestrator.setActionLiveOpen(false);
          await stopVoice();
          await orchestrator.dismissAll({ stopTask: true });
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_PASTE_LAST_IMAGE': {
          const res = await orchestrator.pasteLastGeneratedImage();
          sendResponse(res);
          return;
        }
        case 'VECTRA_GET_DOWNLOAD_FILE': {
          sendResponse(orchestrator.getDownloadFile(rawMsg.id));
          return;
        }
        case 'VECTRA_CLEAR_DOWNLOADS': {
          await orchestrator.clearDownloads();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_RUN_PRESET_DIAGRAM': {
          void orchestrator.runPresetDiagram(rawMsg.kind);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SOLVE_MAZE_NOW': {
          void orchestrator.solveVisibleMazeNow();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_RESUME_HANDOFF': {
          void orchestrator.resumeFromHandoff();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_DISMISS_HANDOFF': {
          await orchestrator.dismissHandoff();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_UNDO_CHECKPOINT': {
          await orchestrator.undoLastCheckpoint();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SAVE_MACRO': {
          const res = await orchestrator.saveLastRunAsMacro(rawMsg.name);
          sendResponse(res);
          return;
        }
        case 'VECTRA_RENAME_MACRO': {
          await orchestrator.renameMacro(rawMsg.id, rawMsg.name);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SET_QUIET_MODE': {
          await orchestrator.setQuietMode(rawMsg.quiet);
          await chrome.runtime
            .sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: rawMsg.quiet })
            .catch(() => {});
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SET_TRANSLATE_LANG': {
          await setTranslateLangAndNotify(rawMsg.lang, true);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_ACTION_CAMERA_ACTIVE': {
          await orchestrator.setActionCameraActive(rawMsg.active);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_ACTION_CAMERA_FRAME': {
          orchestrator.setLatestCameraFrame(`data:image/jpeg;base64,${rawMsg.jpegBase64}`);
          // Throttle forwarded frames to <= 1 per 1.5s and skip when offscreen's global camera already streams them
          const nowMs = Date.now();
          if (!globalCameraWanted && nowMs - lastActionFrameToLiveAt >= 1500) {
            lastActionFrameToLiveAt = nowMs;
            await chrome.runtime
              .sendMessage({ type: 'OFFSCREEN_GEMINI_SEND_FRAME', jpegBase64: rawMsg.jpegBase64 })
              .catch(() => {});
          }
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SET_ACTION_LIVE_OPEN': {
          if (rawMsg.open) {
            await openActionMode({
              translateLang: rawMsg.translateLang,
              tab: sender.tab ?? null,
              startCamera: rawMsg.startCamera,
            });
          } else {
            await closeActionMode();
          }
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_GLOBAL_CAMERA_SET': {
          if (rawMsg.active) {
            if (sender.tab?.id !== undefined) lastActivatedTabId = sender.tab.id;
            await startGlobalCameraFromBg();
          } else {
            await stopGlobalCameraFromBg();
          }
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_GLOBAL_CAMERA_SNAP': {
          if (sender.tab?.id !== undefined) lastActivatedTabId = sender.tab.id;
          await ensureOffscreenDocument();
          await chrome.runtime
            .sendMessage({
              type: 'OFFSCREEN_CAMERA_SNAP',
              prompt: rawMsg.prompt,
              attachOnly: rawMsg.attachOnly,
            })
            .catch(() => {});
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_GLOBAL_CAMERA_VIDEO_START': {
          globalVideoTabId = sender.tab?.id ?? lastActivatedTabId ?? (await getActiveTab())?.id ?? null;
          globalVideoFrames = [];
          globalVideoStartedAt = Date.now();
          globalVideoLastGrabAt = 0;
          globalVideoRecording = true;
          await ensureOffscreenDocument();
          await chrome.runtime.sendMessage({ type: 'OFFSCREEN_START_CAMERA' }).catch(() => {});
          if (globalVideoTimer) clearTimeout(globalVideoTimer);
          globalVideoTimer = setTimeout(() => {
            void finishGlobalVideoRecording(true);
          }, 12200);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_GLOBAL_CAMERA_VIDEO_STOP': {
          await finishGlobalVideoRecording(true);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SYNC_ATTACHMENTS': {
          orchestrator.setUserAttachments(rawMsg.attachments ?? []);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_RUN_MACRO': {
          void orchestrator.runMacro(rawMsg.id);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_DELETE_MACRO': {
          await orchestrator.deleteMacro(rawMsg.id);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_VERIFY_AUDIT': {
          const res = await orchestrator.verifyAuditIntegrity();
          sendResponse(res);
          return;
        }
        case 'VECTRA_ADD_SPELLING': {
          await orchestrator.addSpellingRule(rawMsg.wrong, rawMsg.right);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_DELETE_SPELLING': {
          await orchestrator.deleteSpellingRule(rawMsg.wrong);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_ADD_SITE_NOTE': {
          await orchestrator.addSiteNote(rawMsg.host, rawMsg.note);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_DELETE_SITE_NOTE': {
          await orchestrator.deleteSiteNote(rawMsg.id);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SET_CONTROL_MODE': {
          const res = await setControlModeAndSync(rawMsg.enabled, sender.tab ?? null);
          sendResponse(res);
          return;
        }
        case 'VECTRA_ADD_GESTURE_BINDING': {
          await orchestrator.addGestureBinding({
            gesture: rawMsg.gesture,
            targetKind: rawMsg.targetKind,
            targetId: rawMsg.targetId,
            label: rawMsg.label,
            ...(rawMsg.taskPrompt ? { taskPrompt: rawMsg.taskPrompt } : {}),
          });
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_REMOVE_GESTURE_BINDING': {
          await orchestrator.removeGestureBinding(rawMsg.id);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_TEST_GESTURE': {
          const res = await orchestrator.triggerGesture(rawMsg.gesture);
          sendResponse(res);
          return;
        }
        case 'VECTRA_SET_SHARE_TAB_CONTEXT': {
          await orchestrator.setShareTabContext(rawMsg.enabled);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_TOGGLE_TAB_SHIELD': {
          const targetTabId = rawMsg.tabId ?? sender.tab?.id ?? (await getActiveTab())?.id;
          if (targetTabId === undefined) {
            sendResponse({ ok: false, message: 'No active tab.' });
            return;
          }
          const restricted = await orchestrator.toggleTabProtected(targetTabId, rawMsg.restricted);
          sendResponse({ ok: true, restricted });
          return;
        }
        case 'VECTRA_ADD_SKILL': {
          const res = await orchestrator.addSkill(rawMsg.rawText, rawMsg.filename);
          sendResponse(res);
          return;
        }
        case 'VECTRA_TOGGLE_SKILL': {
          await orchestrator.toggleSkill(rawMsg.id, rawMsg.enabled);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_DELETE_SKILL': {
          await orchestrator.deleteSkill(rawMsg.id);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_CONFIRM_RESPONSE': {
          orchestrator.resolveConfirmation(rawMsg.confirmId, rawMsg.decision);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SET_PROVIDER': {
          await updateSettings((s) => ({
            ...s,
            activeProvider: rawMsg.provider,
            providers: rawMsg.model
              ? {
                  ...s.providers,
                  [rawMsg.provider]: { ...s.providers[rawMsg.provider], model: rawMsg.model },
                }
              : s.providers,
          }));
          await orchestrator.syncSettings();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_TEST_CONNECTION': {
          const res = await testProviderConnection(rawMsg.provider, rawMsg.config);
          sendResponse(res);
          return;
        }
        case 'VECTRA_VOICE_START': {
          const settings = await loadSettings();
          await startVoice(sender.tab ?? null, settings.voice.sttEngine, {
            preferLive: rawMsg.preferLive,
          });
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_VOICE_STOP': {
          const settings = await loadSettings();
          await stopVoice(settings.voice.sttEngine);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_VOICE_INTERIM': {
          if (isEnterQuietModeCommand(rawMsg.text)) {
            if (!orchestrator.getState().quietMode) {
              await orchestrator.setQuietMode(true);
              await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: true }).catch(() => {});
            }
            sendResponse({ ok: true });
            return;
          }
          if (orchestrator.getState().quietMode) {
            sendResponse({ ok: true });
            return;
          }
          if (orchestrator.getState().translateLang && orchestrator.getState().translateLang !== 'off') {
            scheduleLiveCaptionTranslation(orchestrator.applySpellings(rawMsg.text), false);
          }
          if (orchestrator.hasPendingConfirmation()) {
            const decision = matchVoiceConfirmDecision(rawMsg.text);
            if (decision) {
              orchestrator.resolvePendingConfirmationByVoice(decision);
              sendResponse({ ok: true });
              return;
            }
          }
          if (isAgentRunning() && isVoiceStopCommand(rawMsg.text)) {
            await orchestrator.stop('Stopped — marked done by you.');
            sendResponse({ ok: true });
            return;
          }
          orchestrator.setInterimTranscript(orchestrator.applySpellings(rawMsg.text));
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_VOICE_FINAL': {
          const t = orchestrator.applySpellings(rawMsg.text.trim());
          if (t) {
            if (isEnterQuietModeCommand(t)) {
              await orchestrator.setQuietMode(true);
              await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: true }).catch(() => {});
              sendResponse({ ok: true });
              return;
            }
            if (orchestrator.getState().quietMode) {
              const wake = matchResumeFromQuietPhrase(t);
              if (!wake.resumed) {
                sendResponse({ ok: true });
                return;
              }
              await orchestrator.setQuietMode(false);
              await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: false }).catch(() => {});
              if (wake.command) {
                void orchestrator.startPrompt(wake.command, undefined, 'voice');
              }
              sendResponse({ ok: true });
              return;
            }
            if (orchestrator.hasPendingConfirmation()) {
              const decision = matchVoiceConfirmDecision(t);
              if (decision) {
                orchestrator.resolvePendingConfirmationByVoice(decision);
                sendResponse({ ok: true });
                return;
              }
            }
            if (isVoiceStopCommand(t)) {
              await orchestrator.stop('Stopped by voice.');
            } else if (await handleLiveControlText(t, sender.tab ?? null)) {
              sendResponse({ ok: true });
              return;
            } else {
              scheduleLiveCaptionTranslation(t, true);
              await stopSpeaking();
              void orchestrator.startPrompt(t, undefined, 'voice');
            }
          }
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_VOICE_STATE': {
          await orchestrator.updateVoiceState(rawMsg.isVoiceActive, rawMsg.isSpeaking, rawMsg.error);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_USER_OVERRIDE': {
          const settings = await loadSettings();
          if (settings.safety.pauseOnUserOverride) {
            await orchestrator.pause(rawMsg.reason);
          }
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SETTINGS_UPDATED': {
          await orchestrator.syncSettings();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_CAPTURE_PREVIEW': {
          const tab = await getActiveTab();
          if (!tab) {
            sendResponse({ ok: false, error: 'No active tab' });
            return;
          }
          const settings = await loadSettings();
          const { screenshotDataUrl, snapshot } = await captureTabPerception(tab, settings, true);
          sendResponse({
            ok: true,
            screenshotDataUrl,
            maskedCount: snapshot.maskedCount,
            elementCount: snapshot.elements.length,
          });
          return;
        }
        case 'VECTRA_STOP_SPEAKING': {
          await stopSpeaking();
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_SET_TTS': {
          await updateSettings((s) => ({
            ...s,
            voice: {
              ...s.voice,
              ttsEngine: rawMsg.enabled ? (s.voice.ttsEngine === 'off' ? 'browser' : s.voice.ttsEngine) : 'off',
            },
          }));
          if (!rawMsg.enabled) {
            await stopSpeaking();
          }
          await orchestrator.syncSettings();
          sendResponse({ ok: true });
          return;
        }
        case 'OFFSCREEN_EVENT': {
          await handleOffscreenEvent(rawMsg.event);
          sendResponse({ ok: true });
          return;
        }
        default:
          sendResponse({ ok: false });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  })();
  return true;
});
