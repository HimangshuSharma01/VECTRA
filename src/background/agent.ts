import { resolveLiveToolRoute } from '../shared/live-router';
import { runLlmTurn } from '../shared/llm';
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
      lastScreenshotDataUrl: null,
    };
  }

  async init(): Promise<void> {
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
    const targetTabId = tabId ?? (await getActiveTab())?.id ?? this.state.activeTabId;
    if (targetTabId !== null && targetTabId !== undefined) {
      const tab = await chrome.tabs.get(targetTabId).catch(() => null);
      if (tab && !isRestrictedBrowserUrl(tab.url)) {
        await ensureContentScript(targetTabId, tab.url);
        await sendToTab(targetTabId, { type: 'CONTENT_SET_OVERLAY', visible });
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
    this.state.lastScreenshotDataUrl = null;
    await this.persist();
    await this.broadcast();
  }

  async clearAnnotations(): Promise<void> {
    this.state.annotationsCount = 0;
    const tab = await getActiveTab();
    if (tab?.id !== undefined) {
      await sendToTab(tab.id, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
    }
    await this.broadcast();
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
    const mode = modeOverride ?? this.state.mode ?? settings.mode;
    this.state.mode = mode;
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

    // Break the user's request into N concrete ordered steps automatically
    this.state.planSteps = decomposeGoalIntoSteps(userGoal).map((text) => ({ text, done: false }));
    await this.broadcast(settings);

    try {
      const limit = settings.tuning.maxSteps > 0 ? settings.tuning.maxSteps : Number.POSITIVE_INFINITY;
      for (let step = 1; step <= limit; step++) {
        if (controller.signal.aborted) break;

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
          mode,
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
            if (mode === 'guide' && !isGuideModeAllowed(action)) {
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
              // 2. Never accept "done" while planned sub-steps are still unfinished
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
              // Mark remaining steps done only on final verified completion (or safety fallback)
              this.state.planSteps = this.state.planSteps.map((s) => ({ ...s, done: true }));
              taskDone = true;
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
              action.type === 'highlight' || action.type === 'arrow' || action.type === 'annotate'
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

            const execResult = await this.executeAction(action, mode, controller.signal);
            executedAnyAction = true;
            if (!execResult.ok) {
              turnFailed = true;
            } else {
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
            if (action.type === 'highlight' || action.type === 'arrow' || action.type === 'annotate') {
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
        text: buildSystemPrompt(opts.mode, opts.settings.customSystemPrompt, opts.compact),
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
        ? `\n\n${formatPlanForPrompt(this.state.planSteps)}`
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
    this.state.caption = `Confirm required: ${reason}`;
    await this.broadcast();
    void this.speakCb(`Please confirm before I ${targetSummary}.`, false);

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

      await this.startPrompt(route.task, mode, 'voice');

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
      case 'press':
        return `Pressing ${action.key}...`;
      case 'highlight':
        return `Highlighting ${action.label || short}...`;
      case 'arrow':
        return `Pointing to ${action.label || short}...`;
      case 'annotate':
        return `Annotating: ${action.text.slice(0, 48)}`;
      case 'clear_annotations':
        return 'Clearing visual guides...';
      case 'split_screen':
        return 'Splitting tabs side-by-side...';
      case 'write_notes':
        return 'Inserting notes into document...';
      case 'save_notes':
        return 'Saving notes...';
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

    // Broadcast to active tab content script
    if (this.state.activeTabId !== null) {
      void sendToTab(this.state.activeTabId, {
        type: 'CONTENT_STATE_SYNC',
        state: snapshotState,
        settings: partialSettings,
      });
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
}
