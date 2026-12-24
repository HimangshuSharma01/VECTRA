import { ContentVoiceEngine } from '../content/voice';
import { WakeWordEngine } from '../content/wakeword';
import { PROVIDER_ORDER, PROVIDER_PRESETS } from '../shared/providers';
import { updateSettings } from '../shared/storage';
import type { ExtMessage, VectraSettings, ProviderId, SessionState } from '../shared/types';

const headerOrb = document.getElementById('headerOrb') as HTMLDivElement;
const statusText = document.getElementById('statusText') as HTMLDivElement;
const ttsToggleBtn = document.getElementById('ttsToggleBtn') as HTMLButtonElement;
const ttsIconOn = document.getElementById('ttsIconOn') as HTMLElement;
const ttsIconOff = document.getElementById('ttsIconOff') as HTMLElement;
const toggleOverlayBtn = document.getElementById('toggleOverlayBtn') as HTMLButtonElement;
const previewBtn = document.getElementById('previewBtn') as HTMLButtonElement;
const clearBtn = document.getElementById('clearBtn') as HTMLButtonElement;
const settingsBtn = document.getElementById('settingsBtn') as HTMLButtonElement;
const driveModeBtn = document.getElementById('driveModeBtn') as HTMLButtonElement;
const guideModeBtn = document.getElementById('guideModeBtn') as HTMLButtonElement;
const wakeToggleBtn = document.getElementById('wakeToggleBtn') as HTMLButtonElement;
const providerSelect = document.getElementById('providerSelect') as HTMLSelectElement;
const keyBanner = document.getElementById('keyBanner') as HTMLDivElement;
const keyBannerText = document.getElementById('keyBannerText') as HTMLSpanElement;
const openSettingsCta = document.getElementById('openSettingsCta') as HTMLButtonElement;
const previewCard = document.getElementById('previewCard') as HTMLDivElement;
const previewMeta = document.getElementById('previewMeta') as HTMLSpanElement;
const previewImg = document.getElementById('previewImg') as HTMLImageElement;
const closePreviewBtn = document.getElementById('closePreviewBtn') as HTMLButtonElement;
const confirmSlot = document.getElementById('confirmSlot') as HTMLDivElement;
const planCard = document.getElementById('planCard') as HTMLDivElement;
const planBadge = document.getElementById('planBadge') as HTMLSpanElement;
const planList = document.getElementById('planList') as HTMLOListElement;
const timeline = document.getElementById('timeline') as HTMLElement;
const emptyState = document.getElementById('emptyState') as HTMLDivElement;
const interimBar = document.getElementById('interimBar') as HTMLDivElement;
const promptForm = document.getElementById('promptForm') as HTMLFormElement;
const promptInput = document.getElementById('promptInput') as HTMLTextAreaElement;
const micBtn = document.getElementById('micBtn') as HTMLButtonElement;
const stopBtn = document.getElementById('stopBtn') as HTMLButtonElement;
const sendBtn = document.getElementById('sendBtn') as HTMLButtonElement;
const modelMeta = document.getElementById('modelMeta') as HTMLSpanElement;
const clearAnnBtn = document.getElementById('clearAnnBtn') as HTMLButtonElement;
const privacyPill = document.getElementById('privacyPill') as HTMLSpanElement;

let currentState: SessionState | null = null;
let currentSettings: VectraSettings | null = null;
let lastTranscriptSignature = '';
let wakeListeningActive = false;
let liveVoicePending = false;
let lastVoiceActive = false;
let wakeCaptureTimer: ReturnType<typeof setTimeout> | null = null;
let micHoldTimer: ReturnType<typeof setTimeout> | null = null;
let micPointerDown = false;
let micHolding = false;
let suppressNextMicClick = false;
const MIC_HOLD_THRESHOLD_MS = 320;

