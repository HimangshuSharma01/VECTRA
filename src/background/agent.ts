import { buildPresetShapes, type PresetDiagramKind } from '../shared/excalidraw';
import { detectHumanHandoff } from '../shared/handoff';
import {
  detectHostOsFromHint,
  formatHostOsLabel,
  resolveBrowserShortcut,
  type HostOs,
} from '../shared/keyboard';
import { resolveLiveToolRoute } from '../shared/live-router';
import { runLlmTurn } from '../shared/llm';
import { solveMazeFromImageData } from '../shared/maze-solver';
import {
  generateNanoBananaImage,
  sanitizeSvg,
  shouldClearCanvasBeforeRedraw,
  svgToDataUrl,
} from '../shared/media';
import { inferAgentModeFromPrompt, inferStepMode } from '../shared/mode-router';
import {
  decomposeGoalIntoSteps,
  formatPlanForPrompt,
  getPlanProgress,
} from '../shared/planner';
import {
  buildSystemPrompt,
  formatSnapshotForPrompt,
  isGuideModeAllowed,
  isMutatingOrNavAction,
  resolveDirectNavigationIntent,
} from '../shared/protocol';
import { classifyActionRisk, isRestrictedBrowserUrl, isUrlBlocked } from '../shared/safety';
import { loadSettings } from '../shared/storage';
import { createEmptyMetrics, recordActionMetric } from '../shared/telemetry';
import type {
  ActionExecResult,
  AgentAction,
  AgentMode,
  AgentStatus,
  ConfirmRequest,
  DomElementInfo,
  LlmMessage,
  VectraSettings,
  SessionState,
  TabInfoSummary,
  TranscriptEntry,
} from '../shared/types';
import {
  captureTabPerception,
  ensureContentScript,
  getActiveTab,
  listWindowTabs,
  sendToTab,
  waitForTabComplete,
} from './capture';

const SESSION_KEY = 'vectra_session_v1';

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export type SpeakCallback = (text: string, interrupt?: boolean) => Promise<void>;
export type StopSpeakCallback = () => Promise<void>;

export class AgentOrchestrator {
  private state: SessionState;
  private abortController: AbortController | null = null;
  private confirmResolver: ((decision: 'allow' | 'deny' | 'stop') => void) | null = null;
  private runLoopPromise: Promise<void> | null = null;
  private conversationHistory: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  private savedNotes = '';
  private previousTabId: number | null = null;
  private speakCb: SpeakCallback;
  private stopSpeakCb: StopSpeakCallback;
  private pausedFlag = false;
  private syncedTabIds = new Set<number>();
  private hostOs: HostOs = 'other';

  constructor(speakCb: SpeakCallback, stopSpeakCb: StopSpeakCallback) {
    this.speakCb = speakCb;
    this.stopSpeakCb = stopSpeakCb;
    this.state = {
      status: 'idle',
      mode: 'drive',
      activeTabId: null,
      activeUrl: '',
      caption: 'Ready — press the mic or type a command.',
      interimTranscript: '',
      pendingConfirm: null,
      pendingHandoff: null,
      step: 0,
      maxSteps: 0,
      planSteps: [],
      overlayVisible: false,
      lastError: null,
      isVoiceActive: false,
      isSpeaking: false,
      ttsEnabled: false,
      annotationsCount: 0,
      transcript: [],
      activeProvider: 'openai',
      activeModel: 'gpt-4o-mini',
      lastStepMs: null,
      metrics: createEmptyMetrics(),
      lastScreenshotDataUrl: null,
    };
  }

  async init(): Promise<void> {
    try {
      const info = await chrome.runtime.getPlatformInfo();
      this.hostOs = detectHostOsFromHint(info.os, navigator.userAgent);
    } catch {
      this.hostOs = detectHostOsFromHint(undefined, navigator.userAgent);
    }
    const settings = await loadSettings();
    this.state.mode = settings.mode;
    this.state.maxSteps = settings.tuning.maxSteps;
    this.state.activeProvider = settings.activeProvider;
    this.state.activeModel = settings.providers[settings.activeProvider].model;
    this.state.ttsEnabled = settings.voice.ttsEngine !== 'off';
    if (!this.state.ttsEnabled) {
      await this.stopSpeakCb();
    }

    try {
      const saved = await chrome.storage.session.get(SESSION_KEY);
      const data = saved[SESSION_KEY] as Partial<SessionState> | undefined;
      if (data) {
        if (Array.isArray(data.transcript)) this.state.transcript = data.transcript.slice(-80);
        if (typeof data.overlayVisible === 'boolean') this.state.overlayVisible = data.overlayVisible;
        if (typeof data.activeTabId === 'number') this.state.activeTabId = data.activeTabId;
      }
    } catch {
      // session storage optional
    }

    const tab = await getActiveTab();
    if (tab?.id !== undefined) {
      this.state.activeTabId = tab.id;
      this.state.activeUrl = tab.url ?? '';
    }
  }

  getState(): SessionState {
    return { ...this.state, transcript: [...this.state.transcript] };
  }

  async syncSettings(): Promise<void> {
    const settings = await loadSettings();
    this.state.activeProvider = settings.activeProvider;
    this.state.activeModel = settings.providers[settings.activeProvider].model;
    this.state.maxSteps = settings.tuning.maxSteps;
    this.state.mode = settings.mode;
    this.state.ttsEnabled = settings.voice.ttsEngine !== 'off';
    await this.broadcast(settings);
  }

  async setMode(mode: AgentMode): Promise<void> {
    this.state.mode = mode;
    this.state.caption =
      mode === 'guide' ? 'Guide mode — I will point and explain without clicking.' : 'Drive mode — ready to act.';
    await this.broadcast();
  }

