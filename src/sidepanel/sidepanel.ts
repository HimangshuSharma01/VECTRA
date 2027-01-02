import { ContentVoiceEngine } from '../content/voice';
import { WakeWordEngine } from '../content/wakeword';
import {
  BUILTIN_ACTION_LABELS,
  GESTURE_LABELS,
  type GestureBuiltinAction,
  type GestureKind,
} from '../shared/gesture-control';
import { PROVIDER_ORDER, PROVIDER_PRESETS } from '../shared/providers';
import { isVoiceStopCommand, matchVoiceConfirmDecision } from '../shared/safety';
import { renderMarkdownInto } from '../shared/markdown';
import { exportSkillTemplate } from '../shared/skills';
import { getProactiveSuggestion } from '../shared/suggestions';
import {
  createEmptyMetrics,
  getAverageLatencyMs,
  getVerificationRatePct,
} from '../shared/telemetry';
import { updateSettings } from '../shared/storage';
import type {
  ExtMessage,
  MediaAttachment,
  ProviderId,
  SessionState,
  VectraSettings,
} from '../shared/types';

const headerOrb = document.getElementById('headerOrb') as HTMLDivElement;
const statusText = document.getElementById('statusText') as HTMLDivElement;
const headerModeBtn = document.getElementById('headerModeBtn') as HTMLButtonElement;
const quietToggleBtn = document.getElementById('quietToggleBtn') as HTMLButtonElement;
const tabShieldBtn = document.getElementById('tabShieldBtn') as HTMLButtonElement;
const ttsToggleBtn = document.getElementById('ttsToggleBtn') as HTMLButtonElement;
const ttsIconOn = document.getElementById('ttsIconOn') as HTMLElement;
const ttsIconOff = document.getElementById('ttsIconOff') as HTMLElement;
const toggleOverlayBtn = document.getElementById('toggleOverlayBtn') as HTMLButtonElement;
const previewBtn = document.getElementById('previewBtn') as HTMLButtonElement;
const clearBtn = document.getElementById('clearBtn') as HTMLButtonElement;
const settingsBtn = document.getElementById('settingsBtn') as HTMLButtonElement;
const actionLiveBtn = document.getElementById('actionLiveBtn') as HTMLButtonElement;
const workflowsBtn = document.getElementById('workflowsBtn') as HTMLButtonElement;
const workflowsCount = document.getElementById('workflowsCount') as HTMLSpanElement;
const actionLiveCard = document.getElementById('actionLiveCard') as HTMLElement;
const actionLiveBadge = document.getElementById('actionLiveBadge') as HTMLSpanElement;
const actionEndBtn = document.getElementById('actionEndBtn') as HTMLButtonElement;
const actionVideo = document.getElementById('actionVideo') as HTMLVideoElement;
const actionVideoFallback = document.getElementById('actionVideoFallback') as HTMLDivElement;
const actionCamToggleBtn = document.getElementById('actionCamToggleBtn') as HTMLButtonElement;
const actionSnapBtn = document.getElementById('actionSnapBtn') as HTMLButtonElement;
const actionControlBtn = document.getElementById('actionControlBtn') as HTMLButtonElement;
const spControlBox = document.getElementById('spControlBox') as HTMLDivElement;
const translateLangSelect = document.getElementById('translateLangSelect') as HTMLSelectElement;
let lastSpControlSig = '';
const liveCaptionBox = document.getElementById('liveCaptionBox') as HTMLDivElement;
const liveCaptionLabel = document.getElementById('liveCaptionLabel') as HTMLSpanElement;
const liveCaptionStatus = document.getElementById('liveCaptionStatus') as HTMLSpanElement;
const liveCaptionSource = document.getElementById('liveCaptionSource') as HTMLDivElement;
const liveCaptionText = document.getElementById('liveCaptionText') as HTMLDivElement;
const captureCard = document.getElementById('captureCard') as HTMLElement;
const captureTitle = document.getElementById('captureTitle') as HTMLSpanElement;
const captureCloseBtn = document.getElementById('captureCloseBtn') as HTMLButtonElement;
const captureVideo = document.getElementById('captureVideo') as HTMLVideoElement;
const captureShutterBtn = document.getElementById('captureShutterBtn') as HTMLButtonElement;
const captureTimer = document.getElementById('captureTimer') as HTMLSpanElement;
const attachPlusBtn = document.getElementById('attachPlusBtn') as HTMLButtonElement;
const attachMenu = document.getElementById('attachMenu') as HTMLDivElement;
const attachStrip = document.getElementById('attachStrip') as HTMLDivElement;
const attachFileInput = document.getElementById('attachFileInput') as HTMLInputElement;
const skillFileInput = document.getElementById('skillFileInput') as HTMLInputElement;
const shareTabSlot = document.getElementById('shareTabSlot') as HTMLDivElement;
const menuUploadBtn = document.getElementById('menuUploadBtn') as HTMLButtonElement;
const menuSkillBtn = document.getElementById('menuSkillBtn') as HTMLButtonElement;
const menuPhotoBtn = document.getElementById('menuPhotoBtn') as HTMLButtonElement;
const menuVideoBtn = document.getElementById('menuVideoBtn') as HTMLButtonElement;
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
const downloadsCard = document.getElementById('downloadsCard') as HTMLDivElement;
const downloadsLabel = document.getElementById('downloadsLabel') as HTMLSpanElement;
const downloadsList = document.getElementById('downloadsList') as HTMLDivElement;
const clearDownloadsBtn = document.getElementById('clearDownloadsBtn') as HTMLButtonElement;
const timeline = document.getElementById('timeline') as HTMLElement;
const emptyState = document.getElementById('emptyState') as HTMLDivElement;
const activityCard = document.getElementById('activityCard') as HTMLDivElement;
const activityPhase = document.getElementById('activityPhase') as HTMLSpanElement;
const activityModel = document.getElementById('activityModel') as HTMLSpanElement;
const activityElapsed = document.getElementById('activityElapsed') as HTMLSpanElement;
const activityDetail = document.getElementById('activityDetail') as HTMLDivElement;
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
let renamingMacroId: string | null = null;
let pendingAttachments: MediaAttachment[] = [];
let lastClearedAttachmentsAt = 0;
let activityStartedAt = 0;
let lastActivityStatus = '';
let activityTimer: ReturnType<typeof setInterval> | null = null;

function syncAttachmentsToBg(): void {
  void chrome.runtime
    .sendMessage({ type: 'VECTRA_SYNC_ATTACHMENTS', attachments: pendingAttachments })
    .catch(() => {});
}

function updateActivityUI(state: SessionState): void {
  const show =
    state.status === 'thinking' ||
    state.status === 'acting' ||
    state.status === 'guiding' ||
    state.status === 'awaiting_confirm' ||
    Boolean(state.liveReconnecting);
  if (!show) {
    activityCard.classList.add('hidden');
    if (activityTimer) {
      clearInterval(activityTimer);
      activityTimer = null;
    }
    lastActivityStatus = '';
    activityStartedAt = 0;
    return;
  }
  const phaseKey = state.liveReconnecting ? 'reconnecting' : state.status;
  if (phaseKey !== lastActivityStatus || activityStartedAt === 0) {
    lastActivityStatus = phaseKey;
    activityStartedAt = Date.now();
  }
  const shortModel = /hydrogen/i.test(state.activeModel)
    ? 'hydrogen'
    : /flash-lite/i.test(state.activeModel)
      ? 'flash-lite'
      : /flash/i.test(state.activeModel)
        ? 'flash'
        : state.activeModel.split('/').pop()?.slice(0, 12) || 'auto';
  const phaseLabel = state.liveReconnecting
    ? 'RECONNECTING'
    : state.status === 'thinking'
      ? 'PROCESSING'
      : state.status === 'acting'
        ? 'ACTING'
        : state.status === 'guiding'
          ? 'GUIDING'
          : 'CONFIRM NEEDED';
  activityCard.classList.remove('hidden');
  activityPhase.textContent = phaseLabel;
  activityModel.textContent = state.step > 0 && state.status !== 'awaiting_confirm'
    ? `Step ${state.step} · ${shortModel}`
    : shortModel;
  activityDetail.textContent =
    state.caption?.trim() ||
    (state.status === 'awaiting_confirm'
      ? 'Say "Allow" to continue or "Don\'t allow" to stop.'
      : 'Analyzing page & planning next step...');
  const tick = () => {
    if (!activityStartedAt) return;
    activityElapsed.textContent = `${((Date.now() - activityStartedAt) / 1000).toFixed(1)}s`;
  };
  tick();
  if (!activityTimer) {
    activityTimer = setInterval(tick, 200);
  }
}