const wakeWord = new WakeWordEngine({
  onWake: (trailingCommand) => {
    const cmd = trailingCommand.trim();
    // Always open the floating capsule so the user sees VECTRA respond to Hey/Hi Vectra
    void chrome.runtime.sendMessage({ type: 'VECTRA_TOGGLE_OVERLAY', visible: true });
    if (cmd) {
      // One-shot: "Hey Vectra, open YouTube" / "Hi Vectra, ..." runs immediately then resumes wake listening
      if (/^(stop|cancel|halt|pause)$/i.test(cmd.replace(/[.!?,]/g, ''))) {
        void chrome.runtime.sendMessage({ type: 'VECTRA_STOP', reason: 'Stopped by voice.' });
      } else {
        void chrome.runtime.sendMessage({ type: 'VECTRA_RUN_PROMPT', text: cmd, source: 'voice' });
      }
      wakeWord.resume();
      return;
    }
    // Two-step: "Hey Vectra" / "Hi Vectra" -> chime -> open capsule -> record ONE single command
    if (currentState?.isVoiceActive || liveVoicePending) {
      liveVoicePending = false;
      void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_STOP' });
    }
    if (wakeCaptureTimer) clearTimeout(wakeCaptureTimer);
    statusText.textContent = 'Listening for command...';
    wakeCaptureTimer = setTimeout(() => {
      wakeCaptureTimer = null;
      if (currentSettings?.voice) {
        sidePanelVoice.configure({
          lang: currentSettings.voice.speechLang,
          ttsRate: currentSettings.voice.ttsRate,
          ttsVoice: currentSettings.voice.ttsVoice,
          bargeIn: currentSettings.voice.bargeInEnabled,
        });
      }
      sidePanelVoice.start();
    }, 140);
  },
  onStatus: (listening, error) => {
    wakeListeningActive = listening;
    wakeToggleBtn.classList.toggle('active', wakeWord.isEnabled());
    if (error === 'not-allowed') {
      void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_MIC_PERMISSION' });
      void chrome.runtime.sendMessage({
        type: 'VECTRA_VOICE_STATE',
        isVoiceActive: false,
        isSpeaking: false,
        error: 'Click "Allow Microphone" once in the opened tab, then turn Wake back on.',
      });
      void updateSettings((s) => ({ ...s, voice: { ...s.voice, wakeWordEnabled: false } }));
    } else if (error) {
      void chrome.runtime.sendMessage({
        type: 'VECTRA_VOICE_STATE',
        isVoiceActive: false,
        isSpeaking: false,
        error,
      });
    }
    if (currentState && currentState.status === 'idle') {
      statusText.textContent = listening ? 'Say "Hey Vectra" or "Hi Vectra"' : 'Ready';
    }
  },
});

// Run Web Speech API inside the Side Panel (extension origin chrome-extension://<id>)
// so Chrome asks for mic permission ONCE globally instead of on every website!
const sidePanelVoice = new ContentVoiceEngine({
  onInterim: (text) => {
    void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_INTERIM', text });
  },
  onFinal: (text) => {
    void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_FINAL', text });
  },
  onState: (isVoiceActive, isSpeaking, error) => {
    if (!isVoiceActive) {
      wakeWord.resume();
    }
    if (error && /not-allowed|permission denied/i.test(error)) {
      void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_MIC_PERMISSION' });
      void chrome.runtime.sendMessage({
        type: 'VECTRA_VOICE_STATE',
        isVoiceActive: false,
        isSpeaking: false,
        error: 'Click "Allow Microphone" in the newly opened tab once — after that you won\'t be asked per website.',
      });
      return;
    }
    void chrome.runtime.sendMessage({
      type: 'VECTRA_VOICE_STATE',
      isVoiceActive,
      isSpeaking,
      error,
    });
  },
});

function populateProviders(): void {
  providerSelect.innerHTML = '';
  for (const id of PROVIDER_ORDER) {
    const preset = PROVIDER_PRESETS[id];
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = preset.name;
    providerSelect.appendChild(opt);
  }
}