  async setOverlayVisible(visible: boolean, tabId?: number): Promise<void> {
    this.state.overlayVisible = visible;
    if (!visible) {
      // Clear border/overlay on ALL open tabs so no previously-used tab keeps a stale white border
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) {
        if (t.id === undefined || isRestrictedBrowserUrl(t.url)) continue;
        void sendToTab(t.id, { type: 'CONTENT_SET_OVERLAY', visible: false });
        void sendToTab(t.id, {
          type: 'CONTENT_STATE_SYNC',
          state: { ...this.getState(), status: 'idle', overlayVisible: false },
        });
      }
      this.syncedTabIds.clear();
    } else {
      const targetTabId = tabId ?? (await getActiveTab())?.id ?? this.state.activeTabId;
      if (targetTabId !== null && targetTabId !== undefined) {
        const tab = await chrome.tabs.get(targetTabId).catch(() => null);
        if (tab && !isRestrictedBrowserUrl(tab.url)) {
          await ensureContentScript(targetTabId, tab.url);
          this.syncedTabIds.add(targetTabId);
          await sendToTab(targetTabId, { type: 'CONTENT_SET_OVERLAY', visible: true });
        }
      }
    }
    await this.persist();
    await this.broadcast();
  }

  async updateVoiceState(isVoiceActive: boolean, isSpeaking?: boolean, error?: string): Promise<void> {
    this.state.isVoiceActive = isVoiceActive;
    if (isSpeaking !== undefined) this.state.isSpeaking = isSpeaking;
    if (error) {
      this.state.lastError = error;
      this.state.caption = error;
      this.addEntry({ role: 'system', text: error, status: 'error' });
    } else if (isVoiceActive && this.state.status === 'idle') {
      this.state.status = 'listening';
      this.state.caption = 'Listening… pause 2s or tap mic to send';
    } else if (!isVoiceActive && this.state.status === 'listening') {
      this.state.status = 'idle';
      this.state.interimTranscript = '';
      this.state.caption = 'Ready.';
    }
    await this.broadcast();
  }

  setInterimTranscript(text: string): void {
    this.state.interimTranscript = text;
    if (text.trim()) {
      this.state.caption = text;
    }
    void this.broadcast();
  }

  async clearHistory(): Promise<void> {
    this.state.transcript = [];
    this.conversationHistory = [];
    this.savedNotes = '';
    this.previousTabId = null;
    this.state.interimTranscript = '';
    if (!this.abortController) {
      this.state.planSteps = [];
      if (
        this.state.status === 'idle' ||
        this.state.status === 'stopped' ||
        this.state.status === 'error' ||
        this.state.status === 'paused'
      ) {
        this.state.caption = 'Ready — press the mic or type a command.';
      }
    }
    this.state.lastError = null;
    this.state.pendingHandoff = null;
    this.state.lastStepMs = null;
    this.state.metrics = createEmptyMetrics();
    this.state.lastScreenshotDataUrl = null;
    this.state.lastGeneratedMedia = null;
    await this.persist();
    await this.broadcast();
  }

  async pasteLastGeneratedImage(): Promise<ActionExecResult> {
    const media = this.state.lastGeneratedMedia;
    if (!media?.dataUrl) {
      return { ok: false, message: 'No generated image or diagram yet.' };
    }
    const tab = await getActiveTab();
    if (!tab?.id || isRestrictedBrowserUrl(tab.url)) {
      return { ok: false, message: 'Switch to a regular webpage (e.g. Excalidraw, Docs, WhatsApp) to paste.' };
    }
    const ready = await ensureContentScript(tab.id, tab.url);
    if (!ready) {
      return { ok: false, message: 'Could not attach to the active tab. Refresh the page and try again.' };
    }
    const res = await sendToTab<ActionExecResult>(tab.id, {
      type: 'CONTENT_PASTE_IMAGE',
      dataUrl: media.dataUrl,
      filename: media.kind === 'diagram' ? 'vectra-diagram.png' : 'vectra-image.png',
      svg: media.svg,
    });
    return res ?? { ok: false, message: 'Active tab did not respond to paste.' };
  }

  async clearAnnotations(): Promise<void> {
    this.state.annotationsCount = 0;
    const tab = await getActiveTab();
    if (tab?.id !== undefined) {
      await sendToTab(tab.id, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
    }
    await this.broadcast();
  }

  /**
   * Fully clears VECTRA from every open tab (annotations, arrows, highlights, floating capsule,
   * screen border, and privacy masks) and wipes chat/context history.
   */
  async dismissAll(opts?: { stopTask?: boolean }): Promise<void> {
    if (opts?.stopTask) {
      this.pausedFlag = false;
      if (this.abortController) {
        this.abortController.abort();
        this.abortController = null;
      }
      if (this.confirmResolver) {
        const resolve = this.confirmResolver;
        this.confirmResolver = null;
        resolve('stop');
      }
      this.state.pendingConfirm = null;
      this.state.status = 'idle';
    }
    this.state.overlayVisible = false;
    this.state.annotationsCount = 0;
    await this.stopSpeakCb();

    const tabs = await chrome.tabs.query({});
    for (const t of tabs) {
      if (t.id === undefined || isRestrictedBrowserUrl(t.url)) continue;
      void sendToTab(t.id, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
      void sendToTab(t.id, { type: 'CONTENT_UNMASK_SENSITIVE' });
      void sendToTab(t.id, { type: 'CONTENT_SET_OVERLAY', visible: false });
    }

    await this.clearHistory();
  }

  async stop(reason = 'Stopped.'): Promise<void> {
    this.pausedFlag = false;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.confirmResolver) {
      const resolve = this.confirmResolver;
      this.confirmResolver = null;
      resolve('stop');
    }
    this.state.pendingConfirm = null;
    this.state.status = 'stopped';
    this.state.interimTranscript = '';
    this.state.caption = reason;
    await this.stopSpeakCb();
    this.addEntry({ role: 'system', text: reason, status: 'info' });
    await this.broadcast();

    // Return smoothly to idle after brief status indication
    setTimeout(() => {
      if (this.state.status === 'stopped') {
        this.state.status = 'idle';
        void this.broadcast();
      }
    }, 1500);
  }

  async pause(reason = 'Paused — you took control.'): Promise<void> {
    if (
      this.state.status !== 'acting' &&
      this.state.status !== 'thinking' &&
      this.state.status !== 'awaiting_confirm'
    ) {
      return;
    }
    this.pausedFlag = true;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.confirmResolver) {
      const resolve = this.confirmResolver;
      this.confirmResolver = null;
      resolve('stop');
    }
    this.state.pendingConfirm = null;
    this.state.status = 'paused';
    this.state.caption = reason;
    await this.stopSpeakCb();
    this.addEntry({ role: 'system', text: reason, status: 'info' });
    const tabId = this.state.activeTabId;
    if (tabId !== null) {
      await sendToTab(tabId, { type: 'CONTENT_TOAST', text: reason, tone: 'warn' });
    }
    await this.broadcast();
  }

  resolveConfirmation(confirmId: string, decision: 'allow' | 'deny' | 'stop'): void {
    if (!this.state.pendingConfirm || this.state.pendingConfirm.id !== confirmId) return;
    if (this.confirmResolver) {
      const resolve = this.confirmResolver;
      this.confirmResolver = null;
      resolve(decision);
    }
  }

  hasPendingConfirmation(): boolean {
    return Boolean(this.state.pendingConfirm && this.confirmResolver);
  }

  resolvePendingConfirmationByVoice(decision: 'allow' | 'deny' | 'stop'): boolean {
    const req = this.state.pendingConfirm;
    if (!req || !this.confirmResolver) return false;
    const label =
      decision === 'allow'
        ? 'Voice confirmation: Allowed once'
        : decision === 'deny'
          ? 'Voice confirmation: Denied & skipped'
          : 'Voice confirmation: Stopped task';
    this.addEntry({ role: 'system', text: label, status: 'info' });
    this.resolveConfirmation(req.id, decision);
    return true;
  }

  async startPrompt(text: string, modeOverride?: AgentMode, source: 'text' | 'voice' = 'text'): Promise<void> {
    const prompt = text.trim();
    if (!prompt) return;

    // Cancel any previous running turn cleanly
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.confirmResolver) {
      const r = this.confirmResolver;
      this.confirmResolver = null;
      r('stop');
    }

    const settings = await loadSettings();
    const inferredMode = modeOverride === undefined ? inferAgentModeFromPrompt(prompt) : null;
    const prevMode = this.state.mode;
    const mode = modeOverride ?? inferredMode ?? this.state.mode ?? settings.mode;
    this.state.mode = mode;
    if (inferredMode && inferredMode !== prevMode) {
      this.state.metrics = {
        ...(this.state.metrics ?? createEmptyMetrics()),
        autoModeSwitches: (this.state.metrics?.autoModeSwitches ?? 0) + 1,
      };
      this.addEntry({
        role: 'system',
        text: `Auto-switched to ${mode === 'guide' ? 'Guide' : 'Drive'} mode`,
        status: 'info',
      });
      // When switching Guide -> Drive, clear stale teaching popups so they don't obstruct actions
      if (prevMode === 'guide' && mode === 'drive' && this.state.activeTabId !== null) {
        this.state.annotationsCount = 0;
        void sendToTab(this.state.activeTabId, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
      }
    }
    this.state.activeProvider = settings.activeProvider;
    this.state.activeModel = settings.providers[settings.activeProvider].model;
    this.state.maxSteps = settings.tuning.maxSteps;
    this.state.lastError = null;
    this.state.pendingConfirm = null;
    this.state.interimTranscript = '';
    this.state.step = 0;
    this.pausedFlag = false;

    const tab = await getActiveTab();
    if (!tab?.id) {
      this.fail('No active browser tab found.');
      return;
    }
    this.state.activeTabId = tab.id;
    this.state.activeUrl = tab.url ?? '';

    const blocked = tab.url ? isUrlBlocked(tab.url, settings.safety.domainBlocklist) : null;
    if (blocked && !isRestrictedBrowserUrl(tab.url)) {
      this.fail(`${blocked}. Edit your domain blocklist in Settings if you want to allow this site.`);
      return;
    }

    this.addEntry({
      role: 'user',
      text: source === 'voice' ? `[Voice] ${prompt}` : prompt,
      tabUrl: tab.url,
    });
    this.conversationHistory.push({ role: 'user', text: prompt });
    if (this.conversationHistory.length > 16) {
      this.conversationHistory = this.conversationHistory.slice(-16);
    }

    // Ensure floating capsule appears when user starts a task
    if (!this.state.overlayVisible && !isRestrictedBrowserUrl(tab.url)) {
      this.state.overlayVisible = true;
      const attached = await ensureContentScript(tab.id, tab.url);
      if (attached) {
        await sendToTab(tab.id, { type: 'CONTENT_SET_OVERLAY', visible: true });
      }
    }

    const controller = new AbortController();
    this.abortController = controller;

    // Pure conversational questions (e.g. "why did you click sourav joshi vlogs") should reply in chat, never click buttons.
    const isPureQuestion =
      /^(why|how come|what did you|what happened|explain why|tell me why)\b/i.test(prompt);
    if (isPureQuestion) {
      this.runLoopPromise = this.answerQuestionOnly(prompt, settings, controller);
      await this.runLoopPromise;
      return;
    }

    // Fast path for explicit cross-site navigation ("open google docs", "go to github.com", etc.)
    // Works reliably even on local 3B models and from restricted tabs like chrome://newtab.
    const directNav = mode === 'drive' ? resolveDirectNavigationIntent(prompt) : null;
    if (directNav) {
      const action: AgentAction = directNav.newTab
        ? { type: 'new_tab', url: directNav.url, reason: `Open ${directNav.label}` }
        : { type: 'navigate', url: directNav.url, reason: `Open ${directNav.label}` };
      const risk = classifyActionRisk(action, settings.safety, { currentUrl: this.state.activeUrl });
      if (!risk.requiresConfirm) {
        this.state.status = 'acting';
        this.state.caption = `Opening ${directNav.label}...`;
        await this.broadcast(settings);
        const execResult = await this.executeAction(action, mode, controller.signal);
        this.addEntry({
          role: 'action',
          text: execResult.message,
          status: execResult.ok ? 'ok' : 'error',
          actionType: action.type,
          tabUrl: this.state.activeUrl,
        });
        this.state.status = execResult.ok ? 'idle' : 'error';
        this.state.caption = execResult.ok ? `Opened ${directNav.label}.` : execResult.message;
        this.addEntry({
          role: 'system',
          text: execResult.ok ? `Opened ${directNav.label}` : execResult.message,
          status: execResult.ok ? 'ok' : 'error',
        });
        this.abortController = null;
        await this.persist();
        await this.broadcast(settings);
        return;
      }
    }

    this.runLoopPromise = this.executeLoop(prompt, mode, settings, controller);
    await this.runLoopPromise;
  }

  private async executeLoop(
    userGoal: string,
    mode: AgentMode,
    settings: VectraSettings,
    controller: AbortController
  ): Promise<void> {
    const providerConfig = settings.providers[settings.activeProvider];
    const useVision =
      !settings.safety.domOnlyMode &&
      settings.tuning.screenshotMode !== 'never' &&
      (settings.tuning.screenshotMode === 'always' || providerConfig.supportsVision);

    const stepObservations: string[] = [];
    let lastExecutedSig = '';
    const clickLabelCounts = new Map<string, number>();
    let repeatSkipStreak = 0;
    let consecutiveScrolls = 0;
    let didSplitScreen = false;
    let doneRejectCount = 0;
    let doneVerifyCount = 0;
    let succeededAnyAction = false;
    let lastActionError = '';
    // Guardrail: never send an email/message if the user asked to paste/attach an image that wasn't pasted yet!
    const requiresImageBeforeSend =
      /\b(paste|attach|include|insert)\b.{0,35}\b(image|photo|picture|pic|anime|drawing|screenshot|diagram|file|pdf)\b|\b(image|photo|picture|pic|anime)\b.{0,25}\b(email|mail|gmail|message|body)\b/i.test(
        userGoal
      );
    let imagePastedSuccessfully = false;

    // Break the user's request into N concrete ordered steps automatically and switch Drive <-> Guide per step
    let activeMode: AgentMode = mode;
    this.state.planSteps = decomposeGoalIntoSteps(userGoal).map((text) => ({ text, done: false }));

    const syncModeForCurrentStep = async (announce: boolean): Promise<void> => {
      if (this.state.planSteps.length <= 1) return;
      const progress = getPlanProgress(this.state.planSteps);
      const currentPending = progress.pending[0];
      if (!currentPending) return;
      const neededMode = inferStepMode(currentPending.text);
      if (!neededMode || neededMode === activeMode) return;
      const prevActive = activeMode;
      activeMode = neededMode;
      this.state.mode = activeMode;
      this.state.metrics = {
        ...(this.state.metrics ?? createEmptyMetrics()),
        autoModeSwitches: (this.state.metrics?.autoModeSwitches ?? 0) + 1,
      };
      if (prevActive === 'guide' && activeMode === 'drive' && this.state.activeTabId !== null) {
        this.state.annotationsCount = 0;
        void sendToTab(this.state.activeTabId, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
      }
      if (announce) {
        this.addEntry({
          role: 'system',
          text: `Auto-switched to ${activeMode === 'guide' ? 'Guide' : 'Drive'} mode for Step ${currentPending.stepNumber}/${progress.total}: ${currentPending.text}`,
          status: 'info',
        });
      }
      await this.broadcast(settings);
    };

    await syncModeForCurrentStep(false);
    await this.broadcast(settings);

    try {
      const limit = settings.tuning.maxSteps > 0 ? settings.tuning.maxSteps : Number.POSITIVE_INFINITY;
      for (let step = 1; step <= limit; step++) {
        if (controller.signal.aborted) break;

        await syncModeForCurrentStep(true);
        this.state.step = step;
        this.state.status = 'thinking';
        this.state.caption = step === 1 ? 'Looking at the page...' : 'Checking updated page...';
        await this.broadcast(settings);

        const tabId = this.state.activeTabId;
        if (tabId === null) throw new Error('Lost reference to active tab.');
        const tab = await chrome.tabs.get(tabId);
        this.state.activeUrl = tab.url ?? '';

        const blocked = tab.url ? isUrlBlocked(tab.url, settings.safety.domainBlocklist) : null;
        if (blocked && !isRestrictedBrowserUrl(tab.url)) {
          throw new Error(`${blocked}. Stopping for your safety.`);
        }

        const isRestricted = isRestrictedBrowserUrl(tab.url);
        let snapshot;
        let screenshotDataUrl: string | undefined;
        if (isRestricted) {
          snapshot = {
            url: tab.url ?? 'chrome://newtab/',
            title: tab.title ?? 'New Tab',
            origin: '',
            viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 0, scrollHeight: 720, scrollWidth: 1280 },
            elements: [],
            pageTextExcerpt:
              'Browser internal/new tab page. Use {"type":"navigate","url":"https://..."} to open the requested website.',
            maskedCount: 0,
            timestamp: Date.now(),
          };
        } else {
          const captured = await captureTabPerception(tab, settings, useVision);
          snapshot = captured.snapshot;
          screenshotDataUrl = captured.screenshotDataUrl;
        }
        if (controller.signal.aborted) break;

        if (screenshotDataUrl) {
          this.state.lastScreenshotDataUrl = screenshotDataUrl;
        }
        if (snapshot.maskedCount > 0) {
          const prevMetrics = this.state.metrics ?? createEmptyMetrics();
          this.state.metrics = {
            ...prevMetrics,
            maskedFieldsCount: Math.max(prevMetrics.maskedFieldsCount, snapshot.maskedCount),
          };
        }

        // Graceful human-in-the-loop pause for CAPTCHAs & 2FA walls (NEVER solves or bypasses!)
        if (!isRestricted && activeMode === 'drive') {
          const handoff = detectHumanHandoff(snapshot);
          if (handoff) {
            this.state.pendingHandoff = {
              kind: handoff.kind,
              reason: handoff.reason,
              resumeGoal: userGoal,
              targetId: handoff.targetId,
            };
            this.state.metrics = {
              ...(this.state.metrics ?? createEmptyMetrics()),
              humanHandoffsTriggered: (this.state.metrics?.humanHandoffsTriggered ?? 0) + 1,
            };
            this.state.status = 'paused';
            this.state.caption = handoff.reason;
            this.addEntry({ role: 'system', text: handoff.reason, status: 'info' });
            if (handoff.targetId !== undefined) {
              await ensureContentScript(tabId, this.state.activeUrl);
              void sendToTab(tabId, {
                type: 'CONTENT_EXEC_ACTION',
                action: {
                  type: 'highlight',
                  id: handoff.targetId,
                  label: handoff.kind === 'captcha' ? 'Complete Verification' : 'Enter 2FA Code',
                  detail: 'Paused for safety — complete this step manually, then click Continue in VECTRA.',
                },
                mode: 'guide',
              });
            }
            await this.broadcast(settings);
            return;
          }
        }

        const windowTabs = await listWindowTabs(tab.windowId);
        const tabSummaries: TabInfoSummary[] = windowTabs
          .filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined)
          .map((t) => ({
            id: t.id,
            title: t.title ?? '',
            url: t.url ?? '',
            active: t.id === tab.id,
          }));

        const elementById = new Map<number, DomElementInfo>();
        for (const el of snapshot.elements) {
          elementById.set(el.id, el);
        }

        const isLocalModel =
          settings.activeProvider === 'ollama' || settings.activeProvider === 'lmstudio';
        const messages = this.buildMessages({
          mode: activeMode,
          settings,
          userGoal,
          snapshotText: formatSnapshotForPrompt(
            snapshot,
            tabSummaries,
            isLocalModel ? 42 : 120,
            isLocalModel,
            userGoal
          ),
          screenshotDataUrl,
          stepObservations,
          step,
          compact: isLocalModel,
        });

        let taskDone = false;
        let askedUser = false;
        let pageChanged = false;
        let executedAnyAction = false;
        let mutatedOnTurn = false;
        let turnFailed = false;
        const turnLog: string[] = [];

        const shouldStream = settings.tuning.streamActions;
        const result = await runLlmTurn({
          provider: settings.activeProvider,
          config: providerConfig,
          messages,
          stream: shouldStream,
          temperature: settings.tuning.temperature,
          signal: controller.signal,
          onAction: async (action) => {
            if (controller.signal.aborted || taskDone || askedUser) return;
            // Allow window tiling right after new_tab, while skipping stale DOM clicks on the unloaded page
            if (
              pageChanged &&
              action.type !== 'split_screen' &&
              action.type !== 'save_notes' &&
              isMutatingOrNavAction(action)
            ) {
              return;
            }
            if (activeMode === 'guide' && !isGuideModeAllowed(action)) {
              turnLog.push(`Skipped ${action.type} (Guide mode does not take control).`);
              return;
            }

            if (action.type === 'say') {
              this.state.caption = action.text;
              this.addEntry({ role: 'assistant', text: action.text, tabUrl: this.state.activeUrl });
              await this.broadcast(settings);
              void this.speakCb(action.text, false);
              turnLog.push(`said: "${action.text}"`);
              return;
            }

            if (action.type === 'ask_user') {
              askedUser = true;
              this.state.status = 'idle';
              this.state.caption = action.question;
              this.addEntry({ role: 'assistant', text: action.question, status: 'info' });
              await this.broadcast(settings);
              void this.speakCb(action.question, false);
              return;
            }

            if (action.type === 'save_notes') {
              const header = action.title?.trim() ? `# ${action.title.trim()}\n\n` : '';
              this.savedNotes = `${header}${action.content.trim()}`;
              executedAnyAction = true;
              this.addEntry({
                role: 'action',
                text: `Saved notes (${this.savedNotes.length} chars)`,
                status: 'ok',
                actionType: 'save_notes',
              });
              turnLog.push(`save_notes: OK (${this.savedNotes.length} chars stored in memory for pasting into another tab).`);
              await this.broadcast(settings);
              return;
            }

            if (action.type === 'plan') {
              this.state.planSteps = action.steps.map((text) => ({ text, done: false }));
              executedAnyAction = true;
              const progress = getPlanProgress(this.state.planSteps);
              turnLog.push(`plan set (${progress.total} steps). Begin executing step 1.`);
              await syncModeForCurrentStep(true);
              await this.broadcast(settings);
              return;
            }

            if (action.type === 'complete_step') {
              const idx = action.step - 1;
              if (idx >= 0 && idx < this.state.planSteps.length) {
                this.state.planSteps[idx] = { ...this.state.planSteps[idx]!, done: true };
                const progress = getPlanProgress(this.state.planSteps);
                turnLog.push(
                  `step ${action.step}/${progress.total} marked DONE${action.note ? ` (${action.note})` : ''}.`
                );
                executedAnyAction = true;
                await syncModeForCurrentStep(true);
                await this.broadcast(settings);
              }
              return;
            }

            if (action.type === 'done') {
              // 1. Never accept "done" after a failed action on this same turn
              if (turnFailed && doneRejectCount < 3) {
                doneRejectCount++;
                executedAnyAction = true;
                turnLog.push(
                  'BLOCKED premature "done": an action FAILED on this turn. Fix the failure and verify on screen before finishing.'
                );
                return;
              }
              // 2. Never claim an email/message with a requested image was sent/emailed when nothing was pasted
              if (
                requiresImageBeforeSend &&
                !imagePastedSuccessfully &&
                /\b(emailed|sent|pasted|attached)\b/i.test(action.summary) &&
                doneRejectCount < 3
              ) {
                doneRejectCount++;
                executedAnyAction = true;
                turnLog.push(
                  'BLOCKED false "done": the requested image was NOT pasted into the draft/message yet, and nothing was sent. Complete copy/paste and verify before finishing.'
                );
                return;
              }
              // 3. Require one fresh perception turn after mutating clicks/types/presses so the model
              //    cannot hallucinate "Successfully closed/removed/sent..." in the same turn it acted!
              if (mutatedOnTurn && doneVerifyCount < 2) {
                doneVerifyCount++;
                executedAnyAction = true;
                turnLog.push(
                  'WAIT before "done": inspect the updated screenshot and DOM on the next turn to verify the action actually achieved the goal.'
                );
                return;
              }
              // 4. Never accept "done" while planned sub-steps are still unfinished
              const progress = getPlanProgress(this.state.planSteps);
              if (this.state.planSteps.length > 1 && !progress.allDone && doneRejectCount < 3) {
                doneRejectCount++;
                executedAnyAction = true;
                const remaining = progress.pending
                  .map((p) => `${p.stepNumber}. ${p.text}`)
                  .join('; ');
                turnLog.push(
                  `BLOCKED premature "done": ${progress.pending.length} step(s) still PENDING (${remaining}). Execute the remaining step(s) now, or emit {"type":"complete_step","step":k} only after verifying each step succeeded on screen.`
                );
                return;
              }
              // Mark remaining steps done only on final verified completion — never falsely claim success if EVERY action failed!
              taskDone = true;
              if (!succeededAnyAction && turnFailed) {
                const honestErr = lastActionError || 'Could not locate or complete the requested target on this page.';
                this.state.status = 'error';
                this.state.caption = honestErr;
                this.addEntry({ role: 'system', text: honestErr, status: 'error' });
                await this.broadcast(settings);
                return;
              }
              this.state.planSteps = this.state.planSteps.map((s) => ({ ...s, done: true }));
              this.state.status = 'idle';
              this.state.caption = action.summary;
              this.addEntry({ role: 'system', text: action.summary, status: 'ok' });
              this.conversationHistory.push({ role: 'assistant', text: action.summary });
              await this.broadcast(settings);
              return;
            }

            // Safety risk check for mutating actions
            const targetEl = action.type !== 'clear_annotations' && 'id' in action && action.id !== undefined
              ? elementById.get(action.id)
              : undefined;
            const risk = classifyActionRisk(action, settings.safety, {
              currentUrl: this.state.activeUrl,
              targetElement: targetEl,
            });

            if (risk.requiresConfirm && risk.category && risk.reason) {
              this.state.metrics = {
                ...(this.state.metrics ?? createEmptyMetrics()),
                safetyGatesTriggered: (this.state.metrics?.safetyGatesTriggered ?? 0) + 1,
              };
              const decision = await this.requestConfirmation(
                action,
                risk.category,
                risk.reason,
                risk.targetSummary ?? action.type,
                controller.signal
              );
              if (decision === 'stop' || controller.signal.aborted) {
                throw new DOMException('Aborted by user', 'AbortError');
              }
              if (decision === 'deny') {
                this.addEntry({
                  role: 'confirm',
                  text: `Denied: ${risk.targetSummary ?? action.type}`,
                  status: 'denied',
                  riskCategory: risk.category,
                  actionType: action.type,
                });
                turnLog.push(`DENIED by user: ${action.type} (${risk.reason}). Choose a safe alternative or ask_user.`);
                await this.broadcast(settings);
                return;
              }
              this.addEntry({
                role: 'confirm',
                text: `Allowed: ${risk.targetSummary ?? action.type}`,
                status: 'ok',
                riskCategory: risk.category,
                actionType: action.type,
              });
            }

            // Update live status
            this.state.status =
              action.type === 'highlight' ||
              action.type === 'arrow' ||
              action.type === 'annotate' ||
              action.type === 'find_text' ||
              action.type === 'draw_path' ||
              action.type === 'solve_maze'
                ? 'guiding'
                : 'acting';
            this.state.caption = this.describeAction(action, targetEl);
            await this.broadcast(settings);

            // Prevent repeating the exact same mutating action or clicking the same label over and over (stops loops)
            const targetLabelKey = (targetEl?.text || targetEl?.ariaLabel || '').trim().toLowerCase().slice(0, 60);
            const coordKey =
              action.type === 'click' && action.x !== undefined && action.y !== undefined
                ? `@${Math.round(action.x / 20)},${Math.round(action.y / 20)}`
                : '';
            const actionSig =
              action.type === 'type'
                ? `type:${action.id ?? ''}:${action.text.trim().toLowerCase()}`
                : action.type === 'click'
                  ? `click:${this.state.activeUrl}:${coordKey || targetLabelKey || (action.id ?? '')}`
                  : '';
            const labelHits =
              action.type === 'click' && targetLabelKey && !coordKey
                ? (clickLabelCounts.get(targetLabelKey) ?? 0)
                : 0;

            if ((actionSig && actionSig === lastExecutedSig) || labelHits >= 2) {
              repeatSkipStreak++;
              const targetId = 'id' in action ? (action.id ?? '') : '';
              turnLog.push(
                `Skipped repeated ${action.type} ("${targetLabelKey || targetId}") — already tried ${labelHits}x without finishing. Use a DIFFERENT element, navigate directly, or emit done.`
              );
              if (repeatSkipStreak >= 3) {
                taskDone = true;
                const msg = `Stopped repeating "${targetLabelKey || action.type}". Try rephrasing or giving a direct URL/name.`;
                this.state.status = 'idle';
                this.state.caption = msg;
                this.addEntry({ role: 'system', text: msg, status: 'info' });
                await this.broadcast(settings);
              }
              return;
            }

            if (action.type === 'split_screen' && didSplitScreen) {
              turnLog.push('Skipped duplicate split_screen (already split side-by-side). Proceed to write_notes or done.');
              return;
            }
            if (action.type === 'scroll') {
              consecutiveScrolls++;
              if (consecutiveScrolls > 6) {
                taskDone = true;
                const msg = 'Stopped scrolling after repeated scrolls without finding the target.';
                this.state.status = 'idle';
                this.state.caption = msg;
                this.addEntry({ role: 'system', text: msg, status: 'info' });
                await this.broadcast(settings);
                return;
              }
            } else {
              consecutiveScrolls = 0;
            }

            // Hard safety stop: refuse to send an email/message when a requested image was NOT copied/pasted!
            if (requiresImageBeforeSend && !imagePastedSuccessfully) {
              const clickHint = `${targetEl?.text ?? ''} ${targetEl?.ariaLabel ?? ''} ${'reason' in action ? (action.reason ?? '') : ''}`;
              const isSendAttempt =
                (action.type === 'click' && /\bsend\b/i.test(clickHint)) ||
                (action.type === 'press' && action.key === 'Enter' && (action.modifiers?.includes('meta') || action.modifiers?.includes('ctrl')));
              if (isSendAttempt) {
                taskDone = true;
                const msg =
                  'Stopped before sending: the image was not copied or pasted into the message yet. Copy or attach the image first, then say "send".';
                this.state.status = 'idle';
                this.state.caption = msg;
                this.addEntry({ role: 'system', text: msg, status: 'error' });
                await this.broadcast(settings);
                return;
              }
            }

            // Intercept hallucinated manual draw_path points on maze tasks (including "give me a guide through that")
            // and run exact pixel BFS instead! If "maze" was not explicitly named and no maze is found, fall back.
            const explicitMazeGoal = /\b(maze|labyrinth)\b/i.test(
              `${userGoal} ${action.type === 'draw_path' ? (action.label ?? '') : ''} ${this.state.activeUrl} ${this.state.planSteps.map((s) => s.text).join(' ')}`
            );
            const genericGuideThrough = /\b(guide (?:me )?through (?:this|that|it)|solve (?:this|that|it))\b/i.test(
              userGoal
            );
            const actionStartMs = performance.now();
            let execResult: ActionExecResult;
            // When the user asks to "point out" / "where is" / "arrow" and the model emits highlight,
            // automatically upgrade it to a directional arrow pointing straight to the exact text/element!
            const wantsArrow =
              /\b(point out|point to|where(?:'s| is| are)\b|show me where|with an arrow|using an arrow|draw an arrow|direct me to)\b/i.test(
                userGoal
              );
            const preparedAction: AgentAction =
              action.type === 'draw_shapes' &&
              action.clearCanvas === undefined &&
              shouldClearCanvasBeforeRedraw(userGoal)
                ? { ...action, clearCanvas: true }
                : action.type === 'highlight' && wantsArrow
                  ? {
                      type: 'arrow',
                      id: action.id,
                      label: action.label,
                      detail: action.detail,
                      step: action.step,
                      x: action.x,
                      y: action.y,
                      reason: userGoal.slice(0, 140),
                    }
                  : (action.type === 'highlight' || action.type === 'arrow') &&
                      action.id === undefined
                    ? { ...action, reason: action.reason || userGoal.slice(0, 140) }
                    : action;
            const browserShortcutAction =
              preparedAction.type === 'press'
                ? resolveBrowserShortcut(preparedAction.key, preparedAction.modifiers, this.hostOs)
                : null;
            if (browserShortcutAction) {
              execResult = await this.executeAction(browserShortcutAction, activeMode, controller.signal);
              if (
                browserShortcutAction.type === 'reload' ||
                browserShortcutAction.type === 'new_tab' ||
                browserShortcutAction.type === 'close_tab' ||
                browserShortcutAction.type === 'go_back' ||
                browserShortcutAction.type === 'go_forward'
              ) {
                pageChanged = true;
              }
            } else if (preparedAction.type === 'draw_path' && (explicitMazeGoal || genericGuideThrough)) {
              const bfsRes = await this.executeAction(
                { type: 'solve_maze', label: preparedAction.label || 'Solved Maze' },
                activeMode,
                controller.signal
              );
              execResult =
                !bfsRes.ok && !explicitMazeGoal
                  ? await this.executeAction(preparedAction, activeMode, controller.signal)
                  : bfsRes;
            } else {
              execResult = await this.executeAction(preparedAction, activeMode, controller.signal);
              // When the user explicitly asks to go back to the previous page and the model tried Escape
              // (which does not navigate back in Chrome), execute real browser go_back instead!
              const wantsHistoryBack =
                /\b(go back|previous page|last page|navigate back|head back|return to (?:the )?(?:previous|last|earlier) page)\b/i.test(
                  userGoal
                );
              if (
                !execResult.ok &&
                preparedAction.type === 'press' &&
                preparedAction.key === 'Escape' &&
                wantsHistoryBack &&
                activeMode === 'drive'
              ) {
                execResult = await this.executeAction({ type: 'go_back' }, activeMode, controller.signal);
                pageChanged = true;
              }
            }
            this.state.lastStepMs = Math.max(1, Math.round(performance.now() - actionStartMs));
            this.state.metrics = recordActionMetric(
              this.state.metrics ?? createEmptyMetrics(),
              preparedAction.type,
              execResult.ok,
              this.state.lastStepMs
            );
            executedAnyAction = true;
            if (
              preparedAction.type === 'click' ||
              preparedAction.type === 'double_click' ||
              preparedAction.type === 'type' ||
              preparedAction.type === 'press' ||
              preparedAction.type === 'select' ||
              preparedAction.type === 'paste_image'
            ) {
              mutatedOnTurn = true;
            }
            if (!execResult.ok) {
              turnFailed = true;
              lastActionError = execResult.message;
            } else {
              succeededAnyAction = true;
              if (
                action.type === 'paste_image' ||
                (action.type === 'generate_image' && action.paste !== false && /pasted/i.test(execResult.message)) ||
                (action.type === 'draw_diagram' && action.paste !== false && /pasted/i.test(execResult.message))
              ) {
                imagePastedSuccessfully = true;
              }
              repeatSkipStreak = 0;
              if (action.type === 'split_screen') didSplitScreen = true;
              if (actionSig) lastExecutedSig = actionSig;
              if (action.type === 'click' && targetLabelKey && !coordKey) {
                clickLabelCounts.set(targetLabelKey, labelHits + 1);
              }
            }
            if (
              action.type === 'navigate' ||
              action.type === 'go_back' ||
              action.type === 'go_forward' ||
              action.type === 'reload' ||
              action.type === 'new_tab' ||
              action.type === 'switch_tab' ||
              action.type === 'close_tab' ||
              (action.type === 'type' && action.pressEnter)
            ) {
              pageChanged = true;
            }
            if (
              action.type === 'highlight' ||
              action.type === 'arrow' ||
              action.type === 'annotate' ||
              action.type === 'find_text' ||
              action.type === 'draw_path' ||
              action.type === 'solve_maze'
            ) {
              this.state.annotationsCount++;
            } else if (action.type === 'clear_annotations') {
              this.state.annotationsCount = 0;
            }

            this.addEntry({
              role: 'action',
              text: execResult.message,
              status: execResult.ok ? 'ok' : 'error',
              actionType: action.type,
              tabUrl: this.state.activeUrl,
            });
            turnLog.push(`${action.type}: ${execResult.ok ? 'OK' : 'FAIL'} — ${execResult.message}`);
            if (!execResult.ok && action.type === 'type') {
              turnLog.push(
                'Check the DOM list carefully: for code/IDE tasks pick role="code_editor" (NEVER a Search bar). For regular fields pick the exact TEXT_INPUT/MESSAGE_BOX/SEARCH_BOX id.'
              );
            } else if (!execResult.ok && action.type === 'solve_maze') {
              turnLog.push(
                'Do NOT guess draw_path coordinates over a maze. If the maze is cropped or partially scrolled out of view, scroll or zoom so the entire maze is visible and retry solve_maze once.'
              );
            }
            await this.broadcast(settings);
          },
        });

        if (controller.signal.aborted) break;
        if (taskDone || askedUser) break;

        if (!executedAnyAction && result.actions.length === 0) {
          this.state.status = 'idle';
          this.state.caption = 'No actionable response received from model.';
          this.addEntry({ role: 'system', text: 'Model returned no executable actions.', status: 'error' });
          break;
        }

        if (!executedAnyAction && result.actions.every((a) => a.type === 'say')) {
          this.state.status = 'idle';
          break;
        }

        stepObservations.push(`Turn ${step}: ${turnLog.join(' | ')}`);
        if (stepObservations.length > 20) stepObservations.shift();

        // Short pacing pause between steps so DOM settles
        await new Promise((r) => setTimeout(r, settings.tuning.stepDelayMs));
      }

      if (!controller.signal.aborted && this.state.status !== 'idle' && !this.pausedFlag) {
        if (settings.tuning.maxSteps > 0 && this.state.step >= settings.tuning.maxSteps) {
          const msg = `Reached step limit (${settings.tuning.maxSteps}). Say "continue" to keep going.`;
          this.state.caption = msg;
          this.addEntry({ role: 'system', text: msg, status: 'info' });
        }
        this.state.status = 'idle';
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.fail(message);
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
      await this.persist();
      await this.broadcast(settings);
    }
  }

  private buildMessages(opts: {
    mode: AgentMode;
    settings: VectraSettings;
    userGoal: string;
    snapshotText: string;
    screenshotDataUrl?: string;
    stepObservations: string[];
    step: number;
    compact: boolean;
  }): LlmMessage[] {
    const messages: LlmMessage[] = [
      {
        role: 'system',
        text: buildSystemPrompt(
          opts.mode,
          opts.settings.customSystemPrompt,
          opts.compact,
          formatHostOsLabel(this.hostOs)
        ),
      },
    ];

    // Only carry prior conversation turns for short follow-ups (avoids stale goals polluting new site commands on 3B models)
    const isShortFollowUp =
      opts.userGoal.trim().split(/\s+/).length <= 3 ||
      /^(yes|no|continue|next|again|try again|more|scroll|back|retry)\b/i.test(opts.userGoal.trim());
    if (isShortFollowUp) {
      const prior = this.conversationHistory.slice(opts.compact ? -3 : -7, -1);
      for (const h of prior) {
        messages.push({ role: h.role, text: h.text });
      }
    }

    const obsBlock =
      opts.stepObservations.length > 0
        ? `\n\nCOMPLETED SO FAR:\n${opts.stepObservations.slice(opts.compact ? -5 : -18).join('\n')}`
        : '';

    const notesBlock = this.savedNotes
      ? `\n\nSAVED NOTES IN MEMORY (${this.savedNotes.length} chars):\n${this.savedNotes.slice(0, 1600)}`
      : '';

    const planBlock =
      this.state.planSteps.length > 0
        ? `\n\n${formatPlanForPrompt(this.state.planSteps, inferStepMode)}`
        : '';

    // Internal turn counter helps the model keep sequence; planBlock shows real dynamic k/N progress
    const userText = opts.compact
      ? `GOAL: ${opts.userGoal}\nTURN: ${opts.step}${planBlock}${obsBlock}${notesBlock}\n\n${opts.snapshotText}\n\nReply with JSON action line(s) only:`
      : `USER REQUEST: ${opts.userGoal}
TURN: ${opts.step}${planBlock}${obsBlock}${notesBlock}

CURRENT PAGE STATE:
${opts.snapshotText}

Respond with strict NDJSON action line(s).`;

    messages.push({
      role: 'user',
      text: userText,
      imageDataUrl: opts.screenshotDataUrl,
    });

    return messages;
  }

  private async requestConfirmation(
    action: AgentAction,
    category: ConfirmRequest['category'],
    reason: string,
    targetSummary: string,
    signal: AbortSignal
  ): Promise<'allow' | 'deny' | 'stop'> {
    const req: ConfirmRequest = {
      id: uid(),
      action,
      category,
      reason,
      targetSummary,
      url: this.state.activeUrl,
      createdAt: Date.now(),
    };
    this.state.pendingConfirm = req;
    this.state.status = 'awaiting_confirm';
    this.state.caption = `Confirm required: ${reason} — say "Allow this", "Deny", or "Stop"`;
    await this.broadcast();
    void this.speakCb(`Please confirm before I ${targetSummary}. Say allow this, deny, or stop.`, false);

    return new Promise<'allow' | 'deny' | 'stop'>((resolve) => {
      const onAbort = () => {
        this.confirmResolver = null;
        this.state.pendingConfirm = null;
        resolve('stop');
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.confirmResolver = (decision) => {
        signal.removeEventListener('abort', onAbort);
        this.state.pendingConfirm = null;
        resolve(decision);
      };
    });
  }

  private async executeAction(
    action: AgentAction,
    mode: AgentMode,
    signal: AbortSignal
  ): Promise<ActionExecResult> {
    if (signal.aborted) return { ok: false, message: 'Aborted' };
    const tabId = this.state.activeTabId;

    // Browser-level navigation & tab actions handled directly in background worker
    if (action.type === 'navigate') {
      if (tabId === null) return { ok: false, message: 'No active tab' };
      await chrome.tabs.update(tabId, { url: action.url });
      await waitForTabComplete(tabId);
      const updated = await chrome.tabs.get(tabId);
      this.state.activeUrl = updated.url ?? action.url;
      await ensureContentScript(tabId, updated.url);
      if (this.state.overlayVisible) {
        await sendToTab(tabId, { type: 'CONTENT_SET_OVERLAY', visible: true });
      }
      return { ok: true, message: `Navigated to ${this.state.activeUrl}` };
    }

    if (action.type === 'go_back') {
      if (tabId === null) return { ok: false, message: 'No active tab' };
      await chrome.tabs.goBack(tabId);
      await waitForTabComplete(tabId);
      const updated = await chrome.tabs.get(tabId);
      this.state.activeUrl = updated.url ?? '';
      await ensureContentScript(tabId, updated.url);
      return { ok: true, message: 'Went back' };
    }

    if (action.type === 'go_forward') {
      if (tabId === null) return { ok: false, message: 'No active tab' };
      await chrome.tabs.goForward(tabId);
      await waitForTabComplete(tabId);
      const updated = await chrome.tabs.get(tabId);
      this.state.activeUrl = updated.url ?? '';
      await ensureContentScript(tabId, updated.url);
      return { ok: true, message: 'Went forward' };
    }

    if (action.type === 'reload') {
      if (tabId === null) return { ok: false, message: 'No active tab' };
      await chrome.tabs.reload(tabId);
      await waitForTabComplete(tabId);
      const updated = await chrome.tabs.get(tabId);
      this.state.activeUrl = updated.url ?? '';
      await ensureContentScript(tabId, updated.url);
      return { ok: true, message: 'Reloaded tab' };
    }

    if (action.type === 'new_tab') {
      this.previousTabId = tabId;
      const created = await chrome.tabs.create({ url: action.url || 'about:blank', active: true });
      if (created.id !== undefined) {
        this.state.activeTabId = created.id;
        if (action.url) {
          await waitForTabComplete(created.id);
          const refreshed = await chrome.tabs.get(created.id);
          this.state.activeUrl = refreshed.url ?? action.url;
          await ensureContentScript(created.id, refreshed.url);
          if (this.state.overlayVisible) {
            await sendToTab(created.id, { type: 'CONTENT_SET_OVERLAY', visible: true });
          }
        }
      }
      return { ok: true, message: `Opened new tab${action.url ? `: ${action.url}` : ''}` };
    }

    if (action.type === 'split_screen') {
      const currentTab = tabId !== null ? await chrome.tabs.get(tabId).catch(() => null) : null;
      const targetTabId = action.tabId ?? (this.previousTabId && this.previousTabId !== tabId ? this.previousTabId : null);
      if (!currentTab || targetTabId === null || targetTabId === currentTab.id) {
        return { ok: false, message: 'Open a second tab first before calling split_screen.' };
      }
      const leftWin = await chrome.windows.get(currentTab.windowId);
      // On macOS, exiting fullscreen must finish in its own update call before setting bounds
      if (leftWin.state === 'fullscreen' || leftWin.state === 'maximized') {
        await chrome.windows.update(leftWin.id!, { state: 'normal' });
        await new Promise((r) => setTimeout(r, 300));
      }
      const normalWin = await chrome.windows.get(leftWin.id!);
      const baseLeft = normalWin.left ?? 0;
      const baseTop = normalWin.top ?? 0;
      const totalWidth = Math.max(960, normalWin.width ?? 1440);
      const totalHeight = Math.max(600, normalWin.height ?? 900);
      const halfW = Math.floor(totalWidth / 2);

      // Move the OTHER tab (e.g. source YouTube tab) to left half, current active tab (e.g. Google Docs) stays on right half
      const rightTabId = currentTab.id!;
      await chrome.windows.update(normalWin.id!, {
        state: 'normal',
        left: baseLeft + halfW,
        top: baseTop,
        width: totalWidth - halfW,
        height: totalHeight,
      });
      await chrome.windows.create({
        tabId: targetTabId,
        left: baseLeft,
        top: baseTop,
        width: halfW,
        height: totalHeight,
        focused: false,
      });
      this.state.activeTabId = rightTabId;
      return { ok: true, message: 'Split screen side-by-side (left & right windows)' };
    }

    if (action.type === 'switch_tab') {
      const target = await chrome.tabs.update(action.tabId, { active: true });
      if (target?.id !== undefined) {
        this.state.activeTabId = target.id;
        this.state.activeUrl = target.url ?? '';
        await ensureContentScript(target.id, target.url);
        if (this.state.overlayVisible) {
          await sendToTab(target.id, { type: 'CONTENT_SET_OVERLAY', visible: true });
        }
      }
      return { ok: true, message: `Switched to tab ${action.tabId}` };
    }

    if (action.type === 'close_tab') {
      const toClose = action.tabId ?? tabId;
      if (toClose === null) return { ok: false, message: 'No tab to close' };
      await chrome.tabs.remove(toClose);
      const nextActive = await getActiveTab();
      this.state.activeTabId = nextActive?.id ?? null;
      this.state.activeUrl = nextActive?.url ?? '';
      return { ok: true, message: `Closed tab ${toClose}` };
    }

    if (action.type === 'wait') {
      const ms = Math.max(100, Math.min(5000, action.ms ?? 700));
      await new Promise((r) => setTimeout(r, ms));
      return { ok: true, message: `Waited ${ms}ms` };
    }

    if (action.type === 'zoom') {
      if (tabId === null) return { ok: false, message: 'No active tab' };
      const ladder = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
      const current = await chrome.tabs.getZoom(tabId).catch(() => 1);
      let targetZoom = 1;
      if (action.factor !== undefined && Number.isFinite(action.factor)) {
        targetZoom = Math.max(0.5, Math.min(3, action.factor));
      } else if (action.direction === 'reset') {
        targetZoom = 1;
      } else if (action.direction === 'out') {
        targetZoom = [...ladder].reverse().find((z) => z < current - 0.02) ?? 0.5;
      } else {
        targetZoom = ladder.find((z) => z > current + 0.02) ?? 3;
      }
      await chrome.tabs.setZoom(tabId, targetZoom);
      return { ok: true, message: `Zoomed page to ${Math.round(targetZoom * 100)}%` };
    }

    if (action.type === 'generate_image') {
      const settings = await loadSettings();
      const apiKey = settings.providers.gemini.apiKey.trim();
      const model = settings.tuning.imageModel || 'gemini-nano-banana-3';
      try {
        const gen = await generateNanoBananaImage({
          apiKey,
          baseUrl: settings.providers.gemini.baseUrl,
          model,
          prompt: action.prompt,
          signal,
        });
        this.state.lastGeneratedMedia = {
          dataUrl: gen.dataUrl,
          prompt: action.prompt,
          kind: 'nano-banana',
          createdAt: Date.now(),
        };
        await this.persist();
        await this.broadcast(settings);

        if (action.paste !== false && tabId !== null) {
          const ready = await ensureContentScript(tabId, this.state.activeUrl);
          if (ready) {
            const pasted = await sendToTab<ActionExecResult>(tabId, {
              type: 'CONTENT_PASTE_IMAGE',
              dataUrl: gen.dataUrl,
              filename: 'vectra-nano-banana.png',
            });
            if (pasted?.ok) {
              return {
                ok: true,
                message: `Generated image via ${model} — ${pasted.message}`,
              };
            }
          }
        }
        return {
          ok: true,
          message: `Generated image via ${model} — use Copy, Paste, or Download in the Side Panel card`,
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }

    if (action.type === 'draw_diagram') {
      const cleanSvg = sanitizeSvg(action.svg);
      if (!cleanSvg) {
        return { ok: false, message: 'Diagram SVG was empty or invalid.' };
      }
      const dataUrl = svgToDataUrl(cleanSvg);
      this.state.lastGeneratedMedia = {
        dataUrl,
        prompt: action.title || 'Diagram',
        kind: 'diagram',
        svg: cleanSvg,
        createdAt: Date.now(),
      };
      await this.persist();
      await this.broadcast();

      if (action.paste !== false && tabId !== null) {
        const ready = await ensureContentScript(tabId, this.state.activeUrl);
        if (ready) {
          const pasted = await sendToTab<ActionExecResult>(tabId, {
            type: 'CONTENT_PASTE_IMAGE',
            dataUrl,
            filename: 'vectra-diagram.png',
            svg: cleanSvg,
          });
          if (pasted?.ok) {
            return {
              ok: true,
              message: `Drew diagram "${action.title || 'Diagram'}" — ${pasted.message}`,
            };
          }
        }
      }
      return {
        ok: true,
        message: `Drew diagram "${action.title || 'Diagram'}" — use Copy, Paste, or Download in the Side Panel card`,
      };
    }

    if (action.type === 'copy_image') {
      if (tabId === null) return { ok: false, message: 'No active tab' };
      const ready = await ensureContentScript(tabId, this.state.activeUrl);
      if (!ready) return { ok: false, message: 'Could not attach to this tab to copy the image.' };
      const info = await sendToTab<{ ok: boolean; url?: string; alt?: string; message?: string }>(tabId, {
        type: 'CONTENT_FIND_IMAGE_URL',
        id: action.id,
        label: action.label,
        x: action.x,
        y: action.y,
      });
      if (!info?.ok || !info.url) {
        return { ok: false, message: info?.message || 'No image found on this page to copy.' };
      }
      try {
        let dataUrl = info.url;
        if (!dataUrl.startsWith('data:')) {
          // Fetch image bytes in MV3 service worker (host_permissions bypasses page CORS restrictions)
          const resp = await fetch(info.url, { signal });
          if (!resp.ok) throw new Error(`HTTP ${resp.status} while downloading image`);
          const blob = await resp.blob();
          const mimeType = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/png';
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          dataUrl = `data:${mimeType};base64,${btoa(binary)}`;
        }
        this.state.lastGeneratedMedia = {
          dataUrl,
          prompt: info.alt || 'Copied image',
          kind: 'nano-banana',
          createdAt: Date.now(),
        };
        await this.persist();
        await this.broadcast();
        const copied = await sendToTab<ActionExecResult>(tabId, {
          type: 'CONTENT_PASTE_IMAGE',
          dataUrl,
          filename: 'vectra-copied-image.png',
          copyOnly: true,
        });
        return copied?.ok
          ? { ok: true, message: copied.message }
          : { ok: true, message: 'Saved image in VECTRA memory — use Paste/Copy in the Side Panel card.' };
      } catch (err) {
        return {
          ok: false,
          message: `Could not copy image from page: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    if (action.type === 'solve_maze') {
      if (tabId === null) return { ok: false, message: 'No active tab' };
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab || !tab.active || isRestrictedBrowserUrl(tab.url)) {
        return {
          ok: false,
          message: 'Keep the maze tab visible on screen so VECTRA can solve it accurately.',
        };
      }
      await ensureContentScript(tabId, tab.url);
      // Clear previous overlay lines so pixel BFS sees only the clean maze image
      await sendToTab(tabId, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
      await new Promise((r) => setTimeout(r, 90));

      try {
        const pngDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
        const resp = await fetch(pngDataUrl);
        const blob = await resp.blob();
        const bitmap = await createImageBitmap(blob);
        const maxW = 900;
        const scale = bitmap.width > maxW ? maxW / bitmap.width : 1;
        const cw = Math.max(1, Math.round(bitmap.width * scale));
        const ch = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = new OffscreenCanvas(cw, ch);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          bitmap.close();
          return { ok: false, message: 'Could not initialize canvas for maze solving.' };
        }
        ctx.drawImage(bitmap, 0, 0, cw, ch);
        bitmap.close();
        const imgData = ctx.getImageData(0, 0, cw, ch);

        const hint =
          action.x !== undefined &&
          action.y !== undefined &&
          action.width !== undefined &&
          action.height !== undefined
            ? { x: action.x, y: action.y, w: action.width, h: action.height }
            : undefined;
        const solved = solveMazeFromImageData(
          { width: cw, height: ch, data: imgData.data },
          hint
        );
        if (!solved.ok) {
          return { ok: false, message: solved.message };
        }
        const drawn = await sendToTab<ActionExecResult>(tabId, {
          type: 'CONTENT_EXEC_ACTION',
          action: {
            type: 'draw_path',
            points: solved.points,
            label: action.label || 'Solved Maze',
            arrows: true,
          },
          mode,
        });
        return drawn?.ok
          ? { ok: true, message: solved.message }
          : { ok: false, message: drawn?.message || 'Solved maze, but could not draw overlay.' };
      } catch (err) {
        return {
          ok: false,
          message: `Maze solver error: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    if (action.type === 'paste_image') {
      return await this.pasteLastGeneratedImage();
    }

    // Content-script actions (click, type, select, hover, scroll, press, write_notes, highlight, arrow, annotate, clear_annotations)
    if (tabId === null) return { ok: false, message: 'No active tab' };
    const effectiveAction: AgentAction =
      action.type === 'write_notes' && !action.text?.trim() && this.savedNotes
        ? { ...action, text: this.savedNotes }
        : action;
    const result = await sendToTab<ActionExecResult>(tabId, {
      type: 'CONTENT_EXEC_ACTION',
      action: effectiveAction,
      mode,
    });
    if (!result) {
      return { ok: false, message: `Tab did not respond to ${action.type}.` };
    }

    // If a click or Enter submit triggered navigation or SPA route update, wait briefly for new content to settle
    if (action.type === 'click' || action.type === 'double_click' || (action.type === 'type' && action.pressEnter)) {
      await new Promise((r) => setTimeout(r, action.type === 'type' && action.pressEnter ? 1500 : 400));
      const updated = await chrome.tabs.get(tabId).catch(() => null);
      if (updated && updated.status === 'loading') {
        await waitForTabComplete(tabId);
        const settled = await chrome.tabs.get(tabId).catch(() => null);
        this.state.activeUrl = settled?.url ?? this.state.activeUrl;
        if (settled && !isRestrictedBrowserUrl(settled.url)) {
          await ensureContentScript(tabId, settled.url);
          if (this.state.overlayVisible) {
            await sendToTab(tabId, { type: 'CONTENT_SET_OVERLAY', visible: true });
          }
        }
      }
    }

    return result;
  }

  private async answerQuestionOnly(
    question: string,
    settings: VectraSettings,
    controller: AbortController
  ): Promise<void> {
    this.state.status = 'thinking';
    this.state.caption = 'Thinking...';
    await this.broadcast(settings);
    try {
      const recentLog = this.state.transcript
        .slice(-12)
        .map((e) => `${e.role.toUpperCase()}: ${e.text}`)
        .join('\n');
      const result = await runLlmTurn({
        provider: settings.activeProvider,
        config: settings.providers[settings.activeProvider],
        messages: [
          {
            role: 'system',
            text: 'You are VECTRA. Answer the user question honestly and concisely in 1-2 plain sentences using the recent action log. Do NOT output JSON actions or click anything.',
          },
          {
            role: 'user',
            text: `RECENT LOG:\n${recentLog}\n\nQUESTION: ${question}`,
          },
        ],
        stream: false,
        temperature: 0.3,
        signal: controller.signal,
        onAction: () => {},
      });
      const reply = result.rawText.trim() || 'I likely picked the wrong link from the sidebar before the search results finished loading.';
      this.state.status = 'idle';
      this.state.caption = reply;
      this.addEntry({ role: 'assistant', text: reply, tabUrl: this.state.activeUrl });
    } catch (err) {
      if (!controller.signal.aborted) {
        this.fail(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (this.abortController === controller) this.abortController = null;
      await this.persist();
      await this.broadcast(settings);
    }
  }

  private async getLivePageElements(
    query?: string
  ): Promise<{ ok: boolean; url: string; title: string; elements: string }> {
    const settings = await loadSettings();
    const tab = await getActiveTab();
    if (!tab?.id) {
      return { ok: false, url: '', title: '', elements: '(No active tab)' };
    }
    if (isRestrictedBrowserUrl(tab.url)) {
      return {
        ok: true,
        url: tab.url ?? '',
        title: tab.title ?? '',
        elements: '(Restricted browser page — use navigate_url to open a website)',
      };
    }
    try {
      const { snapshot } = await captureTabPerception(tab, settings, false);
      const formatted = formatSnapshotForPrompt(
        snapshot,
        [],
        query ? 60 : 40,
        true,
        query
      );
      return {
        ok: true,
        url: snapshot.url,
        title: snapshot.title,
        elements: formatted.slice(0, 3200),
      };
    } catch (err) {
      return {
        ok: false,
        url: tab.url ?? '',
        title: tab.title ?? '',
        elements: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Executes a single tool call sent directly over the Gemini Live Duplex WebSocket.
   * Easy/unambiguous actions (navigate, scroll, keys, split screen, clear) run immediately on Gemini Live 1.
   * Accurate or multi-step tasks (clicking, typing, prompting, forms, notes) delegate to AgentOrchestrator
   * running the user's configured preset model (e.g. gemini-4-hydrogen).
   */
  async executeLiveToolCall(
    name: string,
    args: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const settings = await loadSettings();
    const mode = this.state.mode ?? settings.mode;
    const tab = await getActiveTab();
    if (tab?.id !== undefined) {
      this.state.activeTabId = tab.id;
      this.state.activeUrl = tab.url ?? '';
    }

    const route = resolveLiveToolRoute(name, args);

    if (route.kind === 'inspect') {
      const page = await this.getLivePageElements(route.query);
      return {
        ok: page.ok,
        message: page.ok
          ? 'Read-only snapshot ready. For clicking or typing, call delegate_task with the exact user goal.'
          : page.elements,
        url: page.url,
        title: page.title,
        elements: page.elements,
      };
    }

    if (route.kind === 'delegate') {
      if (!route.task) {
        return { ok: false, message: `Unsupported or empty delegated task from tool: ${name}` };
      }
      const presetModel = settings.providers[settings.activeProvider].model;
      this.addEntry({
        role: 'system',
        text: `Live -> ${presetModel}: ${route.redirectedFrom ? `routed ${route.redirectedFrom} for accuracy` : 'handling task'}`,
        status: 'info',
      });
      await this.broadcast(settings);

      // Pass undefined for modeOverride so startPrompt auto-switches between Drive and Guide
      await this.startPrompt(route.task, undefined, 'voice');

      const finalStatus = this.state.status;
      const finalCaption = this.state.caption;
      const ok = finalStatus !== 'error' && finalStatus !== 'stopped';
      const summary = this.state.lastError || finalCaption || 'Task finished.';
      if (this.state.isVoiceActive && finalStatus === 'idle') {
        this.state.status = 'listening';
        await this.broadcast(settings);
      }
      return {
        ok,
        status: finalStatus,
        delegatedTo: presetModel,
        message: summary,
      };
    }

    let action: AgentAction | null = null;
    switch (route.name) {
      case 'scroll_page': {
        const dir = typeof args.direction === 'string' ? args.direction.toLowerCase() : 'down';
        if (['up', 'down', 'left', 'right', 'top', 'bottom'].includes(dir)) {
          action = {
            type: 'scroll',
            direction: dir as 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom',
          };
        }
        break;
      }
      case 'zoom_page': {
        const dir = typeof args.direction === 'string' ? args.direction.toLowerCase() : 'in';
        if (dir === 'in' || dir === 'out' || dir === 'reset') {
          action = { type: 'zoom', direction: dir };
        }
        break;
      }
      case 'navigate_url':
        if (typeof args.url === 'string' && args.url.trim()) {
          const url = /^https?:\/\//i.test(args.url.trim())
            ? args.url.trim()
            : `https://${args.url.trim()}`;
          action = { type: 'navigate', url };
        }
        break;
      case 'press_key':
        if (typeof args.key === 'string' && args.key.trim()) {
          action = { type: 'press', key: args.key.trim() };
        }
        break;
      case 'clear_annotations':
        action = { type: 'clear_annotations' };
        break;
      case 'split_screen':
        action = { type: 'split_screen' };
        break;
    }

    if (!action) {
      return { ok: false, message: `Unsupported or invalid live tool call: ${name}` };
    }
    if (mode === 'guide' && !isGuideModeAllowed(action)) {
      return { ok: false, message: 'Skipped: Guide mode does not click or mutate pages.' };
    }

    const blocked = this.state.activeUrl
      ? isUrlBlocked(this.state.activeUrl, settings.safety.domainBlocklist)
      : null;
    if (blocked && !isRestrictedBrowserUrl(this.state.activeUrl)) {
      return { ok: false, message: blocked };
    }

    const risk = classifyActionRisk(action, settings.safety, { currentUrl: this.state.activeUrl });
    if (risk.requiresConfirm && risk.category && risk.reason) {
      const controller = new AbortController();
      this.abortController = controller;
      const decision = await this.requestConfirmation(
        action,
        risk.category,
        risk.reason,
        risk.targetSummary ?? action.type,
        controller.signal
      );
      if (this.abortController === controller) this.abortController = null;
      if (decision !== 'allow') {
        return { ok: false, message: `Action ${decision === 'stop' ? 'stopped' : 'denied'} by user.` };
      }
    }

    this.state.status = 'acting';
    this.state.caption = this.describeAction(action);
    await this.broadcast(settings);

    const execController = new AbortController();
    const res = await this.executeAction(action, mode, execController.signal);
    if (action.type === 'clear_annotations') {
      this.state.annotationsCount = 0;
    }
    this.addEntry({
      role: 'action',
      text: res.message,
      status: res.ok ? 'ok' : 'error',
      actionType: action.type,
      tabUrl: this.state.activeUrl,
    });
    this.state.status = 'listening';
    this.state.caption = res.message;
    await this.persist();
    await this.broadcast(settings);

    return { ok: res.ok, message: res.message };
  }

  private describeAction(action: AgentAction, el?: DomElementInfo): string {
    const actionLabel = 'label' in action && typeof action.label === 'string' ? action.label : '';
    const label = el?.text || el?.ariaLabel || el?.placeholder || actionLabel || '';
    const short = label ? `"${label.slice(0, 42)}"` : 'id' in action && action.id !== undefined ? `#${action.id}` : '';
    switch (action.type) {
      case 'click':
        return `Clicking ${short || 'element'}...`;
      case 'double_click':
        return `Double-clicking ${short || 'element'}...`;
      case 'type':
        return `Typing into ${short || 'field'}...`;
      case 'select':
        return `Selecting "${action.value}" in ${short}...`;
      case 'hover':
        return `Hovering over ${short}...`;
      case 'scroll':
        return `Scrolling ${action.direction}...`;
      case 'zoom':
        return `Zooming ${action.direction ?? `${Math.round((action.factor ?? 1) * 100)}%`}...`;
      case 'press':
        return `Pressing ${action.key}...`;
      case 'highlight':
        return `Highlighting ${action.label || short}...`;
      case 'arrow':
        return `Pointing to ${action.label || short}...`;
      case 'annotate':
        return `Annotating: ${(action.title || action.text).slice(0, 48)}`;
      case 'find_text':
        return `Locating "${action.text.slice(0, 36)}" on page...`;
      case 'draw_path':
        return `Drawing directional path${action.label ? `: ${action.label}` : ''}...`;
      case 'solve_maze':
        return 'Solving maze accurately...';
      case 'clear_annotations':
        return 'Clearing visual guides...';
      case 'split_screen':
        return 'Splitting tabs side-by-side...';
      case 'write_notes':
        return 'Inserting notes into document...';
      case 'save_notes':
        return 'Saving notes...';
      case 'drag':
        return `Drawing ${action.tool ?? 'stroke'} on canvas...`;
      case 'draw_stroke':
        return `Drawing ${action.tool ?? 'pen'} stroke...`;
      case 'draw_shapes':
        return `Drawing ${action.shapes.length} shape(s) on canvas...`;
      case 'generate_image':
        return 'Generating image via Gemini Nano Banana...';
      case 'draw_diagram':
        return `Drawing diagram${action.title ? `: ${action.title.slice(0, 36)}` : ''}...`;
      case 'copy_image':
        return 'Copying image from page...';
      case 'paste_image':
        return 'Pasting generated image...';
      default:
        return action.type;
    }
  }

  private fail(message: string): void {
    this.state.status = 'error';
    this.state.lastError = message;
    this.state.caption = message;
    this.addEntry({ role: 'system', text: message, status: 'error' });
    void this.broadcast();
  }

  private addEntry(entry: Omit<TranscriptEntry, 'id' | 'timestamp'>): void {
    this.state.transcript.push({
      ...entry,
      id: uid(),
      timestamp: Date.now(),
    });
    if (this.state.transcript.length > 100) {
      this.state.transcript = this.state.transcript.slice(-100);
    }
  }

  private async persist(): Promise<void> {
    try {
      await chrome.storage.session.set({
        [SESSION_KEY]: {
          transcript: this.state.transcript.slice(-80),
          overlayVisible: this.state.overlayVisible,
          activeTabId: this.state.activeTabId,
        },
      });
    } catch {
      // ignore if session storage unavailable
    }
  }

  async broadcast(settingsOverride?: VectraSettings): Promise<void> {
    const snapshotState = this.getState();
    const partialSettings = settingsOverride
      ? {
          mode: settingsOverride.mode,
          voice: settingsOverride.voice,
          safety: settingsOverride.safety,
          tuning: settingsOverride.tuning,
        }
      : undefined;

    // Broadcast to active tab content script AND clear stale borders on any previously-synced tabs
    const isInactive =
      !snapshotState.overlayVisible ||
      snapshotState.status === 'idle' ||
      snapshotState.status === 'stopped' ||
      snapshotState.status === 'paused' ||
      snapshotState.status === 'error';

    if (this.state.activeTabId !== null) {
      this.syncedTabIds.add(this.state.activeTabId);
      void sendToTab(this.state.activeTabId, {
        type: 'CONTENT_STATE_SYNC',
        state: snapshotState,
        settings: partialSettings,
      });
    }

    for (const tid of Array.from(this.syncedTabIds)) {
      if (tid === this.state.activeTabId) continue;
      if (isInactive) {
        void sendToTab(tid, {
          type: 'CONTENT_STATE_SYNC',
          state: { ...snapshotState, status: 'idle', overlayVisible: false },
          settings: partialSettings,
        });
        this.syncedTabIds.delete(tid);
      }
    }

    if (isInactive) {
      // Sweep all open tabs so even tabs synced before a service-worker restart drop their white border
      chrome.tabs
        .query({})
        .then((tabs) => {
          for (const t of tabs) {
            if (t.id === undefined || t.id === this.state.activeTabId || isRestrictedBrowserUrl(t.url)) continue;
            void sendToTab(t.id, {
              type: 'CONTENT_STATE_SYNC',
              state: { ...snapshotState, status: 'idle', overlayVisible: false },
            });
          }
        })
        .catch(() => {});
    }

    // Broadcast to extension pages (Side Panel, Options)
    try {
      await chrome.runtime.sendMessage({
        type: 'CONTENT_STATE_SYNC',
        state: snapshotState,
        settings: partialSettings,
      });
    } catch {
      // No open extension UI listeners — normal
    }
  }

  setStatus(status: AgentStatus, caption?: string): void {
    this.state.status = status;
    if (caption !== undefined) this.state.caption = caption;
    void this.broadcast();
  }

  /** Executes a studio-grade preset diagram locally via native Excalidraw clipboard (~40ms, 0 LLM tokens). */
  async runPresetDiagram(kind: PresetDiagramKind): Promise<void> {
    const tab = await getActiveTab();
    if (!tab?.id || isRestrictedBrowserUrl(tab.url)) {
      this.fail('Open Excalidraw (excalidraw.com) to drop an editable diagram.');
      return;
    }
    this.state.activeTabId = tab.id;
    this.state.activeUrl = tab.url ?? '';
    this.state.mode = 'drive';
    this.state.status = 'acting';
    const preset = buildPresetShapes(kind);
    this.state.caption = `Placing ${preset.title}...`;
    await this.broadcast();

    const t0 = performance.now();
    const res = await this.executeAction(
      { type: 'draw_shapes', shapes: preset.shapes, clearCanvas: true, reason: preset.title },
      'drive',
      new AbortController().signal
    );
    const ms = Math.max(1, Math.round(performance.now() - t0));
    this.state.lastStepMs = ms;
    this.state.metrics = recordActionMetric(
      this.state.metrics ?? createEmptyMetrics(),
      'draw_shapes',
      res.ok,
      ms
    );
    this.state.status = res.ok ? 'idle' : 'error';
    this.state.caption = res.message;
    this.addEntry({
      role: 'action',
      text: `${preset.title} — ${res.message} (${ms}ms)`,
      status: res.ok ? 'ok' : 'error',
      actionType: 'draw_shapes',
      tabUrl: this.state.activeUrl,
    });
    await this.persist();
    await this.broadcast();
  }

  /** Runs the exact pixel BFS maze solver directly on the visible tab (~40ms, 0 LLM tokens). */
  async solveVisibleMazeNow(): Promise<void> {
    const tab = await getActiveTab();
    if (!tab?.id || isRestrictedBrowserUrl(tab.url)) {
      this.fail('Open a tab showing a maze image first.');
      return;
    }
    this.state.activeTabId = tab.id;
    this.state.activeUrl = tab.url ?? '';
    this.state.mode = 'guide';
    this.state.status = 'guiding';
    this.state.caption = 'Solving maze with exact pixel BFS...';
    await this.broadcast();

    const t0 = performance.now();
    const res = await this.executeAction(
      { type: 'solve_maze', label: 'Solved Maze' },
      'guide',
      new AbortController().signal
    );
    const ms = Math.max(1, Math.round(performance.now() - t0));
    this.state.lastStepMs = ms;
    this.state.metrics = recordActionMetric(
      this.state.metrics ?? createEmptyMetrics(),
      'solve_maze',
      res.ok,
      ms
    );
    if (res.ok) this.state.annotationsCount++;
    this.state.status = res.ok ? 'idle' : 'error';
    this.state.caption = res.message;
    this.addEntry({
      role: 'action',
      text: `${res.message} (${ms}ms)`,
      status: res.ok ? 'ok' : 'error',
      actionType: 'solve_maze',
      tabUrl: this.state.activeUrl,
    });
    await this.persist();
    await this.broadcast();
  }

  async resumeFromHandoff(): Promise<void> {
    const handoff = this.state.pendingHandoff;
    if (!handoff) return;
    this.state.pendingHandoff = null;
    if (this.state.activeTabId !== null) {
      void sendToTab(this.state.activeTabId, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
    }
    await this.startPrompt(handoff.resumeGoal, 'drive', 'text');
  }

  async dismissHandoff(): Promise<void> {
    this.state.pendingHandoff = null;
    this.state.status = 'idle';
    this.state.caption = 'Cancelled handoff.';
    if (this.state.activeTabId !== null) {
      void sendToTab(this.state.activeTabId, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
    }
    await this.broadcast();
  }

  /** Keeps activeTabId/activeUrl current when switching tabs so Side Panel suggestions match the live page. */
  syncActiveTabMeta(tabId: number, url?: string): void {
    const nextUrl = url ?? '';
    if (this.state.activeTabId === tabId && this.state.activeUrl === nextUrl) return;
    // Never overwrite the tracked tab mid-execution of a background Drive task
    if (
      this.state.status === 'acting' ||
      this.state.status === 'thinking' ||
      this.state.status === 'awaiting_confirm'
    ) {
      return;
    }
    this.state.activeTabId = tabId;
    this.state.activeUrl = nextUrl;
    void this.broadcast();
  }
}