// Action Live Camera state
let actionLiveOpen = false;
let actionCamStream: MediaStream | null = null;
let actionCamTimer: ReturnType<typeof setInterval> | null = null;
let actionCamEnabled = true;
let lastHandledActionLiveReqAt = 0;

// Photo / 12s Short Video capture modal state
let captureMode: 'photo' | 'video' | null = null;
let captureStream: MediaStream | null = null;
let videoRecorder: MediaRecorder | null = null;
let videoChunks: Blob[] = [];
let videoTickTimer: ReturnType<typeof setInterval> | null = null;
let videoElapsedSec = 0;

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
const MIC_HOLD_THRESHOLD_MS = 520;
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
    // "Hey Vectra" always switches into continuous Live mode (stays ON until the user clicks Mic off;
    // saying "turn on quiet mode" keeps the mic ON silently until "Hey Vectra" is said again).
    wakeWord.pause();
    if (wakeCaptureTimer) {
      clearTimeout(wakeCaptureTimer);
      wakeCaptureTimer = null;
    }
    if (currentState?.quietMode) {
      void chrome.runtime.sendMessage({ type: 'VECTRA_SET_QUIET_MODE', quiet: false });
    }
    if (!currentState?.isVoiceActive && !liveVoicePending) {
      liveVoicePending = true;
      micBtn.classList.add('active');
      micBtn.setAttribute('aria-pressed', 'true');
      void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_START', preferLive: true });
    }
    if (cmd) {
      if (isVoiceStopCommand(cmd)) {
        void chrome.runtime.sendMessage({ type: 'VECTRA_STOP', reason: 'Stopped — marked done by you.' });
      } else {
        void chrome.runtime.sendMessage({ type: 'VECTRA_RUN_PROMPT', text: cmd, source: 'voice' });
      }
    }
  },
  onStatus: (listening, error) => {
    wakeListeningActive = listening;
    if (error === 'not-allowed') {
      void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_MIC_PERMISSION' });
      void chrome.runtime.sendMessage({
        type: 'VECTRA_VOICE_STATE',
        isVoiceActive: false,
        isSpeaking: false,
        error: 'Click "Allow Microphone" once in the opened tab.',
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
      statusText.textContent = currentState.quietMode
        ? 'Quiet · say "Hey Vectra"'
        : 'Ready · Auto';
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
  statusText.textContent = state.quietMode
    ? 'Quiet · say "Hey Vectra"'
    : state.actionCameraActive
      ? 'Action Live · Camera'
      : state.status === 'idle'
        ? 'Ready · Auto'
        : (statusLabels[state.status] ?? state.status);
  ttsToggleBtn.classList.toggle('active', state.ttsEnabled);
  ttsToggleBtn.title = state.ttsEnabled
    ? 'Voice replies ON — click to mute (chat only)'
    : 'Muted (chat only) — click to turn on voice replies';
  ttsIconOn.classList.toggle('hidden', !state.ttsEnabled);
  ttsIconOff.classList.toggle('hidden', state.ttsEnabled);
  toggleOverlayBtn.classList.toggle('active', state.overlayVisible);
  actionLiveBtn.classList.toggle('active', actionLiveOpen || Boolean(state.actionCameraActive));
  headerModeBtn.textContent = state.mode === 'guide' ? 'G' : 'D';
  headerModeBtn.classList.toggle('guide', state.mode === 'guide');
  headerModeBtn.title =
    state.mode === 'guide'
      ? 'Guide mode (click to switch to Drive)'
      : 'Drive mode (click to switch to Guide)';
  quietToggleBtn.classList.toggle('active', Boolean(state.quietMode));
  quietToggleBtn.title = state.quietMode
    ? 'Quiet mode ON — click or say "Hey Vectra" to resume'
    : 'Quiet mode — stay silent until you say "Hey Vectra"';
  tabShieldBtn.classList.toggle('active', Boolean(state.activeTabProtected));
  tabShieldBtn.title = state.activeTabProtected
    ? 'Tab protected — click to allow VECTRA on this tab again'
    : 'Protect / restrict this tab so VECTRA never touches or reads it';
  if (state.translateLang && translateLangSelect.value !== state.translateLang) {
    translateLangSelect.value = state.translateLang;
  }
  renderLiveCaption(state);
  if (
    state.pendingActionLiveOpen &&
    state.pendingActionLiveOpen.requestedAt > lastHandledActionLiveReqAt &&
    Date.now() - state.pendingActionLiveOpen.requestedAt < 15000
  ) {
    lastHandledActionLiveReqAt = state.pendingActionLiveOpen.requestedAt;
    void startActionLive(state.pendingActionLiveOpen.translateLang);
  }
  const wfLen = state.macros?.length ?? 0;
  workflowsCount.textContent = String(wfLen);
  workflowsCount.classList.toggle('hidden', wfLen === 0);
  workflowsBtn.classList.toggle('active', scorecardOpen);
  providerSelect.value = state.activeProvider;
  modelMeta.textContent = `${PROVIDER_PRESETS[state.activeProvider].name} · ${state.activeModel}`;
  const micVisualOn = Boolean(state.isVoiceActive || state.liveReconnecting || liveVoicePending);
  micBtn.classList.toggle('active', micVisualOn);
  micBtn.title = micHolding
    ? 'Recording single command — release to send'
    : state.isVoiceActive
      ? 'Live voice ON — tap to stop, or hold for single command'
      : state.liveReconnecting || liveVoicePending
        ? 'Reconnecting live voice — tap to turn off'
        : 'Tap: Live voice · Hold: Single command (Alt+Shift+Space)';
  micBtn.setAttribute('aria-pressed', String(micVisualOn || micHolding));
  if ((state.isVoiceActive || state.liveReconnecting) && !lastVoiceActive) {
    liveVoicePending = false;
    wakeWord.pause();
  } else if (!state.isVoiceActive && !state.liveReconnecting && lastVoiceActive) {
    liveVoicePending = false;
    wakeWord.resume();
  } else if (state.status === 'error' || state.status === 'stopped') {
    liveVoicePending = false;
  }
  lastVoiceActive = Boolean(state.isVoiceActive || state.liveReconnecting);
  clearAnnBtn.classList.toggle('hidden', state.annotationsCount <= 0);

  const busy =
    state.status === 'thinking' ||
    state.status === 'acting' ||
    state.status === 'guiding' ||
    state.status === 'awaiting_confirm';
  stopBtn.classList.toggle('hidden', !busy);
  sendBtn.classList.toggle('hidden', busy);
  updateActivityUI(state);
  if (state.attachmentsClearedAt && state.attachmentsClearedAt > lastClearedAttachmentsAt) {
    lastClearedAttachmentsAt = state.attachmentsClearedAt;
    if (pendingAttachments.length > 0) {
      pendingAttachments = [];
      renderAttachments();
    }
  }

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
      txt.textContent = `${i + 1}. ${step.text.replace(/\{\{VECTRA_(OTP|PHONE|EMAIL)_\d+\}\}/g, '[ENCRYPTED $1]')}`;
      li.append(dot, txt);
      planList.appendChild(li);
    }
    planCard.classList.remove('hidden');
    planCard.dataset.done = String(doneCount);
  } else {
    planCard.classList.add('hidden');
  }

  // Generated image / SVG diagram / local toolkit result preview card with Copy, Paste, Download
  const media = state.lastGeneratedMedia;
  if (media?.dataUrl) {
    const isPdf = media.kind === 'pdf' || media.mimeType === 'application/pdf';
    if (isPdf) {
      mediaLabel.textContent = `PDF · ${media.filename || media.prompt.slice(0, 28)}`;
      mediaImg.classList.add('hidden');
      copyMediaBtn.classList.add('hidden');
      pasteMediaBtn.classList.add('hidden');
    } else {
      mediaLabel.textContent =
        media.kind === 'diagram'
          ? `Diagram · ${media.prompt.slice(0, 28)}`
          : media.kind === 'toolkit'
            ? media.filename || media.prompt.slice(0, 28)
            : 'Nano Banana Image';
      mediaImg.classList.remove('hidden');
      copyMediaBtn.classList.remove('hidden');
      pasteMediaBtn.classList.remove('hidden');
      if (mediaImg.src !== media.dataUrl) {
        mediaImg.src = media.dataUrl;
      }
    }
    mediaCard.classList.remove('hidden');
  } else {
    mediaCard.classList.add('hidden');
  }

  // Per-chat Downloads area (PNG->PDF, compressed PDFs, passport photos, resized images)
  const dlItems = state.downloads ?? [];
  if (dlItems.length > 0) {
    downloadsLabel.textContent = `Downloads (${dlItems.length})`;
    downloadsList.innerHTML = '';
    for (const item of dlItems) {
      const row = document.createElement('div');
      row.className = 'dl-row';
      const meta = document.createElement('div');
      meta.className = 'dl-meta';
      const nm = document.createElement('span');
      nm.className = 'dl-name';
      nm.textContent = item.filename;
      nm.title = item.filename;
      const sub = document.createElement('span');
      sub.className = 'dl-sub';
      const tag = item.kind === 'pdf' ? 'PDF' : item.mimeType.replace('image/', '').toUpperCase();
      const extra = item.pageCount ? ` · ${item.pageCount}p` : item.width && item.height ? ` · ${item.width}x${item.height}` : '';
      sub.textContent = `${tag} · ${item.sizeLabel}${extra}`;
      meta.append(nm, sub);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'text-btn';
      btn.textContent = 'Download';
      btn.onclick = () => {
        void chrome.runtime
          .sendMessage({ type: 'VECTRA_GET_DOWNLOAD_FILE', id: item.id })
          .then((res) => {
            const r = res as { ok?: boolean; dataUrl?: string; filename?: string } | undefined;
            if (!r?.ok || !r.dataUrl) return;
            const a = document.createElement('a');
            a.href = r.dataUrl;
            a.download = r.filename || item.filename;
            a.click();
          });
      };
      row.append(meta, btn);
      downloadsList.appendChild(row);
    }
    downloadsCard.classList.remove('hidden');
  } else {
    downloadsCard.classList.add('hidden');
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
    const savedTok = state.metrics?.macroTokensSaved ?? 0;
    const privacyLabel = currentSettings.safety.domOnlyMode
      ? 'DOM-only'
      : currentSettings.safety.maskPasswords
        ? 'Protected'
        : 'Unmasked';
    privacyPill.textContent =
      savedTok > 0
        ? `~${savedTok.toLocaleString()} tok saved`
        : state.lastStepMs && state.lastStepMs > 0
          ? `${state.lastStepMs}ms · ${privacyLabel}`
          : 'Tokens & Audit';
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
    voiceHint.textContent = 'Say "Allow" to proceed · "Don\'t allow" to stop';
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

  // Sync Gemini-style "Sharing '<Tab Title>'" context pill above composer
  shareTabSlot.innerHTML = '';
  const shared = state.shareTabContext !== false;
  if (state.activeTabProtected) {
    const pill = document.createElement('div');
    pill.className = 'share-tab-pill shielded';
    const label = document.createElement('span');
    label.textContent = 'Tab protected — VECTRA will not read or touch it';
    const unlockBtn = document.createElement('button');
    unlockBtn.type = 'button';
    unlockBtn.textContent = 'Unlock';
    unlockBtn.title = 'Allow VECTRA on this tab again';
    unlockBtn.onclick = () => void chrome.runtime.sendMessage({ type: 'VECTRA_TOGGLE_TAB_SHIELD' });
    pill.append(label, unlockBtn);
    shareTabSlot.appendChild(pill);
  } else if (shared) {
    const pill = document.createElement('div');
    pill.className = 'share-tab-pill';
    if (state.activeTabFaviconUrl && /^https?:\/\//i.test(state.activeTabFaviconUrl)) {
      const ico = document.createElement('img');
      ico.src = state.activeTabFaviconUrl;
      ico.alt = '';
      ico.onerror = () => ico.remove();
      pill.appendChild(ico);
    }
    const label = document.createElement('span');
    const cleanTitle = (state.activeTabTitle || '').replace(/^\(\d+\)\s*/, '').trim();
    const title = (cleanTitle || state.activeUrl || 'Active tab').trim();
    label.textContent = `Sharing '${title}'`;
    label.title = title;
    const offBtn = document.createElement('button');
    offBtn.type = 'button';
    offBtn.textContent = '×';
    offBtn.title = 'Stop sharing active tab context';
    offBtn.onclick = () => void chrome.runtime.sendMessage({ type: 'VECTRA_SET_SHARE_TAB_CONTEXT', enabled: false });
    pill.append(label, offBtn);
    shareTabSlot.appendChild(pill);
  } else {
    const onBtn = document.createElement('button');
    onBtn.type = 'button';
    onBtn.className = 'share-tab-off';
    onBtn.textContent = '+ Share active tab';
    onBtn.onclick = () => void chrome.runtime.sendMessage({ type: 'VECTRA_SET_SHARE_TAB_CONTEXT', enabled: true });
    shareTabSlot.appendChild(onBtn);
  }

  // Sync Gesture Control UI inside Side Panel Action card
  actionControlBtn.classList.toggle('active', Boolean(state.controlModeEnabled));
  actionControlBtn.textContent = state.controlModeEnabled ? 'Control ON' : 'Control';
  spControlBox.classList.toggle('hidden', !state.controlModeEnabled);
  if (state.controlModeEnabled) {
    const ctrlSig = JSON.stringify({
      b: state.gestureBindings ?? [],
      m: (state.macros ?? []).map((m) => [m.id, m.name]),
      g: state.lastGestureLabel ?? '',
    });
    if (ctrlSig !== lastSpControlSig) {
      lastSpControlSig = ctrlSig;
      spControlBox.innerHTML = '';
      const head = document.createElement('div');
      head.className = 'sp-control-head';
      const title = document.createElement('span');
      title.textContent = 'GESTURE CONTROL';
      const status = document.createElement('span');
      status.textContent = state.lastGestureLabel || 'Show hand sign...';
      head.append(title, status);
      spControlBox.appendChild(head);

      for (const b of state.gestureBindings ?? []) {
        const row = document.createElement('div');
        row.className = 'sp-control-row';
        const txt = document.createElement('span');
        txt.className = 'ctrl-lbl';
        txt.textContent = `${GESTURE_LABELS[b.gesture]} -> ${b.label}`;
        if (b.taskPrompt) txt.title = b.taskPrompt;
        row.appendChild(txt);
        if (b.targetKind === 'workflow' || b.targetKind === 'task') {
          const badge = document.createElement('span');
          badge.className = 'ctrl-badge';
          badge.textContent = b.targetKind === 'workflow' ? 'Flow' : 'Task';
          row.appendChild(badge);
        }
        const testB = document.createElement('button');
        testB.type = 'button';
        testB.className = 'text-btn';
        testB.textContent = 'Test';
        testB.onclick = () => void chrome.runtime.sendMessage({ type: 'VECTRA_TEST_GESTURE', gesture: b.gesture });
        const delB = document.createElement('button');
        delB.type = 'button';
        delB.className = 'text-btn';
        delB.textContent = '×';
        delB.onclick = () => void chrome.runtime.sendMessage({ type: 'VECTRA_REMOVE_GESTURE_BINDING', id: b.id });
        row.append(testB, delB);
        spControlBox.appendChild(row);
      }

      const addRow = document.createElement('div');
      addRow.className = 'sp-control-add';
      const gSel = document.createElement('select');
      gSel.className = 'sp-control-sel';
      for (const [k, label] of Object.entries(GESTURE_LABELS) as Array<[GestureKind, string]>) {
        const opt = document.createElement('option');
        opt.value = k;
        opt.textContent = label;
        gSel.appendChild(opt);
      }
      const tSel = document.createElement('select');
      tSel.className = 'sp-control-sel';
      const actGroup = document.createElement('optgroup');
      actGroup.label = 'Quick Actions';
      for (const [k, label] of Object.entries(BUILTIN_ACTION_LABELS) as Array<[GestureBuiltinAction, string]>) {
        const opt = document.createElement('option');
        opt.value = `action:${k}:${label}`;
        opt.textContent = label;
        actGroup.appendChild(opt);
      }
      tSel.appendChild(actGroup);
      const macrosList = state.macros ?? [];
      if (macrosList.length > 0) {
        const wfGroup = document.createElement('optgroup');
        wfGroup.label = 'Saved Workflows';
        for (const macro of macrosList) {
          const opt = document.createElement('option');
          opt.value = `workflow:${macro.id}:${macro.name}`;
          opt.textContent = macro.name;
          wfGroup.appendChild(opt);
        }
        tSel.appendChild(wfGroup);
      }
      const taskGroup = document.createElement('optgroup');
      taskGroup.label = 'AI Workflow Task';
      const customOpt = document.createElement('option');
      customOpt.value = 'task:custom';
      customOpt.textContent = 'Custom task (prompt)...';
      taskGroup.appendChild(customOpt);
      tSel.appendChild(taskGroup);

      const taskInput = document.createElement('input');
      taskInput.type = 'text';
      taskInput.className = 'sp-control-task-input hidden';
      taskInput.placeholder = 'e.g. Email manager: I have completed the work';
      tSel.addEventListener('change', () => {
        taskInput.classList.toggle('hidden', tSel.value !== 'task:custom');
        if (tSel.value === 'task:custom') taskInput.focus();
      });

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'mini-pill active';
      addBtn.textContent = 'Add';
      addBtn.onclick = () => {
        if (tSel.value === 'task:custom') {
          const promptText = taskInput.value.trim();
          if (!promptText) {
            taskInput.focus();
            return;
          }
          const label = promptText.length > 38 ? `${promptText.slice(0, 35).trim()}...` : promptText;
          void chrome.runtime.sendMessage({
            type: 'VECTRA_ADD_GESTURE_BINDING',
            gesture: gSel.value as GestureKind,
            targetKind: 'task',
            targetId: 'task',
            label,
            taskPrompt: promptText,
          });
          taskInput.value = '';
          return;
        }
        const parts = tSel.value.split(':');
        void chrome.runtime.sendMessage({
          type: 'VECTRA_ADD_GESTURE_BINDING',
          gesture: gSel.value as GestureKind,
          targetKind: parts[0] === 'workflow' ? 'workflow' : 'action',
          targetId: parts[1] ?? 'go_back',
          label: parts.slice(2).join(':') || parts[1] || 'Go back',
        });
      };
      addRow.append(gSel, tSel, addBtn);
      spControlBox.append(addRow, taskInput);
    }
  } else {
    lastSpControlSig = '';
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
    const sig = `${entries.length}:${tail?.id ?? ''}:${tail?.text.length ?? 0}`;
    if (sig !== lastTranscriptSignature) {
      timeline.querySelectorAll('.msg').forEach((n) => n.remove());
      for (const entry of entries) {
        const div = document.createElement('div');
        div.className = `msg ${entry.role}${entry.status ? ` ${entry.status}` : ''}`;
        if (entry.role === 'assistant') {
          renderMarkdownInto(div, entry.text);
        } else {
          div.textContent = entry.text;
        }
        if (entry.role === 'action' && entry.status === 'error') {
          const fixRow = document.createElement('div');
          fixRow.className = 'msg-fix-row';
          const fixBtn = document.createElement('button');
          fixBtn.type = 'button';
          fixBtn.className = 'msg-fix-btn';
          fixBtn.textContent = 'Fix / teach site rule';
          fixBtn.onclick = () => {
            const existing = fixRow.querySelector('.msg-fix-form');
            if (existing) {
              existing.remove();
              return;
            }
            const form = document.createElement('div');
            form.className = 'msg-fix-form';
            const inp = document.createElement('input');
            inp.type = 'text';
            inp.className = 'msg-fix-input';
            inp.placeholder = 'e.g. On this site, type directly without clicking toolbar button';
            const save = document.createElement('button');
            save.type = 'button';
            save.className = 'msg-fix-save';
            save.textContent = 'Save';
            save.onclick = () => {
              const note = inp.value.trim();
              if (!note) return;
              let host = '*';
              try {
                host = new URL(entry.tabUrl || state.activeUrl).hostname.replace(/^www\./i, '').toLowerCase() || '*';
              } catch {
                host = '*';
              }
              void chrome.runtime.sendMessage({ type: 'VECTRA_ADD_SITE_NOTE', host, note });
              form.remove();
              fixBtn.textContent = 'Rule saved';
              fixBtn.disabled = true;
            };
            form.append(inp, save);
            fixRow.appendChild(form);
            inp.focus();
          };
          fixRow.appendChild(fixBtn);
          div.appendChild(fixRow);
        }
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
  } else if (msg.type === 'SIDEPANEL_ACTION_CONTROL') {
    if (msg.command === 'open') {
      void startActionLive(msg.translateLang);
    } else {
      stopActionLive(false);
    }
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
  title.textContent = 'Workflows & Tokens';
  const closeB = document.createElement('button');
  closeB.type = 'button';
  closeB.className = 'text-btn';
  closeB.textContent = 'Close';
  closeB.onclick = () => {
    scorecardOpen = false;
    workflowsBtn.classList.remove('active');
    scorecard.classList.add('hidden');
  };
  head.append(title, closeB);

  const aiEstTokens = (m.totalActions ?? 0) * 1800;
  const savedTokens = m.macroTokensSaved ?? 0;
  const grid = document.createElement('div');
  grid.className = 'score-grid';
  const cells: Array<[string, string]> = [
    [aiEstTokens ? `~${aiEstTokens.toLocaleString()}` : '0', 'AI Est. tok'],
    [savedTokens ? `~${savedTokens.toLocaleString()}` : '0', '0-Tok Saved'],
    [m.totalActions ? `${m.verifiedActions}/${m.totalActions} (${rate}%)` : '0/0', 'Verified'],
    [avgMs ? `${avgMs}ms` : '—', 'Avg step'],
    [String(m.maskedFieldsCount), 'Masked'],
    [String(state.auditChainCount ?? 0), 'Audit log'],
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

  if (state.liveAudioMutedForPrivacy) {
    const muteNote = document.createElement('div');
    muteNote.className = 'score-tip';
    muteNote.textContent = 'Gemini Live mic auto-muted: sensitive OTP / phone / login field detected.';
    scorecard.appendChild(muteNote);
  } else if (/flash-lite/i.test(state.activeModel)) {
    const tip = document.createElement('div');
    tip.className = 'score-tip';
    tip.textContent = 'Tip: switch Model ID to gemini-4-hydrogen in Settings for higher multi-step accuracy.';
    scorecard.appendChild(tip);
  }

  // Record Once, Replay at 0 Tokens workflows + Undo
  const macroBox = document.createElement('div');
  macroBox.style.cssText = 'display:flex;flex-direction:column;gap:5px;margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,0.12);';
  const toolRow = document.createElement('div');
  toolRow.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;';

  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'suggest-btn';
  undoBtn.textContent = `Undo (${state.undoAvailable ?? 0})`;
  undoBtn.disabled = !(state.undoAvailable && state.undoAvailable > 0);
  undoBtn.onclick = () => {
    void chrome.runtime.sendMessage({ type: 'VECTRA_UNDO_CHECKPOINT' });
  };

  const saveMacroBtn = document.createElement('button');
  saveMacroBtn.type = 'button';
  saveMacroBtn.className = 'suggest-btn';
  saveMacroBtn.textContent = state.lastRunRecordableSteps
    ? `Save Workflow (${state.lastRunRecordableSteps})`
    : 'Save Workflow';
  saveMacroBtn.disabled = !(state.lastRunRecordableSteps && state.lastRunRecordableSteps > 0);
  saveMacroBtn.onclick = () => {
    void chrome.runtime.sendMessage({ type: 'VECTRA_SAVE_MACRO' });
  };

  const auditBtn = document.createElement('button');
  auditBtn.type = 'button';
  auditBtn.className = 'suggest-btn';
  auditBtn.textContent = `Verify Audit (${state.auditChainCount ?? 0})`;
  auditBtn.onclick = () => {
    void chrome.runtime.sendMessage({ type: 'VECTRA_VERIFY_AUDIT' });
  };

  const manageWfBtn = document.createElement('button');
  manageWfBtn.type = 'button';
  manageWfBtn.className = 'suggest-btn';
  manageWfBtn.textContent = 'Manage Workflows';
  manageWfBtn.onclick = () => {
    void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_WORKFLOWS' });
  };

  toolRow.append(undoBtn, saveMacroBtn, manageWfBtn, auditBtn);
  macroBox.appendChild(toolRow);

  if (state.macros && state.macros.length > 0) {
    const list = document.createElement('div');
    list.className = 'wf-list';
    for (const macro of state.macros.slice(0, 8)) {
      const row = document.createElement('div');
      row.className = 'wf-row';
      const top = document.createElement('div');
      top.className = 'wf-row-top';

      if (renamingMacroId === macro.id) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'wf-rename-input';
        inp.value = macro.name;
        const commit = () => {
          const next = inp.value.trim();
          renamingMacroId = null;
          if (next) {
            void chrome.runtime.sendMessage({ type: 'VECTRA_RENAME_MACRO', id: macro.id, name: next });
          } else {
            renderScorecard(state);
          }
        };
        inp.onkeydown = (e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            renamingMacroId = null;
            renderScorecard(state);
          }
        };
        const saveB = document.createElement('button');
        saveB.type = 'button';
        saveB.className = 'wf-play';
        saveB.textContent = 'Save';
        saveB.onclick = commit;
        top.append(inp, saveB);
        setTimeout(() => { inp.focus(); inp.select(); }, 20);
      } else {
        const lbl = document.createElement('span');
        lbl.className = 'wf-name';
        lbl.textContent = macro.name;
        lbl.title = macro.name;
        const acts = document.createElement('div');
        acts.className = 'wf-actions';
        const editB = document.createElement('button');
        editB.type = 'button';
        editB.className = 'text-btn';
        editB.textContent = 'Edit';
        editB.onclick = () => {
          void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_WORKFLOWS', macroId: macro.id });
        };
        const renB = document.createElement('button');
        renB.type = 'button';
        renB.className = 'text-btn';
        renB.textContent = 'Rename';
        renB.onclick = () => {
          renamingMacroId = macro.id;
          renderScorecard(state);
        };
        const playB = document.createElement('button');
        playB.type = 'button';
        playB.className = 'wf-play';
        playB.textContent = 'Play · 0 tok';
        playB.title = 'Replay deterministically at 0 LLM tokens';
        playB.onclick = () => {
          void chrome.runtime.sendMessage({ type: 'VECTRA_RUN_MACRO', id: macro.id });
        };
        const delB = document.createElement('button');
        delB.type = 'button';
        delB.className = 'text-btn';
        delB.textContent = '×';
        delB.title = 'Delete workflow';
        delB.onclick = () => {
          void chrome.runtime.sendMessage({ type: 'VECTRA_DELETE_MACRO', id: macro.id });
        };
        acts.append(editB, renB, playB, delB);
        top.append(lbl, acts);
      }

      const meta = document.createElement('div');
      meta.className = 'wf-meta';
      meta.textContent = `${macro.hostPattern || '*'} · ${macro.stepCount} steps · ${macro.runCount} runs · ~${macro.estimatedTokensSaved.toLocaleString()} tok saved`;

      const gRow = document.createElement('div');
      gRow.className = 'wf-gesture-row';
      const gLbl = document.createElement('span');
      gLbl.textContent = 'Gesture trigger:';
      const wfGSel = document.createElement('select');
      wfGSel.className = 'wf-gesture-sel';
      const existingBindings = (state.gestureBindings ?? []).filter(
        (b) => b.targetKind === 'workflow' && b.targetId === macro.id
      );
      const activeGesture = existingBindings[0]?.gesture ?? '';
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = 'None';
      wfGSel.appendChild(noneOpt);
      for (const [k, label] of Object.entries(GESTURE_LABELS) as Array<[GestureKind, string]>) {
        const opt = document.createElement('option');
        opt.value = k;
        opt.textContent = label;
        if (k === activeGesture) opt.selected = true;
        wfGSel.appendChild(opt);
      }
      wfGSel.onchange = () => {
        for (const old of existingBindings) {
          void chrome.runtime.sendMessage({ type: 'VECTRA_REMOVE_GESTURE_BINDING', id: old.id });
        }
        if (wfGSel.value) {
          void chrome.runtime.sendMessage({
            type: 'VECTRA_ADD_GESTURE_BINDING',
            gesture: wfGSel.value as GestureKind,
            targetKind: 'workflow',
            targetId: macro.id,
            label: macro.name,
          });
        }
      };
      gRow.append(gLbl, wfGSel);
      row.append(top, meta, gRow);
      list.appendChild(row);
    }
    macroBox.appendChild(list);
  } else {
    const emptyWf = document.createElement('div');
    emptyWf.className = 'wf-meta';
    emptyWf.textContent = 'Run any page task once, then click Save Workflow to replay it at 0 tokens.';
    macroBox.appendChild(emptyWf);
  }
  scorecard.appendChild(macroBox);

  // Claude / Antigravity compatible SKILL.md skills drawer
  const skillsBox = document.createElement('div');
  skillsBox.style.cssText = 'margin-top:10px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.1);display:flex;flex-direction:column;gap:6px;';
  const skHead = document.createElement('div');
  skHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;';
  const skLbl = document.createElement('span');
  skLbl.style.cssText = 'font-size:10px;font-weight:700;letter-spacing:0.06em;color:#d4d4d4;';
  const skills = state.skills ?? [];
  skLbl.textContent = `SKILLS (${skills.length})`;
  const skTpl = document.createElement('button');
  skTpl.type = 'button';
  skTpl.className = 'text-btn';
  skTpl.textContent = 'Download SKILL.md template';
  skTpl.onclick = () => {
    const blob = new Blob([exportSkillTemplate()], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'SKILL.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  skHead.append(skLbl, skTpl);
  skillsBox.appendChild(skHead);
  if (skills.length === 0) {
    const emptySk = document.createElement('div');
    emptySk.className = 'wf-meta';
    emptySk.textContent = 'Click + -> Add skill (SKILL.md) to import Claude or Antigravity skills.';
    skillsBox.appendChild(emptySk);
  } else {
    for (const sk of skills) {
      const row = document.createElement('div');
      row.className = 'wf-row';
      const top = document.createElement('div');
      top.className = 'wf-row-top';
      const nm = document.createElement('span');
      nm.className = 'wf-name';
      nm.style.opacity = sk.enabled ? '1' : '0.45';
      nm.textContent = `@${sk.name}`;
      const acts = document.createElement('div');
      acts.className = 'wf-actions';
      const tog = document.createElement('button');
      tog.type = 'button';
      tog.className = 'text-btn';
      tog.textContent = sk.enabled ? 'On' : 'Off';
      tog.onclick = () => void chrome.runtime.sendMessage({ type: 'VECTRA_TOGGLE_SKILL', id: sk.id, enabled: !sk.enabled });
      const useB = document.createElement('button');
      useB.type = 'button';
      useB.className = 'wf-play';
      useB.textContent = 'Use';
      useB.onclick = () => {
        promptInput.value = `@${sk.name} `;
        promptInput.focus();
      };
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'text-btn';
      del.textContent = '×';
      del.onclick = () => void chrome.runtime.sendMessage({ type: 'VECTRA_DELETE_SKILL', id: sk.id });
      acts.append(tog, useB, del);
      top.append(nm, acts);
      const desc = document.createElement('div');
      desc.className = 'wf-meta';
      desc.textContent = sk.description;
      row.append(top, desc);
      skillsBox.appendChild(row);
    }
  }
  scorecard.appendChild(skillsBox);

  const actions = document.createElement('div');
  actions.className = 'score-actions';
  const hint = document.createElement('span');
  hint.style.cssText = 'font-size:10px;color:#737373;';
  hint.textContent =
    state.auditChainValid === true
      ? 'SHA-256 audit intact'
      : state.auditChainValid === false
        ? 'Audit check warning'
        : 'Live session telemetry';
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
      auditChainCount: state.auditChainCount ?? 0,
      auditChainValid: state.auditChainValid ?? null,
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

workflowsBtn.addEventListener('click', () => {
  scorecardOpen = !scorecardOpen;
  workflowsBtn.classList.toggle('active', scorecardOpen);
  if (currentState) renderScorecard(currentState);
});
privacyPill.addEventListener('click', () => {
  scorecardOpen = !scorecardOpen;
  workflowsBtn.classList.toggle('active', scorecardOpen);
  if (currentState) renderScorecard(currentState);
});

ttsToggleBtn.addEventListener('click', () => {
  const next = !(currentState?.ttsEnabled ?? false);
  void chrome.runtime.sendMessage({ type: 'VECTRA_SET_TTS', enabled: next });
});
toggleOverlayBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({
    type: 'VECTRA_TOGGLE_OVERLAY',
    visible: true,
    closeSidePanel: true,
  });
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

clearDownloadsBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_CLEAR_DOWNLOADS' });
});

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
    const isPdf = media.kind === 'pdf' || media.mimeType === 'application/pdf';
    const blob =
      isPdf || media.kind === 'toolkit'
        ? await (await fetch(media.dataUrl)).blob()
        : await mediaToPngBlob(media.dataUrl);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      media.filename ||
      (isPdf
        ? 'vectra-output.pdf'
        : media.kind === 'diagram'
          ? 'vectra-diagram.png'
          : 'vectra-nano-banana.png');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // ignore
  }
});

// ── VECTRA 2.0: Action Live Camera Hub, + Attachments, Photo & 12s Video ────
function captureVideoFrameJpeg(video: HTMLVideoElement, maxW = 640, quality = 0.72): string | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const scale = Math.min(1, maxW / video.videoWidth);
  const w = Math.max(1, Math.round(video.videoWidth * scale));
  const h = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

function isCameraPermissionError(err: unknown): boolean {
  const name = err instanceof DOMException ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    /not-allowed|permission\s*(?:denied|dismissed)|denied/i.test(msg)
  );
}

/**
 * Chrome MV3 suppresses camera permission prompts inside Side Panels.
 * Check permission first; if it is 'prompt' or 'denied', open camera.html in a regular tab
 * so Chrome reliably displays the Allow/Block camera dialog once for the extension origin.
 */
async function ensureCameraAccessViaTab(): Promise<'ok' | 'prompt_opened'> {
  try {
    const perm = await navigator.permissions?.query({ name: 'camera' as PermissionName });
    if (perm && (perm.state === 'prompt' || perm.state === 'denied')) {
      void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_CAMERA_PERMISSION' });
      return 'prompt_opened';
    }
  } catch {
    // Permissions API not supported for camera in this context — fall through to getUserMedia
  }
  return 'ok';
}

async function openCameraStream(): Promise<MediaStream> {
  const precheck = await ensureCameraAccessViaTab();
  if (precheck === 'prompt_opened') {
    throw new DOMException('Camera permission tab opened', 'NotAllowedError');
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 960 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (err) {
    if (isCameraPermissionError(err)) {
      void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_CAMERA_PERMISSION' });
      throw err;
    }
    return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
  }
}

function stopActionCamera(): void {
  if (actionCamTimer) {
    clearInterval(actionCamTimer);
    actionCamTimer = null;
  }
  if (actionCamStream) {
    for (const t of actionCamStream.getTracks()) t.stop();
    actionCamStream = null;
  }
  actionVideo.srcObject = null;
}

function renderLiveCaption(state: SessionState): void {
  const lang = state.translateLang && state.translateLang !== 'off' ? state.translateLang : '';
  const cap = state.liveCaption;
  if (!lang && !cap) {
    liveCaptionBox.classList.add('hidden');
    return;
  }
  const activeLang = cap?.lang || lang;
  liveCaptionBox.classList.remove('hidden');
  liveCaptionLabel.textContent = `LIVE CAPTION · ${activeLang.toUpperCase()}`;
  const statusMap = {
    listening: 'Listening',
    translating: 'Translating...',
    ready: 'Live',
    error: 'Error',
  };
  liveCaptionStatus.textContent = cap ? statusMap[cap.status] : 'Listening';
  if (cap?.source?.trim()) {
    liveCaptionSource.textContent = `Heard: ${cap.source}`;
    liveCaptionSource.classList.remove('hidden');
  } else {
    liveCaptionSource.textContent = '';
    liveCaptionSource.classList.add('hidden');
  }
  if (cap?.translated?.trim()) {
    liveCaptionText.textContent = cap.translated;
  } else if (state.quietMode) {
    liveCaptionText.textContent = `Silent captions ready — speak to translate into ${activeLang}.`;
  } else {
    liveCaptionText.textContent = `Speak now — live ${activeLang} translation will appear here.`;
  }
}

async function startActionLive(initialTranslateLang?: string): Promise<void> {
  if (initialTranslateLang && initialTranslateLang !== 'off') {
    translateLangSelect.value = initialTranslateLang;
    void chrome.runtime.sendMessage({
      type: 'VECTRA_SET_TRANSLATE_LANG',
      lang: initialTranslateLang,
    });
  }
  if (actionLiveOpen) {
    actionLiveCard.classList.remove('hidden');
    actionLiveBtn.classList.add('active');
    if (currentState) renderLiveCaption(currentState);
    if (!currentState?.isVoiceActive && !liveVoicePending) {
      liveVoicePending = true;
      void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_START', preferLive: true });
    }
    return;
  }
  actionLiveOpen = true;
  actionLiveCard.classList.remove('hidden');
  actionLiveBtn.classList.add('active');
  actionVideoFallback.classList.add('hidden');
  actionCamEnabled = true;
  actionCamToggleBtn.classList.add('active');
  actionCamToggleBtn.textContent = 'Camera';
  actionLiveBadge.textContent = 'ACTION LIVE · CAMERA + VOICE';

  try {
    actionCamStream = await openCameraStream();
    actionVideo.srcObject = actionCamStream;
    void chrome.runtime.sendMessage({ type: 'VECTRA_ACTION_CAMERA_ACTIVE', active: true });
    actionCamTimer = setInterval(() => {
      if (!actionLiveOpen || !actionCamEnabled) return;
      const dataUrl = captureVideoFrameJpeg(actionVideo, 640, 0.7);
      const b64 = dataUrl?.split(',')[1];
      if (b64) {
        void chrome.runtime.sendMessage({ type: 'VECTRA_ACTION_CAMERA_FRAME', jpegBase64: b64 });
      }
    }, 1000);
  } catch (err) {
    actionCamEnabled = false;
    actionCamToggleBtn.classList.remove('active');
    actionCamToggleBtn.textContent = isCameraPermissionError(err) ? 'Enable Cam' : 'Screen';
    actionLiveBadge.textContent = 'ACTION LIVE · SCREEN + VOICE';
    actionVideoFallback.textContent = isCameraPermissionError(err)
      ? 'Opened Camera Permission tab — click "Allow Camera" once, then tap Enable Cam'
      : 'Camera unavailable — Action voice + screen active';
    actionVideoFallback.classList.remove('hidden');
    void chrome.runtime.sendMessage({ type: 'VECTRA_ACTION_CAMERA_ACTIVE', active: false });
  }

  // Start Gemini Live duplex voice alongside Camera/Screen
  if (!currentState?.isVoiceActive && !currentState?.liveReconnecting && !liveVoicePending) {
    liveVoicePending = true;
    void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_START', preferLive: true });
  }
}

function stopActionLive(notifyBg = true): void {
  actionLiveOpen = false;
  actionLiveCard.classList.add('hidden');
  actionLiveBtn.classList.remove('active');
  liveCaptionBox.classList.add('hidden');
  translateLangSelect.value = 'off';
  stopActionCamera();
  if (notifyBg) {
    void chrome.runtime.sendMessage({ type: 'VECTRA_SET_ACTION_LIVE_OPEN', open: false });
  }
  // Keep continuous Live mic ON until the user clicks the Mic button off!
}

actionLiveBtn.addEventListener('click', () => {
  if (actionLiveOpen) stopActionLive();
  else void startActionLive();
});
actionEndBtn.addEventListener('click', () => stopActionLive());
actionCamToggleBtn.addEventListener('click', async () => {
  if (actionCamEnabled) {
    actionCamEnabled = false;
    stopActionCamera();
    actionVideoFallback.textContent = 'Screen sharing active — click Camera to resume Lens';
    actionVideoFallback.classList.remove('hidden');
    actionCamToggleBtn.classList.remove('active');
    actionCamToggleBtn.textContent = 'Screen';
    actionLiveBadge.textContent = 'ACTION LIVE · SCREEN + VOICE';
    void chrome.runtime.sendMessage({ type: 'VECTRA_ACTION_CAMERA_ACTIVE', active: false });
  } else {
    try {
      actionCamStream = await openCameraStream();
      actionVideo.srcObject = actionCamStream;
      actionCamEnabled = true;
      actionVideoFallback.classList.add('hidden');
      actionCamToggleBtn.classList.add('active');
      actionCamToggleBtn.textContent = 'Camera';
      actionLiveBadge.textContent = 'ACTION LIVE · CAMERA + VOICE';
      void chrome.runtime.sendMessage({ type: 'VECTRA_ACTION_CAMERA_ACTIVE', active: true });
      if (actionCamTimer) clearInterval(actionCamTimer);
      actionCamTimer = setInterval(() => {
        if (!actionLiveOpen || !actionCamEnabled) return;
        const dataUrl = captureVideoFrameJpeg(actionVideo, 640, 0.7);
        const b64 = dataUrl?.split(',')[1];
        if (b64) {
          void chrome.runtime.sendMessage({ type: 'VECTRA_ACTION_CAMERA_FRAME', jpegBase64: b64 });
        }
      }, 1000);
    } catch (err) {
      if (isCameraPermissionError(err)) {
        actionCamToggleBtn.textContent = 'Enable Cam';
      }
      actionVideoFallback.textContent = isCameraPermissionError(err)
        ? 'Opened Camera Permission tab — click "Allow Camera" once, then tap Enable Cam'
        : 'Camera unavailable on this device';
      actionVideoFallback.classList.remove('hidden');
    }
  }
});
actionControlBtn.addEventListener('click', () => {
  const next = !currentState?.controlModeEnabled;
  void chrome.runtime.sendMessage({ type: 'VECTRA_SET_CONTROL_MODE', enabled: next });
});
actionSnapBtn.addEventListener('click', () => {
  const dataUrl = captureVideoFrameJpeg(actionVideo, 960, 0.85);
  if (!dataUrl) return;
  const att: MediaAttachment = {
    id: `lens-${Date.now()}`,
    kind: 'image',
    name: 'Lens snap',
    mimeType: 'image/jpeg',
    dataUrl,
  };
  void chrome.runtime.sendMessage({
    type: 'VECTRA_RUN_PROMPT',
    text: 'Identify what is in this photo (brand, model, details, and key info) like Google Lens.',
    source: 'text',
    attachments: [att],
  });
});
headerModeBtn.addEventListener('click', () => {
  const next = currentState?.mode === 'guide' ? 'drive' : 'guide';
  void chrome.runtime.sendMessage({ type: 'VECTRA_SET_MODE', mode: next });
});
quietToggleBtn.addEventListener('click', () => {
  const next = !currentState?.quietMode;
  void chrome.runtime.sendMessage({ type: 'VECTRA_SET_QUIET_MODE', quiet: next });
});
tabShieldBtn.addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'VECTRA_TOGGLE_TAB_SHIELD' });
});
translateLangSelect.addEventListener('change', () => {
  const nextLang = translateLangSelect.value;
  if (nextLang !== 'off') {
    liveCaptionBox.classList.remove('hidden');
    liveCaptionLabel.textContent = `LIVE CAPTION · ${nextLang.toUpperCase()}`;
    liveCaptionStatus.textContent = 'Listening';
    liveCaptionSource.classList.add('hidden');
    liveCaptionText.textContent = `Speak now — live ${nextLang} translation will appear here.`;
  } else {
    liveCaptionBox.classList.add('hidden');
  }
  void chrome.runtime.sendMessage({ type: 'VECTRA_SET_TRANSLATE_LANG', lang: nextLang });
});

