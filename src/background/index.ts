import { testProviderConnection } from '../shared/llm';
import {
  isEnterQuietModeCommand,
  matchResumeFromQuietPhrase,
  parseTranslationRequest,
} from '../shared/quiet-mode';
import { isRestrictedBrowserUrl, isVoiceStopCommand, matchVoiceConfirmDecision } from '../shared/safety';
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
  if (settings.enterprisePolicy?.disableCloudAudio) return false;
  if (!settings.providers.gemini.apiKey.trim()) return false;
  if (
    settings.voice.sttEngine === 'whisper' &&
    !preferLive &&
    !settings.voice.geminiLiveDuplexEnabled
  ) {
    return false;
  }
  return (
    settings.voice.sttEngine === 'gemini-live' ||
    settings.voice.geminiLiveDuplexEnabled ||
    preferLive ||
    (settings.activeProvider === 'gemini' && settings.voice.sttEngine !== 'whisper')
  );
}

async function speakText(text: string, interrupt = false): Promise<void> {
  if (orchestrator.getState().quietMode) return;
  const settings = await loadSettings();
  if (settings.voice.ttsEngine === 'off' || !text.trim()) return;

  // In Gemini Live mode, audio replies come natively over the live duplex socket
  if (shouldUseGeminiLive(settings) && orchestrator.getState().isVoiceActive) {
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
    if (!tab?.id || isRestrictedBrowserUrl(tab.url)) return;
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

const orchestrator = new AgentOrchestrator(speakText, stopSpeaking);
const initPromise = orchestrator.init();

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // ignore on browsers without sidePanel behavior option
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
  orchestrator.syncActiveTabMeta(info.tabId, tab.url);
  if (isRestrictedBrowserUrl(tab.url)) return;
  const freshState = orchestrator.getState();
  if (freshState.overlayVisible) {
    await ensureContentScript(info.tabId, tab.url);
    await sendToTab(info.tabId, { type: 'CONTENT_SET_OVERLAY', visible: true });
    await sendToTab(info.tabId, { type: 'CONTENT_STATE_SYNC', state: freshState });
  } else {
    void sendToTab(info.tabId, { type: 'CONTENT_SET_OVERLAY', visible: false });
    void sendToTab(info.tabId, { type: 'CONTENT_STATE_SYNC', state: freshState });
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  await initPromise;
  if (tab.active) {
    orchestrator.syncActiveTabMeta(tabId, tab.url);
  }
  const state = orchestrator.getState();
  if (state.overlayVisible && state.activeTabId === tabId && !isRestrictedBrowserUrl(tab.url)) {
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
  engine: 'webspeech' | 'whisper' | 'gemini-live',
  opts?: { preferLive?: boolean }
): Promise<void> {
  const settings = await loadSettings();
  const useGeminiLive = shouldUseGeminiLive(settings, opts?.preferLive);
  if (settings.enterprisePolicy?.disableCloudAudio && (engine === 'gemini-live' || engine === 'whisper')) {
    await orchestrator.updateVoiceState(
      false,
      false,
      'Cloud audio streaming is disabled by Enterprise Policy. Use Browser Web Speech or type instead.'
    );
    return;
  }
  if (useGeminiLive) {
    const key = settings.providers.gemini.apiKey.trim();
    if (!key) {
      await orchestrator.updateVoiceState(
        false,
        false,
        'Gemini Live Duplex requires a Gemini API key in Settings.'
      );
      return;
    }
    await ensureOffscreenDocument();
    await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_START_GEMINI_LIVE',
      apiKey: key,
      model: settings.voice.geminiLiveModel,
      voiceName: settings.voice.geminiLiveVoice,
      enableTools: true,
      systemInstruction: `You are VECTRA's live voice, camera Lens, and browser front-end. You see either the user's live camera feed (for real-time product/object recognition like Google Lens — e.g. if the user holds up an iPhone, immediately name it and answer questions about it) OR the active browser tab (with sensitive fields masked). LIVE TRANSLATION: ${orchestrator.getState().translateLang && orchestrator.getState().translateLang !== 'off' ? `The user enabled Live Translation into ${orchestrator.getState().translateLang}. Whenever someone speaks another language (e.g. Chinese "ni hao"), immediately output the clear ${orchestrator.getState().translateLang} translation concisely.` : 'Whenever the user asks to translate what they or someone else said (e.g. "ni hao" -> English), immediately translate it concisely.'} Handle ONLY easy, unambiguous tasks directly: navigate_url, scroll_page, zoom_page, press_key, split_screen, clear_annotations, and direct verbal answers about the camera or live screen. For clicking, typing, forms, notes, locating/pointing out text, drawing shapes/diagrams, or multi-step tasks, call delegate_task with the user's exact spoken request (VECTRA switches Drive/Guide automatically in the background). Keep replies short and crisp.`,
    });
    await chrome.runtime
      .sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: Boolean(orchestrator.getState().quietMode) })
      .catch(() => {});
    startLiveFramePump(settings.voice.geminiLiveFrameIntervalMs);
    return;
  }

  if (engine === 'whisper') {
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

async function stopVoice(_engine?: 'webspeech' | 'whisper' | 'gemini-live'): Promise<void> {
  stopLiveFramePump();
  // Always stop both offscreen capture engines so toggling mic OFF works even if
  // geminiLiveDuplexEnabled or sttEngine changed while a session was active.
  await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_GEMINI_LIVE' }).catch(() => {});
  await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP_WHISPER' }).catch(() => {});
  if (await isSidePanelOpen()) {
    await chrome.runtime.sendMessage({ type: 'SIDEPANEL_VOICE_CONTROL', command: 'stop' }).catch(() => {});
  }
  const tab = await getActiveTab();
  if (tab?.id !== undefined) {
    await sendToTab(tab.id, { type: 'CONTENT_VOICE_CONTROL', command: 'stop' });
  }
  await orchestrator.updateVoiceState(false, false);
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
      } else {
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
      await orchestrator.updateVoiceState(true, false);
      void pushLiveFrameNow(true);
      break;
    case 'gemini_disconnected':
      stopLiveFramePump();
      await orchestrator.updateVoiceState(false, false, event.reason);
      break;
    case 'gemini_interrupted':
      await orchestrator.updateVoiceState(true, false);
      break;
    case 'gemini_transcript_in': {
      const chunk = event.text;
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
        const wake = matchResumeFromQuietPhrase(geminiInputBuffer);
        if (wake.resumed) {
          geminiInputBuffer = '';
          if (geminiInputTimer) clearTimeout(geminiInputTimer);
          await orchestrator.setQuietMode(false);
          await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_QUIET_MODE', quiet: false }).catch(() => {});
          if (wake.command) {
            void orchestrator.startPrompt(wake.command, undefined, 'voice');
          }
        }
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
        const currentSettings = await loadSettings();
        // When native Gemini Live tool calling is active, let direct translation shortcuts still log cleanly in chat
        const trans = parseTranslationRequest(utterance);
        if (trans?.sourceText) {
          void orchestrator.startPrompt(utterance, undefined, 'voice');
          return;
        }
        if (shouldUseGeminiLive(currentSettings)) return;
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
    case 'gemini_tool_call': {
      const res = await orchestrator.executeLiveToolCall(event.name, event.args);
      await chrome.runtime
        .sendMessage({
          type: 'OFFSCREEN_GEMINI_TOOL_RESPONSE',
          id: event.id,
          name: event.name,
          response: res,
        })
        .catch(() => {});
      if (event.name !== 'inspect_page' && event.name !== 'clear_annotations') {
        void pushLiveFrameNow(true);
      }
      break;
    }
    case 'gemini_transcript_out': {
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
            finalOut.length >= 14
          ) {
            orchestrator.addLiveAssistantEntry(finalOut);
          }
        }, 700);
      }
      break;
    }
    case 'gemini_error':
      stopLiveFramePump();
      if (event.error.toLowerCase().includes('permission') || event.error.toLowerCase().includes('notallowed')) {
        await chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') });
      }
      await orchestrator.updateVoiceState(false, false, event.error);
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
                void orchestrator.startPrompt(wake.command, rawMsg.mode, rawMsg.source ?? 'text', rawMsg.attachments);
              }
              sendResponse({ ok: true });
              return;
            }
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
          void orchestrator.startPrompt(rawMsg.text, rawMsg.mode, rawMsg.source ?? 'text', rawMsg.attachments);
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
        case 'VECTRA_OPEN_SIDEPANEL': {
          const windowId = sender.tab?.windowId ?? (await getActiveTab())?.windowId;
          islandHandoffActive = false;
          // Open the Side Panel immediately while user gesture is fresh, then tuck the Island away
          const openPromise =
            windowId !== undefined
              ? chrome.sidePanel.open({ windowId }).catch(() => {})
              : Promise.resolve();
          await Promise.all([openPromise, orchestrator.setOverlayVisible(false)]);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_OPEN_OPTIONS': {
          await chrome.runtime.openOptionsPage();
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
          await orchestrator.setTranslateLang(rawMsg.lang);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_ACTION_CAMERA_ACTIVE': {
          await orchestrator.setActionCameraActive(rawMsg.active);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_ACTION_CAMERA_FRAME': {
          await chrome.runtime
            .sendMessage({ type: 'OFFSCREEN_GEMINI_SEND_FRAME', jpegBase64: rawMsg.jpegBase64 })
            .catch(() => {});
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
          orchestrator.setInterimTranscript(rawMsg.text);
          sendResponse({ ok: true });
          return;
        }
        case 'VECTRA_VOICE_FINAL': {
          const t = rawMsg.text.trim();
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
            } else {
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