function render(state: SessionState, settings?: VectraSettings | null): void {
  currentState = state;
  if (settings) currentSettings = settings;

  headerOrb.setAttribute('data-status', state.status);
  const statusLabels: Record<SessionState['status'], string> = {
    idle: 'Ready',
    listening: 'Listening...',
    thinking: 'Thinking...',
    acting: 'Acting on page...',
    guiding: 'Showing guide...',
    awaiting_confirm: 'Needs confirmation',
    paused: 'Paused (you took control)',
    stopped: 'Stopped',
    error: 'Error',
  };
  statusText.textContent =
    state.status === 'idle' && wakeListeningActive
      ? 'Say "Hey Vectra" or "Hi Vectra"'
      : (statusLabels[state.status] ?? state.status);
  wakeToggleBtn.classList.toggle('active', wakeWord.isEnabled());
  ttsToggleBtn.classList.toggle('active', state.ttsEnabled);
  ttsToggleBtn.title = state.ttsEnabled
    ? 'Voice replies ON — click to mute (chat only)'
    : 'Muted (chat only) — click to turn on voice replies';
  ttsIconOn.classList.toggle('hidden', !state.ttsEnabled);
  ttsIconOff.classList.toggle('hidden', state.ttsEnabled);
  toggleOverlayBtn.classList.toggle('active', state.overlayVisible);
  driveModeBtn.classList.toggle('active', state.mode === 'drive');
  guideModeBtn.classList.toggle('active', state.mode === 'guide');
  providerSelect.value = state.activeProvider;
  modelMeta.textContent = `${PROVIDER_PRESETS[state.activeProvider].name} · ${state.activeModel}`;
  micBtn.classList.toggle('active', state.isVoiceActive || liveVoicePending);
  micBtn.title = micHolding
    ? 'Recording single command — release to send'
    : state.isVoiceActive
      ? 'Live voice ON — tap to stop, or hold for single command'
      : liveVoicePending
        ? 'Connecting live voice — tap to cancel'
        : 'Tap: Live voice · Hold: Single command (Alt+Shift+Space)';
  micBtn.setAttribute('aria-pressed', String(state.isVoiceActive || liveVoicePending || micHolding));
  if (state.isVoiceActive && !lastVoiceActive) {
    liveVoicePending = false;
    wakeWord.pause();
  } else if (!state.isVoiceActive && lastVoiceActive) {
    liveVoicePending = false;
    wakeWord.resume();
  } else if (state.status === 'error' || state.status === 'stopped') {
    liveVoicePending = false;
  }
  lastVoiceActive = state.isVoiceActive;
  clearAnnBtn.classList.toggle('hidden', state.annotationsCount <= 0);

  const busy =
    state.status === 'thinking' ||
    state.status === 'acting' ||
    state.status === 'guiding' ||
    state.status === 'awaiting_confirm';
  stopBtn.classList.toggle('hidden', !busy);
  sendBtn.classList.toggle('hidden', busy);

  interimBar.classList.toggle('hidden', !state.interimTranscript.trim());
  interimBar.textContent = state.interimTranscript.trim();

  // Dynamic k/N task plan checklist (shown only for multi-step goals)
  const planSteps = state.planSteps ?? [];
  if (planSteps.length > 1) {
    const doneCount = planSteps.filter((s) => s.done).length;
    const firstPending = planSteps.findIndex((s) => !s.done);
    const activeNum = firstPending === -1 ? planSteps.length : firstPending + 1;
    planBadge.textContent =
      firstPending === -1
        ? `Done ${planSteps.length}/${planSteps.length}`
        : `Step ${activeNum}/${planSteps.length}`;
    planList.innerHTML = '';
    for (let i = 0; i < planSteps.length; i++) {
      const step = planSteps[i]!;
      const li = document.createElement('li');
      const isCurrent = !step.done && i === firstPending;
      li.className = `plan-item${step.done ? ' done' : isCurrent ? ' current' : ''}`;
      const dot = document.createElement('span');
      dot.className = 'plan-dot';
      dot.textContent = step.done ? '✓' : '';
      const txt = document.createElement('span');
      txt.textContent = `${i + 1}. ${step.text}`;
      li.append(dot, txt);
      planList.appendChild(li);
    }
    planCard.classList.remove('hidden');
    planCard.dataset.done = String(doneCount);
  } else {
    planCard.classList.add('hidden');
  }

  // Check if active provider needs key
  if (currentSettings) {
    const preset = PROVIDER_PRESETS[state.activeProvider];
    const hasKey = Boolean(currentSettings.providers[state.activeProvider]?.apiKey?.trim());
    const needsKey = preset.requiresKey && !hasKey;
    keyBanner.classList.toggle('hidden', !needsKey);
    if (needsKey) {
      keyBannerText.textContent = `No API key for ${preset.name}. Add one or switch to local Ollama.`;
    }
    privacyPill.textContent = currentSettings.safety.domOnlyMode
      ? 'DOM-only'
      : currentSettings.safety.maskPasswords
        ? 'Masked'
        : 'Unmasked';
  }

  // Confirmation card
  const req = state.pendingConfirm;
  if (!req) {
    confirmSlot.classList.add('hidden');
    confirmSlot.innerHTML = '';
  } else {
    confirmSlot.classList.remove('hidden');
    confirmSlot.innerHTML = '';
    const title = document.createElement('div');
    title.className = 'confirm-title';
    title.textContent = `Confirm ${req.category.replace('_', ' ')}`;
    const reason = document.createElement('div');
    reason.className = 'confirm-reason';
    reason.textContent = req.reason;
    const target = document.createElement('div');
    target.className = 'confirm-target';
    target.textContent = req.targetSummary;
    const btns = document.createElement('div');
    btns.className = 'confirm-btns';

    const stopB = document.createElement('button');
    stopB.className = 'c-btn stop';
    stopB.textContent = 'Stop';
    stopB.onclick = () =>
      void chrome.runtime.sendMessage({
        type: 'VECTRA_CONFIRM_RESPONSE',
        confirmId: req.id,
        decision: 'stop',
      });

    const denyB = document.createElement('button');
    denyB.className = 'c-btn';
    denyB.textContent = 'Deny';
    denyB.onclick = () =>
      void chrome.runtime.sendMessage({
        type: 'VECTRA_CONFIRM_RESPONSE',
        confirmId: req.id,
        decision: 'deny',
      });

    const allowB = document.createElement('button');
    allowB.className = 'c-btn allow';
    allowB.textContent = 'Allow once';
    allowB.onclick = () =>
      void chrome.runtime.sendMessage({
        type: 'VECTRA_CONFIRM_RESPONSE',
        confirmId: req.id,
        decision: 'allow',
      });

    btns.append(stopB, denyB, allowB);
    confirmSlot.append(title, reason, target, btns);
  }

  // Transcript timeline
  const entries = state.transcript;
  if (entries.length === 0) {
    emptyState.classList.remove('hidden');
    timeline.querySelectorAll('.msg').forEach((n) => n.remove());
    lastTranscriptSignature = '';
  } else {
    emptyState.classList.add('hidden');
    const tail = entries[entries.length - 1];
    const sig = `${entries.length}:${tail?.id ?? ''}`;
    if (sig !== lastTranscriptSignature) {
      timeline.querySelectorAll('.msg').forEach((n) => n.remove());
      for (const entry of entries) {
        const div = document.createElement('div');
        div.className = `msg ${entry.role}${entry.status ? ` ${entry.status}` : ''}`;
        div.textContent = entry.text;
        timeline.appendChild(div);
      }
      timeline.scrollTop = timeline.scrollHeight;
      lastTranscriptSignature = sig;
    }
  }
}