function renderAttachments(): void {
  attachStrip.classList.toggle('hidden', pendingAttachments.length === 0);
  attachStrip.innerHTML = '';
  for (const att of pendingAttachments) {
    const chip = document.createElement('div');
    chip.className = 'attach-chip';
    const thumbSrc = att.kind === 'image' ? att.dataUrl : att.kind === 'video' ? att.frames?.[0] : undefined;
    if (thumbSrc) {
      const img = document.createElement('img');
      img.src = thumbSrc;
      img.alt = att.name;
      chip.appendChild(img);
    }
    const name = document.createElement('span');
    name.className = 'attach-chip-name';
    name.textContent = `${att.kind === 'video' ? 'Video: ' : att.kind === 'pdf' ? 'PDF: ' : ''}${att.name}`;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.onclick = () => {
      pendingAttachments = pendingAttachments.filter((a) => a.id !== att.id);
      renderAttachments();
      syncAttachmentsToBg();
    };
    chip.append(name, rm);
    attachStrip.appendChild(chip);
  }
}

function closeCaptureModal(): void {
  if (videoTickTimer) {
    clearInterval(videoTickTimer);
    videoTickTimer = null;
  }
  if (videoRecorder && videoRecorder.state === 'recording') {
    try {
      videoRecorder.stop();
    } catch {
      // ignore
    }
  }
  videoRecorder = null;
  if (captureStream) {
    for (const t of captureStream.getTracks()) t.stop();
    captureStream = null;
  }
  captureVideo.srcObject = null;
  captureCard.classList.add('hidden');
  captureTimer.classList.add('hidden');
  captureMode = null;
}

