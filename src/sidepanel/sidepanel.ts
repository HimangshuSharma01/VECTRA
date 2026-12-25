import { ContentVoiceEngine } from '../content/voice';
import { WakeWordEngine } from '../content/wakeword';
import { PROVIDER_ORDER, PROVIDER_PRESETS } from '../shared/providers';
import { matchVoiceConfirmDecision } from '../shared/safety';
import { getProactiveSuggestion } from '../shared/suggestions';
import {
  createEmptyMetrics,
  getAverageLatencyMs,
  getVerificationRatePct,
} from '../shared/telemetry';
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
const handoffSlot = document.getElementById('handoffSlot') as HTMLDivElement;
const suggestCard = document.getElementById('suggestCard') as HTMLDivElement;
const scorecard = document.getElementById('scorecard') as HTMLDivElement;
const planCard = document.getElementById('planCard') as HTMLDivElement;
const planBadge = document.getElementById('planBadge') as HTMLSpanElement;
const planList = document.getElementById('planList') as HTMLOListElement;
const mediaCard = document.getElementById('mediaCard') as HTMLDivElement;
const mediaLabel = document.getElementById('mediaLabel') as HTMLSpanElement;
const mediaImg = document.getElementById('mediaImg') as HTMLImageElement;
const copyMediaBtn = document.getElementById('copyMediaBtn') as HTMLButtonElement;
const pasteMediaBtn = document.getElementById('pasteMediaBtn') as HTMLButtonElement;
const downloadMediaBtn = document.getElementById('downloadMediaBtn') as HTMLButtonElement;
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
const privacyPill = document.getElementById('privacyPill') as HTMLButtonElement;

let scorecardOpen = false;

let currentState: SessionState | null = null;
let currentSettings: VectraSettings | null = null;
let lastTranscriptSignature = '';
let lastSuggestionSig = '';
const dismissedSuggestionKeys = new Set<string>();
let wakeListeningActive = false;
let liveVoicePending = false;
let lastVoiceActive = false;
let wakeCaptureTimer: ReturnType<typeof setTimeout> | null = null;
let micHoldTimer: ReturnType<typeof setTimeout> | null = null;
let micPointerDown = false;
let micHolding = false;
let suppressNextMicClick = false;
const MIC_HOLD_THRESHOLD_MS = 320;
let activeConfirmVoiceId: string | null = null;
let confirmVoiceTimer: ReturnType<typeof setTimeout> | null = null;
let confirmRecognition: {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
} | null = null;

function stopConfirmVoiceListener(): void {
  if (confirmVoiceTimer) {
    clearTimeout(confirmVoiceTimer);
    confirmVoiceTimer = null;
  }
  if (confirmRecognition) {
    const rec = confirmRecognition;
    confirmRecognition = null;
    try {
      rec.stop();
    } catch {
      // ignore
    }
  }
  activeConfirmVoiceId = null;
}

async function startConfirmVoiceListener(confirmId: string): Promise<void> {
  if (activeConfirmVoiceId === confirmId) return;
  stopConfirmVoiceListener();
  activeConfirmVoiceId = confirmId;
  // If live voice or wake word is already listening, reuse it without double-opening the mic
  if (currentState?.isVoiceActive || liveVoicePending || sidePanelVoice.isActive() || wakeListeningActive) {
    return;
  }
  try {
    const perm = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    if (perm && perm.state !== 'granted') return;
  } catch {
    return;
  }
  if (currentState?.pendingConfirm?.id !== confirmId) return;

  const win = window as unknown as {
    SpeechRecognition?: new () => NonNullable<typeof confirmRecognition>;
    webkitSpeechRecognition?: new () => NonNullable<typeof confirmRecognition>;
  };
  const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  if (!Ctor) return;

  const rec = new Ctor();
  rec.lang = currentSettings?.voice.speechLang || 'en-US';
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = (ev) => {
    const pending = currentState?.pendingConfirm;
    if (!pending || pending.id !== confirmId) {
      stopConfirmVoiceListener();
      return;
    }
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const txt = (ev.results[i]?.[0]?.transcript ?? '').trim();
      if (!txt) continue;
      const decision = matchVoiceConfirmDecision(txt);
      if (decision) {
        stopConfirmVoiceListener();
        void chrome.runtime.sendMessage({
          type: 'VECTRA_CONFIRM_RESPONSE',
          confirmId: pending.id,
          decision,
        });
        return;
      }
    }
  };
  rec.onerror = () => stopConfirmVoiceListener();
  rec.onend = () => {
    if (confirmRecognition === rec) confirmRecognition = null;
  };
  confirmRecognition = rec;
  try {
    rec.start();
    confirmVoiceTimer = setTimeout(() => stopConfirmVoiceListener(), 20000);
  } catch {
    stopConfirmVoiceListener();
  }
}