async function hydrate(): Promise<void> {
  populateProviders();
  const res = (await chrome.runtime.sendMessage({ type: 'VECTRA_GET_STATE' })) as
    | { state?: SessionState; settings?: VectraSettings }
    | undefined;
  if (res?.state) {
    if (res.settings?.voice) {
      sidePanelVoice.configure({
        lang: res.settings.voice.speechLang,
        ttsRate: res.settings.voice.ttsRate,
        ttsVoice: res.settings.voice.ttsVoice,
        bargeIn: res.settings.voice.bargeInEnabled,
      });
      wakeWord.configure({ lang: res.settings.voice.speechLang });
      wakeWord.setEnabled(Boolean(res.settings.voice.wakeWordEnabled));
    }
    render(res.state, res.settings ?? null);
  }
}

chrome.runtime.onMessage.addListener((msg: ExtMessage) => {
  if (msg.type === 'CONTENT_STATE_SYNC') {
    const mergedSettings = currentSettings
      ? {
          ...currentSettings,
          ...(msg.settings ?? {}),
        }
      : null;
    if (mergedSettings?.voice) {
      sidePanelVoice.configure({
        lang: mergedSettings.voice.speechLang,
        ttsRate: mergedSettings.voice.ttsRate,
        ttsVoice: mergedSettings.voice.ttsVoice,
        bargeIn: mergedSettings.voice.bargeInEnabled,
      });
      wakeWord.configure({ lang: mergedSettings.voice.speechLang });
      wakeWord.setEnabled(Boolean(mergedSettings.voice.wakeWordEnabled));
    }
    render(msg.state, mergedSettings);
  } else if (msg.type === 'SIDEPANEL_VOICE_CONTROL') {
    if (msg.command === 'start') {
      wakeWord.pause();
      if (currentSettings?.voice) {
        sidePanelVoice.configure({
          lang: currentSettings.voice.speechLang,
          ttsRate: currentSettings.voice.ttsRate,
          ttsVoice: currentSettings.voice.ttsVoice,
          bargeIn: currentSettings.voice.bargeInEnabled,
        });
      }
      sidePanelVoice.start();
    } else {
      sidePanelVoice.stop();
      wakeWord.resume();
    }
  }
});