async function openCaptureModal(kind: 'photo' | 'video'): Promise<void> {
  attachMenu.classList.add('hidden');
  closeCaptureModal();
  captureMode = kind;
  captureTitle.textContent = kind === 'photo' ? 'Take Photo (Lens)' : 'Shoot Short Video (max 12s)';
  captureShutterBtn.textContent = kind === 'photo' ? 'Capture Photo' : 'Start Recording';
  captureTimer.classList.toggle('hidden', kind !== 'video');
  captureTimer.textContent = '0s / 12s';
  captureCard.classList.remove('hidden');
  try {
    captureStream = await openCameraStream();
    captureVideo.srcObject = captureStream;
  } catch (err) {
    closeCaptureModal();
    void chrome.runtime.sendMessage({
      type: 'VECTRA_VOICE_STATE',
      isVoiceActive: false,
      isSpeaking: false,
      error: isCameraPermissionError(err)
        ? 'Click "Allow Camera" in the newly opened tab once, then try Photo or Video again.'
        : 'Camera unavailable or permission denied.',
    });
  }
}

async function extractVideoKeyframes(blob: Blob, count = 4): Promise<string[]> {
  const url = URL.createObjectURL(blob);
  try {
    const v = document.createElement('video');
    v.src = url;
    v.muted = true;
    await new Promise<void>((resolve, reject) => {
      v.onloadedmetadata = () => resolve();
      v.onerror = () => reject(new Error('video decode failed'));
    });
    const dur = Math.max(0.2, Number.isFinite(v.duration) ? v.duration : 1);
    const frames: string[] = [];
    for (let i = 0; i < count; i++) {
      const targetTime = Math.min(dur - 0.05, (dur * i) / Math.max(1, count - 1));
      v.currentTime = Math.max(0, targetTime);
      await new Promise<void>((resolve) => {
        v.onseeked = () => resolve();
        setTimeout(resolve, 450);
      });
      const frame = captureVideoFrameJpeg(v, 640, 0.72);
      if (frame) frames.push(frame);
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
  }
}

captureCloseBtn.addEventListener('click', () => closeCaptureModal());
captureShutterBtn.addEventListener('click', () => {
  if (captureMode === 'photo') {
    const dataUrl = captureVideoFrameJpeg(captureVideo, 960, 0.85);
    if (dataUrl) {
      pendingAttachments.push({
        id: `photo-${Date.now()}`,
        kind: 'image',
        name: `photo-${new Date().toLocaleTimeString()}.jpg`,
        mimeType: 'image/jpeg',
        dataUrl,
      });
      renderAttachments();
      syncAttachmentsToBg();
    }
    closeCaptureModal();
    promptInput.focus();
    return;
  }
  if (captureMode === 'video' && captureStream) {
    if (videoRecorder && videoRecorder.state === 'recording') {
      videoRecorder.stop();
      return;
    }
    videoChunks = [];
    videoElapsedSec = 0;
    captureTimer.textContent = '0s / 12s';
    captureShutterBtn.textContent = 'Stop Recording';
    const rec = new MediaRecorder(captureStream, { mimeType: 'video/webm' });
    videoRecorder = rec;
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) videoChunks.push(e.data);
    };
    rec.onstop = async () => {
      if (videoTickTimer) {
        clearInterval(videoTickTimer);
        videoTickTimer = null;
      }
      const blob = new Blob(videoChunks, { type: 'video/webm' });
      const frames = await extractVideoKeyframes(blob, 4).catch(() => []);
      const videoDataUrl =
        blob.size <= 6 * 1024 * 1024
          ? await new Promise<string>((resolve) => {
              const fr = new FileReader();
              fr.onload = () => resolve(String(fr.result ?? ''));
              fr.readAsDataURL(blob);
            })
          : undefined;
      if (frames.length > 0 || videoDataUrl) {
        pendingAttachments.push({
          id: `video-${Date.now()}`,
          kind: 'video',
          name: `clip-${videoElapsedSec || 1}s.webm`,
          mimeType: 'video/webm',
          ...(videoDataUrl ? { dataUrl: videoDataUrl } : {}),
          frames,
        });
        renderAttachments();
        syncAttachmentsToBg();
      }
      closeCaptureModal();
      promptInput.focus();
    };
    rec.start();
    videoTickTimer = setInterval(() => {
      videoElapsedSec++;
      captureTimer.textContent = `${videoElapsedSec}s / 12s`;
      if (videoElapsedSec >= 12 && rec.state === 'recording') {
        rec.stop();
      }
    }, 1000);
  }
});