const wakeWord = new WakeWordEngine({
  onTranscript: (text) => {
    const pending = currentState?.pendingConfirm;
    if (!pending) return;
    const decision = matchVoiceConfirmDecision(text);
    if (!decision) return;
    void chrome.runtime.sendMessage({
      type: 'VECTRA_CONFIRM_RESPONSE',
      confirmId: pending.id,
      decision,
    });
  },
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

  // Generated image / SVG diagram preview card with Copy, Paste, Download
  const media = state.lastGeneratedMedia;
  if (media?.dataUrl) {
    mediaLabel.textContent =
      media.kind === 'diagram' ? `Diagram · ${media.prompt.slice(0, 28)}` : 'Nano Banana Image';
    if (mediaImg.src !== media.dataUrl) {
      mediaImg.src = media.dataUrl;
    }
    mediaCard.classList.remove('hidden');
  } else {
    mediaCard.classList.add('hidden');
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
    const privacyLabel = currentSettings.safety.domOnlyMode
      ? 'DOM-only'
      : currentSettings.safety.maskPasswords
        ? 'Masked'
        : 'Unmasked';
    privacyPill.textContent =
      state.lastStepMs && state.lastStepMs > 0
        ? `${state.lastStepMs}ms · ${privacyLabel}`
        : privacyLabel;
  }

  // Confirmation card
  const req = state.pendingConfirm;
  if (!req) {
    stopConfirmVoiceListener();
    confirmSlot.classList.add('hidden');
    confirmSlot.innerHTML = '';
  } else {
    void startConfirmVoiceListener(req.id);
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
    const voiceHint = document.createElement('div');
    voiceHint.style.cssText = 'font-size:10.5px;color:#a3a3a3;margin:5px 0 8px;';
    voiceHint.textContent = 'Say "Allow", "Deny", or "Stop"';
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
    confirmSlot.append(title, reason, target, voiceHint, btns);
  }

  // Needs-You human handoff card (CAPTCHA / 2FA — pauses cleanly, never bypasses)
  const handoff = state.pendingHandoff;
  if (!handoff) {
    handoffSlot.classList.add('hidden');
    handoffSlot.innerHTML = '';
  } else {
    handoffSlot.classList.remove('hidden');
    handoffSlot.innerHTML = '';
    const title = document.createElement('div');
    title.className = 'confirm-title';
    title.textContent = handoff.kind === 'captcha' ? 'Human Verification Required' : 'Two-Factor Step Required';
    const reason = document.createElement('div');
    reason.className = 'confirm-reason';
    reason.textContent = handoff.reason;
    const btns = document.createElement('div');
    btns.className = 'confirm-btns';

    const cancelB = document.createElement('button');
    cancelB.className = 'c-btn';
    cancelB.textContent = 'Cancel';
    cancelB.onclick = () => void chrome.runtime.sendMessage({ type: 'VECTRA_DISMISS_HANDOFF' });

    const contB = document.createElement('button');
    contB.className = 'c-btn allow';
    contB.textContent = 'Done — Continue';
    contB.onclick = () => void chrome.runtime.sendMessage({ type: 'VECTRA_RESUME_HANDOFF' });

    btns.append(cancelB, contB);
    handoffSlot.append(title, reason, btns);
  }

  // Context-aware proactive suggestion card (Google Colab, Excalidraw, Docs, Gmail, IDEs, YouTube, etc.)
  const suggestion =
    !req && !handoff && state.status === 'idle' ? getProactiveSuggestion(state.activeUrl) : null;
  if (!suggestion || dismissedSuggestionKeys.has(suggestion.key)) {
    suggestCard.classList.add('hidden');
    suggestCard.innerHTML = '';
    lastSuggestionSig = '';
  } else {
    const sugSig = suggestion.key;
    suggestCard.classList.remove('hidden');
    if (sugSig !== lastSuggestionSig) {
      lastSuggestionSig = sugSig;
      suggestCard.innerHTML = '';
      const head = document.createElement('div');
      head.className = 'suggest-head';
      const badge = document.createElement('span');
      badge.className = 'suggest-badge';
      badge.textContent = suggestion.badge;
      head.appendChild(badge);

      const q = document.createElement('div');
      q.className = 'suggest-question';
      q.textContent = suggestion.question;

      const actions = document.createElement('div');
      actions.className = 'suggest-actions';
      for (const opt of suggestion.options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `suggest-btn${opt.primary ? ' primary' : ''}`;
        btn.textContent = opt.label;
        btn.addEventListener('click', () => {
          dismissedSuggestionKeys.add(suggestion.key);
          suggestCard.classList.add('hidden');
          suggestCard.innerHTML = '';
          lastSuggestionSig = '';
          if (opt.action === 'preset' && opt.presetAction) {
            if (opt.presetAction === 'solve_maze') {
              void chrome.runtime.sendMessage({ type: 'VECTRA_SOLVE_MAZE_NOW' });
            } else {
              void chrome.runtime.sendMessage({
                type: 'VECTRA_RUN_PRESET_DIAGRAM',
                kind: opt.presetAction,
              });
            }
          } else if (opt.action === 'prompt' && opt.prompt) {
            void chrome.runtime.sendMessage({
              type: 'VECTRA_RUN_PROMPT',
              text: opt.prompt,
              mode: opt.mode,
              source: 'text',
            });
          } else if (opt.action === 'focus_input') {
            promptInput.focus();
          }
        });
        actions.appendChild(btn);
      }

      suggestCard.append(head, q, actions);
    }
  }

  // Real-time verification scorecard drawer (toggle via footer pill)
  renderScorecard(state);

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
function renderScorecard(state: SessionState): void {
  if (!scorecardOpen) {
    scorecard.classList.add('hidden');
    return;
  }
  const m = state.metrics ?? createEmptyMetrics();
  const avgMs = getAverageLatencyMs(m);
  const rate = getVerificationRatePct(m);

  scorecard.classList.remove('hidden');
  scorecard.innerHTML = '';

  const head = document.createElement('div');
  head.className = 'score-head';
  const title = document.createElement('span');
  title.className = 'score-title';
  title.textContent = 'Verification Scorecard';
  const closeB = document.createElement('button');
  closeB.type = 'button';
  closeB.className = 'text-btn';
  closeB.textContent = 'Close';
  closeB.onclick = () => {
    scorecardOpen = false;
    scorecard.classList.add('hidden');
  };
  head.append(title, closeB);

  const grid = document.createElement('div');
  grid.className = 'score-grid';
  const cells: Array<[string, string]> = [
    [m.totalActions ? `${m.verifiedActions}/${m.totalActions} (${rate}%)` : '0/0', 'Verified'],
    [avgMs ? `${avgMs}ms` : '—', 'Avg step'],
    [String(m.deterministicOps), 'Exact tools'],
    [String(m.autoModeSwitches), 'Mode flips'],
    [String(m.maskedFieldsCount), 'Masked'],
    [String(m.safetyGatesTriggered + m.humanHandoffsTriggered), 'Safety gates'],
  ];
  for (const [val, lbl] of cells) {
    const cell = document.createElement('div');
    cell.className = 'score-cell';
    const v = document.createElement('div');
    v.className = 'score-val';
    v.textContent = val;
    const l = document.createElement('div');
    l.className = 'score-lbl';
    l.textContent = lbl;
    cell.append(v, l);
    grid.appendChild(cell);
  }

  scorecard.append(head, grid);

  if (/flash-lite/i.test(state.activeModel)) {
    const tip = document.createElement('div');
    tip.className = 'score-tip';
    tip.textContent = 'Tip: switch Model ID to gemini-4-hydrogen in Settings for higher multi-step accuracy.';
    scorecard.appendChild(tip);
  }

  const actions = document.createElement('div');
  actions.className = 'score-actions';
  const hint = document.createElement('span');
  hint.style.cssText = 'font-size:10px;color:#737373;';
  hint.textContent = 'Live session telemetry';
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'suggest-btn primary';
  exportBtn.textContent = 'Export Trace (JSON)';
  exportBtn.onclick = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      provider: state.activeProvider,
      model: state.activeModel,
      activeUrl: state.activeUrl,
      metrics: m,
      avgLatencyMs: avgMs,
      verificationRatePct: rate,
      planSteps: state.planSteps,
      transcript: state.transcript,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vectra-trace-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  actions.append(hint, exportBtn);
  scorecard.appendChild(actions);
}

privacyPill.addEventListener('click', () => {
  scorecardOpen = !scorecardOpen;
  if (currentState) renderScorecard(currentState);
});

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

async function mediaToPngBlob(dataUrl: string): Promise<Blob> {
  if (dataUrl.startsWith('data:image/png')) {
    const resp = await fetch(dataUrl);
    return await resp.blob();
  }
  return await new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = Math.max(1, img.naturalWidth || 1200);
      c.height = Math.max(1, img.naturalHeight || 720);
      const ctx = c.getContext('2d');
      if (!ctx) return reject(new Error('No canvas context'));
      if (dataUrl.startsWith('data:image/svg+xml')) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
      }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Empty PNG blob'))), 'image/png');
    };
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = dataUrl;
  });
}