// Controls
ttsToggleBtn.addEventListener('click', () => {
  const next = !(currentState?.ttsEnabled ?? false);
  void chrome.runtime.sendMessage({ type: 'VECTRA_SET_TTS', enabled: next });
});
toggleOverlayBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_TOGGLE_OVERLAY' });
});
settingsBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_OPTIONS' });
});
openSettingsCta.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_OPTIONS' });
});
clearBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_CLEAR_HISTORY' });
});
clearAnnBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_CLEAR_ANNOTATIONS' });
});

previewBtn.addEventListener('click', async () => {
  previewCard.classList.remove('hidden');
  previewMeta.textContent = 'Capturing masked viewport...';
  const res = (await chrome.runtime.sendMessage({ type: 'VECTRA_CAPTURE_PREVIEW' })) as
    | { ok: boolean; screenshotDataUrl?: string; maskedCount?: number; elementCount?: number; error?: string }
    | undefined;
  if (!res?.ok || !res.screenshotDataUrl) {
    previewMeta.textContent = res?.error || 'Could not capture tab';
    return;
  }
  previewImg.src = res.screenshotDataUrl;
  previewMeta.textContent = `${res.elementCount ?? 0} elements · ${res.maskedCount ?? 0} sensitive field(s) masked`;
});
closePreviewBtn.addEventListener('click', () => previewCard.classList.add('hidden'));

driveModeBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_SET_MODE', mode: 'drive' });
});
guideModeBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_SET_MODE', mode: 'guide' });
});
wakeToggleBtn.addEventListener('click', async () => {
  const next = !wakeWord.isEnabled();
  const updated = await updateSettings((s) => ({
    ...s,
    voice: { ...s.voice, wakeWordEnabled: next },
  }));
  currentSettings = updated;
  wakeWord.configure({ lang: updated.voice.speechLang });
  wakeWord.setEnabled(next);
  wakeToggleBtn.classList.toggle('active', next);
  void chrome.runtime.sendMessage({ type: 'VECTRA_SETTINGS_UPDATED' });
});
providerSelect.addEventListener('change', () => {
  const provider = providerSelect.value as ProviderId;
  void chrome.runtime.sendMessage({ type: 'VECTRA_SET_PROVIDER', provider }).then(() => hydrate());
});

function configureSidePanelVoice(): void {
  if (!currentSettings?.voice) return;
  sidePanelVoice.configure({
    lang: currentSettings.voice.speechLang,
    ttsRate: currentSettings.voice.ttsRate,
    ttsVoice: currentSettings.voice.ttsVoice,
    bargeIn: currentSettings.voice.bargeInEnabled,
  });
}

function handleMicTap(): void {
  const sttEngine = currentSettings?.voice.sttEngine ?? 'webspeech';
  const useLiveDuplex = Boolean(currentSettings?.voice.geminiLiveDuplexEnabled);
  if (sttEngine === 'webspeech' && !useLiveDuplex) {
    if (sidePanelVoice.isActive() || currentState?.isVoiceActive || liveVoicePending) {
      liveVoicePending = false;
      sidePanelVoice.stop();
      if (currentState?.isVoiceActive) {
        void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_STOP' });
      }
      wakeWord.resume();
    } else {
      wakeWord.pause();
      configureSidePanelVoice();
      sidePanelVoice.start();
    }
    return;
  }
  if (currentState?.isVoiceActive || liveVoicePending || sidePanelVoice.isActive()) {
    liveVoicePending = false;
    sidePanelVoice.stop();
    micBtn.classList.remove('active');
    micBtn.setAttribute('aria-pressed', 'false');
    void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_STOP' });
    wakeWord.resume();
  } else {
    liveVoicePending = true;
    micBtn.classList.add('active');
    micBtn.setAttribute('aria-pressed', 'true');
    wakeWord.pause();
    void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_START' });
  }
}

// Tap mic = toggle Live Voice (continuous duplex).
// Press & hold mic = push-to-talk single command (release to send).
micBtn.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0 || micPointerDown) return;
  micPointerDown = true;
  micHolding = false;
  try {
    micBtn.setPointerCapture(ev.pointerId);
  } catch {
    // ignore
  }
  if (micHoldTimer) clearTimeout(micHoldTimer);
  micHoldTimer = setTimeout(() => {
    micHoldTimer = null;
    if (!micPointerDown) return;
    micHolding = true;
    micBtn.classList.add('holding');
    micBtn.title = 'Recording single command — release to send';
    statusText.textContent = 'Hold & speak — release to send...';

    const wasLive = Boolean(currentState?.isVoiceActive || liveVoicePending);
    liveVoicePending = false;
    if (wasLive) {
      void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_STOP' });
    }
    wakeWord.pause();
    if (wakeCaptureTimer) {
      clearTimeout(wakeCaptureTimer);
      wakeCaptureTimer = null;
    }

    const startPtt = () => {
      if (!micHolding) return;
      configureSidePanelVoice();
      sidePanelVoice.start({ pushToTalk: true });
    };
    if (wasLive) {
      setTimeout(startPtt, 120);
    } else {
      startPtt();
    }
  }, MIC_HOLD_THRESHOLD_MS);
});

