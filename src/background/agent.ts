import { CheckpointManager, isUndoCommand } from '../shared/checkpoints';
import {
  appendAuditEntry,
  evaluateEnterprisePolicy,
  verifyAuditChain,
  type AuditEntry,
} from '../shared/enterprise';
import { buildPresetShapes, type PresetDiagramKind } from '../shared/excalidraw';
import { buildFallbackChain, isRateLimitOrTransientError } from '../shared/fallback';
import { detectHumanHandoff } from '../shared/handoff';
import {
  detectHostOsFromHint,
  formatHostOsLabel,
  resolveBrowserShortcut,
  type HostOs,
} from '../shared/keyboard';
import { resolveLiveToolRoute } from '../shared/live-router';
import { runLlmTurn } from '../shared/llm';
import {
  createWorkflowMacro,
  estimateMacroTokensSaved,
  loadWorkflowMacros,
  renameWorkflowMacroInList,
  sanitizeActionForMacro,
  saveWorkflowMacros,
  type MacroStep,
  type WorkflowMacro,
} from '../shared/macros';
import { parseTranslationRequest } from '../shared/quiet-mode';
import { solveMazeFromImageData } from '../shared/maze-solver';
import {
  generateNanoBananaImage,
  sanitizeSvg,
  shouldClearCanvasBeforeRedraw,
  svgToDataUrl,
} from '../shared/media';
import {
  inferAgentModeFromPrompt,
  inferStepMode,
  resolvePureModeSwitchIntent,
} from '../shared/mode-router';
import { FAST_GEMINI_MODEL } from '../shared/model-router';
import {
  HYDROGEN_WORKER_TIMEOUT_MS,
  MAX_SUPERVISOR_CALLS_PER_TASK,
  SUPERVISOR_FALLBACK_MODEL,
  SUPERVISOR_MODEL,
  SUPERVISOR_TIMEOUT_MS,
  buildSupervisorAuditMessages,
  buildSupervisorCorrectionMessages,
  buildSupervisorPlanMessages,
  parseSupervisorAudit,
  parseSupervisorReply,
  shouldAuditWithHydrogen,
  shouldCallSupervisor,
  type SupervisorAuditResult,
} from '../shared/supervisor';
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
  matchOpenTab,
  resolveDirectNavigationIntent,
  resolveMultiTabIntent,
  resolveSplitViewIntent,
  resolveTabSwitchIntent,
} from '../shared/protocol';
import { classifyActionRisk, isRestrictedBrowserUrl, isUrlBlocked } from '../shared/safety';
import {
  buildSelectorFingerprint,
  loadSelectorMemory,
  saveSelectorMemory,
  upsertFingerprint,
  type SelectorFingerprint,
} from '../shared/selector-memory';
import { detectSensitiveFieldForAudio } from '../shared/sensitive-audio';
import { SensitiveVault } from '../shared/sensitive-vault';
import { loadSettings, updateSettings } from '../shared/storage';
import { createEmptyMetrics, recordActionMetric } from '../shared/telemetry';
import { computeStateSignature, verifyActionEffect } from '../shared/verifier';
import type { DockAnchor } from '../shared/overlay-dock';
import type {
  ActionExecResult,
  AgentAction,
  AgentMode,
  AgentStatus,
  ConfirmRequest,
  DomElementInfo,
  LlmMessage,
  MediaAttachment,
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
import { clickSubFrameByLabel, inspectSubFrames } from './frame-bridge';

const SESSION_KEY = 'vectra_session_v1';
const DOCK_ANCHOR_KEY = 'vectra_dock_anchor_v1';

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
  private sensitiveVault = new SensitiveVault();
  private checkpoints = new CheckpointManager(20);
  private macros: WorkflowMacro[] = [];
  private lastRunMacroSteps: MacroStep[] = [];
  private lastRunStartUrl = '';
  private lastRunGoal = '';
  private selectorMemory: SelectorFingerprint[] = [];
  private auditChain: AuditEntry[] = [];
  private liveAudioMutedForPrivacy = false;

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
      const saved = await chrome.storage.session.get([SESSION_KEY, DOCK_ANCHOR_KEY]);
      const data = saved[SESSION_KEY] as Partial<SessionState> | undefined;
      if (data) {
        if (Array.isArray(data.transcript)) this.state.transcript = data.transcript.slice(-80);
        if (typeof data.overlayVisible === 'boolean') this.state.overlayVisible = data.overlayVisible;
        if (typeof data.activeTabId === 'number') this.state.activeTabId = data.activeTabId;
      }
      const savedDock = saved[DOCK_ANCHOR_KEY] as DockAnchor | undefined;
      if (savedDock && typeof savedDock.zone === 'string' && typeof savedDock.orientation === 'string') {
        this.state.dockAnchor = savedDock;
      }
    } catch {
      // session storage optional
    }

    const tab = await getActiveTab();
    if (tab?.id !== undefined) {
      this.state.activeTabId = tab.id;
      this.state.activeUrl = tab.url ?? '';
    }
    this.macros = await loadWorkflowMacros();
    this.selectorMemory = await loadSelectorMemory();
    this.syncAuxStateFields();
  }

  private syncAuxStateFields(): void {
    this.state.undoAvailable = this.checkpoints.size;
    this.state.lastRunRecordableSteps = this.lastRunMacroSteps.length;
    this.state.liveAudioMutedForPrivacy = this.liveAudioMutedForPrivacy;
    this.state.auditChainCount = this.auditChain.length;
    this.state.macros = this.macros.map((m) => ({
      id: m.id,
      name: m.name,
      hostPattern: m.hostPattern,
      stepCount: m.steps.length,
      runCount: m.runCount,
      estimatedTokensSaved: m.estimatedTokensSaved,
    }));
  }

  private async setLiveAudioPrivacyMute(muted: boolean, reason?: string): Promise<void> {
    if (this.liveAudioMutedForPrivacy === muted) return;
    this.liveAudioMutedForPrivacy = muted;
    this.state.liveAudioMutedForPrivacy = muted;
    await chrome.runtime.sendMessage({ type: 'OFFSCREEN_SET_GEMINI_LIVE_MUTED', muted }).catch(() => {});
    if (muted && reason) {
      this.addEntry({ role: 'system', text: reason, status: 'info' });
    }
  }

  getAuditChain(): AuditEntry[] {
    return [...this.auditChain];
  }

  async verifyAuditIntegrity(): Promise<{ valid: boolean; count: number; brokenAtSeq?: number }> {
    const res = await verifyAuditChain(this.auditChain);
    this.state.auditChainValid = res.valid;
    this.state.auditChainCount = this.auditChain.length;
    const msg = res.valid
      ? `Audit chain verified (${this.auditChain.length} SHA-256 linked entries — untampered).`
      : `Audit chain integrity warning at entry #${res.brokenAtSeq}.`;
    this.addEntry({ role: 'system', text: msg, status: res.valid ? 'ok' : 'error' });
    await this.broadcast();
    return { valid: res.valid, count: this.auditChain.length, brokenAtSeq: res.brokenAtSeq };
  }

  async saveLastRunAsMacro(customName?: string): Promise<{ ok: boolean; message: string }> {
    const macro = createWorkflowMacro({
      name: customName?.trim() || this.lastRunGoal.slice(0, 48) || 'Saved workflow',
      startUrl: this.lastRunStartUrl || this.state.activeUrl,
      steps: this.lastRunMacroSteps,
    });
    if (!macro) {
      return { ok: false, message: 'No recordable non-sensitive Drive steps from the last run yet.' };
    }
    this.macros = [macro, ...this.macros].slice(0, 40);
    await saveWorkflowMacros(this.macros);
    this.syncAuxStateFields();
    this.addEntry({
      role: 'system',
      text: `Saved 0-token workflow "${macro.name}" (${macro.steps.length} steps).`,
      status: 'ok',
    });
    await this.broadcast();
    return { ok: true, message: `Saved "${macro.name}"` };
  }

  async renameMacro(id: string, name: string): Promise<void> {
    this.macros = renameWorkflowMacroInList(this.macros, id, name);
    await saveWorkflowMacros(this.macros);
    this.syncAuxStateFields();
    await this.broadcast();
  }

  async deleteMacro(id: string): Promise<void> {
    this.macros = this.macros.filter((m) => m.id !== id);
    await saveWorkflowMacros(this.macros);
    this.syncAuxStateFields();
    await this.broadcast();
  }

  async runMacro(id: string): Promise<void> {
    const macro = this.macros.find((m) => m.id === id);
    if (!macro) {
      this.fail('Workflow not found.');
      return;
    }
    const tab = await getActiveTab();
    if (!tab?.id) {
      this.fail('No active browser tab found.');
      return;
    }
    this.state.activeTabId = tab.id;
    this.state.activeUrl = tab.url ?? '';
    this.state.mode = 'drive';
    this.state.status = 'acting';
    this.state.caption = `Replaying "${macro.name}" (0 tokens)...`;
    await this.broadcast();

    const controller = new AbortController();
    this.abortController = controller;
    let passed = 0;
    try {
      for (let i = 0; i < macro.steps.length; i++) {
        if (controller.signal.aborted) break;
        const step = macro.steps[i]!;
        const t0 = performance.now();
        const res = await this.executeAction(step.action, 'drive', controller.signal);
        const ms = Math.max(1, Math.round(performance.now() - t0));
        this.state.lastStepMs = ms;
        this.state.metrics = recordActionMetric(
          this.state.metrics ?? createEmptyMetrics(),
          step.action.type,
          res.ok,
          ms
        );
        this.addEntry({
          role: 'action',
          text: `[0-tok ${i + 1}/${macro.steps.length}] ${res.message}`,
          status: res.ok ? 'ok' : 'error',
          actionType: step.action.type,
          tabUrl: this.state.activeUrl,
        });
        if (!res.ok) {
          this.state.caption = `Step ${i + 1} failed — falling back to AI self-heal...`;
          await this.broadcast();
          if (this.abortController === controller) this.abortController = null;
          await this.startPrompt(
            `Continue workflow "${macro.name}" from step ${i + 1}: ${step.label}. Previous error: ${res.message}`,
            'drive',
            'text'
          );
          return;
        }
        passed++;
        await new Promise((r) => setTimeout(r, 180));
      }
      const savedTokens = estimateMacroTokensSaved(passed);
      macro.runCount += 1;
      macro.lastRunAt = Date.now();
      macro.estimatedTokensSaved += savedTokens;
      await saveWorkflowMacros(this.macros);
      const prevM = this.state.metrics ?? createEmptyMetrics();
      this.state.metrics = {
        ...prevM,
        macroTokensSaved: (prevM.macroTokensSaved ?? 0) + savedTokens,
      };
      this.syncAuxStateFields();
      this.state.status = 'idle';
      this.state.caption = `Replayed "${macro.name}" (${passed}/${macro.steps.length} steps, ~${savedTokens} tokens saved).`;
      this.addEntry({ role: 'system', text: this.state.caption, status: 'ok' });
    } finally {
      if (this.abortController === controller) this.abortController = null;
      await this.broadcast();
    }
  }

  async undoLastCheckpoint(): Promise<void> {
    const cp = this.checkpoints.pop();
    if (!cp) {
      this.addEntry({ role: 'system', text: 'Nothing to undo yet.', status: 'info' });
      await this.broadcast();
      return;
    }
    this.syncAuxStateFields();
    const tabId = cp.tabId ?? this.state.activeTabId;
    const ctrl = new AbortController();
    let msg = `Undid "${cp.label}".`;
    if (cp.kind === 'notes') {
      this.savedNotes = cp.previousNotes;
      msg = `Restored previous saved notes (${cp.previousNotes.length} chars).`;
    } else if (cp.kind === 'canvas' && tabId !== null) {
      await this.executeAction({ type: 'press', key: 'z', modifiers: ['meta'] }, 'drive', ctrl.signal);
      msg = 'Sent Undo (Cmd/Ctrl+Z) to canvas.';
    } else if (cp.kind === 'navigation' && tabId !== null && cp.previousUrl) {
      await chrome.tabs.update(tabId, { url: cp.previousUrl }).catch(() => {});
      msg = `Navigated back to ${cp.previousUrl}.`;
    } else if (tabId !== null) {
      const curTab = await chrome.tabs.get(tabId).catch(() => null);
      if (curTab?.url && cp.previousUrl && curTab.url !== cp.previousUrl) {
        await chrome.tabs.update(tabId, { url: cp.previousUrl }).catch(() => {});
        msg = `Rolled back to ${cp.previousUrl}.`;
      } else {
        await this.executeAction({ type: 'press', key: 'z', modifiers: ['meta'] }, 'drive', ctrl.signal);
        msg = `Triggered Undo (Cmd/Ctrl+Z) for "${cp.label}".`;
      }
    }
    this.state.status = 'idle';
    this.state.caption = msg;
    this.addEntry({ role: 'system', text: msg, status: 'ok' });
    await this.broadcast();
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

  async setDockAnchor(anchor: DockAnchor): Promise<void> {
    this.state.dockAnchor = anchor;
    try {
      await chrome.storage.session.set({ [DOCK_ANCHOR_KEY]: anchor });
    } catch {
      // session storage optional
    }
    await this.broadcast();
  }

  async setQuietMode(quiet: boolean): Promise<void> {
    if (Boolean(this.state.quietMode) === quiet) return;
    this.state.quietMode = quiet;
    const running =
      this.state.status === 'thinking' ||
      this.state.status === 'acting' ||
      this.state.status === 'guiding' ||
      this.state.status === 'awaiting_confirm';
    if (quiet) {
      await this.stopSpeakCb();
      this.state.interimTranscript = '';
      this.state.caption = running
        ? 'Quiet (task continuing) — say "Hey Vectra" to talk.'
        : 'Quiet — say "Hey Vectra", "Hi Vectra", or "Vectra" to talk.';
      this.addEntry({
        role: 'system',
        text: running
          ? 'Quiet mode on — continuing your task silently until you say "Hey Vectra", "Hi Vectra", or "Vectra".'
          : 'Quiet mode on — staying silent until you say "Hey Vectra", "Hi Vectra", or "Vectra".',
        status: 'info',
      });
    } else {
      this.state.caption = running ? 'Voice resumed.' : 'Listening again.';
      this.addEntry({
        role: 'system',
        text: 'Quiet mode off — ready to speak.',
        status: 'info',
      });
    }
    await this.broadcast();
  }

  addLiveAssistantEntry(text: string): void {
    const clean = text.trim();
    if (!clean) return;
    this.addEntry({ role: 'assistant', text: clean, status: 'ok' });
    this.conversationHistory.push({ role: 'assistant', text: clean });
    if (this.conversationHistory.length > 16) {
      this.conversationHistory = this.conversationHistory.slice(-16);
    }
    void this.persist();
    void this.broadcast();
  }

  async setTranslateLang(lang: string): Promise<void> {
    this.state.translateLang = lang;
    await this.broadcast();
  }

  async setActionCameraActive(active: boolean): Promise<void> {
    this.state.actionCameraActive = active;
    this.state.actionLiveActive = active || this.state.isVoiceActive;
    await this.broadcast();
  }

  async setMode(mode: AgentMode): Promise<void> {
    const prevMode = this.state.mode;
    this.state.mode = mode;
    if (prevMode === 'guide' && mode === 'drive' && this.state.activeTabId !== null) {
      this.state.annotationsCount = 0;
      void sendToTab(this.state.activeTabId, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
    }
    this.state.caption =
      mode === 'guide' ? 'Guide mode — I will point and explain without clicking.' : 'Drive mode — ready to act.';
    void updateSettings((s) => ({ ...s, mode }));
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
    let masked = text
      .replace(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g, '[ENCRYPTED EMAIL]')
      .replace(/\b(otp|verification code|security code|passcode|pin|2fa|mfa)(\s*(?:is|:|=|-)?\s*)(\d(?:[\s-]?\d){3,7})\b/gi, '$1$2[ENCRYPTED OTP]')
      .replace(/(?<![\w{])(?:\+?\d[\d\s().-]{8,22}\d)(?![\w}])/g, (m) =>
        m.replace(/\D/g, '').length >= 10 && m.replace(/\D/g, '').length <= 15 ? '[ENCRYPTED PHONE]' : m
      );
    if (/\b(otp|one[- ]time|verification code|security code|passcode|pin|2fa|mfa)\b/i.test(masked)) {
      masked = masked.replace(/\b(\d(?:[\s-]?\d){3,7})\b/g, '[ENCRYPTED OTP]');
    }
    this.state.interimTranscript = masked;
    if (masked.trim()) {
      this.state.caption = masked;
    }
    void this.broadcast();
  }

  async clearHistory(): Promise<void> {
    this.sensitiveVault.wipe();
    this.state.transcript = [];
    this.conversationHistory = [];
    this.savedNotes = '';
    this.previousTabId = null;
    this.state.interimTranscript = '';
    try {
      await chrome.storage.session.remove(SESSION_KEY);
    } catch {
      // session storage optional
    }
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
    this.sensitiveVault.wipe();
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

  async startPrompt(
    text: string,
    modeOverride?: AgentMode,
    source: 'text' | 'voice' = 'text',
    attachments?: MediaAttachment[]
  ): Promise<void> {
    const hasAttachments = Boolean(attachments && attachments.length > 0);
    const prompt = text.trim() || (hasAttachments ? 'Identify and explain what is attached.' : '');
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
    const pureModeSwitch = modeOverride === undefined ? resolvePureModeSwitchIntent(prompt) : null;
    if (pureModeSwitch) {
      const prevMode = this.state.mode;
      this.state.mode = pureModeSwitch;
      await updateSettings((s) => ({ ...s, mode: pureModeSwitch }));
      if (prevMode === 'guide' && pureModeSwitch === 'drive' && this.state.activeTabId !== null) {
        this.state.annotationsCount = 0;
        void sendToTab(this.state.activeTabId, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
      }
      if (pureModeSwitch !== prevMode) {
        this.state.metrics = {
          ...(this.state.metrics ?? createEmptyMetrics()),
          autoModeSwitches: (this.state.metrics?.autoModeSwitches ?? 0) + 1,
        };
      }
      this.state.status = 'idle';
      this.state.caption =
        pureModeSwitch === 'guide'
          ? 'Guide mode — I will point and explain without clicking.'
          : 'Drive mode — ready to act.';
      this.addEntry({
        role: 'system',
        text: `Switched to ${pureModeSwitch === 'guide' ? 'Guide' : 'Drive'} mode`,
        status: 'info',
      });
      await this.persist();
      await this.broadcast({ ...settings, mode: pureModeSwitch });
      return;
    }

    // Instant 0-token clear for on-screen guides, highlights, arrows, and maze overlays (works in Drive & Guide)
    if (
      /^(?:please\s+|can\s+you\s+|could\s+you\s+|just\s+|now\s+)?(?:clear|remove|erase|hide|wipe)\s+(?:the\s+|all\s+|my\s+)?(?:screen|guides?|annotations?|highlights?|arrows?|overlays?|markings?)(?:\s+(?:please|now|for\s+me))?[.!?]*$/i.test(
        prompt
      )
    ) {
      this.abortController = null;
      await this.clearAnnotations();
      const msg = 'Cleared all on-screen highlights, arrows, and guides.';
      this.state.status = 'idle';
      this.state.caption = msg;
      this.addEntry({ role: 'system', text: msg, status: 'ok' });
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    const inferredMode = modeOverride === undefined ? inferAgentModeFromPrompt(prompt) : null;
    const prevMode = this.state.mode;
    const mode = modeOverride ?? inferredMode ?? this.state.mode ?? settings.mode;
    this.state.mode = mode;
    if (inferredMode && inferredMode !== prevMode) {
      void updateSettings((s) => ({ ...s, mode }));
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
      await this.broadcast({ ...settings, mode });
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

    // Ephemeral AES-256-GCM vault: encrypt phone numbers, OTPs, and emails locally BEFORE
    // adding to transcript, conversation history, session storage, or calling any LLM API.
    let promptForLlm = prompt;
    let promptForUi = prompt;
    if (settings.safety.encryptSensitiveInputs) {
      const protectedRes = await this.sensitiveVault.protectText(prompt);
      promptForLlm = protectedRes.llmText;
      promptForUi = protectedRes.displayText;
    }

    const attachLabel = hasAttachments
      ? ` [${attachments!.map((a) => `${a.kind}: ${a.name}`).join(', ')}]`
      : '';
    this.addEntry({
      role: 'user',
      text: `${source === 'voice' ? '[Voice] ' : ''}${promptForUi}${attachLabel}`,
      tabUrl: tab.url,
    });
    this.conversationHistory.push({ role: 'user', text: `${promptForUi}${attachLabel}` });
    if (this.conversationHistory.length > 16) {
      this.conversationHistory = this.conversationHistory.slice(-16);
    }

    // Keep the screen clean: auto-show the floating Dynamic Island ONLY when the Side Panel is closed
    const sidePanelContexts = await chrome.runtime
      .getContexts({ contextTypes: [chrome.runtime.ContextType.SIDE_PANEL] })
      .catch(() => []);
    if (!this.state.overlayVisible && sidePanelContexts.length === 0 && !isRestrictedBrowserUrl(tab.url)) {
      this.state.overlayVisible = true;
      const attached = await ensureContentScript(tab.id, tab.url);
      if (attached) {
        await sendToTab(tab.id, { type: 'CONTENT_SET_OVERLAY', visible: true });
      }
    }

    const controller = new AbortController();
    this.abortController = controller;

    // VECTRA 2.0 Multimodal Lens / Document / Short-Video Analysis (no unwanted browser clicks!)
    if (hasAttachments && attachments) {
      this.runLoopPromise = this.runMediaAnalysisTurn(promptForLlm, attachments, settings, controller);
      await this.runLoopPromise;
      return;
    }

    // Instant chat translation ("translate ni hao", "what does ni hao mean in English?")
    const transReq = parseTranslationRequest(prompt);
    if (transReq && transReq.sourceText) {
      this.runLoopPromise = this.runQuickTranslateTurn(
        transReq.sourceText,
        transReq.targetLang,
        settings,
        controller
      );
      await this.runLoopPromise;
      return;
    }

    // Zero-token one-command Undo / Rollback
    if (isUndoCommand(prompt)) {
      this.abortController = null;
      await this.undoLastCheckpoint();
      return;
    }

    // Pure conversational questions (e.g. "why did you click sourav joshi vlogs") should reply in chat, never click buttons.
    const isPureQuestion =
      /^(why|how come|what did you|what happened|explain why|tell me why)\b/i.test(prompt);
    if (isPureQuestion) {
      this.runLoopPromise = this.answerQuestionOnly(prompt, settings, controller);
      await this.runLoopPromise;
      return;
    }

    // Deterministic native Chrome Split View fast path ("split screen", "open YouTube and Amazon in split view", etc.)
    const splitIntent = mode === 'drive' ? resolveSplitViewIntent(prompt) : null;
    if (splitIntent) {
      type SplitCapableTabsApi = typeof chrome.tabs & {
        createSplit?: (tabIds: [number, number]) => Promise<number>;
      };
      const tabsApi = chrome.tabs as SplitCapableTabsApi;
      if (typeof tabsApi.createSplit !== 'function') {
        const msg =
          'This Chrome build does not expose the native Split View extension API (requires Chrome 155+). Right-click a tab and pick "Add tab to new split view" — stopped instead of splitting into separate desktop windows.';
        this.state.status = 'idle';
        this.state.caption = msg;
        this.addEntry({ role: 'system', text: msg, status: 'error' });
        this.abortController = null;
        await this.persist();
        await this.broadcast(settings);
        return;
      }

      try {
        this.state.status = 'acting';
        this.state.caption = 'Opening Chrome Split View...';
        await this.broadcast(settings);

        let leftTabId: number | undefined;
        let rightTabId: number | undefined;
        if (splitIntent.urls.length === 2) {
          const [t1, t2] = await Promise.all([
            chrome.tabs.create({ url: splitIntent.urls[0]!.url, active: false }),
            chrome.tabs.create({ url: splitIntent.urls[1]!.url, active: true }),
          ]);
          leftTabId = t1.id;
          rightTabId = t2.id;
          if (leftTabId !== undefined && rightTabId !== undefined) {
            const leftRef = await chrome.tabs.get(leftTabId).catch(() => t1);
            await chrome.tabs.move(rightTabId, {
              windowId: leftRef.windowId,
              index: leftRef.index + 1,
            });
          }
        } else if (splitIntent.urls.length === 1) {
          const created = await chrome.tabs.create({
            url: splitIntent.urls[0]!.url,
            active: true,
            index: tab.index + 1,
          });
          leftTabId = tab.id;
          rightTabId = created.id;
          if (rightTabId !== undefined && tab.pinned) {
            await chrome.tabs.update(rightTabId, { pinned: true }).catch(() => {});
          }
        } else {
          // 0 explicit URLs: split current tab with adjacent/previous tab, or a fresh New Tab (matches Chrome's Split View!)
          const windowTabs = await listWindowTabs(tab.windowId);
          const candidate =
            (this.previousTabId && this.previousTabId !== tab.id
              ? windowTabs.find((t) => t.id === this.previousTabId)
              : undefined) ??
            windowTabs.find((t) => t.id !== undefined && t.index === tab.index + 1) ??
            windowTabs.find((t) => t.id !== undefined && t.index === tab.index - 1);
          if (candidate?.id !== undefined) {
            leftTabId = tab.id;
            rightTabId = candidate.id;
            await chrome.tabs.move(rightTabId, { windowId: tab.windowId, index: tab.index + 1 });
          } else {
            const newTab = await chrome.tabs.create({
              url: 'chrome://newtab',
              active: false,
              index: tab.index + 1,
            });
            leftTabId = tab.id;
            rightTabId = newTab.id;
          }
        }

        if (leftTabId === undefined || rightTabId === undefined) {
          throw new Error('Could not create split tabs.');
        }

        await tabsApi.createSplit([leftTabId, rightTabId]);
        this.state.activeTabId = rightTabId;
        const activeRef = await chrome.tabs.get(rightTabId).catch(() => null);
        if (activeRef?.url && !isRestrictedBrowserUrl(activeRef.url)) {
          this.state.activeUrl = activeRef.url;
          await ensureContentScript(rightTabId, activeRef.url);
          if (this.state.overlayVisible) {
            await sendToTab(rightTabId, { type: 'CONTENT_SET_OVERLAY', visible: true });
            await sendToTab(rightTabId, { type: 'CONTENT_STATE_SYNC', state: this.getState() });
          }
        }
        const desc =
          splitIntent.urls.length === 2
            ? `Split View: ${splitIntent.urls[0]!.label} | ${splitIntent.urls[1]!.label}`
            : splitIntent.urls.length === 1
              ? `Opened ${splitIntent.urls[0]!.label} in Chrome Split View`
              : 'Opened Chrome Split View inside this window';
        this.state.status = 'idle';
        this.state.caption = desc;
        this.addEntry({ role: 'action', text: desc, status: 'ok', actionType: 'split_screen' });
      } catch (err) {
        const msg = `Could not open native Chrome Split View: ${err instanceof Error ? err.message : String(err)}`;
        this.state.status = 'error';
        this.state.caption = msg;
        this.addEntry({ role: 'system', text: msg, status: 'error' });
      }
      this.abortController = null;
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    // Deterministic tab-switch fast path ("go to the YouTube tab", "switch back to Gmail", "tab 2").
    // Switches ONLY to the exact matching open tab without disturbing or reloading other tabs,
    // and never guesses a random tab when no open tab matches.
    const tabSwitchIntent = mode === 'drive' ? resolveTabSwitchIntent(prompt) : null;
    if (tabSwitchIntent) {
      const allTabs = await chrome.tabs.query({});
      const candidates = allTabs
        .filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined)
        .map((t) => ({
          id: t.id,
          windowId: t.windowId,
          title: t.title ?? '',
          url: t.url ?? t.pendingUrl ?? '',
          active: t.active,
        }));
      const matched = matchOpenTab(candidates, tabSwitchIntent, tab.windowId);
      if (matched) {
        this.previousTabId = this.state.activeTabId;
        const execResult = await this.executeAction(
          { type: 'switch_tab', tabId: matched.id },
          mode,
          controller.signal
        );
        const label = matched.title || matched.url || `tab ${matched.id}`;
        this.addEntry({
          role: 'action',
          text: `Switched to "${label}"`,
          status: execResult.ok ? 'ok' : 'error',
          actionType: 'switch_tab',
          tabUrl: this.state.activeUrl,
        });
        this.state.status = execResult.ok ? 'idle' : 'error';
        this.state.caption = execResult.ok ? `Switched to ${label}.` : execResult.message;
        this.abortController = null;
        await this.persist();
        await this.broadcast(settings);
        return;
      }
      if (tabSwitchIntent.explicitTabWord) {
        const missingDesc =
          tabSwitchIntent.kind === 'index'
            ? `tab ${tabSwitchIntent.index}`
            : `"${tabSwitchIntent.query}"`;
        const msg = `No open ${missingDesc} tab found. Your other tabs were left untouched.`;
        this.state.status = 'idle';
        this.state.caption = msg;
        this.addEntry({ role: 'system', text: msg, status: 'info' });
        this.abortController = null;
        await this.persist();
        await this.broadcast(settings);
        return;
      }
    }

    // Instant parallel fast path for opening 2+ tabs simultaneously ("open YouTube, Gmail, and GitHub").
    // Launches all tabs in parallel via Promise.all, then runs ONE fast text-only Hydrogen audit
    // afterward to confirm every requested tab actually opened properly.
    const multiTargets = mode === 'drive' ? resolveMultiTabIntent(prompt) : null;
    if (multiTargets) {
      const blockedTarget = multiTargets.find((t) =>
        isUrlBlocked(t.url, settings.safety.domainBlocklist)
      );
      if (blockedTarget) {
        this.fail(
          `${isUrlBlocked(blockedTarget.url, settings.safety.domainBlocklist)}. Edit your domain blocklist in Settings if you want to allow this site.`
        );
        this.abortController = null;
        return;
      }
      const needsConfirm = multiTargets.some((t) =>
        classifyActionRisk(
          { type: 'new_tab', url: t.url, reason: `Open ${t.label}` },
          settings.safety,
          { currentUrl: this.state.activeUrl }
        ).requiresConfirm
      );
      if (!needsConfirm) {
        this.previousTabId = this.state.activeTabId;
        this.state.status = 'acting';
        this.state.caption = `Opening ${multiTargets.length} tabs simultaneously...`;
        await this.broadcast(settings);

        const settled = await Promise.allSettled(
          multiTargets.map((t, idx) =>
            chrome.tabs.create({ url: t.url, active: idx === multiTargets.length - 1 })
          )
        );
        const createdTabs: chrome.tabs.Tab[] = [];
        const createErrors: string[] = [];
        settled.forEach((res, idx) => {
          if (res.status === 'fulfilled' && res.value.id !== undefined) {
            createdTabs.push(res.value);
          } else {
            createErrors.push(
              `${multiTargets[idx]!.label}: ${
                res.status === 'rejected'
                  ? res.reason instanceof Error
                    ? res.reason.message
                    : String(res.reason)
                  : 'failed to create tab'
              }`
            );
          }
        });

        // Wait briefly in parallel for final URLs/titles without blocking on slow pages
        await Promise.allSettled(
          createdTabs
            .filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined)
            .map((t) => waitForTabComplete(t.id, 4500))
        );

        const refreshedTabs = await Promise.all(
          createdTabs
            .filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined)
            .map((t) => chrome.tabs.get(t.id).catch(() => t))
        );
        const lastTab = refreshedTabs[refreshedTabs.length - 1];
        if (lastTab?.id !== undefined) {
          this.state.activeTabId = lastTab.id;
          this.state.activeUrl = lastTab.url ?? multiTargets[multiTargets.length - 1]!.url;
          await ensureContentScript(lastTab.id, this.state.activeUrl);
          if (this.state.overlayVisible) {
            await sendToTab(lastTab.id, { type: 'CONTENT_SET_OVERLAY', visible: true });
          }
        }

        const openedLabels = multiTargets
          .slice(0, refreshedTabs.length)
          .map((t) => t.label)
          .join(', ');
        this.addEntry({
          role: 'action',
          text: `Opened ${refreshedTabs.length}/${multiTargets.length} tabs simultaneously${openedLabels ? `: ${openedLabels}` : ''}`,
          status: createErrors.length === 0 ? 'ok' : 'error',
          actionType: 'new_tab',
          tabUrl: this.state.activeUrl,
        });

        let finalCaption =
          createErrors.length === 0
            ? `Opened ${refreshedTabs.length} tabs simultaneously.`
            : `Opened ${refreshedTabs.length}/${multiTargets.length} tabs (${createErrors.join('; ')}).`;
        let finalStatus: AgentStatus =
          refreshedTabs.length === 0 ? 'error' : 'idle';

        const prevModel = this.state.activeModel;
        const canAudit =
          settings.activeProvider === 'gemini' &&
          settings.tuning.fallbackEnabled &&
          (Boolean(settings.providers.gemini.apiKey.trim()) ||
            Boolean(settings.proxyConfig?.enabled));
        if (canAudit && !controller.signal.aborted) {
          this.state.activeModel = SUPERVISOR_MODEL;
          this.state.caption = 'Hydrogen checking opened tabs...';
          await this.broadcast(settings);

          const audit = await this.runHydrogenAudit({
            settings,
            userGoal: promptForLlm,
            summary: finalCaption,
            openTabs: refreshedTabs.map((t) => ({
              title: t.title ?? '',
              url: t.url ?? t.pendingUrl ?? '',
              status: t.status,
            })),
            recentLog: [
              `Requested ${multiTargets.length} tabs in parallel: ${multiTargets
                .map((t) => `${t.label} (${t.url})`)
                .join(', ')}`,
              ...createErrors.map((e) => `FAIL: ${e}`),
            ],
            signal: controller.signal,
          });
          this.state.activeModel = prevModel ?? FAST_GEMINI_MODEL;

          if (audit) {
            if (audit.verified) {
              finalCaption = `Opened ${refreshedTabs.length} tabs (verified by Hydrogen).`;
              this.addEntry({
                role: 'system',
                text: `Hydrogen audit verified: ${audit.note ?? 'all requested tabs opened.'}`,
                status: 'ok',
              });
            } else {
              finalStatus = refreshedTabs.length === 0 ? 'error' : 'idle';
              const issue = audit.note ?? audit.hint ?? 'one or more tabs did not load as expected.';
              finalCaption = `Hydrogen audit: ${issue}`;
              this.addEntry({
                role: 'system',
                text: `Hydrogen audit flagged an issue: ${issue}`,
                status: 'error',
              });
            }
          }
        }

        this.state.status = finalStatus;
        this.state.caption = finalCaption;
        this.abortController = null;
        await this.persist();
        await this.broadcast(settings);
        return;
      }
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

    this.runLoopPromise = this.executeLoop(promptForLlm, mode, settings, controller);
    await this.runLoopPromise;
  }

  /**
   * Fast Brain Runner: tries gemini-4-hydrogen with low thinking and a hard 4.5s timeout.
   * If Hydrogen stalls or hits 429, immediately falls back to gemini-3.5-flash (4s cap) so
   * planning, coaching, and auditing never freeze the UX for minutes!
   */
  private async runFastBrainTurn(opts: {
    settings: VectraSettings;
    messages: LlmMessage[];
    temperature: number;
    maxTokens: number;
    signal: AbortSignal;
  }): Promise<{ rawText: string; modelUsed: string }> {
    const candidates = [SUPERVISOR_MODEL, SUPERVISOR_FALLBACK_MODEL];
    let lastErr: unknown = null;
    for (const model of candidates) {
      const callAbort = new AbortController();
      const onParentAbort = () => callAbort.abort();
      opts.signal.addEventListener('abort', onParentAbort, { once: true });
      const timer = setTimeout(() => callAbort.abort(), SUPERVISOR_TIMEOUT_MS);
      try {
        const res = await runLlmTurn({
          provider: 'gemini',
          config: {
            ...opts.settings.providers.gemini,
            model,
            supportsVision: false,
          },
          messages: opts.messages,
          stream: false,
          temperature: opts.temperature,
          maxTokens: opts.maxTokens,
          thinkingLevelOverride: 'low',
          proxyConfig: opts.settings.proxyConfig,
          signal: callAbort.signal,
          onAction: async () => {},
        });
        return { rawText: res.rawText, modelUsed: model };
      } catch (err) {
        if (opts.signal.aborted) throw err;
        lastErr = err;
      } finally {
        clearTimeout(timer);
        opts.signal.removeEventListener('abort', onParentAbort);
      }
    }
    throw lastErr ?? new Error('Brain turn unavailable');
  }

  private async runQuickTranslateTurn(
    sourceText: string,
    targetLang: string,
    settings: VectraSettings,
    controller: AbortController
  ): Promise<void> {
    this.state.status = 'thinking';
    this.state.caption = `Translating to ${targetLang}...`;
    await this.broadcast(settings);
    try {
      const model =
        settings.activeProvider === 'gemini'
          ? FAST_GEMINI_MODEL
          : settings.providers[settings.activeProvider].model;
      const res = await runLlmTurn({
        provider: settings.activeProvider,
        config: { ...settings.providers[settings.activeProvider], model, supportsVision: false },
        messages: [
          {
            role: 'system',
            text: `You are VECTRA 2.0's live translator. Translate accurately into ${targetLang}. Reply concisely as: "<original> -> <translation>" plus a tiny pronunciation/meaning note if helpful. No JSON.`,
          },
          { role: 'user', text: sourceText },
        ],
        stream: false,
        temperature: 0.1,
        maxTokens: 240,
        thinkingLevelOverride: 'low',
        proxyConfig: settings.proxyConfig,
        signal: controller.signal,
        onAction: async () => {},
      });
      const reply = res.rawText.trim() || `Could not translate "${sourceText}".`;
      this.state.status = 'idle';
      this.state.caption = reply;
      this.addEntry({ role: 'assistant', text: reply, status: 'ok' });
      this.conversationHistory.push({ role: 'assistant', text: reply });
      if (!this.state.quietMode) void this.speakCb(reply, false);
    } catch (err) {
      if (controller.signal.aborted) return;
      this.fail(err instanceof Error ? err.message : String(err));
    } finally {
      if (this.abortController === controller) this.abortController = null;
      await this.persist();
      await this.broadcast(settings);
    }
  }

  private async runMediaAnalysisTurn(
    prompt: string,
    attachments: MediaAttachment[],
    settings: VectraSettings,
    controller: AbortController
  ): Promise<void> {
    this.state.status = 'thinking';
    this.state.caption = 'Analyzing attached media...';
    await this.broadcast(settings);
    try {
      const imageUrls: string[] = [];
      const docTexts: string[] = [];
      for (const att of attachments) {
        if (att.kind === 'image' && att.dataUrl) {
          imageUrls.push(att.dataUrl);
        } else if (att.kind === 'pdf' && att.dataUrl) {
          imageUrls.push(att.dataUrl);
        } else if (att.kind === 'video') {
          if (att.frames?.length) imageUrls.push(...att.frames.slice(0, 5));
          else if (att.dataUrl) imageUrls.push(att.dataUrl);
        } else if (att.kind === 'text' && att.textContent) {
          docTexts.push(`--- DOCUMENT: ${att.name} ---\n${att.textContent.slice(0, 12000)}`);
        }
      }

      const combinedText = [
        prompt,
        ...docTexts,
      ]
        .filter(Boolean)
        .join('\n\n');

      const model =
        settings.activeProvider === 'gemini'
          ? 'gemini-3.5-flash'
          : settings.providers[settings.activeProvider].model;
      const res = await runLlmTurn({
        provider: settings.activeProvider,
        config: {
          ...settings.providers[settings.activeProvider],
          model,
          supportsVision: true,
        },
        messages: [
          {
            role: 'system',
            text: 'You are VECTRA 2.0 Lens & Document Analyst (like Google Lens built into Chrome). Identify products, objects, brands, text, PDFs, or short video clips clearly and concisely in plain text. If the user shows a product (e.g. an iPhone, shoe, gadget), name the exact model/brand, key specs/features, and typical use or approximate price range clearly. No JSON.',
          },
          ...this.conversationHistory.slice(-6).map((h) => ({ role: h.role, text: h.text })),
          {
            role: 'user',
            text: combinedText,
            imageDataUrl: imageUrls[0],
            extraMediaDataUrls: imageUrls.slice(1, 6),
          },
        ],
        stream: false,
        temperature: 0.2,
        maxTokens: 700,
        thinkingLevelOverride: 'low',
        proxyConfig: settings.proxyConfig,
        signal: controller.signal,
        onAction: async () => {},
      });

      const reply = res.rawText.trim() || 'Analyzed attachment (no text reply returned).';
      this.state.status = 'idle';
      this.state.caption = reply.slice(0, 120);
      this.addEntry({ role: 'assistant', text: reply, status: 'ok' });
      this.conversationHistory.push({ role: 'assistant', text: reply });
      if (!this.state.quietMode) void this.speakCb(reply, false);
    } catch (err) {
      if (controller.signal.aborted) return;
      this.fail(err instanceof Error ? err.message : String(err));
    } finally {
      if (this.abortController === controller) this.abortController = null;
      await this.persist();
      await this.broadcast(settings);
    }
  }

  private async runHydrogenAudit(opts: {
    settings: VectraSettings;
    userGoal: string;
    summary: string;
    openTabs: Array<{ title: string; url: string; status?: string }>;
    recentLog: string[];
    compactElements?: string;
    signal: AbortSignal;
  }): Promise<SupervisorAuditResult | null> {
    try {
      const brain = await this.runFastBrainTurn({
        settings: opts.settings,
        messages: buildSupervisorAuditMessages({
          userGoal: opts.userGoal,
          summary: opts.summary,
          openTabs: opts.openTabs,
          recentLog: opts.recentLog,
          compactElements: opts.compactElements,
        }),
        temperature: 0,
        maxTokens: 260,
        signal: opts.signal,
      });
      return parseSupervisorAudit(brain.rawText);
    } catch (err) {
      if (opts.signal.aborted) throw err;
      const reason =
        err instanceof Error && err.name === 'AbortError'
          ? 'timed out'
          : err instanceof Error
            ? err.message.slice(0, 80)
            : 'unavailable';
      this.addEntry({
        role: 'system',
        text: `Hydrogen audit skipped (${reason}).`,
        status: 'info',
      });
      return null;
    }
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
    let lastTurnFailedForRouter = false;
    let noActionStreak = 0;
    let supervisorCallsUsed = 0;
    let tabsOpenedInRun = 0;
    let hydrogenAuditedOnce = false;
    const geminiCfgModel = settings.providers.gemini.model.trim();
    const isGeminiAggregatorActive =
      settings.activeProvider === 'gemini' &&
      settings.tuning.fallbackEnabled &&
      /^gemini-(?:3(?:\.5)?-flash(?:-lite)?|4-hydrogen)$/i.test(geminiCfgModel);
    const workerModel = isGeminiAggregatorActive ? FAST_GEMINI_MODEL : geminiCfgModel;
    const recordedRunSteps: MacroStep[] = [];
    this.lastRunStartUrl = this.state.activeUrl;
    this.lastRunGoal = userGoal;
    // Record a lightweight rollback checkpoint before mutating Drive runs
    if (mode === 'drive' && this.state.activeTabId !== null) {
      this.checkpoints.push({
        tabId: this.state.activeTabId,
        kind: 'action_batch',
        label: userGoal.slice(0, 48),
        previousUrl: this.state.activeUrl,
        previousNotes: this.savedNotes,
      });
      this.syncAuxStateFields();
    }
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
      void updateSettings((s) => ({ ...s, mode: activeMode }));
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

        if (!isRestricted && settings.safety.autoPauseLiveOnSensitive && this.state.isVoiceActive) {
          const audioCheck = detectSensitiveFieldForAudio(snapshot);
          await this.setLiveAudioPrivacyMute(audioCheck.shouldPauseAudio, audioCheck.reason);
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

        // Dual-System Supervisor: gemini-4-hydrogen acts ONLY as a lightweight, text-only Brain
        // (Turn 1 planning for complex tasks, or mid-task coaching when flash-lite stumbles).
        // gemini-3.5-flash-lite executes EVERY browser action turn quickly.
        const hasGeminiCreds =
          Boolean(settings.providers.gemini.apiKey.trim()) || Boolean(settings.proxyConfig?.enabled);
        const supMode = shouldCallSupervisor({
          enabled: isGeminiAggregatorActive && hasGeminiCreds,
          isGeminiActive: settings.activeProvider === 'gemini',
          step,
          callsUsed: supervisorCallsUsed,
          userGoal,
          planStepCount: this.state.planSteps.length,
          lastTurnFailed: lastTurnFailedForRouter,
          noActionStreak,
          doneRejectCount,
          repeatSkipStreak,
        });
        if (supMode) {
          supervisorCallsUsed++;
          try {
            this.state.activeModel = SUPERVISOR_MODEL;
            this.state.caption =
              supMode === 'plan' ? 'Brain planning...' : 'Brain coaching...';
            await this.broadcast(settings);

            const compactElements = formatSnapshotForPrompt(snapshot, [], 35, true, userGoal);
            const supMessages =
              supMode === 'plan'
                ? buildSupervisorPlanMessages({
                    userGoal,
                    url: snapshot.url,
                    title: snapshot.title,
                    compactElements,
                  })
                : buildSupervisorCorrectionMessages({
                    userGoal,
                    url: snapshot.url,
                    recentLog: stepObservations,
                    compactElements,
                  });

            const brain = await this.runFastBrainTurn({
              settings,
              messages: supMessages,
              temperature: 0.1,
              maxTokens: supMode === 'plan' ? 360 : 240,
              signal: controller.signal,
            });
            const brainTag = brain.modelUsed === SUPERVISOR_MODEL ? 'Hydrogen' : 'Flash';

            const advice = parseSupervisorReply(brain.rawText);
            if (advice) {
              if (supMode === 'plan' && advice.steps?.length) {
                this.state.planSteps = advice.steps.map((text) => ({ text, done: false }));
                await syncModeForCurrentStep(false);
              }
              if (advice.hint) {
                const tag = supMode === 'plan' ? 'PLAN' : 'CORRECTION';
                stepObservations.push(`SUPERVISOR ${tag} (${brainTag}): ${advice.hint}`);
                if (stepObservations.length > 20) stepObservations.shift();
              }
              this.addEntry({
                role: 'system',
                text: `${brainTag} brain (${supMode}): ${
                  advice.hint ?? `${advice.steps?.length ?? 0} steps planned`
                }`,
                status: 'info',
              });
            }
          } catch (err) {
            if (controller.signal.aborted) throw err;
            const reason =
              err instanceof Error && err.name === 'AbortError'
                ? 'timed out'
                : err instanceof Error
                  ? err.message.slice(0, 80)
                  : 'unavailable';
            this.addEntry({
              role: 'system',
              text: `Brain skipped (${reason}); ${workerModel} continuing.`,
              status: 'info',
            });
          } finally {
            if (supMode === 'correct') {
              lastTurnFailedForRouter = false;
            }
            this.state.activeModel = workerModel;
            this.state.caption =
              step === 1 ? 'Running with flash-lite...' : 'Executing next step...';
            await this.broadcast(settings);
          }
        }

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

        const beforeSig = !isRestricted ? computeStateSignature(snapshot) : null;
        const shouldStream = settings.tuning.streamActions;
        let preferredModel: string | undefined;
        if (settings.activeProvider === 'gemini') {
          preferredModel = workerModel;
          this.state.activeModel = workerModel;
        }
        const fallbackChain = buildFallbackChain(settings, preferredModel);
        let result: { rawText: string; actions: AgentAction[] } | null = null;
        let lastTurnErr: unknown = null;

        for (let ci = 0; ci < fallbackChain.length; ci++) {
          const candidate = fallbackChain[ci]!;
          const candidateCfg = {
            ...settings.providers[candidate.provider],
            model: candidate.model,
          };
          if (ci > 0) {
            const prevM = this.state.metrics ?? createEmptyMetrics();
            this.state.metrics = {
              ...prevM,
              fallbackSwitches: (prevM.fallbackSwitches ?? 0) + 1,
            };
            this.state.activeProvider = candidate.provider;
            this.state.activeModel = candidate.model;
            this.addEntry({
              role: 'system',
              text: `Rate-limit fallback: switching to ${candidate.label}`,
              status: 'info',
            });
            await this.broadcast(settings);
          }

          const isHydrogenCandidate =
            candidate.provider === 'gemini' && /^gemini-4-hydrogen$/i.test(candidate.model);
          const candidateAbort = new AbortController();
          const onCandParentAbort = () => candidateAbort.abort();
          controller.signal.addEventListener('abort', onCandParentAbort, { once: true });
          let candTimedOut = false;
          const candTimer =
            isHydrogenCandidate && ci < fallbackChain.length - 1
              ? setTimeout(() => {
                  candTimedOut = true;
                  candidateAbort.abort();
                }, HYDROGEN_WORKER_TIMEOUT_MS)
              : null;

          try {
            result = await runLlmTurn({
              provider: candidate.provider,
              config: candidateCfg,
              messages,
              stream: shouldStream,
              temperature: settings.tuning.temperature,
              thinkingLevelOverride: isHydrogenCandidate ? 'low' : undefined,
              proxyConfig: settings.proxyConfig,
              signal: candidateAbort.signal,
              onAction: async (action) => {
            if (controller.signal.aborted || taskDone || askedUser) return;
            // Allow window tiling and additional parallel new_tab calls even after pageChanged,
            // while skipping stale DOM clicks on the unloaded page.
            if (
              pageChanged &&
              action.type !== 'split_screen' &&
              action.type !== 'save_notes' &&
              action.type !== 'new_tab' &&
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
              // 5. Post-execution Hydrogen audit for multi-tab or very difficult tasks ("make Hydrogen look for it")
              if (
                succeededAnyAction &&
                shouldAuditWithHydrogen({
                  enabled: isGeminiAggregatorActive && hasGeminiCreds,
                  isGeminiActive: settings.activeProvider === 'gemini',
                  callsUsed: supervisorCallsUsed,
                  alreadyAudited: hydrogenAuditedOnce,
                  userGoal,
                  planStepCount: this.state.planSteps.length,
                  tabsOpenedCount: tabsOpenedInRun,
                  mutatedAny: succeededAnyAction,
                })
              ) {
                hydrogenAuditedOnce = true;
                supervisorCallsUsed++;
                this.state.activeModel = SUPERVISOR_MODEL;
                this.state.caption = 'Hydrogen verifying result...';
                await this.broadcast(settings);

                const auditTabs = await listWindowTabs(tab.windowId).catch(() => []);
                const audit = await this.runHydrogenAudit({
                  settings,
                  userGoal,
                  summary: action.summary,
                  openTabs: auditTabs.map((t) => ({
                    title: t.title ?? '',
                    url: t.url ?? t.pendingUrl ?? '',
                    status: t.status,
                  })),
                  recentLog: [...stepObservations, ...turnLog],
                  compactElements: formatSnapshotForPrompt(snapshot, [], 30, true, userGoal),
                  signal: controller.signal,
                });
                this.state.activeModel = workerModel;

                if (audit && !audit.verified && doneRejectCount < 3) {
                  doneRejectCount++;
                  executedAnyAction = true;
                  const fix = audit.hint ?? audit.note ?? 'Complete the missing requirement.';
                  stepObservations.push(`SUPERVISOR AUDIT (Hydrogen): ${fix}`);
                  if (stepObservations.length > 20) stepObservations.shift();
                  this.addEntry({
                    role: 'system',
                    text: `Hydrogen audit caught an issue: ${audit.note ?? fix}`,
                    status: 'info',
                  });
                  turnLog.push(`BLOCKED by Hydrogen audit: ${fix}`);
                  await this.broadcast(settings);
                  return;
                }
                if (audit?.verified) {
                  this.addEntry({
                    role: 'system',
                    text: `Hydrogen audit verified: ${audit.note ?? 'task confirmed.'}`,
                    status: 'ok',
                  });
                }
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
            const entPolicy = evaluateEnterprisePolicy(settings.enterprisePolicy, {
              url: this.state.activeUrl,
              action,
              isWrite: isMutatingOrNavAction(action),
            });
            if (!entPolicy.allowed) {
              turnLog.push(`BLOCKED by enterprise policy: ${entPolicy.reason}`);
              this.auditChain = await appendAuditEntry(this.auditChain, {
                actionType: action.type,
                url: this.state.activeUrl,
                status: 'blocked',
                summary: entPolicy.reason || 'Blocked by enterprise policy',
              });
              this.syncAuxStateFields();
              return;
            }
            const risk = entPolicy.forceConfirm
              ? {
                  requiresConfirm: true,
                  category: 'auth_sensitive' as const,
                  reason: entPolicy.reason || 'Enterprise policy requires confirmation',
                  targetSummary: action.type,
                }
              : classifyActionRisk(action, settings.safety, {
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

            // Protect unrelated open browser tabs during in-page tasks (e.g. closing a profile view or returning to a DM).
            if (action.type === 'close_tab') {
              const explicitlyAskedCloseTab =
                /\b(?:close|shut|exit|remove|kill)\b.{0,24}\b(?:tab|tabs)\b|\bthis\s+tab\b/i.test(
                  userGoal
                );
              if (!explicitlyAskedCloseTab) {
                turnLog.push(
                  'BLOCKED close_tab: the user did NOT ask to close a browser tab. Close the in-page profile/post/modal with its Back/Close ("x") button, the on-page Messages/Chat button, or Escape instead.'
                );
                return;
              }
            }
            if (action.type === 'switch_tab') {
              const targetTab = tabSummaries.find((t) => t.id === action.tabId);
              if (targetTab?.url && this.state.activeUrl) {
                let curHost = '';
                let tgtHost = '';
                try {
                  curHost = new URL(this.state.activeUrl).hostname.replace(/^www\./i, '').toLowerCase();
                } catch {
                  curHost = '';
                }
                try {
                  tgtHost = new URL(targetTab.url).hostname.replace(/^www\./i, '').toLowerCase();
                } catch {
                  tgtHost = '';
                }
                const sameSite = Boolean(curHost && tgtHost && curHost === tgtHost);
                const hostStem = tgtHost.split('.')[0] ?? '';
                const hostMentioned = Boolean(
                  hostStem.length >= 3 && userGoal.toLowerCase().includes(hostStem)
                );
                const askedToSwitchTabs =
                  /\b(?:tab|tabs|switch\s+to|other\s+window|split\s+screen|split\s+view)\b/i.test(
                    userGoal
                  );
                if (!sameSite && !hostMentioned && !askedToSwitchTabs) {
                  turnLog.push(
                    `BLOCKED switch_tab to unrelated site ("${targetTab.title || tgtHost}"): stay on the current tab and use in-page Back/Close/Escape or the on-page Messages/Chat button instead.`
                  );
                  return;
                }
              }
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

            // Hard safety stop: refuse to send if an unresolved {{VECTRA_...}} placeholder is visible on screen
            {
              const clickHint = `${targetEl?.text ?? ''} ${targetEl?.ariaLabel ?? ''} ${'reason' in action ? (action.reason ?? '') : ''}`;
              const isSendAttempt =
                (action.type === 'click' && /\bsend\b/i.test(clickHint)) ||
                (action.type === 'press' &&
                  action.key === 'Enter' &&
                  (action.modifiers?.includes('meta') || action.modifiers?.includes('ctrl')));
              if (isSendAttempt) {
                const hasVisiblePlaceholder =
                  this.sensitiveVault.hasToken(snapshot.pageTextExcerpt) ||
                  snapshot.elements.some(
                    (el) =>
                      this.sensitiveVault.hasToken(el.text) ||
                      this.sensitiveVault.hasToken(el.value ?? '') ||
                      this.sensitiveVault.hasToken(el.ariaLabel ?? '')
                  );
                if (hasVisiblePlaceholder) {
                  taskDone = true;
                  const msg =
                    'Stopped before sending: an unresolved encrypted placeholder ({{VECTRA_...}}) is still in the form. Clear it and re-enter the real value before sending.';
                  this.state.status = 'idle';
                  this.state.caption = msg;
                  this.addEntry({ role: 'system', text: msg, status: 'error' });
                  await this.broadcast(settings);
                  return;
                }
              }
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
              if (activeMode === 'drive') {
                const isVaulted =
                  preparedAction.type === 'type' && this.sensitiveVault.hasToken(preparedAction.text);
                const macroAction = sanitizeActionForMacro(preparedAction, {
                  hadVaultSecret: isVaulted,
                  isSensitiveTarget: Boolean(targetEl?.sensitive),
                });
                if (macroAction) {
                  recordedRunSteps.push({
                    action: macroAction,
                    label: this.describeAction(macroAction, targetEl),
                    recordedUrl: this.state.activeUrl,
                  });
                }
                if (targetEl && !targetEl.sensitive && (preparedAction.type === 'click' || preparedAction.type === 'type')) {
                  const fp = buildSelectorFingerprint(this.state.activeUrl, userGoal, targetEl);
                  if (fp) {
                    this.selectorMemory = upsertFingerprint(this.selectorMemory, fp);
                    void saveSelectorMemory(this.selectorMemory);
                  }
                }
              }
              this.auditChain = await appendAuditEntry(this.auditChain, {
                actionType: preparedAction.type,
                url: this.state.activeUrl,
                status: 'ok',
                summary: execResult.message,
              });
              this.syncAuxStateFields();
              if (
                action.type === 'paste_image' ||
                (action.type === 'generate_image' && action.paste !== false && /pasted/i.test(execResult.message)) ||
                (action.type === 'draw_diagram' && action.paste !== false && /pasted/i.test(execResult.message))
              ) {
                imagePastedSuccessfully = true;
              }
              repeatSkipStreak = 0;
              if (action.type === 'new_tab') tabsOpenedInRun++;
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
            lastTurnErr = null;
            break;
          } catch (err) {
            if (controller.signal.aborted) {
              throw err;
            }
            if (candTimedOut && !executedAnyAction && ci < fallbackChain.length - 1) {
              lastTurnErr = new Error(`${candidate.model} timed out after ${HYDROGEN_WORKER_TIMEOUT_MS}ms`);
              continue;
            }
            if (err instanceof Error && err.name === 'AbortError') {
              throw err;
            }
            lastTurnErr = err;
            if (!executedAnyAction && isRateLimitOrTransientError(err) && ci < fallbackChain.length - 1) {
              continue;
            }
            throw err;
          } finally {
            if (candTimer) clearTimeout(candTimer);
            controller.signal.removeEventListener('abort', onCandParentAbort);
          }
        }
        if (!result) {
          throw lastTurnErr instanceof Error ? lastTurnErr : new Error(String(lastTurnErr ?? 'All models failed'));
        }

        // Universal PII-free state verification after mutating turns
        if (!isRestricted && beforeSig && executedAnyAction && mutatedOnTurn && !controller.signal.aborted) {
          try {
            const afterCap = await captureTabPerception(tab, settings, false);
            const afterSig = computeStateSignature(afterCap.snapshot);
            const vRes = verifyActionEffect(
              { type: 'click' },
              beforeSig,
              afterSig,
              { ok: !turnFailed, message: turnLog[turnLog.length - 1] ?? '' }
            );
            const prevM = this.state.metrics ?? createEmptyMetrics();
            this.state.metrics = {
              ...prevM,
              verificationsPassed: (prevM.verificationsPassed ?? 0) + (vRes.verified ? 1 : 0),
              verificationsFlagged: (prevM.verificationsFlagged ?? 0) + (vRes.verified ? 0 : 1),
            };
          } catch {
            // verification never breaks an otherwise valid turn
          }
        }

        if (controller.signal.aborted) break;
        if (taskDone || askedUser) break;

        if (!executedAnyAction && result.actions.length === 0) {
          if (
            isGeminiAggregatorActive &&
            supervisorCallsUsed < MAX_SUPERVISOR_CALLS_PER_TASK
          ) {
            stepObservations.push(`Turn ${step}: ${workerModel} returned no executable actions.`);
            if (stepObservations.length > 20) stepObservations.shift();
            noActionStreak = 1;
            continue;
          }
          this.state.status = 'idle';
          this.state.caption = 'No actionable response received from model.';
          this.addEntry({ role: 'system', text: 'Model returned no executable actions.', status: 'error' });
          break;
        }

        if (!executedAnyAction && result.actions.every((a) => a.type === 'say')) {
          this.state.status = 'idle';
          break;
        }

        lastTurnFailedForRouter = turnFailed;
        noActionStreak = !executedAnyAction && result.actions.length === 0 ? noActionStreak + 1 : 0;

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
      // Keep encrypted ciphertext intact ONLY when paused so resuming/retrying never leaks literal {{VECTRA_...}} tokens.
      // Full wipe still runs on normal completion, errors, stop(), clearHistory(), and dismissAll().
      if (!this.pausedFlag) {
        this.sensitiveVault.wipe();
      }
      if (this.liveAudioMutedForPrivacy) {
        await this.setLiveAudioPrivacyMute(false);
      }
      if (recordedRunSteps.length > 0) {
        this.lastRunMacroSteps = recordedRunSteps;
      }
      this.syncAuxStateFields();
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
            await sendToTab(created.id, { type: 'CONTENT_STATE_SYNC', state: this.getState() });
          }
        }
      }
      return { ok: true, message: `Opened new tab${action.url ? `: ${action.url}` : ''}` };
    }

    if (action.type === 'split_screen') {
      const currentTab = tabId !== null ? await chrome.tabs.get(tabId).catch(() => null) : null;
      if (!currentTab || currentTab.id === undefined) {
        return { ok: false, message: 'No active tab found to split.' };
      }

      const windowTabs = await listWindowTabs(currentTab.windowId);
      let partnerId: number | null =
        action.tabId !== undefined && action.tabId !== currentTab.id ? action.tabId : null;
      if (partnerId === null && this.previousTabId && this.previousTabId !== currentTab.id) {
        const prevExists = await chrome.tabs.get(this.previousTabId).catch(() => null);
        if (prevExists?.id !== undefined) partnerId = prevExists.id;
      }
      if (partnerId === null) {
        const adj =
          windowTabs.find((t) => t.id !== undefined && t.index === currentTab.index - 1) ??
          windowTabs.find((t) => t.id !== undefined && t.index === currentTab.index + 1) ??
          windowTabs.find((t) => t.id !== undefined && t.id !== currentTab.id);
        partnerId = adj?.id ?? null;
      }
      type SplitCapableTab = chrome.tabs.Tab & { splitViewId?: number };
      type SplitCapableTabsApi = typeof chrome.tabs & {
        createSplit?: (tabIds: [number, number]) => Promise<number>;
      };
      const tabsApi = chrome.tabs as SplitCapableTabsApi;
      if (typeof tabsApi.createSplit !== 'function') {
        return {
          ok: false,
          message:
            'This Chrome build does not expose the native Split View extension API (requires Chrome 155+). Right-click a tab and pick "Add tab to new split view" — stopped instead of splitting into separate desktop windows.',
        };
      }

      if (partnerId === null || partnerId === currentTab.id) {
        try {
          const blankTab = await chrome.tabs.create({
            url: 'chrome://newtab',
            active: false,
            index: currentTab.index + 1,
          });
          if (blankTab.id === undefined) {
            return { ok: false, message: 'Could not open a second tab for Chrome Split View.' };
          }
          await tabsApi.createSplit([currentTab.id, blankTab.id]);
          return {
            ok: true,
            message: 'Opened native Chrome Split View (current tab | New tab).',
          };
        } catch (err) {
          return {
            ok: false,
            message: `Could not create native Chrome Split View: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      }

      const partnerTab = await chrome.tabs.get(partnerId).catch(() => null);
      if (!partnerTab || partnerTab.id === undefined) {
        return { ok: false, message: 'Could not find the second tab to split.' };
      }

      const curSplit = (currentTab as SplitCapableTab).splitViewId ?? -1;
      const partSplit = (partnerTab as SplitCapableTab).splitViewId ?? -1;
      if (curSplit !== -1 && curSplit === partSplit) {
        return { ok: true, message: 'These tabs are already in Chrome Split View.' };
      }

      try {
        // Ensure both tabs share the same window, pinned state, and are adjacent before calling createSplit
        if (partnerTab.pinned !== currentTab.pinned) {
          await chrome.tabs.update(partnerTab.id, { pinned: currentTab.pinned });
        }
        const targetIndex =
          partnerTab.windowId === currentTab.windowId && partnerTab.index < currentTab.index
            ? Math.max(0, currentTab.index - 1)
            : currentTab.index;
        await chrome.tabs.move(partnerTab.id, {
          windowId: currentTab.windowId,
          index: targetIndex,
        });
        await tabsApi.createSplit([partnerTab.id, currentTab.id]);
        this.state.activeTabId = currentTab.id;
        return {
          ok: true,
          message: 'Opened native Chrome Split View (both tabs side-by-side inside Chrome).',
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          message: `Could not create native Chrome Split View: ${msg}`,
        };
      }
    }

    if (action.type === 'switch_tab') {
      const target = await chrome.tabs.update(action.tabId, { active: true }).catch(() => null);
      if (!target || target.id === undefined) {
        return { ok: false, message: `Tab ${action.tabId} is no longer open.` };
      }
      if (target.windowId !== undefined) {
        await chrome.windows.update(target.windowId, { focused: true }).catch(() => {});
      }
      this.state.activeTabId = target.id;
      this.state.activeUrl = target.url ?? target.pendingUrl ?? '';
      if (!isRestrictedBrowserUrl(this.state.activeUrl)) {
        await ensureContentScript(target.id, this.state.activeUrl);
        if (this.state.overlayVisible) {
          await sendToTab(target.id, { type: 'CONTENT_SET_OVERLAY', visible: true });
          await sendToTab(target.id, { type: 'CONTENT_STATE_SYNC', state: this.getState() });
        }
      }
      return { ok: true, message: `Switched to "${target.title || target.url || `tab ${action.tabId}`}"` };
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
    let effectiveAction: AgentAction =
      action.type === 'write_notes' && !action.text?.trim() && this.savedNotes
        ? { ...action, text: this.savedNotes }
        : action;
    let consumedSecrets: {
      hadSecrets: boolean;
      tokensFound: string[];
      consumedLabels: string[];
      rawSecretsForScrub: string[];
    } = {
      hadSecrets: false,
      tokensFound: [],
      consumedLabels: [],
      rawSecretsForScrub: [],
    };
    if (effectiveAction.type === 'type' && this.sensitiveVault.hasToken(effectiveAction.text)) {
      const dec = await this.sensitiveVault.decryptTransient(effectiveAction.text);
      if (dec.unresolvedTokens.length > 0 || this.sensitiveVault.hasToken(dec.text)) {
        return {
          ok: false,
          message:
            'Encrypted input token expired or could not be resolved — refused to type literal {{VECTRA_...}} into the page. Ask the user to provide the value again.',
        };
      }
      if (dec.hadSecrets) {
        consumedSecrets = dec;
        effectiveAction = { ...effectiveAction, text: dec.text };
      }
    }
    const result = await sendToTab<ActionExecResult>(tabId, {
      type: 'CONTENT_EXEC_ACTION',
      action: effectiveAction,
      mode,
    });
    if (!result) {
      consumedSecrets.rawSecretsForScrub.length = 0;
      return { ok: false, message: `Tab did not respond to ${action.type}.` };
    }
    // Scrub any decrypted secret echoed back by the content script so it never hits transcript/LLM/storage!
    // Burn the encrypted entry ONLY after local typing actually succeeded (ok: true), so a failed click/retry
    // on the wrong wrapper element can seamlessly retry on the real input without typing {{VECTRA_...}}.
    if (consumedSecrets.hadSecrets) {
      const labelSummary = consumedSecrets.consumedLabels.join(', ');
      if (result.ok) {
        this.sensitiveVault.burnTokens(consumedSecrets.tokensFound);
        result.message = `Typed ${labelSummary} directly into field (wiped from memory)`;
      } else {
        result.message = this.sensitiveVault.scrubMessage(
          result.message,
          consumedSecrets.rawSecretsForScrub,
          labelSummary
        );
      }
      consumedSecrets.rawSecretsForScrub.length = 0;
    }

    // On-demand sub-frame bridge: if a click hits a cross-origin iframe (e.g. embedded picker/dialog),
    // query reachable sub-frames via existing "scripting" permission and click the matching control.
    if (
      effectiveAction.type === 'click' &&
      !result.ok &&
      /cross-origin dialog\/iframe/i.test(result.message) &&
      effectiveAction.label?.trim()
    ) {
      const frames = await inspectSubFrames(tabId);
      for (const f of frames) {
        const subRes = await clickSubFrameByLabel(tabId, f.frameId, effectiveAction.label.trim());
        if (subRes.ok) {
          return subRes;
        }
      }
      if (frames.length > 0) {
        const preview = frames
          .flatMap((f) => f.controls.slice(0, 4).map((c) => `"${c.label}"`))
          .slice(0, 6)
          .join(', ');
        return {
          ok: false,
          message: `${result.message} Sub-frame controls visible: ${preview}`,
        };
      }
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
    let effectiveMode: AgentMode = mode;
    if (effectiveMode === 'guide' && !isGuideModeAllowed(action)) {
      // Auto-switch Guide -> Drive when the user asks Gemini Live to execute a real navigation/tab/key action
      // (e.g. "go to YouTube" right after "Point out Sold by VRP Telematics").
      effectiveMode = 'drive';
      this.state.mode = 'drive';
      void updateSettings((s) => ({ ...s, mode: 'drive' }));
      this.state.metrics = {
        ...(this.state.metrics ?? createEmptyMetrics()),
        autoModeSwitches: (this.state.metrics?.autoModeSwitches ?? 0) + 1,
      };
      if (this.state.activeTabId !== null) {
        this.state.annotationsCount = 0;
        void sendToTab(this.state.activeTabId, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
      }
      this.addEntry({
        role: 'system',
        text: 'Auto-switched to Drive mode',
        status: 'info',
      });
      await this.broadcast({ ...settings, mode: 'drive' });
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
    const res = await this.executeAction(action, effectiveMode, execController.signal);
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