copyMediaBtn.addEventListener('click', async () => {
  const media = currentState?.lastGeneratedMedia;
  if (!media?.dataUrl) return;
  try {
    const blob = await mediaToPngBlob(media.dataUrl);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    copyMediaBtn.textContent = 'Copied';
    setTimeout(() => (copyMediaBtn.textContent = 'Copy'), 1500);
  } catch {
    copyMediaBtn.textContent = 'Failed';
    setTimeout(() => (copyMediaBtn.textContent = 'Copy'), 1500);
  }
});

pasteMediaBtn.addEventListener('click', async () => {
  const res = (await chrome.runtime.sendMessage({ type: 'VECTRA_PASTE_LAST_IMAGE' })) as
    | { ok?: boolean; message?: string }
    | undefined;
  pasteMediaBtn.textContent = res?.ok ? 'Pasted' : 'Error';
  setTimeout(() => (pasteMediaBtn.textContent = 'Paste'), 1500);
});

downloadMediaBtn.addEventListener('click', async () => {
  const media = currentState?.lastGeneratedMedia;
  if (!media?.dataUrl) return;
  try {
    const blob = await mediaToPngBlob(media.dataUrl);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = media.kind === 'diagram' ? 'vectra-diagram.png' : 'vectra-nano-banana.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // ignore
  }
});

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
  stopConfirmVoiceListener();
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
  stopConfirmVoiceListener();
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