micBtn.addEventListener('pointerup', (ev) => {
  if (!micPointerDown) return;
  micPointerDown = false;
  try {
    if (micBtn.hasPointerCapture(ev.pointerId)) {
      micBtn.releasePointerCapture(ev.pointerId);
    }
  } catch {
    // ignore
  }
  if (micHoldTimer) {
    clearTimeout(micHoldTimer);
    micHoldTimer = null;
  }
  if (micHolding) {
    micHolding = false;
    suppressNextMicClick = true;
    setTimeout(() => {
      suppressNextMicClick = false;
    }, 150);
    micBtn.classList.remove('holding');
    sidePanelVoice.releasePushToTalk();
  }
});

micBtn.addEventListener('pointercancel', (ev) => {
  if (!micPointerDown) return;
  micPointerDown = false;
  try {
    if (micBtn.hasPointerCapture(ev.pointerId)) {
      micBtn.releasePointerCapture(ev.pointerId);
    }
  } catch {
    // ignore
  }
  if (micHoldTimer) {
    clearTimeout(micHoldTimer);
    micHoldTimer = null;
  }
  if (micHolding) {
    micHolding = false;
    suppressNextMicClick = true;
    setTimeout(() => {
      suppressNextMicClick = false;
    }, 150);
    micBtn.classList.remove('holding');
    sidePanelVoice.cancel();
    wakeWord.resume();
  }
});

micBtn.addEventListener('click', () => {
  if (suppressNextMicClick) {
    suppressNextMicClick = false;
    return;
  }
  handleMicTap();
});

stopBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_STOP', reason: 'Stopped from side panel.' });
});

function submitPrompt(text: string): void {
  const clean = text.trim();
  if (!clean) return;
  void chrome.runtime.sendMessage({ type: 'VECTRA_RUN_PROMPT', text: clean, source: 'text' });
}

promptForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  submitPrompt(promptInput.value);
  promptInput.value = '';
  promptInput.style.height = '36px';
});

promptInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault();
    submitPrompt(promptInput.value);
    promptInput.value = '';
    promptInput.style.height = '36px';
  }
});
promptInput.addEventListener('input', () => {
  promptInput.style.height = '36px';
  promptInput.style.height = `${Math.min(110, promptInput.scrollHeight)}px`;
});

document.querySelectorAll<HTMLButtonElement>('#quickChips .chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const mode = chip.dataset.mode === 'guide' ? 'guide' : 'drive';
    const prompt = chip.dataset.prompt ?? '';
    void chrome.runtime
      .sendMessage({ type: 'VECTRA_SET_MODE', mode })
      .then(() => chrome.runtime.sendMessage({ type: 'VECTRA_RUN_PROMPT', text: prompt, mode, source: 'text' }));
  });
});

let panelClosing = false;
let panelPort: chrome.runtime.Port | null = null;

function connectSidePanelPort(): void {
  if (panelClosing) return;
  try {
    const port = chrome.runtime.connect({ name: 'vectra-sidepanel' });
    panelPort = port;
    port.onDisconnect.addListener(() => {
      if (panelPort === port) panelPort = null;
      // Reconnect if Chrome merely recycled the service worker while the panel stayed open
      if (!panelClosing) {
        setTimeout(connectSidePanelPort, 100);
      }
    });
  } catch {
    // ignore if extension context invalidated
  }
}

window.addEventListener('pagehide', () => {
  panelClosing = true;
  if (wakeCaptureTimer) {
    clearTimeout(wakeCaptureTimer);
    wakeCaptureTimer = null;
  }
  if (micHoldTimer) {
    clearTimeout(micHoldTimer);
    micHoldTimer = null;
  }
  wakeWord.pause();
  sidePanelVoice.cancel();
  try {
    panelPort?.disconnect();
  } catch {
    // ignore
  }
  panelPort = null;
});

connectSidePanelPort();
void hydrate();