attachPlusBtn.addEventListener('click', () => {
  attachMenu.classList.toggle('hidden');
});
menuUploadBtn.addEventListener('click', () => {
  attachMenu.classList.add('hidden');
  attachFileInput.click();
});
menuSkillBtn.addEventListener('click', () => {
  attachMenu.classList.add('hidden');
  skillFileInput.click();
});
skillFileInput.addEventListener('change', async () => {
  const f = skillFileInput.files?.[0];
  if (f) {
    const rawText = await f.text();
    await chrome.runtime.sendMessage({ type: 'VECTRA_ADD_SKILL', rawText, filename: f.name });
  }
  skillFileInput.value = '';
});
menuPhotoBtn.addEventListener('click', () => void openCaptureModal('photo'));
menuVideoBtn.addEventListener('click', () => void openCaptureModal('video'));

attachFileInput.addEventListener('change', async () => {
  const files = Array.from(attachFileInput.files ?? []).slice(0, 5);
  for (const file of files) {
    if (file.type.startsWith('image/')) {
      const dataUrl = await new Promise<string>((resolve) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result ?? ''));
        fr.readAsDataURL(file);
      });
      if (dataUrl) {
        pendingAttachments.push({
          id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          kind: 'image',
          name: file.name,
          mimeType: file.type,
          dataUrl,
        });
      }
    } else if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      const dataUrl = await new Promise<string>((resolve) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result ?? ''));
        fr.readAsDataURL(file);
      });
      if (dataUrl) {
        pendingAttachments.push({
          id: `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          kind: 'pdf',
          name: file.name,
          mimeType: 'application/pdf',
          dataUrl,
        });
      }
    } else {
      const textContent = await file.text();
      pendingAttachments.push({
        id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        kind: 'text',
        name: file.name,
        mimeType: file.type || 'text/plain',
        textContent: textContent.slice(0, 12000),
      });
    }
  }
  attachFileInput.value = '';
  renderAttachments();
  syncAttachmentsToBg();
  promptInput.focus();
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
  if (
    currentState?.isVoiceActive ||
    currentState?.liveReconnecting ||
    liveVoicePending ||
    sidePanelVoice.isActive()
  ) {
    liveVoicePending = false;
    sidePanelVoice.stop();
    micBtn.classList.remove('active');
    micBtn.setAttribute('aria-pressed', 'false');
    void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_STOP' });
    wakeWord.resume();
    return;
  }
  liveVoicePending = true;
  micBtn.classList.add('active');
  micBtn.setAttribute('aria-pressed', 'true');
  wakeWord.pause();
  configureSidePanelVoice();
  void chrome.runtime.sendMessage({ type: 'VECTRA_VOICE_START' });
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
  const atts = pendingAttachments.length > 0 ? [...pendingAttachments] : undefined;
  if (!clean && !atts) return;
  pendingAttachments = [];
  renderAttachments();
  attachMenu.classList.add('hidden');
  void chrome.runtime.sendMessage({
    type: 'VECTRA_RUN_PROMPT',
    text: clean,
    source: 'text',
    attachments: atts,
  });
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
    const prompt = chip.dataset.prompt ?? '';
    void chrome.runtime.sendMessage({ type: 'VECTRA_RUN_PROMPT', text: prompt, source: 'text' });
  });
});

let panelClosing = false;
let panelPort: chrome.runtime.Port | null = null;

function connectSidePanelPort(): void {
  if (panelClosing) return;
  try {
    const port = chrome.runtime.connect({ name: 'vectra-sidepanel' });
    panelPort = port;
    port.onMessage.addListener((msg: { type?: string }) => {
      if (msg?.type === 'SIDEPANEL_CLOSE') {
        panelClosing = true;
        window.close();
      }
    });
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
  stopActionCamera();
  closeCaptureModal();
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
