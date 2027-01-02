import { isConversationalQuery } from '../shared/chat-router';
import {
  isTabRestricted,
  parseTabShieldCommand,
  toggleTabRestrictedId,
} from '../shared/tab-shield';
import { CheckpointManager, isUndoCommand } from '../shared/checkpoints';
import { ModelCooldownTracker } from '../shared/cooldown';
import {
  isCodeSnippetOrIntent,
  isCodingProblemTask,
  isCodingProblemUrl,
} from '../shared/coding';
import {
  appendAuditEntry,
  evaluateEnterprisePolicy,
  verifyAuditChain,
  type AuditEntry,
} from '../shared/enterprise';
import {
  inferPastePlacementFromGoal,
  isDocsDocumentZoomIntent,
  isExplicitMazeSolveGoal,
  isGoogleDocsUrl,
  wantsMultiplePastes,
} from '../shared/docs-helpers';
import {
  buildPresetShapes,
  isCanvasClearIntent,
  isCanvasViewFitIntent,
  isExcalidrawUrl,
  matchPresetDiagramIntent,
  type PresetDiagramKind,
} from '../shared/excalidraw';
import {
  buildFallbackChain,
  isFallbackableModelError,
  isRateLimitOrTransientError,
} from '../shared/fallback';
import { detectHumanHandoff } from '../shared/handoff';
import {
  detectHostOsFromHint,
  resolveBrowserShortcut,
  type HostOs,
} from '../shared/keyboard';
import { describeAgentAction } from './adapters/action-describer';
import { matchInstantFastPath } from './adapters/fast-paths';
import { buildAgentMessages } from './adapters/message-builder';
import {
  buildGmailComposeUrl,
  isGmailSendIntent,
  isGmailUrl,
  parseGmailComposeIntent,
} from '../shared/gmail';
import {
  isJellyKitUrl,
  parseLocalToolkitRequest,
  runLocalTextUtility,
  type LocalMediaJob,
} from '../shared/jellykit';
import { dataUrlToBytes, formatBytes } from '../shared/local-pdf';
import type { LocalMediaProcessResult } from '../offscreen/local-media-processor';
import { resolveLiveToolRoute } from '../shared/live-router';
import { runLlmTurn } from '../shared/llm';
import {
  consolidateWorkflowSteps,
  createWorkflowMacro,
  estimateMacroTokensSaved,
  extractHostFromUrl,
  hasUnresolvedEmailToken,
  inferWorkflowName,
  loadWorkflowMacros,
  prepareMacroStepForReplay,
  renameWorkflowMacroInList,
  resolveEmailTokens,
  sanitizeActionForMacro,
  saveWorkflowMacros,
  type MacroStep,
  type WorkflowMacro,
} from '../shared/macros';
import { isCameraReadTask, parseTranslationRequest } from '../shared/quiet-mode';
import { solveMazeFromImageData } from '../shared/maze-solver';
import { resolveLiveCapabilities } from '../shared/live-provider';
import {
  buildUniversalEditingPlaybook,
  classifyWebArchetype,
  estimateTaskEta,
} from '../shared/universal-web';
import {
  generateNanoBananaImage,
  generateOpenAiImage,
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
  ADVISOR_CODING_MAX_TOKENS,
  ADVISOR_CODING_TIMEOUT_MS,
  BG_AUDIT_TIMEOUT_MS,
  CODING_FIRST_TRY_TIMEOUT_MS,
  CODING_WORKER_TIMEOUT_MS,
  FALLBACK_CODING_TIMEOUT_MS,
  HEAVY_EDIT_TIMEOUT_MS,
  HYDROGEN_WORKER_TIMEOUT_MS,
  MAX_SUPERVISOR_CALLS_PER_TASK,
  SUPERVISOR_FALLBACK_MODEL,
  SUPERVISOR_HELIUM_MODEL,
  SUPERVISOR_MODEL,
  SUPERVISOR_TIMEOUT_MS,
  SUPERVISOR_TOTAL_BUDGET_MS,
  WORKER_TURN_TIMEOUT_MS,
  buildCodingAdvisorMessages,
  buildSupervisorAuditMessages,
  buildSupervisorCorrectionMessages,
  buildSupervisorPlanMessages,
  isHeavyDiagramOrCodeEdit,
  isHydrogenWorkerAllowed,
  parseSupervisorAudit,
  parseSupervisorReply,
  shouldAuditWithHydrogen,
  shouldCallSupervisor,
  type SupervisorAuditResult,
} from '../shared/supervisor';
import {
  findBestMove,
  parseChessCommand,
} from '../shared/chess-engine';
import {
  VECTRA_IDENTITY_RULE,
  matchIdentityQuestion,
  sanitizeIdentityLeak,
} from '../shared/identity';
import {
  buildPlaylistPromptSupplement,
  isYouTubePlaylistUrl,
} from '../shared/playlist';
import {
  decomposeGoalIntoSteps,
  formatPlanForPrompt,
  getPlanProgress,
} from '../shared/planner';
import {
  buildSystemPrompt,
  formatOpenTabsContext,
  formatSnapshotForPrompt,
  isAttachmentDropTask,
  isGuideModeAllowed,
  isMutatingOrNavAction,
  isTabRelevantToGoal,
  matchOpenTab,
  resolveDirectNavigationIntent,
  resolveMultiTabIntent,
  resolveSplitViewIntent,
  resolveTabSwitchIntent,
} from '../shared/protocol';
import {
  DEFAULT_GESTURE_BINDINGS,
  GESTURE_LABELS,
  appendGestureBinding,
  loadGestureBindings,
  parseGestureClassifierReply,
  removeGestureBindingFromList,
  saveGestureBindings,
  type GestureBinding,
  type GestureKind,
} from '../shared/gesture-control';
import {
  formatActiveSkillsContext,
  loadSkills,
  matchSkillsForPrompt,
  parseSkillFile,
  removeSkillFromList,
  saveSkills,
  toggleSkillInList,
  upsertSkillInList,
  type VectraSkill,
} from '../shared/skills';
import {
  addSiteNoteToMemory,
  applySpellingCorrections,
  createEmptyPersonalMemory,
  formatPersonalMemoryContext,
  loadPersonalMemory,
  removeSiteNoteFromMemory,
  removeSpellingRule,
  savePersonalMemory,
  upsertSpellingRule,
  type PersonalMemory,
} from '../shared/personal-memory';
import {
  classifyActionRisk,
  isEmailRecipientField,
  isRestrictedBrowserUrl,
  isUrlBlocked,
} from '../shared/safety';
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
  DownloadEntry,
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
import { readMainWorldCodeEditor, writeMainWorldCodeEditor } from './editor-bridge';
import { clickSubFrameByLabel, inspectSubFrames } from './frame-bridge';

const SESSION_KEY = 'vectra_session_v1';
const DOCK_ANCHOR_KEY = 'vectra_dock_anchor_v1';

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export type SpeakCallback = (text: string, interrupt?: boolean) => Promise<void>;
export type StopSpeakCallback = () => Promise<void>;
export type EnsureCameraCallback = () => Promise<string | null>;
export type ProcessLocalMediaCallback = (
  job: LocalMediaJob,
  attachments: MediaAttachment[]
) => Promise<LocalMediaProcessResult>;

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
  private ensureCameraReadyCb?: EnsureCameraCallback;
  private processLocalMediaCb?: ProcessLocalMediaCallback;
  private latestCameraFrameUrl: string | null = null;
  private pausedFlag = false;
  private syncedTabIds = new Set<number>();
  private hostOs: HostOs = 'other';
  private sensitiveVault = new SensitiveVault();
  private checkpoints = new CheckpointManager(20);
  private macros: WorkflowMacro[] = [];
  private lastRunMacroSteps: MacroStep[] = [];
  private sessionMacroSteps: MacroStep[] = [];
  private sessionMacroGoals: string[] = [];
  private sessionMacroStartUrl = '';
  private lastRunStartUrl = '';
  private lastRunGoal = '';
  private lastRunEmailMap: Record<string, string> = {};
  private selectorMemory: SelectorFingerprint[] = [];
  private personalMemory: PersonalMemory = createEmptyPersonalMemory();
  private skills: VectraSkill[] = [];
  private shareTabContext = true;
  private restrictedTabIds: number[] = [];
  private lastUnrestrictedTabId: number | null = null;
  private gestureBindings: GestureBinding[] = [...DEFAULT_GESTURE_BINDINGS];
  private modelCooldowns = new ModelCooldownTracker();
  private lastGestureTriggerAt = 0;
  private lastClassifiedFrameSig = '';
  private gestureClassifyInFlight = false;
  private auditChain: AuditEntry[] = [];
  private liveAudioMutedForPrivacy = false;
  private userAttachments: MediaAttachment[] = [];
  private lastAttachment: MediaAttachment | null = null;
  private downloadBlobs = new Map<string, { dataUrl: string; filename: string; mimeType: string }>();

  constructor(
    speakCb: SpeakCallback,
    stopSpeakCb: StopSpeakCallback,
    ensureCameraReadyCb?: EnsureCameraCallback,
    processLocalMediaCb?: ProcessLocalMediaCallback
  ) {
    this.speakCb = speakCb;
    this.stopSpeakCb = stopSpeakCb;
    this.ensureCameraReadyCb = ensureCameraReadyCb;
    this.processLocalMediaCb = processLocalMediaCb;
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
        if (Array.isArray(data.restrictedTabIds)) {
          this.restrictedTabIds = data.restrictedTabIds.filter((id): id is number => typeof id === 'number');
        }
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
      this.state.activeTabTitle = tab.title ?? '';
      this.state.activeTabFaviconUrl = tab.favIconUrl ?? '';
    }
    this.macros = await loadWorkflowMacros();
    this.selectorMemory = await loadSelectorMemory();
    this.personalMemory = await loadPersonalMemory();
    this.skills = await loadSkills();
    this.gestureBindings = await loadGestureBindings();
    this.syncAuxStateFields();
  }

  private syncAuxStateFields(): void {
    this.state.undoAvailable = this.checkpoints.size;
    this.state.lastRunRecordableSteps = this.lastRunMacroSteps.length;
    this.state.liveAudioMutedForPrivacy = this.liveAudioMutedForPrivacy;
    this.state.auditChainCount = this.auditChain.length;
    this.state.personalMemory = this.personalMemory;
    this.state.shareTabContext = this.shareTabContext;
    this.state.restrictedTabIds = [...this.restrictedTabIds];
    this.state.activeTabProtected = isTabRestricted(this.state.activeTabId, this.restrictedTabIds);
    this.state.skills = this.skills;
    this.state.gestureBindings = this.gestureBindings;
    this.state.macros = this.macros.map((m) => ({
      id: m.id,
      name: m.name,
      hostPattern: m.hostPattern,
      stepCount: m.steps.length,
      runCount: m.runCount,
      estimatedTokensSaved: m.estimatedTokensSaved,
    }));
  }

  getPersonalMemory(): PersonalMemory {
    return this.personalMemory;
  }

  applySpellings(text: string): string {
    return applySpellingCorrections(text, this.personalMemory);
  }

  async addSpellingRule(wrong: string, right: string): Promise<void> {
    this.personalMemory = upsertSpellingRule(this.personalMemory, wrong, right);
    await savePersonalMemory(this.personalMemory);
    this.syncAuxStateFields();
    this.addEntry({
      role: 'system',
      text: `Memory saved: "${wrong.trim()}" -> "${right.trim()}"`,
      status: 'ok',
    });
    await this.broadcast();
  }

  async deleteSpellingRule(wrong: string): Promise<void> {
    this.personalMemory = removeSpellingRule(this.personalMemory, wrong);
    await savePersonalMemory(this.personalMemory);
    this.syncAuxStateFields();
    await this.broadcast();
  }

  async addSiteNote(host: string, note: string): Promise<void> {
    this.personalMemory = addSiteNoteToMemory(this.personalMemory, host, note);
    await savePersonalMemory(this.personalMemory);
    this.syncAuxStateFields();
    const label = host === '*' ? 'Global' : host;
    this.addEntry({
      role: 'system',
      text: `Memory saved (${label}): ${note.trim()}`,
      status: 'ok',
    });
    await this.broadcast();
  }

  async deleteSiteNote(id: string): Promise<void> {
    this.personalMemory = removeSiteNoteFromMemory(this.personalMemory, id);
    await savePersonalMemory(this.personalMemory);
    this.syncAuxStateFields();
    await this.broadcast();
  }

  async setShareTabContext(enabled: boolean): Promise<void> {
    this.shareTabContext = enabled;
    this.state.shareTabContext = enabled;
    await this.broadcast();
  }

  isTabProtected(tabId: number | null | undefined): boolean {
    return isTabRestricted(tabId, this.restrictedTabIds);
  }

  /**
   * Lists ALL unshielded open tabs across every Chrome window (preferred window first).
   * Shielded/protected tabs are strictly excluded so their titles and URLs never reach the LLM.
   */
  private async listUnshieldedTabs(
    activeTabId?: number | null,
    preferredWindowId?: number
  ): Promise<TabInfoSummary[]> {
    const allTabs = await chrome.tabs.query({}).catch(() => [] as chrome.tabs.Tab[]);
    const sorted = allTabs
      .filter(
        (t): t is chrome.tabs.Tab & { id: number } =>
          t.id !== undefined && !this.isTabProtected(t.id)
      )
      .sort((a, b) => {
        const aWin = preferredWindowId !== undefined && a.windowId === preferredWindowId ? 0 : 1;
        const bWin = preferredWindowId !== undefined && b.windowId === preferredWindowId ? 0 : 1;
        if (aWin !== bWin) return aWin - bWin;
        if (a.windowId !== b.windowId) return (a.windowId ?? 0) - (b.windowId ?? 0);
        return (a.index ?? 0) - (b.index ?? 0);
      });
    return sorted.map((t) => ({
      id: t.id,
      title: t.title ?? '',
      url: t.url ?? t.pendingUrl ?? '',
      active: activeTabId !== undefined && activeTabId !== null ? t.id === activeTabId : Boolean(t.active),
    }));
  }

  /**
   * Fast deterministic tab switcher across ALL Chrome windows while strictly respecting Tab Shield.
   * Never exposes shielded tab titles/URLs to the LLM and never switches into a shielded tab.
   */
  private async tryFastTabSwitch(
    prompt: string,
    settings: VectraSettings,
    mode: AgentMode,
    currentWindowId: number | undefined,
    signal?: AbortSignal
  ): Promise<boolean> {
    if (mode !== 'drive') return false;
    const tabSwitchIntent = resolveTabSwitchIntent(prompt);
    if (!tabSwitchIntent) return false;

    const allTabs = await chrome.tabs.query({});
    const validTabs = allTabs.filter(
      (t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined
    );
    const toCandidate = (t: chrome.tabs.Tab & { id: number }) => ({
      id: t.id,
      windowId: t.windowId,
      title: t.title ?? '',
      url: t.url ?? t.pendingUrl ?? '',
      active: t.active,
    });

    if (tabSwitchIntent.kind === 'index' && tabSwitchIntent.index !== undefined) {
      const targetRaw = matchOpenTab(validTabs.map(toCandidate), tabSwitchIntent, currentWindowId);
      if (targetRaw && this.isTabProtected(targetRaw.id)) {
        const msg = `Tab ${tabSwitchIntent.index === -1 ? 'last' : tabSwitchIntent.index} is protected by Tab Shield. Unlock the shield icon on that tab to let VECTRA switch to it.`;
        this.state.status = 'idle';
        this.state.caption = msg;
        this.addEntry({ role: 'system', text: msg, status: 'info' });
        this.abortController = null;
        await this.persist();
        await this.broadcast(settings);
        return true;
      }
    }

    const unshielded = validTabs.filter((t) => !this.isTabProtected(t.id)).map(toCandidate);
    const shielded = validTabs.filter((t) => this.isTabProtected(t.id)).map(toCandidate);
    const matched = matchOpenTab(unshielded, tabSwitchIntent, currentWindowId);
    if (matched) {
      this.previousTabId = this.state.activeTabId;
      const execResult = await this.executeAction(
        { type: 'switch_tab', tabId: matched.id },
        mode,
        signal ?? new AbortController().signal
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
      return true;
    }

    if (tabSwitchIntent.explicitTabWord) {
      const shieldedMatch =
        tabSwitchIntent.kind === 'query'
          ? matchOpenTab(shielded, tabSwitchIntent, currentWindowId)
          : null;
      const msg = shieldedMatch
        ? 'That tab is protected by Tab Shield. Unlock the shield icon on that tab to let VECTRA switch to it.'
        : `No open ${
            tabSwitchIntent.kind === 'index'
              ? `tab ${tabSwitchIntent.index}`
              : `"${tabSwitchIntent.query}"`
          } tab found. Your other tabs were left untouched.`;
      this.state.status = 'idle';
      this.state.caption = msg;
      this.addEntry({ role: 'system', text: msg, status: 'info' });
      this.abortController = null;
      await this.persist();
      await this.broadcast(settings);
      return true;
    }

    return false;
  }

  onTabClosed(tabId: number): void {
    if (this.restrictedTabIds.includes(tabId)) {
      this.restrictedTabIds = this.restrictedTabIds.filter((id) => id !== tabId);
      this.syncAuxStateFields();
      void this.persist();
    }
    if (this.lastUnrestrictedTabId === tabId) {
      this.lastUnrestrictedTabId = null;
    }
  }

  async toggleTabProtected(tabId: number, forceRestricted?: boolean): Promise<boolean> {
    const res =
      typeof forceRestricted === 'boolean'
        ? {
            restricted: forceRestricted,
            next: forceRestricted
              ? Array.from(new Set([...this.restrictedTabIds, tabId]))
              : this.restrictedTabIds.filter((id) => id !== tabId),
          }
        : toggleTabRestrictedId(tabId, this.restrictedTabIds);
    this.restrictedTabIds = res.next;
    if (res.restricted && this.lastUnrestrictedTabId === tabId) {
      this.lastUnrestrictedTabId = null;
    }
    this.syncAuxStateFields();
    this.addEntry({
      role: 'system',
      text: res.restricted
        ? 'Tab protected — VECTRA will not read, screenshot, or act on this tab.'
        : 'Tab unlocked — VECTRA can interact with this tab again.',
      status: 'info',
    });
    await this.persist();
    await this.broadcast();
    return res.restricted;
  }

  async addSkill(rawText: string, filename?: string): Promise<{ ok: boolean; message: string }> {
    const parsed = parseSkillFile(rawText, filename);
    if (!parsed) {
      return {
        ok: false,
        message: 'Could not parse skill file. Use a Markdown SKILL.md (optional YAML frontmatter) or JSON skill file.',
      };
    }
    this.skills = upsertSkillInList(this.skills, parsed);
    await saveSkills(this.skills);
    this.syncAuxStateFields();
    this.addEntry({
      role: 'system',
      text: `Skill installed: @${parsed.name} — ${parsed.description}`,
      status: 'ok',
    });
    await this.broadcast();
    return { ok: true, message: `Installed skill @${parsed.name}` };
  }

  async toggleSkill(id: string, enabled: boolean): Promise<void> {
    this.skills = toggleSkillInList(this.skills, id, enabled);
    await saveSkills(this.skills);
    this.syncAuxStateFields();
    await this.broadcast();
  }

  async deleteSkill(id: string): Promise<void> {
    this.skills = removeSkillFromList(this.skills, id);
    await saveSkills(this.skills);
    this.syncAuxStateFields();
    await this.broadcast();
  }

  getMacrosSummary(): Array<{ id: string; name: string }> {
    return this.macros.map((m) => ({ id: m.id, name: m.name }));
  }

  async rememberWhatUserDid(): Promise<{ ok: boolean; message: string }> {
    if (this.lastRunMacroSteps.length > 0) {
      return await this.saveLastRunAsMacro(this.lastRunGoal || 'Remembered workflow');
    }
    const lastAction = [...this.state.transcript]
      .reverse()
      .find((t) => t.role === 'action' && t.status === 'ok');
    if (lastAction) {
      const host = (() => {
        try {
          return new URL(lastAction.tabUrl || this.state.activeUrl).hostname.replace(/^www\./i, '').toLowerCase() || '*';
        } catch {
          return '*';
        }
      })();
      await this.addSiteNote(host, `Prefer repeating: ${lastAction.text.slice(0, 180)}`);
      return { ok: true, message: `Saved site memory for ${host}` };
    }
    return {
      ok: false,
      message: 'Nothing recent to remember yet — run one action or task first, then say "Remember what I did right now".',
    };
  }

  async setControlMode(enabled: boolean): Promise<void> {
    this.state.controlModeEnabled = enabled;
    if (!enabled) {
      this.state.lastGestureLabel = null;
      this.lastClassifiedFrameSig = '';
    }
    this.addEntry({
      role: 'system',
      text: enabled
        ? 'Gesture Control ON — show thumbs up, victory (2 fingers), or your bound gestures.'
        : 'Gesture Control OFF.',
      status: 'info',
    });
    await this.broadcast();
  }

  async addGestureBinding(spec: Omit<GestureBinding, 'id'>): Promise<void> {
    this.gestureBindings = appendGestureBinding(this.gestureBindings, spec);
    await saveGestureBindings(this.gestureBindings);
    this.syncAuxStateFields();
    this.addEntry({
      role: 'system',
      text: `Bound ${GESTURE_LABELS[spec.gesture]} -> ${spec.label}`,
      status: 'ok',
    });
    await this.broadcast();
  }

  async removeGestureBinding(id: string): Promise<void> {
    this.gestureBindings = removeGestureBindingFromList(this.gestureBindings, id);
    await saveGestureBindings(this.gestureBindings);
    this.syncAuxStateFields();
    await this.broadcast();
  }

  async triggerGesture(gesture: GestureKind): Promise<{ ok: boolean; message: string }> {
    const matches = this.gestureBindings.filter((b) => b.gesture === gesture);
    if (matches.length === 0) {
      return { ok: false, message: `No workflow/action bound to ${GESTURE_LABELS[gesture]}.` };
    }
    const labels = matches.map((b) => b.label).join(' + ');
    this.state.lastGestureLabel = `${GESTURE_LABELS[gesture]} -> ${labels}`;
    this.addEntry({
      role: 'system',
      text: `Gesture: ${GESTURE_LABELS[gesture]} -> ${labels}`,
      status: 'ok',
    });
    await this.broadcast();

    const tab = await getActiveTab();
    for (const binding of matches) {
      if (binding.targetKind === 'workflow') {
        void this.runMacro(binding.targetId);
        continue;
      }
      if (binding.targetKind === 'task' && binding.taskPrompt?.trim()) {
        if (
          this.state.status === 'thinking' ||
          this.state.status === 'acting' ||
          this.state.status === 'awaiting_confirm'
        ) {
          this.addEntry({
            role: 'system',
            text: `Skipped gesture task "${binding.label}" because another task is already running.`,
            status: 'info',
          });
          continue;
        }
        void this.startPrompt(binding.taskPrompt.trim(), 'drive');
        continue;
      }
      if (binding.targetId === 'stop') {
        await this.stop('Stopped by gesture.');
      } else if (binding.targetId === 'go_back' && tab?.id !== undefined) {
        await chrome.tabs.goBack(tab.id).catch(() => {});
      } else if (binding.targetId === 'go_forward' && tab?.id !== undefined) {
        await chrome.tabs.goForward(tab.id).catch(() => {});
      } else if (binding.targetId === 'reload' && tab?.id !== undefined) {
        await chrome.tabs.reload(tab.id).catch(() => {});
      } else if (binding.targetId === 'new_tab') {
        await chrome.tabs.create({ active: true }).catch(() => {});
      } else if (binding.targetId === 'scroll_up' && tab?.id !== undefined) {
        await sendToTab(tab.id, {
          type: 'CONTENT_EXEC_ACTION',
          mode: 'drive',
          action: { type: 'scroll', direction: 'up' },
        });
      } else if (binding.targetId === 'scroll_down' && tab?.id !== undefined) {
        await sendToTab(tab.id, {
          type: 'CONTENT_EXEC_ACTION',
          mode: 'drive',
          action: { type: 'scroll', direction: 'down' },
        });
      }
    }
    return { ok: true, message: this.state.lastGestureLabel };
  }

  async handleLocalGesture(
    gesture: GestureKind,
    confidence: number,
    latencyMs: number
  ): Promise<void> {
    if (
      !this.state.controlModeEnabled ||
      !this.state.actionCameraActive ||
      this.state.quietMode ||
      this.state.status === 'thinking' ||
      this.state.status === 'acting' ||
      this.state.status === 'awaiting_confirm'
    ) {
      return;
    }
    const now = Date.now();
    if (now - this.lastGestureTriggerAt < 2800) return;
    const hasBinding = this.gestureBindings.some((b) => b.gesture === gesture);
    const pct = Math.round(confidence * 100);
    if (hasBinding) {
      this.lastGestureTriggerAt = now;
      await this.triggerGesture(gesture);
      if (this.state.lastGestureLabel) {
        this.state.lastGestureLabel = `${this.state.lastGestureLabel} (local ${latencyMs}ms)`;
        await this.broadcast();
      }
    } else {
      this.state.lastGestureLabel = `Seen: ${GESTURE_LABELS[gesture]} (${pct}% · local ${latencyMs}ms, unbound)`;
      await this.broadcast();
    }
  }

  async classifyLatestCameraGesture(): Promise<void> {
    if (
      this.gestureClassifyInFlight ||
      !this.state.controlModeEnabled ||
      !this.state.actionCameraActive ||
      !this.latestCameraFrameUrl ||
      this.state.quietMode ||
      this.state.status === 'thinking' ||
      this.state.status === 'acting' ||
      this.state.status === 'awaiting_confirm'
    ) {
      return;
    }
    if (Date.now() - this.lastGestureTriggerAt < 2800) return;

    const frame = this.latestCameraFrameUrl;
    const frameSig = `${frame.length}:${frame.slice(-48)}`;
    if (frameSig === this.lastClassifiedFrameSig) return;

    const settings = await loadSettings();
    const apiKey = settings.providers.gemini?.apiKey?.trim();
    if (!apiKey && !settings.proxyConfig?.enabled) return;

    const model = FAST_GEMINI_MODEL;
    const coolKey = `gemini:${model}`;
    if (this.modelCooldowns.isCoolingDown(coolKey)) return;

    this.gestureClassifyInFlight = true;
    this.lastClassifiedFrameSig = frameSig;
    const callAbort = new AbortController();
    const timer = setTimeout(() => callAbort.abort(), 3500);
    try {
      const res = await runLlmTurn({
        provider: 'gemini',
        config: {
          ...settings.providers.gemini,
          model,
          supportsVision: true,
        },
        messages: [
          {
            role: 'system',
            text: 'Classify the single clearest hand gesture shown by the user into strict JSON only: {"gesture":"thumbs_up|thumbs_down|victory|open_palm|fist|pointing_up|ok_sign|none","confidence":0.0-1.0}. Note: "victory" means two fingers raised in a V/peace sign; "thumbs_up" means thumb raised clearly upward. If no clear hand gesture is held up, return {"gesture":"none","confidence":0.0}.',
          },
          {
            role: 'user',
            text: 'What clear hand gesture is shown? JSON only.',
            imageDataUrl: frame,
          },
        ],
        stream: false,
        temperature: 0,
        maxTokens: 60,
        proxyConfig: settings.proxyConfig,
        signal: callAbort.signal,
        onAction: async () => {},
      });
      this.modelCooldowns.clear(coolKey);
      const parsed = parseGestureClassifierReply(res.rawText);
      if (parsed.gesture !== 'none' && parsed.confidence >= 0.72) {
        const hasBinding = this.gestureBindings.some((b) => b.gesture === parsed.gesture);
        if (hasBinding) {
          this.lastGestureTriggerAt = Date.now();
          await this.triggerGesture(parsed.gesture);
        } else {
          this.state.lastGestureLabel = `Seen: ${GESTURE_LABELS[parsed.gesture]} (unbound)`;
          await this.broadcast();
        }
      }
    } catch (err) {
      if (isRateLimitOrTransientError(err)) {
        this.modelCooldowns.markRateLimited(
          coolKey,
          err instanceof Error ? err.message : String(err)
        );
      }
    } finally {
      clearTimeout(timer);
      this.gestureClassifyInFlight = false;
    }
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

  setLatestCameraFrame(dataUrl: string | null): void {
    this.latestCameraFrameUrl = dataUrl;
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

  private recordSessionSteps(steps: MacroStep[], goal?: string, startUrl?: string): void {
    if (steps.length === 0) return;
    if (!this.sessionMacroStartUrl && startUrl && /^https?:\/\//i.test(startUrl)) {
      this.sessionMacroStartUrl = startUrl;
    } else if (!this.sessionMacroStartUrl && steps[0]?.recordedUrl && /^https?:\/\//i.test(steps[0].recordedUrl)) {
      this.sessionMacroStartUrl = steps[0].recordedUrl;
    }
    if (goal?.trim()) {
      const g = goal.trim();
      if (this.sessionMacroGoals[this.sessionMacroGoals.length - 1] !== g) {
        this.sessionMacroGoals.push(g);
        if (this.sessionMacroGoals.length > 25) this.sessionMacroGoals.shift();
      }
    }
    this.sessionMacroSteps.push(...steps);
    if (this.sessionMacroSteps.length > 60) {
      this.sessionMacroSteps = this.sessionMacroSteps.slice(-60);
    }
    this.lastRunMacroSteps = consolidateWorkflowSteps(this.sessionMacroSteps);
    if (!this.lastRunStartUrl && this.sessionMacroStartUrl) {
      this.lastRunStartUrl = this.sessionMacroStartUrl;
    }
  }

  async saveLastRunAsMacro(customName?: string): Promise<{ ok: boolean; message: string }> {
    const rawSteps =
      this.sessionMacroSteps.length > 0 ? this.sessionMacroSteps : this.lastRunMacroSteps;
    const consolidated = consolidateWorkflowSteps(rawSteps);
    const startUrl =
      this.sessionMacroStartUrl || this.lastRunStartUrl || this.state.activeUrl;
    const autoName = inferWorkflowName(
      consolidated,
      this.sessionMacroGoals.length > 0 ? this.sessionMacroGoals : [this.lastRunGoal],
      extractHostFromUrl(startUrl)
    );
    const macro = createWorkflowMacro({
      // Do NOT slice before createWorkflowMacro — slicing early truncates {{VECTRA_EMAIL_1}} into "{{"!
      name: customName?.trim() || autoName,
      startUrl,
      originalGoal:
        this.sessionMacroGoals.filter((g) => g.trim()).join(' -> ') || this.lastRunGoal,
      steps: consolidated,
      emailMap: this.lastRunEmailMap,
    });
    if (!macro) {
      return { ok: false, message: 'No recordable non-sensitive Drive steps from this chat yet.' };
    }
    this.macros = [macro, ...this.macros].slice(0, 40);
    await saveWorkflowMacros(this.macros);
    this.syncAuxStateFields();
    const preview = macro.steps
      .slice(0, 7)
      .map((s, i) => `${i + 1}. ${s.label.replace(/\.\.\.$/, '')}`)
      .join(' -> ');
    this.addEntry({
      role: 'system',
      text: `Saved 0-token workflow "${macro.name}" (${macro.steps.length} steps): ${preview}`,
      status: 'ok',
    });
    await this.broadcast();
    return { ok: true, message: `Saved "${macro.name}" (${macro.steps.length} steps)` };
  }

  async reloadMacros(): Promise<void> {
    this.macros = await loadWorkflowMacros();
    this.syncAuxStateFields();
    await this.broadcast();
  }

  async renameMacro(id: string, name: string): Promise<void> {
    this.macros = renameWorkflowMacroInList(this.macros, id, name);
    await saveWorkflowMacros(this.macros);
    const updated = this.macros.find((m) => m.id === id);
    if (updated) {
      let changedBindings = false;
      this.gestureBindings = this.gestureBindings.map((b) => {
        if (b.targetKind === 'workflow' && b.targetId === id && b.label !== updated.name) {
          changedBindings = true;
          return { ...b, label: updated.name };
        }
        return b;
      });
      if (changedBindings) await saveGestureBindings(this.gestureBindings);
    }
    this.syncAuxStateFields();
    await this.broadcast();
  }

  async deleteMacro(id: string): Promise<void> {
    this.macros = this.macros.filter((m) => m.id !== id);
    await saveWorkflowMacros(this.macros);
    const nextBindings = this.gestureBindings.filter(
      (b) => !(b.targetKind === 'workflow' && b.targetId === id)
    );
    if (nextBindings.length !== this.gestureBindings.length) {
      this.gestureBindings = nextBindings;
      await saveGestureBindings(this.gestureBindings);
    }
    this.syncAuxStateFields();
    await this.broadcast();
  }

  async runMacro(id: string): Promise<void> {
    const macro = this.macros.find((m) => m.id === id);
    if (!macro) {
      this.fail('Workflow not found.');
      return;
    }
    if (hasUnresolvedEmailToken(macro)) {
      const msg =
        'This older workflow saved an expired email placeholder ({{VECTRA_EMAIL_...}}). Delete it, compose once with the email, and click Save Workflow again so VECTRA stores the email locally.';
      this.addEntry({ role: 'system', text: msg, status: 'error' });
      this.state.status = 'idle';
      this.state.caption = 'Re-save workflow once to store the recipient email locally.';
      await this.broadcast();
      return;
    }
    const tab = await getActiveTab();
    if (!tab?.id) {
      this.fail('No active browser tab found.');
      return;
    }
    if (this.isTabProtected(tab.id)) {
      this.addEntry({
        role: 'system',
        text: `Skipped workflow "${macro.name}" — this tab is protected (shielded). Unlock it or switch tabs first.`,
        status: 'info',
      });
      this.state.status = 'idle';
      this.state.caption = 'This tab is protected — unlock it or switch tabs to run a workflow.';
      await this.broadcast();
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
      // If triggered from New Tab or a different site (e.g. Open palm gesture while on Google),
      // navigate to the workflow's saved startUrl first so steps execute on the right site!
      if (macro.startUrl && macro.hostPattern && macro.hostPattern !== '*') {
        let curHost = '';
        try {
          curHost = new URL(this.state.activeUrl).hostname.toLowerCase();
        } catch {
          curHost = '';
        }
        if (!curHost || !curHost.includes(macro.hostPattern.replace(/^www\./, ''))) {
          await chrome.tabs.update(tab.id, { url: macro.startUrl }).catch(() => {});
          this.state.activeUrl = macro.startUrl;
          const startedAt = Date.now();
          while (Date.now() - startedAt < 5000 && !controller.signal.aborted) {
            const t = await chrome.tabs.get(tab.id).catch(() => null);
            if (t?.status === 'complete') break;
            await new Promise((r) => setTimeout(r, 200));
          }
          await ensureContentScript(tab.id, macro.startUrl);
        }
      }

      for (let i = 0; i < macro.steps.length; i++) {
        if (controller.signal.aborted) break;
        const step = macro.steps[i]!;
        const replayAction = prepareMacroStepForReplay(step);
        const t0 = performance.now();

        // Skip redundant full reload when already on the exact target URL (e.g. Gmail SPA already open)
        if (
          replayAction.type === 'navigate' &&
          this.state.activeUrl &&
          this.state.activeUrl.replace(/\/$/, '') === replayAction.url.replace(/\/$/, '')
        ) {
          this.addEntry({
            role: 'action',
            text: `[0-tok ${i + 1}/${macro.steps.length}] Already on ${replayAction.url}`,
            status: 'ok',
            actionType: 'navigate',
            tabUrl: this.state.activeUrl,
          });
          passed++;
          continue;
        }

        let res = await this.executeAction(replayAction, 'drive', controller.signal);
        // Retry briefly for heavy SPAs (e.g. Gmail Compose button or To input hydrating after navigate)
        const isTargetAction =
          replayAction.type === 'click' ||
          replayAction.type === 'double_click' ||
          replayAction.type === 'type' ||
          replayAction.type === 'select' ||
          replayAction.type === 'hover';
        if (isTargetAction) {
          for (let attempt = 0; attempt < 6 && !res.ok && !controller.signal.aborted; attempt++) {
            if (!/could not locate|no matching input|not editable|did not respond/i.test(res.message)) break;
            await new Promise((r) => setTimeout(r, 500));
            res = await this.executeAction(replayAction, 'drive', controller.signal);
          }
        }
        const ms = Math.max(1, Math.round(performance.now() - t0));
        this.state.lastStepMs = ms;
        this.state.metrics = recordActionMetric(
          this.state.metrics ?? createEmptyMetrics(),
          replayAction.type,
          res.ok,
          ms
        );
        this.addEntry({
          role: 'action',
          text: `[0-tok ${i + 1}/${macro.steps.length}] ${res.message}`,
          status: res.ok ? 'ok' : 'error',
          actionType: replayAction.type,
          tabUrl: this.state.activeUrl,
        });
        if (!res.ok) {
          // Stop cleanly instead of launching an AI self-heal loop that can spin
          // processing -> acting -> processing or wander onto the wrong site.
          const hasLabel = 'label' in replayAction && Boolean(replayAction.label);
          const hint = !hasLabel && isTargetAction
            ? `Step "${step.label}" only saved an old numeric element ID with no label — delete and re-save this workflow once.`
            : macro.startUrl
              ? 'Page layout may have changed — run it manually once or re-save this workflow.'
              : `Open ${macro.hostPattern || 'the target page'} first, or re-save this workflow from that site.`;
          const msg = `Workflow "${macro.name}" stopped at step ${i + 1}/${macro.steps.length}: ${res.message} (${step.label}). ${hint}`;
          this.addEntry({ role: 'system', text: msg, status: 'error' });
          this.state.status = 'idle';
          this.state.caption = `Stopped at step ${i + 1}/${macro.steps.length}.`;
          if (this.abortController === controller) this.abortController = null;
          await this.persist();
          await this.broadcast();
          return;
        }
        passed++;
        if (replayAction.type === 'navigate') {
          const startedAt = Date.now();
          while (Date.now() - startedAt < 6000 && !controller.signal.aborted) {
            const t = await chrome.tabs.get(tab.id).catch(() => null);
            if (t?.status === 'complete') break;
            await new Promise((r) => setTimeout(r, 200));
          }
          await new Promise((r) => setTimeout(r, 600));
          await ensureContentScript(tab.id, this.state.activeUrl);
        } else {
          await new Promise((r) => setTimeout(r, 240));
        }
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

  private lastLiveAssistantAt = 0;

  addLiveAssistantEntry(text: string): void {
    const clean = text.trim();
    if (!clean) return;
    const now = Date.now();
    const last = this.state.transcript[this.state.transcript.length - 1];
    if (last && last.role === 'assistant' && now - this.lastLiveAssistantAt < 4500) {
      last.text = `${last.text} ${clean}`.replace(/\s+/g, ' ').trim();
      last.timestamp = now;
      const lastHist = this.conversationHistory[this.conversationHistory.length - 1];
      if (lastHist && lastHist.role === 'assistant') {
        lastHist.text = last.text;
      }
    } else {
      this.addEntry({ role: 'assistant', text: clean, status: 'ok' });
      this.conversationHistory.push({ role: 'assistant', text: clean });
      if (this.conversationHistory.length > 16) {
        this.conversationHistory = this.conversationHistory.slice(-16);
      }
    }
    this.lastLiveAssistantAt = now;
    void this.persist();
    void this.broadcast();
  }

  async setTranslateLang(lang: string): Promise<void> {
    const clean = lang && lang !== 'off' ? lang : 'off';
    this.state.translateLang = clean;
    this.state.liveCaption =
      clean === 'off'
        ? null
        : {
            lang: clean,
            source: '',
            translated: '',
            status: 'listening',
            updatedAt: Date.now(),
          };
    await this.broadcast();
  }

  setPendingActionLiveOpen(req: { translateLang?: string; requestedAt: number } | null): void {
    this.state.pendingActionLiveOpen = req;
    void this.broadcast();
  }

  setLiveCaptionSource(sourceText: string): void {
    const lang = this.state.translateLang;
    if (!lang || lang === 'off') return;
    const clean = sourceText.trim();
    if (!clean) return;
    const prev = this.state.liveCaption;
    this.state.liveCaption = {
      lang,
      source: clean.slice(-260),
      translated: prev?.lang === lang ? prev.translated : '',
      status: 'translating',
      updatedAt: Date.now(),
    };
    void this.broadcast();
  }

  async translateForLiveCaption(
    sourceText: string,
    targetLang: string,
    signal: AbortSignal
  ): Promise<void> {
    const clean = sourceText.trim();
    if (!clean || !targetLang || targetLang === 'off') return;
    if (this.state.translateLang !== targetLang || signal.aborted) return;
    const settings = await loadSettings();
    const activeProvider = settings.activeProvider;
    const model =
      activeProvider === 'gemini'
        ? FAST_GEMINI_MODEL
        : settings.providers[activeProvider].model;
    try {
      const res = await runLlmTurn({
        provider: activeProvider,
        config: {
          ...settings.providers[activeProvider],
          model,
          supportsVision: false,
        },
        messages: [
          {
            role: 'system',
            text: `You are VECTRA's real-time live caption translator. Translate the user's spoken transcript faithfully into ${targetLang} using its natural script (e.g. Devanagari for Hindi, kanji/kana for Japanese, Hanzi for Chinese, Arabic script for Arabic). Output ONLY the translated ${targetLang} text. No quotes, no explanations, no markdown, no JSON.`,
          },
          { role: 'user', text: clean.slice(-320) },
        ],
        stream: false,
        temperature: 0.1,
        maxTokens: 220,
        thinkingLevelOverride: 'low',
        proxyConfig: settings.proxyConfig,
        signal,
        onAction: async () => {},
      });
      if (signal.aborted || this.state.translateLang !== targetLang) return;
      const translated = res.rawText.trim();
      this.state.liveCaption = {
        lang: targetLang,
        source: clean.slice(-260),
        translated: translated || clean,
        status: translated ? 'ready' : 'listening',
        updatedAt: Date.now(),
      };
      await this.broadcast();
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
      if (this.state.translateLang !== targetLang) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.state.liveCaption = {
        lang: targetLang,
        source: clean.slice(-260),
        translated: `Translation error: ${msg.slice(0, 120)}`,
        status: 'error',
        updatedAt: Date.now(),
      };
      await this.broadcast();
    }
  }

  async setActionCameraActive(active: boolean): Promise<void> {
    this.state.actionCameraActive = active;
    this.state.actionLiveActive = active || Boolean(this.state.actionLiveOpen) || this.state.isVoiceActive;
    await this.broadcast();
  }

  async setActionLiveOpen(open: boolean): Promise<void> {
    this.state.actionLiveOpen = open;
    this.state.actionLiveActive = open || Boolean(this.state.actionCameraActive) || this.state.isVoiceActive;
    await this.broadcast();
  }

  setUserAttachments(attachments: MediaAttachment[]): void {
    this.userAttachments = attachments.slice(0, 6);
    if (this.userAttachments.length > 0) {
      this.lastAttachment = this.userAttachments[this.userAttachments.length - 1]!;
      const latestImg = [...this.userAttachments].reverse().find((a) => a.kind === 'image' && a.dataUrl);
      if (latestImg?.dataUrl) {
        this.state.lastGeneratedMedia = {
          dataUrl: latestImg.dataUrl,
          prompt: latestImg.name,
          kind: 'nano-banana',
          createdAt: Date.now(),
        };
      }
    }
    this.state.queuedAttachmentNames = this.userAttachments.map((a) => a.name);
    void this.broadcast();
  }

  addUserAttachment(att: MediaAttachment): void {
    this.userAttachments = [...this.userAttachments.filter((a) => a.id !== att.id), att].slice(-6);
    this.lastAttachment = att;
    if (att.kind === 'image' && att.dataUrl) {
      this.state.lastGeneratedMedia = {
        dataUrl: att.dataUrl,
        prompt: att.name,
        kind: 'nano-banana',
        createdAt: Date.now(),
      };
    }
    this.state.queuedAttachmentNames = this.userAttachments.map((a) => a.name);
    void this.broadcast();
  }

  private clearUserAttachments(): void {
    this.userAttachments = [];
    this.state.queuedAttachmentNames = [];
    this.state.attachmentsClearedAt = Date.now();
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

  async updateVoiceState(
    isVoiceActive: boolean,
    isSpeaking?: boolean,
    error?: string,
    liveReconnecting?: boolean
  ): Promise<void> {
    this.state.isVoiceActive = isVoiceActive;
    if (liveReconnecting !== undefined) this.state.liveReconnecting = liveReconnecting;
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

  private recordDownloadFile(opts: {
    dataUrl: string;
    filename: string;
    mimeType: string;
    kind: 'pdf' | 'image' | 'diagram';
    label: string;
    sizeBytes?: number;
    pageCount?: number;
    width?: number;
    height?: number;
  }): DownloadEntry {
    let bytes = opts.sizeBytes ?? 0;
    if (!bytes) {
      try {
        bytes = dataUrlToBytes(opts.dataUrl).bytes.length;
      } catch {
        bytes = 0;
      }
    }
    const id = uid();
    const entry: DownloadEntry = {
      id,
      filename: opts.filename,
      mimeType: opts.mimeType,
      kind: opts.kind,
      label: opts.label,
      sizeBytes: bytes,
      sizeLabel: formatBytes(bytes),
      createdAt: Date.now(),
      ...(opts.pageCount ? { pageCount: opts.pageCount } : {}),
      ...(opts.width ? { width: opts.width } : {}),
      ...(opts.height ? { height: opts.height } : {}),
    };
    this.downloadBlobs.set(id, {
      dataUrl: opts.dataUrl,
      filename: opts.filename,
      mimeType: opts.mimeType,
    });
    const next = [entry, ...(this.state.downloads ?? [])];
    while (next.length > 20) {
      const removed = next.pop();
      if (removed) this.downloadBlobs.delete(removed.id);
    }
    this.state.downloads = next;
    return entry;
  }

  getDownloadFile(id: string): { ok: boolean; dataUrl?: string; filename?: string; mimeType?: string } {
    const item = this.downloadBlobs.get(id);
    if (!item) return { ok: false };
    return { ok: true, ...item };
  }

  async clearDownloads(): Promise<void> {
    this.downloadBlobs.clear();
    this.state.downloads = [];
    this.sessionMacroSteps = [];
    this.sessionMacroGoals = [];
    this.sessionMacroStartUrl = '';
    this.lastRunMacroSteps = [];
    this.lastRunStartUrl = '';
    this.lastRunGoal = '';
    this.state.lastGeneratedMedia = null;
    await this.persist();
    await this.broadcast();
  }

  async clearHistory(): Promise<void> {
    this.sensitiveVault.wipe();
    this.lastRunEmailMap = {};
    this.state.transcript = [];
    this.conversationHistory = [];
    this.savedNotes = '';
    this.previousTabId = null;
    this.state.interimTranscript = '';
    this.downloadBlobs.clear();
    this.state.downloads = [];
    this.sessionMacroSteps = [];
    this.sessionMacroGoals = [];
    this.sessionMacroStartUrl = '';
    this.lastRunMacroSteps = [];
    this.lastRunStartUrl = '';
    this.lastRunGoal = '';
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

  async pasteLastGeneratedImage(opts?: {
    placement?: 'end' | 'start' | 'cursor';
    maxWidth?: number;
  }): Promise<ActionExecResult> {
    const media = this.state.lastGeneratedMedia;
    if (!media?.dataUrl) {
      return { ok: false, message: 'No generated image or diagram yet.' };
    }
    const activeTab =
      this.state.activeTabId !== null
        ? await chrome.tabs.get(this.state.activeTabId).catch(() => null)
        : null;
    const tab = activeTab?.id && !isRestrictedBrowserUrl(activeTab.url) ? activeTab : await getActiveTab();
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
      filename:
        media.filename || (media.kind === 'diagram' ? 'vectra-diagram.png' : 'vectra-image.png'),
      svg: media.svg,
      placement: opts?.placement,
      maxWidth: opts?.maxWidth,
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
    const hadActiveTask = Boolean(
      this.abortController ||
        this.confirmResolver ||
        this.state.status === 'thinking' ||
        this.state.status === 'acting' ||
        this.state.status === 'guiding' ||
        this.state.status === 'awaiting_confirm'
    );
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
    this.state.interimTranscript = '';
    await this.stopSpeakCb();

    if (!hadActiveTask) {
      // Avoid spamming "Stopped by user." when nothing was running; keep Live listening intact if mic is on.
      this.state.status = this.state.isVoiceActive ? 'listening' : 'idle';
      this.state.caption = this.state.isVoiceActive
        ? 'Listening — mic is live.'
        : 'Ready — press the mic or type a command.';
      await this.broadcast();
      return;
    }

    this.state.status = 'stopped';
    this.state.caption = reason;
    this.addEntry({ role: 'system', text: reason, status: 'info' });
    await this.broadcast();

    // Return smoothly to listening (if mic is live) or idle after brief status indication
    setTimeout(() => {
      if (this.state.status === 'stopped') {
        this.state.status = this.state.isVoiceActive ? 'listening' : 'idle';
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
    attachments?: MediaAttachment[],
    originTab?: chrome.tabs.Tab | null
  ): Promise<void> {
    // Allow voice commands & Gemini Live delegate_task to seamlessly use files/photos/PDFs/videos
    // already attached in the Side Panel or floating notch dock!
    if (attachments && attachments.length > 0) {
      this.setUserAttachments(attachments);
    }
    const effectiveAttachments =
      attachments && attachments.length > 0
        ? attachments
        : this.userAttachments.length > 0
          ? [...this.userAttachments]
          : undefined;
    const hasAttachments = Boolean(effectiveAttachments && effectiveAttachments.length > 0);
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

    // Instant 0-token site fast paths (Excalidraw clear, Docs zoom, Maps +/- zoom, clear guides, video fullscreen)
    const fastTab = await getActiveTab();
    const fastTabAllowed = Boolean(
      fastTab?.id && !isRestrictedBrowserUrl(fastTab.url) && !this.isTabProtected(fastTab.id)
    );
    const fastHit = matchInstantFastPath(fastTab?.url, prompt, { tabAllowed: fastTabAllowed });
    if (fastHit?.kind === 'excalidraw_clear' && fastTab?.id) {
      this.abortController = null;
      this.state.activeTabId = fastTab.id;
      this.state.activeUrl = fastTab.url ?? '';
      await ensureContentScript(fastTab.id, fastTab.url);
      if (this.state.annotationsCount > 0) {
        await this.clearAnnotations();
      }
      const clearRes = await this.executeAction(
        { type: 'clear_canvas' },
        'drive',
        new AbortController().signal
      );
      this.addEntry({
        role: 'action',
        text: clearRes.message,
        status: clearRes.ok ? 'ok' : 'error',
        actionType: 'clear_canvas',
        tabUrl: this.state.activeUrl,
      });
      this.state.status = clearRes.ok ? 'idle' : 'error';
      this.state.caption = clearRes.message;
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    if (fastHit?.kind === 'docs_zoom' && fastTab?.id) {
      this.abortController = null;
      this.state.activeTabId = fastTab.id;
      this.state.activeUrl = fastTab.url ?? '';
      if (fastHit.resetBrowserZoom) {
        await chrome.tabs.setZoom(fastTab.id, 1).catch(() => {});
      }
      const zRes = await this.executeAction(
        { type: 'zoom', direction: fastHit.direction },
        'drive',
        new AbortController().signal
      );
      this.addEntry({
        role: 'action',
        text: zRes.message,
        status: zRes.ok ? 'ok' : 'error',
        actionType: 'zoom',
        tabUrl: this.state.activeUrl,
      });
      this.state.status = zRes.ok ? 'idle' : 'error';
      this.state.caption = zRes.message;
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    if (fastHit?.kind === 'map_zoom' && fastTab?.id) {
      this.abortController = null;
      this.state.activeTabId = fastTab.id;
      this.state.activeUrl = fastTab.url ?? '';
      const zRes = await this.executeAction(
        { type: 'zoom', direction: fastHit.direction },
        'drive',
        new AbortController().signal
      );
      this.addEntry({
        role: 'action',
        text: zRes.message,
        status: zRes.ok ? 'ok' : 'error',
        actionType: 'zoom',
        tabUrl: this.state.activeUrl,
      });
      this.state.status = zRes.ok ? 'idle' : 'error';
      this.state.caption = zRes.message;
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    if (fastHit?.kind === 'clear_annotations') {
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

    if (fastHit?.kind === 'solve_maze' && fastTab?.id) {
      this.abortController = null;
      this.state.activeTabId = fastTab.id;
      this.state.activeUrl = fastTab.url ?? '';
      this.state.mode = 'guide';
      this.state.status = 'guiding';
      this.state.caption = 'Solving maze with exact pixel BFS...';
      await this.broadcast(settings);
      const t0 = performance.now();
      const mazeRes = await this.executeAction(
        { type: 'solve_maze', label: 'Solved Maze' },
        'guide',
        new AbortController().signal
      );
      const ms = Math.max(1, Math.round(performance.now() - t0));
      this.state.lastStepMs = ms;
      this.state.metrics = recordActionMetric(
        this.state.metrics ?? createEmptyMetrics(),
        'solve_maze',
        mazeRes.ok,
        ms
      );
      if (mazeRes.ok) this.state.annotationsCount++;
      this.state.status = mazeRes.ok ? 'idle' : 'error';
      this.state.caption = mazeRes.message;
      this.addEntry({
        role: 'action',
        text: `${mazeRes.message} (${ms}ms)`,
        status: mazeRes.ok ? 'ok' : 'error',
        actionType: 'solve_maze',
        tabUrl: this.state.activeUrl,
      });
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    if (fastHit?.kind === 'video_fullscreen' && fastTab?.id) {
      await ensureContentScript(fastTab.id, fastTab.url);
      const fsAction: AgentAction = { type: 'press', key: fastHit.key };
      const prevTabId = this.state.activeTabId;
      this.state.activeTabId = fastTab.id;
      const fsCtrl = new AbortController();
      const fsRes = await this.executeAction(fsAction, 'drive', fsCtrl.signal);
      if (prevTabId !== null && !this.isTabProtected(fastTab.id)) {
        this.state.activeTabId = fastTab.id;
      }
      this.addEntry({
        role: 'action',
        text: fsRes.message,
        status: fsRes.ok ? 'ok' : 'error',
        actionType: 'press',
        tabUrl: fastTab.url ?? this.state.activeUrl,
      });
      this.abortController = null;
      this.state.status = 'idle';
      this.state.caption = fsRes.message;
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    // Local JellyKit-compatible toolkit (0-token, offline, zero bytes uploaded!)
    // Runs image resize, passport photo (+4x6 sheet), compress, convert, EXIF strip,
    // rotate/flip/grayscale, images-to-PDF, PDF info, and dev text tools right in the background.
    // Heavy JellyKit-only WASM tools (PDF->Word, OCR, PDF merge/compress, remove-bg, HEIC, video)
    // open the exact verified jellykit.net/tools/.../ route and auto-drop your queued file(s).
    const activeAtts =
      this.userAttachments.length > 0
        ? this.userAttachments
        : this.lastAttachment
          ? [this.lastAttachment]
          : [];
    const toolkitReq = parseLocalToolkitRequest(prompt, activeAtts);
    if (toolkitReq?.mode === 'downloads') {
      this.abortController = null;
      const items = this.state.downloads ?? [];
      this.state.openDownloadsSeq = Date.now();
      this.state.status = 'idle';
      this.state.caption = items.length ? `${items.length} file(s) ready in Downloads` : 'No downloads in this chat yet';
      this.addEntry({
        role: 'assistant',
        text: items.length
          ? `**Downloads in this chat (${items.length}):**\n${items
              .map((d, i) => `${i + 1}. **${d.filename}** · ${d.sizeLabel}${d.pageCount ? ` · ${d.pageCount}p` : ''}`)
              .join('\n')}`
          : 'No generated downloads in this chat yet. Upload a photo or PDF with `+` and ask me to convert, resize, compress, or make a passport photo.',
        status: 'info',
      });
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    if (toolkitReq?.mode === 'text') {
      const out = runLocalTextUtility(toolkitReq.util, toolkitReq.payload, toolkitReq.count);
      this.abortController = null;
      this.state.status = out.ok ? 'idle' : 'error';
      this.state.caption = toolkitReq.label;
      this.addEntry({
        role: 'assistant',
        text: out.text,
        status: out.ok ? 'ok' : 'error',
      });
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    if (toolkitReq?.mode === 'media' && this.processLocalMediaCb) {
      this.abortController = null;
      this.state.status = 'acting';
      this.state.caption = `Processing locally: ${toolkitReq.label}...`;
      await this.broadcast(settings);

      const proc = await this.processLocalMediaCb(toolkitReq.job, activeAtts);
      if (proc.fallbackToJellyKit && proc.fallbackUrl) {
        const fbUrl = proc.fallbackUrl;
        const fbLabel = proc.fallbackLabel ?? 'Compress PDF';
        this.state.caption = `Opening JellyKit ${fbLabel}...`;
        await this.broadcast(settings);
        const targetTab = await chrome.tabs.create({ url: fbUrl, active: true });
        let dropNote = '';
        if (targetTab.id) {
          await waitForTabComplete(targetTab.id, 15_000);
          this.state.activeTabId = targetTab.id;
          this.state.activeUrl = targetTab.url ?? fbUrl;
          let ready = false;
          for (let attempt = 0; attempt < 3 && !ready; attempt++) {
            ready = await ensureContentScript(targetTab.id, this.state.activeUrl);
            if (!ready) await new Promise((r) => setTimeout(r, 450));
          }
          if (ready && activeAtts.length > 0) {
            this.userAttachments = [...activeAtts];
            this.syncAuxStateFields();
            const dropRes = await this.executeAction(
              { type: 'attach_file', name: activeAtts[0]?.name, reason: `Load into JellyKit ${fbLabel}` },
              'drive',
              new AbortController().signal
            );
            dropNote = dropRes.ok
              ? ` Loaded **${activeAtts.map((a) => a.name).join(', ')}** automatically.`
              : ` Ready for your file (${dropRes.message}).`;
          }
        }
        this.addEntry({
          role: 'assistant',
          text: `${proc.message}${dropNote}`,
          status: 'info',
          tabUrl: fbUrl,
        });
        this.state.status = 'idle';
        this.state.caption = `JellyKit ${fbLabel} ready`;
        await this.persist();
        await this.broadcast(settings);
        return;
      }
      if (proc.ok && proc.dataUrl && proc.outputName && proc.mimeType) {
        const isPdf = proc.mimeType === 'application/pdf';
        this.state.lastGeneratedMedia = {
          dataUrl: proc.dataUrl,
          prompt: toolkitReq.label,
          kind: isPdf ? 'pdf' : 'toolkit',
          filename: proc.outputName,
          mimeType: proc.mimeType,
          createdAt: Date.now(),
        };
        this.recordDownloadFile({
          dataUrl: proc.dataUrl,
          filename: proc.outputName,
          mimeType: proc.mimeType,
          kind: isPdf ? 'pdf' : 'image',
          label: toolkitReq.label,
          sizeBytes: proc.bytesAfter,
          pageCount: proc.pageCount,
          width: proc.width,
          height: proc.height,
        });
        this.state.openDownloadsSeq = Date.now();
        const processedAtt: MediaAttachment = {
          id: uid(),
          kind: isPdf ? 'pdf' : 'image',
          name: proc.outputName,
          mimeType: proc.mimeType,
          dataUrl: proc.dataUrl,
        };
        this.lastAttachment = processedAtt;
        this.userAttachments = [processedAtt];
        this.syncAuxStateFields();
      }

      this.addEntry({
        role: 'assistant',
        text: proc.message,
        status: proc.ok ? 'ok' : 'error',
      });
      this.state.status = proc.ok ? 'idle' : 'error';
      this.state.caption = proc.ok
        ? proc.outputName
          ? `Ready: ${proc.outputName} (processed locally)`
          : toolkitReq.label
        : proc.message;
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    if (toolkitReq?.mode === 'jellykit_web') {
      this.abortController = null;
      this.state.status = 'acting';
      this.state.caption = `Opening JellyKit ${toolkitReq.tool.label}...`;
      await this.broadcast(settings);
      const curTab = await getActiveTab();
      const targetTab =
        curTab?.id && isJellyKitUrl(curTab.url) && curTab.url === toolkitReq.url
          ? curTab
          : await chrome.tabs.create({ url: toolkitReq.url, active: true });
      if (targetTab.id) {
        await waitForTabComplete(targetTab.id, 15_000);
        this.state.activeTabId = targetTab.id;
        this.state.activeUrl = targetTab.url ?? toolkitReq.url;
        let ready = false;
        for (let attempt = 0; attempt < 3 && !ready; attempt++) {
          ready = await ensureContentScript(targetTab.id, this.state.activeUrl);
          if (!ready) await new Promise((r) => setTimeout(r, 450));
        }
        let dropNote = '';
        if (ready && activeAtts.length > 0) {
          this.userAttachments = [...activeAtts];
          this.syncAuxStateFields();
          const dropRes = await this.executeAction(
            { type: 'attach_file', name: activeAtts[0]?.name, reason: toolkitReq.reason },
            'drive',
            new AbortController().signal
          );
          dropNote = dropRes.ok
            ? ` Dropped **${activeAtts.map((a) => a.name).join(', ')}** onto the tool automatically.`
            : ` Ready for your file (${dropRes.message}).`;
        }
        const msg = `Opened **JellyKit — ${toolkitReq.tool.label}** (100% browser-local, zero upload).${dropNote}`;
        this.addEntry({ role: 'assistant', text: msg, status: 'ok', tabUrl: toolkitReq.url });
        this.state.status = 'idle';
        this.state.caption = `JellyKit ${toolkitReq.tool.label} ready`;
        await this.persist();
        await this.broadcast(settings);
        return;
      }
    }

    // Instant 0-token Gmail Compose & Send fast paths — fills To/Subject/Body in ~0.4–1s
    // identically on ANY fresh computer (no saved workflows, selector memory, or LLM round-trips needed!).
    if (fastTabAllowed && fastTab?.id && isGmailUrl(fastTab.url) && isGmailSendIntent(prompt)) {
      this.abortController = null;
      this.state.activeTabId = fastTab.id;
      this.state.activeUrl = fastTab.url ?? '';
      await ensureContentScript(fastTab.id, this.state.activeUrl);
      const sendCtrl = new AbortController();
      this.abortController = sendCtrl;
      try {
        if (settings.safety.confirmCategories.submit_message) {
          const decision = await this.requestConfirmation(
            { type: 'click', label: 'Send' },
            'submit_message',
            'Send this email?',
            'Confirm sending the active Gmail draft',
            sendCtrl.signal,
            'Ready to send. Say allow to send, or don\'t allow to cancel.'
          );
          if (decision !== 'allow' || sendCtrl.signal.aborted) {
            this.state.status = 'idle';
            this.state.caption = 'Send cancelled.';
            await this.persist();
            await this.broadcast(settings);
            return;
          }
        }
        const sendRes =
          (await sendToTab<ActionExecResult>(fastTab.id, { type: 'CONTENT_GMAIL_SEND' })) ?? {
            ok: false,
            message: 'Gmail tab did not respond to Send.',
          };
        this.addEntry({
          role: 'action',
          text: sendRes.message,
          status: sendRes.ok ? 'ok' : 'error',
          actionType: 'click',
          tabUrl: this.state.activeUrl,
        });
        if (sendRes.ok) {
          this.recordSessionSteps(
            [
              {
                action: { type: 'click', label: 'Send' },
                label: 'Click "Send"',
                recordedUrl: this.state.activeUrl,
              },
            ],
            prompt,
            this.state.activeUrl
          );
          this.syncAuxStateFields();
        }
        this.state.status = sendRes.ok ? 'idle' : 'error';
        this.state.caption = sendRes.message;
        await this.persist();
        await this.broadcast(settings);
        return;
      } finally {
        this.abortController = null;
      }
    }

    const gmailCompose =
      (modeOverride ?? this.state.mode ?? settings.mode) === 'drive'
        ? parseGmailComposeIntent(prompt)
        : null;
    if (gmailCompose) {
      const gmailCtrl = new AbortController();
      this.abortController = gmailCtrl;
      this.state.status = 'acting';
      this.state.caption = `Drafting email to ${gmailCompose.to}...`;
      await this.broadcast(settings);
      try {
        let targetTabId: number | null = null;
        let targetUrl = '';
        if (fastTabAllowed && fastTab?.id && isGmailUrl(fastTab.url)) {
          targetTabId = fastTab.id;
          targetUrl = fastTab.url ?? 'https://mail.google.com';
          await ensureContentScript(targetTabId, targetUrl);
          const fillRes =
            (await sendToTab<ActionExecResult>(targetTabId, {
              type: 'CONTENT_GMAIL_COMPOSE',
              to: gmailCompose.to,
              subject: gmailCompose.subject,
              body: gmailCompose.body,
            })) ?? { ok: false, message: 'Gmail tab did not respond to compose.' };
          if (!fillRes.ok) {
            throw new Error(fillRes.message);
          }
          this.addEntry({
            role: 'action',
            text: fillRes.message,
            status: 'ok',
            actionType: 'type',
            tabUrl: targetUrl,
          });
        } else {
          // From any non-Gmail tab: official Gmail compose URL pre-fills To/Subject/Body in 1 step!
          const composeUrl = buildGmailComposeUrl(gmailCompose);
          const created = await chrome.tabs.create({ url: composeUrl, active: true });
          if (created.id) {
            await waitForTabComplete(created.id, 15_000);
            targetTabId = created.id;
            targetUrl = created.url ?? composeUrl;
            await ensureContentScript(targetTabId, targetUrl);
          }
          this.addEntry({
            role: 'action',
            text: `Opened pre-filled Gmail draft to ${gmailCompose.to}`,
            status: 'ok',
            actionType: 'new_tab',
            tabUrl: composeUrl,
          });
        }

        if (targetTabId !== null) {
          this.state.activeTabId = targetTabId;
          this.state.activeUrl = targetUrl;
          // Record the full clean multi-step Gmail sequence so Save Workflow captures the whole flow (not just 1 step!)
          const gmailSteps: MacroStep[] = [];
          if (!isGmailUrl(fastTab?.url)) {
            gmailSteps.push({
              action: { type: 'navigate', url: 'https://mail.google.com/mail/u/0/#inbox' },
              label: 'Open Gmail',
              recordedUrl: 'https://mail.google.com/mail/u/0/#inbox',
            });
          }
          gmailSteps.push({
            action: { type: 'click', label: 'Compose' },
            label: 'Click "Compose"',
            recordedUrl: 'https://mail.google.com/mail/u/0/#inbox',
          });
          gmailSteps.push({
            action: { type: 'type', label: 'To recipients', text: gmailCompose.to, pressEnter: true },
            label: `Type "${gmailCompose.to}" into "To recipients"`,
            recordedUrl: targetUrl,
          });
          if (gmailCompose.subject) {
            gmailSteps.push({
              action: { type: 'type', label: 'Subject', text: gmailCompose.subject },
              label: `Type "${gmailCompose.subject.slice(0, 42)}" into "Subject"`,
              recordedUrl: targetUrl,
            });
          }
          if (gmailCompose.body) {
            gmailSteps.push({
              action: { type: 'type', label: 'Message Body', text: gmailCompose.body },
              label: `Type "${gmailCompose.body.slice(0, 42)}" into "Message Body"`,
              recordedUrl: targetUrl,
            });
          }
          this.recordSessionSteps(gmailSteps, prompt, 'https://mail.google.com/mail/u/0/#inbox');
          this.syncAuxStateFields();
          if (activeAtts.length > 0) {
            this.userAttachments = [...activeAtts];
            this.syncAuxStateFields();
            const attRes = await this.executeAction(
              { type: 'attach_file', name: activeAtts[0]?.name, reason: 'Attach file to Gmail draft' },
              'drive',
              gmailCtrl.signal
            );
            this.addEntry({
              role: 'action',
              text: attRes.message,
              status: attRes.ok ? 'ok' : 'error',
              actionType: 'attach_file',
              tabUrl: targetUrl,
            });
          }
        }

        if (gmailCompose.shouldSend && targetTabId !== null && isGmailUrl(targetUrl)) {
          const allowSend = !settings.safety.confirmCategories.submit_message
            ? 'allow'
            : await this.requestConfirmation(
                { type: 'click', label: 'Send' },
                'submit_message',
                `Send email to ${gmailCompose.to}?`,
                gmailCompose.subject ? `Subject: ${gmailCompose.subject}` : 'Draft is filled and ready to send',
                gmailCtrl.signal,
                'Draft is ready. Say allow to send, or don\'t allow to keep it as a draft.'
              );
          if (allowSend === 'allow' && !gmailCtrl.signal.aborted) {
            const sendRes =
              (await sendToTab<ActionExecResult>(targetTabId, { type: 'CONTENT_GMAIL_SEND' })) ?? {
                ok: false,
                message: 'Could not click Gmail Send button.',
              };
            this.addEntry({
              role: 'action',
              text: sendRes.message,
              status: sendRes.ok ? 'ok' : 'error',
              actionType: 'click',
              tabUrl: targetUrl,
            });
            if (sendRes.ok) {
              this.recordSessionSteps(
                [
                  {
                    action: { type: 'click', label: 'Send' },
                    label: 'Click "Send"',
                    recordedUrl: targetUrl,
                  },
                ],
                'Send email',
                'https://mail.google.com/mail/u/0/#inbox'
              );
              this.syncAuxStateFields();
            }
            this.state.status = sendRes.ok ? 'idle' : 'error';
            this.state.caption = sendRes.ok ? `Sent email to ${gmailCompose.to}.` : sendRes.message;
            await this.persist();
            await this.broadcast(settings);
            return;
          }
        }

        this.state.status = 'idle';
        this.state.caption = `Draft ready for ${gmailCompose.to} — say "click send" when ready.`;
        await this.persist();
        await this.broadcast(settings);
        return;
      } catch (err) {
        // Fall through to standard LLM loop only if the instant fast path failed unexpectedly
        this.addEntry({
          role: 'system',
          text: `Fast Gmail compose fallback (${err instanceof Error ? err.message : String(err)})`,
          status: 'info',
        });
      } finally {
        this.abortController = null;
      }
    }

    const visibleTab =
      originTab?.id !== undefined
        ? (await chrome.tabs.get(originTab.id).catch(() => null)) ?? originTab
        : await getActiveTab();
    if (!visibleTab?.id) {
      this.fail('No active browser tab found.');
      return;
    }

    // Instant 0-token voice/text toggle for per-tab Shield ("restrict this tab" / "unlock this tab")
    const shieldCmd = parseTabShieldCommand(prompt);
    if (shieldCmd) {
      const restricted = await this.toggleTabProtected(visibleTab.id, shieldCmd === 'restrict');
      this.abortController = null;
      this.state.status = 'idle';
      this.state.caption = restricted
        ? 'Tab protected — voice & actions will leave this tab untouched.'
        : 'Tab unlocked.';
      await this.broadcast(settings);
      return;
    }

    const visibleProtected = this.isTabProtected(visibleTab.id);
    if (!visibleProtected && !isRestrictedBrowserUrl(visibleTab.url)) {
      this.lastUnrestrictedTabId = visibleTab.id;
    }

    const matchedSkillsEarly = matchSkillsForPrompt(prompt, this.state.activeUrl, this.skills);
    const forcedChatEarly = matchedSkillsEarly.some((s) => s.mode === 'chat');
    const forcedActionEarly = matchedSkillsEarly.some((s) => s.mode === 'drive' || s.mode === 'guide');
    const isChatEarly =
      !isCameraReadTask(prompt) &&
      !forcedActionEarly &&
      (forcedChatEarly ||
        isConversationalQuery(prompt, {
          hasAttachments: Boolean(attachments?.length || this.userAttachments.length),
        }));

    // Never touch, click, type, scroll, or read a shielded/protected tab —
    // except let the user explicitly switch AWAY to a matching unshielded tab!
    let tab: chrome.tabs.Tab & { id: number } = { ...visibleTab, id: visibleTab.id };
    if (visibleProtected && !isChatEarly) {
      const switchMode: AgentMode = modeOverride ?? this.state.mode ?? settings.mode;
      if (
        await this.tryFastTabSwitch(prompt, settings, switchMode, visibleTab.windowId)
      ) {
        return;
      }
      const fallbackTabId =
        this.state.activeTabId !== null &&
        this.state.activeTabId !== visibleTab.id &&
        !this.isTabProtected(this.state.activeTabId)
          ? this.state.activeTabId
          : this.lastUnrestrictedTabId !== null &&
              this.lastUnrestrictedTabId !== visibleTab.id &&
              !this.isTabProtected(this.lastUnrestrictedTabId)
            ? this.lastUnrestrictedTabId
            : null;
      const fallbackTab =
        fallbackTabId !== null ? await chrome.tabs.get(fallbackTabId).catch(() => null) : null;
      if (!fallbackTab?.id || isRestrictedBrowserUrl(fallbackTab.url)) {
        this.abortController = null;
        this.state.status = 'idle';
        this.state.caption = 'This tab is protected — unlock it or switch tabs to act on a page.';
        this.addEntry({
          role: 'system',
          text: 'Skipped action: this tab is protected (shielded). Unlock it or switch to another tab first.',
          status: 'info',
        });
        await this.persist();
        await this.broadcast(settings);
        return;
      }
      tab = { ...fallbackTab, id: fallbackTab.id };
      this.addEntry({
        role: 'system',
        text: `Protected tab untouched — routing action to "${tab.title || tab.url || 'other tab'}".`,
        status: 'info',
      });
    }

    this.state.activeTabId = tab.id;
    this.state.activeUrl = tab.url ?? '';

    const inferredMode =
      modeOverride === undefined ? inferAgentModeFromPrompt(prompt, tab.url) : null;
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

    const blocked = tab.url ? isUrlBlocked(tab.url, settings.safety.domainBlocklist) : null;
    if (blocked && !isRestrictedBrowserUrl(tab.url)) {
      this.fail(`${blocked}. Edit your domain blocklist in Settings if you want to allow this site.`);
      return;
    }

    // Ephemeral AES-256-GCM vault: encrypt phone numbers, OTPs, and emails locally BEFORE
    // adding to transcript, conversation history, session storage, or calling any LLM API.
    let promptForLlm = prompt;
    let promptForUi = prompt;
    this.lastRunEmailMap = {};
    if (settings.safety.encryptSensitiveInputs) {
      const protectedRes = await this.sensitiveVault.protectText(prompt);
      promptForLlm = protectedRes.llmText;
      promptForUi = protectedRes.displayText;
      // Preserve EMAIL entries only in RAM for local Save Workflow (never OTP/PHONE, never sent to LLM)
      this.lastRunEmailMap = await this.sensitiveVault.peekEmailMap();
    }

    const attachLabel = hasAttachments
      ? ` [${effectiveAttachments!.map((a) => `${a.kind}: ${a.name}`).join(', ')}]`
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

    // VECTRA Multimodal Lens / Document / Short-Video Analysis — ONLY when the user wants to
    // inspect/identify/summarize it! If the user asks to send/email/attach/upload/paste/drop it
    // (Gmail, WhatsApp, Excalidraw, Docs, etc.), run the Drive execution loop with queued attachments!
    if (hasAttachments && effectiveAttachments && !isAttachmentDropTask(prompt)) {
      this.runLoopPromise = this.runMediaAnalysisTurn(promptForLlm, effectiveAttachments, settings, controller);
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

    // Always identify strictly as VECTRA across every API provider (0 tokens, instant reply)
    const identityReply = !hasAttachments ? matchIdentityQuestion(prompt) : null;
    if (identityReply) {
      this.abortController = null;
      this.state.status = 'idle';
      this.state.caption = identityReply;
      this.addEntry({ role: 'assistant', text: identityReply, status: 'ok' });
      this.conversationHistory.push({ role: 'assistant', text: identityReply });
      if (source === 'voice' && this.state.ttsEnabled) {
        void this.speakCb(identityReply, true);
      }
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    // Ultra-fast 0-token local chess engine (FEN analysis, hints, puzzles, and bots/practice —
    // enforces fair-play safeguard against auto-playing live human games on chess.com/lichess.org).
    const chessCmd = !hasAttachments ? parseChessCommand(prompt) : null;
    if (chessCmd?.kind === 'fen') {
      const best = findBestMove(chessCmd.fen, { maxDepth: 5, timeBudgetMs: 240 });
      const msg = best
        ? `Best move: **${best.san}** (\`${best.uci}\`) · eval ${
            best.mateIn !== null
              ? `M${best.mateIn}`
              : `${best.scoreCp >= 0 ? '+' : ''}${(best.scoreCp / 100).toFixed(2)}`
          } · depth ${best.depth} · ${best.nodes.toLocaleString()} nodes in **${best.elapsedMs.toFixed(1)}ms**${
            best.pv.length > 1 ? `\nPV: \`${best.pv.join(' ')}\`` : ''
          }`
        : 'Could not compute a legal move for that FEN position (invalid FEN or game is over).';
      this.abortController = null;
      this.state.status = best ? 'idle' : 'error';
      this.state.caption = best ? `Best move: ${best.san} (${best.elapsedMs.toFixed(0)}ms)` : msg;
      this.addEntry({ role: 'assistant', text: msg, status: best ? 'ok' : 'error' });
      await this.persist();
      await this.broadcast(settings);
      return;
    }
    if (chessCmd && tab.id !== undefined && !isRestrictedBrowserUrl(tab.url) && !this.isTabProtected(tab.id)) {
      await ensureContentScript(tab.id, tab.url);
      const inspect = await sendToTab<{
        hasBoard?: boolean;
        site?: string;
        fairPlayAllowed?: boolean;
        fairPlayReason?: string;
        fen?: string | null;
      }>(tab.id, { type: 'CONTENT_CHESS_INSPECT' }).catch(() => null);
      if (inspect?.hasBoard) {
        if (!inspect.fairPlayAllowed) {
          const msg =
            inspect.fairPlayReason ||
            'Fair-play safeguard: VECTRA only auto-plays chess against bots/computers, puzzles, analysis boards, or local practice boards.';
          this.abortController = null;
          this.state.status = 'idle';
          this.state.caption = msg;
          this.addEntry({ role: 'system', text: msg, status: 'info' });
          await this.persist();
          await this.broadcast(settings);
          return;
        }
        if (chessCmd.kind === 'hint' || mode === 'guide') {
          const hintRes = await sendToTab<{ ok?: boolean; message?: string }>(tab.id, {
            type: 'CONTENT_CHESS_HINT',
            maxDepth: 5,
            timeBudgetMs: 200,
          }).catch(() => null);
          const msg = hintRes?.message || 'Could not analyze chessboard on this page.';
          this.abortController = null;
          this.state.status = hintRes?.ok ? 'idle' : 'error';
          this.state.caption = msg;
          this.addEntry({
            role: 'action',
            text: msg,
            status: hintRes?.ok ? 'ok' : 'error',
            tabUrl: this.state.activeUrl,
          });
          await this.persist();
          await this.broadcast(settings);
          return;
        }
        const maxMoves = chessCmd.kind === 'auto_play' ? 80 : 1;
        let movesPlayed = 0;
        let lastMsg = '';
        const initialInspect = await sendToTab<{ sideToMove?: 'w' | 'b' }>(tab.id, {
          type: 'CONTENT_CHESS_INSPECT',
        }).catch(() => null);
        const ourSide = initialInspect?.sideToMove ?? null;
        this.state.status = 'acting';
        this.state.caption =
          maxMoves > 1
            ? 'Playing fast local chess engine (say "stop" anytime)...'
            : 'Computing best chess move...';
        await this.broadcast(settings);
        try {
          for (let i = 0; i < maxMoves; i++) {
            if (controller.signal.aborted) break;
            const res = await sendToTab<{
              ok?: boolean;
              fen?: string;
              move?: { uci?: string; san?: string; elapsedMs?: number };
              message?: string;
            }>(tab.id, {
              type: 'CONTENT_CHESS_MOVE',
              maxDepth: 5,
              timeBudgetMs: 160,
            }).catch(() => null);
            if (!res?.ok) {
              lastMsg = res?.message || 'Game stopped — no legal moves available.';
              break;
            }
            movesPlayed++;
            lastMsg = res.message || `Played ${res.move?.san ?? 'move'}`;
            this.state.caption = lastMsg;
            this.addEntry({
              role: 'action',
              text: lastMsg,
              status: 'ok',
              tabUrl: this.state.activeUrl,
            });
            await this.broadcast(settings);
            if (maxMoves === 1) break;
            const preMovePos = (res.fen || '').split(' ')[0] ?? '';
            await new Promise((r) => setTimeout(r, 150));
            const postMove = await sendToTab<{ fen?: string | null }>(tab.id, {
              type: 'CONTENT_CHESS_INSPECT',
            }).catch(() => null);
            const afterOurMovePos = (postMove?.fen || '').split(' ')[0] ?? preMovePos;
            // Wait until the opponent bot actually moves (board changes again AND it is back to our side)
            let changed = false;
            const waitStart = Date.now();
            while (Date.now() - waitStart < 8000 && !controller.signal.aborted) {
              await new Promise((r) => setTimeout(r, 160));
              const nextState = await sendToTab<{
                hasBoard?: boolean;
                fairPlayAllowed?: boolean;
                fen?: string | null;
                sideToMove?: 'w' | 'b';
              }>(tab.id, { type: 'CONTENT_CHESS_INSPECT' }).catch(() => null);
              if (!nextState?.hasBoard || !nextState.fairPlayAllowed) {
                changed = false;
                break;
              }
              const nextPos = (nextState.fen || '').split(' ')[0] ?? '';
              const isOurTurn = !ourSide || !nextState.sideToMove || nextState.sideToMove === ourSide;
              if (nextPos && nextPos !== afterOurMovePos && isOurTurn) {
                await new Promise((r) => setTimeout(r, 120));
                changed = true;
                break;
              }
            }
            if (!changed) break;
          }
        } finally {
          this.abortController = null;
        }
        const summary =
          maxMoves > 1
            ? `Played ${movesPlayed} fast chess move(s). Last: ${lastMsg}`
            : lastMsg;
        this.state.status = 'idle';
        this.state.caption = summary;
        await this.persist();
        await this.broadcast(settings);
        return;
      }
    }

    // Instant Excalidraw canvas framing / "go to the Mona Lisa" / "drag into visible area"
    const canvasFitDir =
      isExcalidrawUrl(this.state.activeUrl) ? isCanvasViewFitIntent(prompt) : null;
    if (canvasFitDir) {
      this.state.status = 'acting';
      this.state.caption =
        canvasFitDir === 'selection'
          ? 'Centering object on Excalidraw...'
          : 'Fitting drawing into view...';
      await this.broadcast(settings);
      const fitRes = await this.executeAction(
        { type: 'zoom', direction: canvasFitDir },
        'drive',
        controller.signal
      );
      this.addEntry({
        role: 'action',
        text: fitRes.message,
        status: fitRes.ok ? 'ok' : 'error',
        actionType: 'zoom',
        tabUrl: this.state.activeUrl,
      });
      this.state.status = fitRes.ok ? 'idle' : 'error';
      this.state.caption = fitRes.message;
      this.abortController = null;
      await this.persist();
      await this.broadcast(settings);
      return;
    }

    // Instant 0-token studio-grade preset diagrams on Excalidraw ("draw P vs NP", "draw ML types")
    const presetKind =
      mode === 'drive' && isExcalidrawUrl(this.state.activeUrl)
        ? matchPresetDiagramIntent(prompt)
        : null;
    if (presetKind) {
      this.abortController = null;
      await this.runPresetDiagram(presetKind);
      return;
    }

    // If the user asked to read something from their Action Camera (e.g. count fingers & write it down),
    // automatically open the MacBook camera and wait briefly for the first crisp live frame before planning!
    if (isCameraReadTask(prompt) && !this.latestCameraFrameUrl && this.ensureCameraReadyCb) {
      this.state.status = 'thinking';
      this.state.caption = 'Opening Action Camera to see what you are showing...';
      await this.broadcast(settings);
      const frame = await this.ensureCameraReadyCb();
      if (frame) {
        this.latestCameraFrameUrl = frame;
      }
    }

    // Smart routing: general chatbot questions & shared-tab Q&A (e.g. "does this playlist cover my syllabus?",
    // "what is backpropagation?", "explain this PDF") reply directly in rich Markdown without clicking buttons!
    const matchedSkills = matchSkillsForPrompt(prompt, this.state.activeUrl, this.skills);
    const forcedChatBySkill = matchedSkills.some((s) => s.mode === 'chat');
    const forcedActionBySkill = matchedSkills.some((s) => s.mode === 'drive' || s.mode === 'guide');
    const isChatQuestion =
      !isCameraReadTask(prompt) &&
      !forcedActionBySkill &&
      (forcedChatBySkill ||
        isConversationalQuery(prompt, {
          hasAttachments: Boolean(attachments?.length || this.userAttachments.length),
        }));
    if (isChatQuestion) {
      if (matchedSkills.length > 0) {
        this.addEntry({
          role: 'system',
          text: `Using skill: ${matchedSkills.map((s) => `@${s.name}`).join(', ')}`,
          status: 'info',
        });
      }
      this.runLoopPromise = this.answerQuestionOnly(
        prompt,
        settings,
        controller,
        matchedSkills,
        attachments
      );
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
          const windowTabs = (await listWindowTabs(tab.windowId)).filter(
            (t) => t.id !== undefined && !this.isTabProtected(t.id)
          );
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

    // Deterministic cross-window tab-switch fast path ("go to the tab of partial differential equation",
    // "switch back to Gmail", "open the PDE tab", "tab 2"). Strictly respects Tab Shield.
    if (await this.tryFastTabSwitch(prompt, settings, mode, tab.windowId, controller.signal)) {
      return;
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
        if (execResult.ok) {
          this.recordSessionSteps(
            [
              {
                action,
                label: `Open ${directNav.label}`,
                recordedUrl: directNav.url,
              },
            ],
            prompt,
            directNav.url
          );
          this.syncAuxStateFields();
        }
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
    timeoutMs?: number;
    totalBudgetMs?: number;
    preferHeliumFirst?: boolean;
    preferFlashFirst?: boolean;
  }): Promise<{ rawText: string; modelUsed: string }> {
    const candidates = opts.preferFlashFirst
      ? [SUPERVISOR_FALLBACK_MODEL, SUPERVISOR_MODEL]
      : opts.preferHeliumFirst
        ? [SUPERVISOR_HELIUM_MODEL, SUPERVISOR_MODEL, SUPERVISOR_FALLBACK_MODEL]
        : [SUPERVISOR_MODEL, SUPERVISOR_HELIUM_MODEL, SUPERVISOR_FALLBACK_MODEL];
    const perCallTimeout = opts.timeoutMs ?? SUPERVISOR_TIMEOUT_MS;
    const totalBudget = opts.totalBudgetMs ?? (opts.timeoutMs ? opts.timeoutMs * 2 : SUPERVISOR_TOTAL_BUDGET_MS);
    const deadlineMs = Date.now() + totalBudget;
    let lastErr: unknown = null;
    for (const model of candidates) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs < 900) {
        lastErr = lastErr ?? new Error('Brain turn budget reached');
        break;
      }
      const coolKey = `gemini:${model}`;
      if (this.modelCooldowns.isCoolingDown(coolKey)) {
        lastErr = new Error(`${model} cooling down (${this.modelCooldowns.remainingSec(coolKey)}s left)`);
        continue;
      }
      const callAbort = new AbortController();
      const onParentAbort = () => callAbort.abort();
      opts.signal.addEventListener('abort', onParentAbort, { once: true });
      const timer = setTimeout(() => callAbort.abort(), Math.min(perCallTimeout, remainingMs));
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
        this.modelCooldowns.clear(coolKey);
        this.state.downgradedModelNote = null;
        return { rawText: res.rawText, modelUsed: model };
      } catch (err) {
        if (opts.signal.aborted) throw err;
        const isTimeout = err instanceof Error && err.name === 'AbortError';
        if (isTimeout) {
          const entry = this.modelCooldowns.markTimedOut(coolKey);
          if (model === SUPERVISOR_MODEL) {
            const rem = Math.max(1, Math.ceil((entry.untilMs - Date.now()) / 1000));
            this.state.downgradedModelNote = `Hydrogen timed out (${rem}s) — using Flash`;
          }
        } else if (isRateLimitOrTransientError(err)) {
          const entry = this.modelCooldowns.markRateLimited(
            coolKey,
            err instanceof Error ? err.message : String(err)
          );
          if (model === SUPERVISOR_MODEL) {
            const rem = Math.max(1, Math.ceil((entry.untilMs - Date.now()) / 1000));
            this.state.downgradedModelNote = `Hydrogen cooling (${rem}s) — using Flash`;
          }
        }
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
      const activeTranslate =
        this.state.translateLang && this.state.translateLang !== 'off'
          ? this.state.translateLang
          : null;
      const translateNote = activeTranslate
        ? ` If visible text appears or translation is requested, translate key content clearly into ${activeTranslate}.`
        : '';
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
            text: `You are VECTRA Lens & Document Analyst (like Google Lens built into Chrome). Identify products, objects, brands, text, PDFs, or short video clips clearly and concisely in clean plain text without markdown markers like ### or **.${translateNote} If the user shows a product (e.g. an iPhone, shoe, gadget), name the exact model/brand, key specs/features, and typical use or approximate price range clearly. No JSON.`,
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

  /**
   * Non-blocking background verification using Gemini 4 Hydrogen:
   * - Never delays Flash-Lite or shows a blocking spinner to the user.
   * - Silently skips if Hydrogen hits rate-limit cooldown or timeout.
   * - If Hydrogen flags a real flaw with a concrete fix hint, triggers ONE automatic repair pass.
   */
  private runBackgroundHydrogenVerify(opts: {
    settings: VectraSettings;
    userGoal: string;
    summary: string;
    windowId?: number;
    recentLog: string[];
    compactElements?: string;
    isAutoRepair: boolean;
  }): void {
    const supCoolKey = `gemini:${SUPERVISOR_MODEL}`;
    if (this.modelCooldowns.isCoolingDown(supCoolKey)) return;

    void (async () => {
      const bgAbort = new AbortController();
      const timer = setTimeout(() => bgAbort.abort(), BG_AUDIT_TIMEOUT_MS);
      try {
        const allAuditTabs = await chrome.tabs.query({}).catch(() => [] as chrome.tabs.Tab[]);
        const auditTabs = allAuditTabs
          .filter((t) => t.id !== undefined && !this.isTabProtected(t.id))
          .sort((a, b) => {
            const aWin = opts.windowId !== undefined && a.windowId === opts.windowId ? 0 : 1;
            const bWin = opts.windowId !== undefined && b.windowId === opts.windowId ? 0 : 1;
            return aWin - bWin;
          });
        const res = await runLlmTurn({
          provider: 'gemini',
          config: {
            ...opts.settings.providers.gemini,
            model: SUPERVISOR_MODEL,
            supportsVision: false,
          },
          messages: buildSupervisorAuditMessages({
            userGoal: opts.userGoal,
            summary: opts.summary,
            openTabs: auditTabs.map((t) => ({
              title: t.title ?? '',
              url: t.url ?? t.pendingUrl ?? '',
              status: t.status,
            })),
            recentLog: opts.recentLog,
            compactElements: opts.compactElements,
          }),
          stream: false,
          temperature: 0,
          maxTokens: 260,
          thinkingLevelOverride: 'low',
          proxyConfig: opts.settings.proxyConfig,
          signal: bgAbort.signal,
          onAction: async () => {},
        });
        this.modelCooldowns.clear(supCoolKey);
        const audit = parseSupervisorAudit(res.rawText);
        if (!audit) return;

        if (audit.verified) {
          this.addEntry({
            role: 'system',
            text: `Hydrogen verified in background: ${audit.note ?? 'looks correct.'}`,
            status: 'ok',
          });
          await this.broadcast(opts.settings);
          return;
        }

        const fix = (audit.hint ?? audit.note ?? '').trim();
        if (!fix || opts.isAutoRepair) {
          if (fix) {
            this.addEntry({
              role: 'system',
              text: `Hydrogen background check note: ${fix}`,
              status: 'info',
            });
            await this.broadcast(opts.settings);
          }
          return;
        }

        // Only auto-repair if user hasn't started a different task or stopped
        if (this.state.status === 'idle') {
          this.addEntry({
            role: 'system',
            text: `Hydrogen caught an issue in background — fixing: ${fix}`,
            status: 'info',
          });
          await this.broadcast(opts.settings);
          void this.startPrompt(
            `${opts.userGoal}\n\n[BACKGROUND SUPERVISOR FIX — do NOT redo completed parts]: ${fix}`,
            this.state.mode,
            'text'
          );
        }
      } catch (err) {
        if (isRateLimitOrTransientError(err)) {
          this.modelCooldowns.markRateLimited(
            supCoolKey,
            err instanceof Error ? err.message : String(err)
          );
        }
        // Background verifier stays quiet on timeout/429 — never interrupts the user!
      } finally {
        clearTimeout(timer);
      }
    })();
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
    const dragBucketCounts = new Map<string, number>();
    const pastedTabIdsInRun = new Set<number>();
    let repeatSkipStreak = 0;
    let consecutiveScrolls = 0;
    let scrollNoProgressStreak = 0;
    let lastScrollY: number | null = null;
    let lastPdfPage: number | null = null;
    let lastScrollResultMoved = false;
    let cachedPlaylistUrl = '';
    let cachedPlaylistRaw = '';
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
    let verifiedLocalCanvasOp = false;
    let mazeSolvedSuccessfully = false;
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
    // Guardrail: never send an email/message if the user asked to paste/attach an image/file (or has one queued) that wasn't attached yet!
    const requiresImageBeforeSend =
      this.userAttachments.length > 0 ||
      /\b(paste|attach|include|insert|upload|drop)\b.{0,35}\b(image|photo|picture|pic|anime|drawing|screenshot|diagram|file|pdf|video|clip|attachment)\b|\b(image|photo|picture|pic|anime|pdf|video|clip|attachment)\b.{0,25}\b(email|mail|gmail|message|body|whatsapp)\b/i.test(
        userGoal
      );
    let imagePastedSuccessfully = false;

    // Break the user's request into N concrete ordered steps automatically and switch Drive <-> Guide per step
    let activeMode: AgentMode = mode;
    this.state.planSteps = decomposeGoalIntoSteps(userGoal).map((text) => ({ text, done: false }));
    const runStartedAt = Date.now();
    const initialArchetype = classifyWebArchetype(this.state.activeUrl);
    const initialEta = estimateTaskEta({
      goal: userGoal,
      archetype: initialArchetype,
      stepCount: Math.max(1, this.state.planSteps.length),
    });
    this.state.etaTotalMs = initialEta.totalMs;
    this.state.etaText = initialEta.label;
    if (initialEta.tier === 'long' || initialEta.tier === 'marathon') {
      this.addEntry({
        role: 'system',
        text: `Estimated time: ${initialEta.label} (${initialArchetype}). Running autonomously until verified — say "stop" anytime.`,
        status: 'info',
      });
    }

    const syncModeForCurrentStep = async (announce: boolean): Promise<void> => {
      if (this.state.planSteps.length <= 1) return;
      const progress = getPlanProgress(this.state.planSteps);
      const currentPending = progress.pending[0];
      if (!currentPending) return;
      const neededMode = inferStepMode(currentPending.text, this.state.activeUrl);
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
        this.state.caption =
          step === 1
            ? this.userAttachments.length > 0
              ? `Reading page & locating upload target for ${this.userAttachments[0]!.name}...`
              : 'Analyzing page layout & planning next step...'
            : 'Verifying updated page & choosing next action...';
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
          // On YouTube playlists/courses, attach the FULL playlist index (including off-screen
          // rows above/below viewport & ytInitialData beyond row 100) so VECTRA finds videos
          // like "MSE" / "Mean Squared Error" immediately instead of blind-scrolling!
          if (isYouTubePlaylistUrl(tab.url)) {
            if (cachedPlaylistUrl !== tab.url) {
              const mediaRes = await sendToTab<{ ok?: boolean; text?: string }>(tabId, {
                type: 'CONTENT_EXTRACT_MEDIA_CONTEXT',
              }).catch(() => null);
              cachedPlaylistUrl = tab.url ?? '';
              cachedPlaylistRaw = mediaRes?.text?.trim() ?? '';
            }
            const plSupplement = buildPlaylistPromptSupplement(cachedPlaylistRaw, userGoal);
            if (plSupplement) {
              snapshot.pageTextExcerpt = `${snapshot.pageTextExcerpt}\n\n${plSupplement}`.slice(0, 12500);
            }
          }
          // On coding platforms (LeetCode / HackerRank / GeeksforGeeks), read the complete
          // untruncated editor buffer directly from MAIN world (Monaco virtualizes off-screen lines!).
          if (isCodingProblemUrl(tab.url)) {
            const editorBuf = await readMainWorldCodeEditor(tabId);
            if (editorBuf.found && editorBuf.code?.trim()) {
              const langTag = editorBuf.language ? ` [${editorBuf.kind} · ${editorBuf.language}]` : ` [${editorBuf.kind ?? 'editor'}]`;
              const bufBlock = `FULL EDITOR BUFFER${langTag}:\n${editorBuf.code.slice(0, 4000)}`;
              if (!snapshot.pageTextExcerpt.includes(editorBuf.code.trim().slice(0, 40))) {
                snapshot.pageTextExcerpt = `${snapshot.pageTextExcerpt}\n\n${bufBlock}`.slice(0, 11500);
              } else if (editorBuf.code.length > 1800) {
                snapshot.pageTextExcerpt = `${snapshot.pageTextExcerpt}\n\n${bufBlock}`.slice(0, 11500);
              }
            }
          }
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

        const tabSummaries: TabInfoSummary[] = await this.listUnshieldedTabs(tab.id, tab.windowId);

        const elementById = new Map<number, DomElementInfo>();
        for (const el of snapshot.elements) {
          elementById.set(el.id, el);
        }

        const isLocalModel =
          settings.activeProvider === 'ollama' || settings.activeProvider === 'lmstudio';
        const turnIsCoding = isCodingProblemTask(userGoal, this.state.activeUrl);
        // Only escalate to deep-thinking Hydrogen once we are actually inside the problem editor URL;
        // listing/navigation clicks (e.g. leetcode.com/problemset/) stay on fast flash-lite!
        const onProblemEditor = turnIsCoding && isCodingProblemUrl(this.state.activeUrl);
        const hasFailedTestRetry =
          onProblemEditor &&
          (lastTurnFailedForRouter ||
            /\b(?:wrong answer|time limit exceeded|memory limit exceeded|runtime error|compile error|output limit exceeded|test\s*cases?\s+failed)\b/i.test(
              snapshot.pageTextExcerpt
            ));
        // Fast-Lite executes ALL turns first (including LeetCode Turn 1 and everyday Google Maps/UI clicks).
        // Helium/Hydrogen ONLY step in as backend advisors when Flash-Lite fails tests or gets stuck!
        const turnWorkerModel = isGeminiAggregatorActive ? workerModel : geminiCfgModel;
        const hasGeminiCreds =
          Boolean(settings.providers.gemini.apiKey.trim()) || Boolean(settings.proxyConfig?.enabled);

        // When Flash-Lite hit failing tests / errors on a coding problem, ask Helium/Hydrogen
        // for the exact bug diagnosis + complete corrected code, then hand back to Flash-Lite to paste & re-run!
        if (
          hasFailedTestRetry &&
          isGeminiAggregatorActive &&
          hasGeminiCreds &&
          supervisorCallsUsed < MAX_SUPERVISOR_CALLS_PER_TASK
        ) {
          supervisorCallsUsed++;
          try {
            this.state.caption = 'Asking Helium/Hydrogen advisor for code fix...';
            await this.broadcast(settings);
            const advisor = await this.runFastBrainTurn({
              settings,
              messages: buildCodingAdvisorMessages({
                userGoal,
                url: snapshot.url,
                problemExcerpt: snapshot.pageTextExcerpt,
                recentLog: stepObservations,
              }),
              temperature: 0.1,
              maxTokens: ADVISOR_CODING_MAX_TOKENS,
              timeoutMs: ADVISOR_CODING_TIMEOUT_MS,
              preferHeliumFirst: true,
              signal: controller.signal,
            });
            stepObservations.push(`ADVISOR CODE FIX (${advisor.modelUsed}):\n${advisor.rawText.slice(0, 6500)}`);
            if (stepObservations.length > 20) stepObservations.shift();
            this.addEntry({
              role: 'system',
              text: `${advisor.modelUsed} advised a code fix — Flash-Lite pasting & re-verifying.`,
              status: 'info',
            });
          } catch {
            // Advisor unavailable/cooling — Flash-Lite still continues on its own
          } finally {
            this.state.activeModel = workerModel;
            this.state.caption = 'Applying advised fix with Flash-Lite...';
            await this.broadcast(settings);
          }
        }
        const supCoolKey = `gemini:${SUPERVISOR_MODEL}`;
        const isSupCooling = this.modelCooldowns.isCoolingDown(supCoolKey);
        const supMode =
          turnIsCoding && isGeminiAggregatorActive || isSupCooling
            ? null
            : shouldCallSupervisor({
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
                allowUpfrontPlan: false,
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
              maxTokens: supMode === 'plan' ? 360 : 200,
              timeoutMs: SUPERVISOR_TIMEOUT_MS,
              totalBudgetMs: SUPERVISOR_TOTAL_BUDGET_MS,
              preferFlashFirst: supMode === 'correct',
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
            const supCoolKey = `gemini:${SUPERVISOR_MODEL}`;
            const isCooling = this.modelCooldowns.isCoolingDown(supCoolKey);
            if (!isCooling || this.modelCooldowns.consumeLogOnce(supCoolKey)) {
              const reason = isCooling
                ? `rate-limit cooldown (~${this.modelCooldowns.remainingSec(supCoolKey)}s)`
                : err instanceof Error && err.name === 'AbortError'
                  ? 'timed out'
                  : err instanceof Error
                    ? err.message.slice(0, 80)
                    : 'unavailable';
              this.addEntry({
                role: 'system',
                text: `Brain skipped (${reason}); ${workerModel} continuing.`,
                status: 'info',
              });
            }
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
        let canvasVerifiedOnTurn = false;
        let turnFailed = false;
        const turnLog: string[] = [];

        const beforeSig = !isRestricted ? computeStateSignature(snapshot) : null;
        const shouldStream = settings.tuning.streamActions;
        let preferredModel: string | undefined;
        if (settings.activeProvider === 'gemini') {
          preferredModel = turnWorkerModel;
          this.state.activeModel = turnWorkerModel;
          if (onProblemEditor) {
            this.state.caption = hasFailedTestRetry
              ? 'Fixing failing tests with Hydrogen...'
              : 'Solving problem with Hydrogen...';
            await this.broadcast(settings);
          }
        }
        // Foreground UI worker chain NEVER jumps into Hydrogen in aggregator mode —
        // Flash-Lite -> 3.6-flash -> 3.5-flash -> helium handle UI clicks/typing; Hydrogen stays strictly advisor!
        const fallbackChain = buildFallbackChain(settings, preferredModel, {
          allowHydrogenWorker: !isGeminiAggregatorActive,
        });
        let result: { rawText: string; actions: AgentAction[] } | null = null;
        let lastTurnErr: unknown = null;

        let prevCandidateTimedOut = false;
        for (let ci = 0; ci < fallbackChain.length; ci++) {
          const candidate = fallbackChain[ci]!;
          const candCoolKey = `${candidate.provider}:${candidate.model}`;
          if (this.modelCooldowns.isCoolingDown(candCoolKey) && ci < fallbackChain.length - 1) {
            continue;
          }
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
            this.state.caption = prevCandidateTimedOut
              ? `Previous model timed out — continuing with ${candidate.model}...`
              : `Retrying step with ${candidate.model}...`;
            this.addEntry({
              role: 'system',
              text: `${prevCandidateTimedOut ? 'Timeout' : 'Rate-limit'} fallback: switching to ${candidate.label}`,
              status: 'info',
            });
            prevCandidateTimedOut = false;
            await this.broadcast(settings);
          }

          const isHydrogenCandidate =
            candidate.provider === 'gemini' && /^gemini-4-hydrogen$/i.test(candidate.model);
          const hasMoreCandidates = ci < fallbackChain.length - 1;
          const isHeavyEditTurn = isHeavyDiagramOrCodeEdit(this.state.activeUrl, userGoal);
          // Keep Hydrogen strictly in the backend unless we are in a coding editor or Flash-Lite
          // already stumbled on a heavy edit/diagram task — zero 8s stalls on normal tasks!
          if (
            ci > 0 &&
            isHydrogenCandidate &&
            hasMoreCandidates &&
            !isHydrogenWorkerAllowed({
              onProblemEditor,
              isHeavyEdit: isHeavyEditTurn,
              flashFailed: lastTurnFailedForRouter || prevCandidateTimedOut,
            })
          ) {
            continue;
          }
          // Give every model enough real time to finish vision+action turns cleanly
          // (never kill flash-lite at 6.5s or helium at 10s!).
          const candidateTimeoutMs = onProblemEditor
            ? isHydrogenCandidate
              ? (hasFailedTestRetry ? CODING_WORKER_TIMEOUT_MS : CODING_FIRST_TRY_TIMEOUT_MS)
              : (hasMoreCandidates ? FALLBACK_CODING_TIMEOUT_MS : 32_000)
            : isHeavyEditTurn
              ? isHydrogenCandidate
                ? HEAVY_EDIT_TIMEOUT_MS
                : (hasMoreCandidates ? 28_000 : 35_000)
              : isHydrogenCandidate
                ? HYDROGEN_WORKER_TIMEOUT_MS
                : (hasMoreCandidates ? WORKER_TURN_TIMEOUT_MS : 30_000);
          const candidateAbort = new AbortController();
          const onCandParentAbort = () => candidateAbort.abort();
          controller.signal.addEventListener('abort', onCandParentAbort, { once: true });
          let candTimedOut = false;
          const candTimer = setTimeout(() => {
            if (!executedAnyAction) {
              candTimedOut = true;
              candidateAbort.abort();
            }
          }, candidateTimeoutMs);

          try {
            result = await runLlmTurn({
              provider: candidate.provider,
              config: candidateCfg,
              messages,
              stream: shouldStream,
              temperature: onProblemEditor ? Math.min(settings.tuning.temperature, 0.15) : settings.tuning.temperature,
              maxTokens: onProblemEditor || isHeavyEditTurn ? (isHydrogenCandidate ? 8192 : 4096) : undefined,
              thinkingLevelOverride: isHydrogenCandidate
                ? (onProblemEditor ? (hasFailedTestRetry ? 'high' : 'medium') : 'low')
                : undefined,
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
              // 2b. Never allow fake "solved/traced the maze" completion when solve_maze NEVER ran!
              if (
                isExplicitMazeSolveGoal(userGoal) &&
                !mazeSolvedSuccessfully &&
                doneRejectCount < 3
              ) {
                doneRejectCount++;
                executedAnyAction = true;
                turnLog.push(
                  'BLOCKED fake "done": solve_maze was NOT executed yet, so NO path is drawn on screen! Emit {"type":"solve_maze","label":"Solved Maze"} now (never claim solved without drawing the path).'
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
              // 5. Non-blocking BACKGROUND Hydrogen verification: Flash-Lite completes immediately
              //    for the user while Hydrogen investigates in the background and auto-repairs if wrong!
              const shouldBgVerify =
                succeededAnyAction &&
                !(verifiedLocalCanvasOp && tabsOpenedInRun < 2 && this.state.planSteps.length <= 2) &&
                shouldAuditWithHydrogen({
                  enabled: isGeminiAggregatorActive && hasGeminiCreds,
                  isGeminiActive: settings.activeProvider === 'gemini',
                  callsUsed: supervisorCallsUsed,
                  alreadyAudited: hydrogenAuditedOnce,
                  userGoal,
                  planStepCount: this.state.planSteps.length,
                  tabsOpenedCount: tabsOpenedInRun,
                  mutatedAny: succeededAnyAction,
                });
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

              if (shouldBgVerify) {
                hydrogenAuditedOnce = true;
                this.runBackgroundHydrogenVerify({
                  settings,
                  userGoal,
                  summary: action.summary,
                  windowId: tab.windowId,
                  recentLog: [...stepObservations, ...turnLog],
                  compactElements: formatSnapshotForPrompt(snapshot, [], 30, true, userGoal),
                  isAutoRepair: userGoal.includes('[BACKGROUND SUPERVISOR FIX'),
                });
              }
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
              if (this.isTabProtected(action.tabId)) {
                turnLog.push(
                  'BLOCKED switch_tab: that tab is protected by Tab Shield. Do not attempt to switch to or read shielded tabs.'
                );
                return;
              }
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
                const goalMatchesTab = isTabRelevantToGoal(targetTab, userGoal);
                if (!sameSite && !hostMentioned && !askedToSwitchTabs && !goalMatchesTab) {
                  turnLog.push(
                    `BLOCKED switch_tab to unrelated site ("${targetTab.title || tgtHost}"): stay on the current tab and use in-page Back/Close/Escape or the on-page Messages/Chat button instead.`
                  );
                  return;
                }
              }
            }

            if (
              action.type === 'paste_image' &&
              this.state.activeTabId !== null &&
              pastedTabIdsInRun.has(this.state.activeTabId) &&
              !wantsMultiplePastes(userGoal)
            ) {
              turnLog.push(
                'Skipped duplicate paste_image: already pasted once into this tab during this command (wait for rendering or verify instead of pasting twice).'
              );
              return;
            }
            if (action.type === 'split_screen' && didSplitScreen) {
              turnLog.push('Skipped duplicate split_screen (already split side-by-side). Proceed to write_notes or done.');
              return;
            }
            if (action.type === 'drag' && isExcalidrawUrl(this.state.activeUrl)) {
              const bucket = `${Math.round(action.x1 / 60)}:${Math.round(action.y1 / 60)}`;
              const tries = (dragBucketCounts.get(bucket) ?? 0) + 1;
              dragBucketCounts.set(bucket, tries);
              if (tries > 2) {
                repeatSkipStreak++;
                turnLog.push(
                  'BLOCKED repeated drag at the same canvas position: dragging the same spot failed twice. Stop repeating drag — either redraw cleanly with draw_shapes (clearCanvas: true) placing labels clear of borders, or tell the user clearly.'
                );
                return;
              }
            }
            if (action.type === 'scroll') {
              const curScrollY = snapshot.viewport?.scrollY ?? 0;
              const pdfMatch = /PDF VIEWER: Currently on page (\d+) of (\d+)/i.exec(
                snapshot.pageTextExcerpt || ''
              );
              const pdfCur = pdfMatch?.[1] ? parseInt(pdfMatch[1], 10) : null;
              const pdfTot = pdfMatch?.[2] ? parseInt(pdfMatch[2], 10) : null;
              const pdfHasMore =
                pdfCur !== null &&
                pdfTot !== null &&
                ((action.direction === 'up' || action.direction === 'top')
                  ? pdfCur > 1
                  : pdfCur < pdfTot);
              const movedScroll =
                lastScrollResultMoved ||
                (lastScrollY !== null && Math.abs(curScrollY - lastScrollY) >= 40) ||
                (pdfCur !== null && lastPdfPage !== null && pdfCur !== lastPdfPage);
              if (lastScrollY !== null && !movedScroll) {
                scrollNoProgressStreak++;
              } else {
                scrollNoProgressStreak = 0;
              }
              lastScrollY = curScrollY;
              lastPdfPage = pdfCur;
              lastScrollResultMoved = false;
              consecutiveScrolls++;

              const isPlaylistOrScan =
                isYouTubePlaylistUrl(this.state.activeUrl) ||
                /\b(scroll|scan|search|find|check|look\s+for|everywhere|whole\s+list|entire\s+playlist|exists?|is\s+there)\b/i.test(
                  userGoal
                );
              const maxScrolls = isPlaylistOrScan ? 20 : 10;
              const maxNoProgress = isPlaylistOrScan ? 5 : 4;

              if (scrollNoProgressStreak >= maxNoProgress && !pdfHasMore) {
                const edge = action.direction === 'up' || action.direction === 'top' ? 'top' : 'bottom';
                turnLog.push(
                  `Reached ${edge} of page (scrollY stopped moving at ${curScrollY}px). Stop scrolling ${edge === 'top' ? 'up' : 'down'} — check the playlist index or try the opposite direction before reporting result.`
                );
                return;
              }
              if (consecutiveScrolls > maxScrolls) {
                taskDone = true;
                const msg = `Stopped scrolling after ${maxScrolls} scrolls without locating the target.`;
                this.state.status = 'idle';
                this.state.caption = msg;
                this.addEntry({ role: 'system', text: msg, status: 'info' });
                await this.broadcast(settings);
                return;
              }
            } else {
              consecutiveScrolls = 0;
              scrollNoProgressStreak = 0;
              lastScrollY = null;
              lastPdfPage = null;
              lastScrollResultMoved = false;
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

            // ONLY run solve_maze when the user EXPLICITLY asked to solve/draw/map out/trace/guide through the maze!
            // Never auto-solve just because a Google Doc title happens to contain "maze" (e.g. "open the maze diagram").
            const explicitMazeGoal = isExplicitMazeSolveGoal(userGoal);
            const genericGuideThrough =
              /\b(guide (?:me )?through (?:this|that|it)|solve (?:this|that|it)|map (?:out )?(?:this|that|it)(?: out)?|draw (?:this|that|it|the maze|the path|the route|the solution|the way)|trace (?:this|that|it|the maze|the path|the route))\b/i.test(
                userGoal
              );
            if (
              (action.type === 'solve_maze' || action.type === 'draw_path') &&
              !explicitMazeGoal &&
              !genericGuideThrough &&
              /\bmaze\b/i.test(`${userGoal} ${this.state.activeUrl} ${this.state.planSteps.map((s) => s.text).join(' ')}`)
            ) {
              turnLog.push(
                'BLOCKED unrequested solve_maze: the user only asked to open/view/zoom the document, NOT to solve the maze. Do NOT solve it — emit done.'
              );
              return;
            }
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
            } else if (
              preparedAction.type === 'draw_path' &&
              (explicitMazeGoal ||
                genericGuideThrough ||
                /\b(maze|labyrinth|circular)\b/i.test(preparedAction.label ?? ''))
            ) {
              // ALWAYS run the exact pixel-level BFS maze solver — NEVER fall back to an LLM's
              // hallucinated straight-line draw_path across or outside a maze!
              execResult = await this.executeAction(
                { type: 'solve_maze', label: preparedAction.label || 'Solved Maze' },
                activeMode,
                controller.signal
              );
            } else {
              execResult = await this.executeAction(preparedAction, activeMode, controller.signal);
              if (
                preparedAction.type === 'scroll' &&
                execResult.ok &&
                (/\(\d+px\)/.test(execResult.message) ||
                  /to\s+page\s+\d+\s+of\s+\d+/i.test(execResult.message))
              ) {
                lastScrollResultMoved = true;
              }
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
              preparedAction.type === 'paste_image' ||
              preparedAction.type === 'attach_file'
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
                const durableLabel =
                  targetEl?.ariaLabel || targetEl?.text || targetEl?.placeholder || undefined;
                const macroAction = sanitizeActionForMacro(preparedAction, {
                  hadVaultSecret: isVaulted,
                  isSensitiveTarget: Boolean(targetEl?.sensitive),
                  emailMap: this.lastRunEmailMap,
                  targetLabel: durableLabel,
                });
                if (macroAction) {
                  recordedRunSteps.push({
                    action: macroAction,
                    label: resolveEmailTokens(
                      this.describeAction(macroAction, targetEl),
                      this.lastRunEmailMap
                    ),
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
                action.type === 'attach_file' ||
                action.type === 'paste_image' ||
                (action.type === 'generate_image' && action.paste !== false && /pasted/i.test(execResult.message)) ||
                (action.type === 'draw_diagram' && action.paste !== false && /pasted/i.test(execResult.message))
              ) {
                imagePastedSuccessfully = true;
                if (action.type === 'paste_image' && this.state.activeTabId !== null) {
                  pastedTabIdsInRun.add(this.state.activeTabId);
                }
                if (action.type === 'attach_file' || action.type === 'paste_image') {
                  this.clearUserAttachments();
                }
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
              if (action.type === 'solve_maze' && execResult.ok) {
                mazeSolvedSuccessfully = true;
              }
            } else if (action.type === 'clear_annotations') {
              this.state.annotationsCount = 0;
            } else if ((action.type === 'draw_shapes' || action.type === 'clear_canvas') && execResult.ok) {
              verifiedLocalCanvasOp = true;
              canvasVerifiedOnTurn = true;
            }

            this.addEntry({
              role: 'action',
              text: execResult.message,
              status: execResult.ok ? 'ok' : 'error',
              actionType: action.type,
              tabUrl: this.state.activeUrl,
            });
            turnLog.push(`${action.type}: ${execResult.ok ? 'OK' : 'FAIL'} — ${execResult.message}`);

            // After entering a recipient in webmail (Gmail, Outlook, etc.), explicitly ask "Did it go well?"
            // and wait for user approval before beginning the next step.
            if (
              execResult.ok &&
              activeMode === 'drive' &&
              preparedAction.type === 'type' &&
              isEmailRecipientField(this.state.activeUrl, targetEl)
            ) {
              const recipCheck = await this.requestConfirmation(
                preparedAction,
                'submit_message',
                'Did it go well?',
                'Confirm the email recipient looks right before I begin the next step',
                controller.signal,
                'Did it go well? Say allow to continue to the next step, or don\'t allow to stop.'
              );
              if (recipCheck === 'stop' || controller.signal.aborted) {
                throw new DOMException('Aborted by user', 'AbortError');
              }
              if (recipCheck === 'deny') {
                this.addEntry({
                  role: 'confirm',
                  text: 'Paused after recipient entry — adjust it and let me know when ready.',
                  status: 'denied',
                  riskCategory: 'submit_message',
                  actionType: preparedAction.type,
                });
                taskDone = true;
                this.state.status = 'idle';
                this.state.caption = 'Stopped after recipient check — update the recipient and retry.';
                await this.broadcast(settings);
                return;
              }
              this.addEntry({
                role: 'confirm',
                text: 'Recipient confirmed — proceeding to the next step.',
                status: 'ok',
                riskCategory: 'submit_message',
                actionType: preparedAction.type,
              });
            }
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
            this.modelCooldowns.clear(candCoolKey);
            if (this.state.downgradedModelNote && ci === 0) {
              this.state.downgradedModelNote = null;
            }
            if (isGeminiAggregatorActive) {
              this.state.activeModel = workerModel;
            }
            break;
          } catch (err) {
            if (controller.signal.aborted) {
              throw err;
            }
            if (candTimedOut && !executedAnyAction) {
              const timeoutMsg = `${candidate.model} timed out after ${Math.round(candidateTimeoutMs / 1000)}s`;
              // Do NOT lock the primary fast model (flash-lite) into cooldown on a single timeout —
              // the next step/command should keep trying flash-lite first instead of getting stuck on helium!
              const isPrimaryFlashLite =
                ci === 0 && candidate.provider === 'gemini' && /flash-lite/i.test(candidate.model);
              if (!isPrimaryFlashLite) {
                const entry = this.modelCooldowns.markTimedOut(candCoolKey);
                const rem = Math.max(1, Math.ceil((entry.untilMs - Date.now()) / 1000));
                this.state.downgradedModelNote = `${candidate.model} timed out (${rem}s)`;
              } else {
                this.state.downgradedModelNote = `${candidate.model} slow — retrying next model for this step`;
              }
              lastTurnErr = new Error(timeoutMsg);
              if (ci < fallbackChain.length - 1) {
                prevCandidateTimedOut = true;
                continue;
              }
              if (isGeminiAggregatorActive) {
                this.state.activeModel = workerModel;
              }
              throw new Error(`${timeoutMsg} — retry or check connection.`);
            }
            if (err instanceof Error && err.name === 'AbortError') {
              throw err;
            }
            lastTurnErr = err;
            if (!executedAnyAction && isFallbackableModelError(err)) {
              const entry = this.modelCooldowns.markRateLimited(
                candCoolKey,
                err instanceof Error ? err.message : String(err)
              );
              const rem = Math.max(1, Math.ceil((entry.untilMs - Date.now()) / 1000));
              this.state.downgradedModelNote = `${candidate.model} cooling (${rem}s)`;
              if (ci < fallbackChain.length - 1) {
                continue;
              }
            }
            throw err;
          } finally {
            if (candTimer) clearTimeout(candTimer);
            controller.signal.removeEventListener('abort', onCandParentAbort);
          }
        }
        if (!result) {
          if (isGeminiAggregatorActive) {
            this.state.activeModel = workerModel;
          }
          const rawErr = lastTurnErr instanceof Error ? lastTurnErr : new Error(String(lastTurnErr ?? 'All models failed'));
          if (isRateLimitOrTransientError(rawErr)) {
            throw new Error(
              `Google Gemini API is temporarily overloaded or rate-limited (${rawErr.message.slice(0, 140)}). Wait a few seconds and retry, or switch provider/model in Settings.`
            );
          }
          throw rawErr;
        }

        // Universal PII-free state verification after mutating turns
        // (skip extra DOM re-scan when Excalidraw pixel-fingerprint already verified the canvas op!)
        if (!isRestricted && beforeSig && executedAnyAction && mutatedOnTurn && !canvasVerifiedOnTurn && !controller.signal.aborted) {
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
        const stepsDoneCount = this.state.planSteps.filter((p) => p.done).length;
        const avgMs =
          this.state.step > 0 ? Math.round((Date.now() - runStartedAt) / Math.max(1, this.state.step)) : undefined;
        const updatedEta = estimateTaskEta({
          goal: userGoal,
          archetype: classifyWebArchetype(this.state.activeUrl),
          stepCount: Math.max(this.state.planSteps.length, this.state.step + 1),
          stepsDone: stepsDoneCount > 0 ? stepsDoneCount : Math.min(this.state.step, Math.max(1, this.state.planSteps.length)),
          avgStepMs: avgMs,
        });
        this.state.etaTotalMs = updatedEta.totalMs;
        this.state.etaText = updatedEta.label;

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
        this.recordSessionSteps(recordedRunSteps, userGoal, this.lastRunStartUrl || this.state.activeUrl);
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
    return buildAgentMessages({
      ...opts,
      hostOs: this.hostOs,
      activeUrl: this.state.activeUrl,
      conversationHistory: this.conversationHistory,
      savedNotes: this.savedNotes,
      userAttachments: this.userAttachments,
      lastAttachment: this.lastAttachment,
      planSteps: this.state.planSteps,
      personalMemory: this.personalMemory,
      skills: this.skills,
      latestCameraFrameUrl: this.latestCameraFrameUrl,
      actionCameraActive: this.state.actionCameraActive,
      controlModeEnabled: this.state.controlModeEnabled,
    });
  }

  private async requestConfirmation(
    action: AgentAction,
    category: ConfirmRequest['category'],
    reason: string,
    targetSummary: string,
    signal: AbortSignal,
    spokenPrompt?: string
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
    this.state.caption =
      reason === 'Did it go well?'
        ? 'Did it go well? Say "Allow" / "Yes" for the next step or "Don\'t allow" to stop'
        : `Confirm required: ${reason} — say "Allow" to continue or "Don't allow" to stop`;
    await this.broadcast();
    void this.speakCb(
      spokenPrompt ??
        `Please confirm before I ${targetSummary}. Say allow to continue, or don't allow to stop.`,
      false
    );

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

      const windowTabs = (await listWindowTabs(currentTab.windowId)).filter(
        (t) => t.id !== undefined && !this.isTabProtected(t.id)
      );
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
      if (this.isTabProtected(action.tabId)) {
        return {
          ok: false,
          message: 'That tab is protected by Tab Shield — unlock it first to let VECTRA switch to it.',
        };
      }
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
      // On Excalidraw and Google Docs, zoom/fit the CANVAS or DOCUMENT toolbar itself —
      // NEVER shrink Chrome's whole browser tab to 67%/69%!
      const isCanvasOrDocs =
        isExcalidrawUrl(this.state.activeUrl) ||
        isGoogleDocsUrl(this.state.activeUrl) ||
        /(?:^|\.)google\.[a-z.]+\/maps|maps\.google\.|openstreetmap\.org/i.test(this.state.activeUrl);
      if (
        isCanvasOrDocs ||
        action.direction === 'fit' ||
        action.direction === 'selection'
      ) {
        await ensureContentScript(tabId, this.state.activeUrl);
        const viewRes = await sendToTab<ActionExecResult>(tabId, {
          type: 'CONTENT_EXEC_ACTION',
          action,
          mode,
        });
        if (viewRes?.ok || isCanvasOrDocs || action.direction === 'fit' || action.direction === 'selection') {
          return viewRes ?? { ok: false, message: 'Could not adjust canvas/document view (browser tab zoom unchanged).' };
        }
      }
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
      const caps = resolveLiveCapabilities(settings);
      try {
        let gen;
        let modelLabel: string;
        if (caps.imageGenProvider === 'gemini') {
          modelLabel = settings.tuning.imageModel || 'gemini-nano-banana-3';
          gen = await generateNanoBananaImage({
            apiKey: settings.providers.gemini.apiKey.trim(),
            baseUrl: settings.providers.gemini.baseUrl,
            model: modelLabel,
            prompt: action.prompt,
            signal,
          });
        } else if (caps.imageGenProvider === 'openai') {
          modelLabel = 'gpt-image-1';
          gen = await generateOpenAiImage({
            apiKey: settings.providers.openai.apiKey.trim(),
            baseUrl: settings.providers.openai.baseUrl,
            model: modelLabel,
            prompt: action.prompt,
            signal,
          });
        } else {
          return {
            ok: false,
            message:
              'Photo generation requires a Gemini (Nano Banana) or OpenAI (gpt-image-1) API key in Settings. Diagrams and flowcharts still render via free SVG offline.',
          };
        }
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
              filename: caps.imageGenProvider === 'openai' ? 'vectra-openai-image.png' : 'vectra-nano-banana.png',
            });
            if (pasted?.ok) {
              return {
                ok: true,
                message: `Generated image via ${modelLabel} — ${pasted.message}`,
              };
            }
          }
        }
        return {
          ok: true,
          message: `Generated image via ${modelLabel} — use Copy, Paste, or Download in the Side Panel card`,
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
      // Clear previous overlay lines AND hide VECTRA's dark Mini Chat panel for 1 frame
      // so pixel BFS sees ONLY the clean maze image (never misreading the chat card as a maze wall!).
      await sendToTab(tabId, { type: 'CONTENT_CLEAR_ANNOTATIONS' });
      await sendToTab(tabId, { type: 'CONTENT_SET_CAPTURE_STEALTH', hidden: true });
      await new Promise((r) => setTimeout(r, 110));

      let pngDataUrl: string;
      try {
        pngDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      } finally {
        await sendToTab(tabId, { type: 'CONTENT_SET_CAPTURE_STEALTH', hidden: false }).catch(() => {});
      }

      try {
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

    if (action.type === 'attach_file') {
      if (tabId === null) return { ok: false, message: 'No active tab' };
      const list =
        this.userAttachments.length > 0
          ? this.userAttachments
          : this.lastAttachment
            ? [this.lastAttachment]
            : [];
      if (list.length === 0) {
        return {
          ok: false,
          message: 'No uploaded photo, PDF, file, or video is queued to attach. Upload or snap one first.',
        };
      }
      const ready = await ensureContentScript(tabId, this.state.activeUrl);
      if (!ready) {
        return { ok: false, message: 'Could not attach to the active tab. Refresh and try again.' };
      }
      const res = await sendToTab<ActionExecResult>(tabId, {
        type: 'CONTENT_ATTACH_FILE',
        attachments: list,
      });
      return res ?? { ok: false, message: 'Active tab did not respond to file attachment.' };
    }

    if (action.type === 'paste_image') {
      if (!this.state.lastGeneratedMedia?.dataUrl) {
        const imgAtt =
          [...this.userAttachments].reverse().find((a) => a.kind === 'image' && a.dataUrl) ??
          (this.lastAttachment?.kind === 'image' && this.lastAttachment.dataUrl ? this.lastAttachment : null);
        if (imgAtt?.dataUrl) {
          this.state.lastGeneratedMedia = {
            dataUrl: imgAtt.dataUrl,
            prompt: imgAtt.name,
            kind: 'nano-banana',
            createdAt: Date.now(),
          };
        } else if (this.userAttachments.length > 0 || this.lastAttachment) {
          return await this.executeAction({ type: 'attach_file' }, mode, signal);
        }
      }
      return await this.pasteLastGeneratedImage({
        placement: action.placement ?? inferPastePlacementFromGoal(this.lastRunGoal),
        maxWidth: action.maxWidth,
      });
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
    // Atomic MAIN-world editor write for Monaco (LeetCode), Ace, and CodeMirror 5/6
    // so untrusted Ctrl+A/Backspace never drops pasted solutions inside existing starter code.
    if (
      effectiveAction.type === 'type' &&
      isCodeSnippetOrIntent(effectiveAction.text, effectiveAction.reason, this.state.activeUrl)
    ) {
      const mwRes = await writeMainWorldCodeEditor(
        tabId,
        effectiveAction.text,
        effectiveAction.clear !== false
      );
      if (mwRes.ok) {
        if (consumedSecrets.hadSecrets) {
          this.sensitiveVault.burnTokens(consumedSecrets.tokensFound);
          consumedSecrets.rawSecretsForScrub.length = 0;
        }
        return {
          ok: true,
          message: mwRes.message || `Replaced code cleanly in ${mwRes.kind ?? 'code'} editor`,
        };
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

    // Sync real OS/Chrome window fullscreen when content script enters/exits edge-to-edge video fullscreen
    if (result.ok && result.message.includes('(vectra-fs:')) {
      const entering = result.message.includes('(vectra-fs:on)');
      result.message = result.message.replace(/\s*\(vectra-fs:(?:on|off)\)/g, '').trim();
      const tabInfo = await chrome.tabs.get(tabId).catch(() => null);
      if (tabInfo?.windowId !== undefined) {
        await chrome.windows
          .update(tabInfo.windowId, { state: entering ? 'fullscreen' : 'normal' })
          .catch(() => {});
      }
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

    // If a click or Enter submit triggered navigation or SPA route update, wait briefly for new content to settle.
    // On coding platforms (LeetCode), give Run/Submit extra time so the Judge result renders immediately.
    if (action.type === 'click' || action.type === 'double_click' || (action.type === 'type' && action.pressEnter)) {
      const isCodingJudgeClick =
        action.type === 'click' &&
        isCodingProblemUrl(this.state.activeUrl) &&
        /\b(run|submit)\b/i.test(`${result.targetText ?? ''} ${action.label ?? ''} ${action.reason ?? ''}`);
      await new Promise((r) =>
        setTimeout(r, isCodingJudgeClick ? 2400 : action.type === 'type' && action.pressEnter ? 1500 : 400)
      );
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
    controller: AbortController,
    matchedSkills: VectraSkill[] = [],
    attachments?: MediaAttachment[]
  ): Promise<void> {
    this.state.status = 'thinking';
    this.state.caption = this.shareTabContext
      ? 'Reading shared tab & thinking...'
      : 'Thinking...';
    await this.broadcast(settings);
    try {
      const recentLog = this.state.transcript
        .slice(-10)
        .map((e) => `${e.role.toUpperCase()}: ${e.text}`)
        .join('\n');

      const activeTab = await getActiveTab();
      const openUnguardedTabs = await this.listUnshieldedTabs(
        activeTab?.id ?? this.state.activeTabId,
        activeTab?.windowId
      );
      const openTabsBlock = formatOpenTabsContext(openUnguardedTabs);

      // When "Share tab" is enabled, extract live screenshot + real YouTube transcript/playlist + page DOM text!
      // NEVER read, capture, or screenshot a shielded/protected tab.
      let tabContext = '';
      let tabScreenshotUrl: string | undefined;
      if (this.shareTabContext) {
        const tab = activeTab;
        if (tab?.id && !isRestrictedBrowserUrl(tab.url) && !this.isTabProtected(tab.id)) {
          this.state.activeTabTitle = tab.title || this.state.activeTabTitle;
          this.state.activeTabFaviconUrl = tab.favIconUrl || this.state.activeTabFaviconUrl;
          try {
            const [{ snapshot, screenshotDataUrl }, mediaRes] = await Promise.all([
              captureTabPerception(tab, settings, !settings.safety.domOnlyMode),
              sendToTab<{ ok?: boolean; text?: string }>(tab.id, {
                type: 'CONTENT_EXTRACT_MEDIA_CONTEXT',
              }).catch(() => null),
            ]);
            if (screenshotDataUrl) {
              tabScreenshotUrl = screenshotDataUrl;
            }
            const richMedia = mediaRes?.text?.trim() ?? '';
            const linksList = snapshot.elements
              .filter((el) => el.href && el.text.trim().length >= 3)
              .slice(0, 65)
              .map((el) => `- [${el.text.trim().slice(0, 90)}](${el.href})`)
              .join('\n');
            const pageText = (snapshot.pageTextExcerpt || '').slice(0, 6500);
            tabContext = `\n\nSHARED TAB CONTEXT:\nTitle: ${snapshot.title}\nURL: ${snapshot.url}${
              richMedia ? `\n\n${richMedia}` : ''
            }\n\nVisible Page Content:\n${pageText}${
              linksList ? `\n\nKey Links / Videos on Tab:\n${linksList}` : ''
            }`;
          } catch {
            tabContext = `\n\nSHARED TAB CONTEXT:\nTitle: ${tab.title ?? ''}\nURL: ${tab.url ?? ''}`;
          }
        }
      }

      const memContext = formatPersonalMemoryContext(this.state.activeUrl, this.personalMemory);
      const skillContext = formatActiveSkillsContext(matchedSkills);
      const activeAtts = attachments?.length ? attachments : this.userAttachments;
      const mediaUrls: string[] = [];
      if (tabScreenshotUrl) mediaUrls.push(tabScreenshotUrl);
      let textAttsBlock = '';
      for (const att of activeAtts.slice(0, 4)) {
        if (att.dataUrl) mediaUrls.push(att.dataUrl);
        else if (att.frames?.length) mediaUrls.push(...att.frames.slice(0, 2));
        else if (att.textContent) {
          textAttsBlock += `\n\nATTACHED FILE (${att.name}):\n${att.textContent.slice(0, 6000)}`;
        }
      }

      const promptBody = [
        recentLog ? `RECENT CHAT CONTEXT:\n${recentLog}` : '',
        openTabsBlock,
        tabContext.trim(),
        textAttsBlock.trim(),
        `USER QUESTION: ${question}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const qnaMessages: LlmMessage[] = [
        {
          role: 'system',
          text: [
            'You are VECTRA, a sharp, grounded AI assistant inside Chrome.',
            VECTRA_IDENTITY_RULE,
            'Answer clearly and directly in clean Markdown (use concise headings, bullet points, bold emphasis, **Markdown tables** for module-by-module coverage/comparisons, and clickable `[Title](URL)` links when URLs are present in the shared tab context).',
            'EXTERNAL REFERENCE KNOWLEDGE (e.g. university syllabi such as MAKAUT/VTU/AKTU/CBSE/GATE, textbook chapters, exam blueprints, documentation, official specs, general facts): ANSWER DIRECTLY right away using Google Search grounding results and your trained knowledge. Do NOT refuse or tell the user to upload a syllabus/topic list first when it is a publicly known curriculum or topic. Immediately build the complete module-by-module comparison/table with realistic percentage estimates, map matching playlist/tab videos with exact clickable links, and point out the exact video(s) for any specific concept asked about. Add only one brief note at the end if the breakdown uses standard public syllabus info (so they can share a PDF only if their institution revised it).',
            'CROSS-TAB AWARENESS: You can see the titles and URLs of ALL unshielded open browser tabs across every window in OPEN UNGUARDED TABS (Tab Shield protected tabs are excluded for privacy). If the user mentions or asks about another open unshielded tab, recognize it directly from OPEN UNGUARDED TABS — and note that you can read its full content once they switch to it (or ask you to switch to it in Drive mode).',
            'PAGE & VIDEO GROUNDING: Ground claims about THIS tab/video strictly in the attached live screenshot frame, verbatim video transcript/captions, description, comments, playlist items, or attached files. NEVER fabricate spoken quotes or timestamps from an unseen video without captions — if matching a topic to a playlist video without transcripts, state briefly that the mapping is based on the video title/description and link the exact video.',
            'Do NOT output JSON actions or pretend to click anything. This is a conversational Q&A reply.',
            memContext,
            skillContext,
          ]
            .filter(Boolean)
            .join('\n\n'),
        },
        {
          role: 'user',
          text: promptBody,
          ...(mediaUrls[0] ? { imageDataUrl: mediaUrls[0] } : {}),
          ...(mediaUrls.length > 1 ? { extraMediaDataUrls: mediaUrls.slice(1, 5) } : {}),
        },
      ];

      const useGoogleSearch = settings.activeProvider === 'gemini';
      let result: Awaited<ReturnType<typeof runLlmTurn>>;
      try {
        result = await runLlmTurn({
          provider: settings.activeProvider,
          config: settings.providers[settings.activeProvider],
          messages: qnaMessages,
          stream: false,
          temperature: 0.35,
          maxTokens: 3072,
          googleSearch: useGoogleSearch,
          proxyConfig: settings.proxyConfig,
          signal: controller.signal,
          onAction: () => {},
        });
      } catch (searchErr) {
        if (!useGoogleSearch || controller.signal.aborted) throw searchErr;
        // Fallback seamlessly if the model/key/proxy rejects google_search grounding
        result = await runLlmTurn({
          provider: settings.activeProvider,
          config: settings.providers[settings.activeProvider],
          messages: qnaMessages,
          stream: false,
          temperature: 0.35,
          maxTokens: 3072,
          googleSearch: false,
          proxyConfig: settings.proxyConfig,
          signal: controller.signal,
          onAction: () => {},
        });
      }
      const sourcesFooter = result.groundingSources?.length
        ? `\n\n**Sources:** ${result.groundingSources.map((s) => `[${s.title}](${s.uri})`).join(' · ')}`
        : '';
      const reply =
        sanitizeIdentityLeak(
          result.rawText.trim() || 'I could not generate an answer just now — try again.'
        ) + sourcesFooter;
      this.state.status = 'idle';
      this.state.caption = 'Ready';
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
      this.state.activeTabTitle = tab.title ?? '';
      this.state.activeTabFaviconUrl = tab.favIconUrl ?? '';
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
        if (
          dir === 'in' ||
          dir === 'out' ||
          dir === 'reset' ||
          dir === 'fit' ||
          dir === 'selection'
        ) {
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
      case 'clear_canvas': {
        const liveTab = await getActiveTab();
        if (liveTab?.id && !isRestrictedBrowserUrl(liveTab.url)) {
          this.state.activeTabId = liveTab.id;
          this.state.activeUrl = liveTab.url ?? '';
          if (!isExcalidrawUrl(liveTab.url)) {
            return {
              ok: false,
              message: 'No Excalidraw whiteboard on this tab — use delegate_task to delete the item on this webpage.',
            };
          }
          await ensureContentScript(liveTab.id, liveTab.url);
        }
        action = { type: 'clear_canvas' };
        break;
      }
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
    } else if (action.type === 'clear_canvas' && this.state.annotationsCount > 0) {
      await this.clearAnnotations();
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
    return describeAgentAction(action, el, this.userAttachments[0]?.name);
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
          restrictedTabIds: [...this.restrictedTabIds],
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
        state: {
          ...snapshotState,
          activeTabProtected: this.isTabProtected(this.state.activeTabId),
        },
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

  /** Keeps activeTabId/activeUrl/title/favicon current when switching tabs so the "Sharing '<Tab>'" pill stays live. */
  syncActiveTabMeta(
    tabId: number,
    url?: string,
    silent = false,
    title?: string,
    favIconUrl?: string
  ): void {
    const nextUrl = url ?? '';
    const nextTitle = title ?? (this.state.activeTabId === tabId ? this.state.activeTabTitle : '');
    const nextFav = favIconUrl ?? (this.state.activeTabId === tabId ? this.state.activeTabFaviconUrl : '');
    if (
      this.state.activeTabId === tabId &&
      this.state.activeUrl === nextUrl &&
      this.state.activeTabTitle === nextTitle &&
      this.state.activeTabFaviconUrl === nextFav
    ) {
      return;
    }
    // Never overwrite the tracked tab mid-execution of a background Drive task
    if (
      this.state.status === 'acting' ||
      this.state.status === 'thinking' ||
      this.state.status === 'awaiting_confirm'
    ) {
      return;
    }
    if (tabId !== undefined && !this.isTabProtected(tabId) && !isRestrictedBrowserUrl(nextUrl)) {
      this.lastUnrestrictedTabId = tabId;
    }
    this.state.activeTabId = tabId;
    this.state.activeUrl = nextUrl;
    this.state.activeTabTitle = nextTitle;
    this.state.activeTabFaviconUrl = nextFav;
    this.state.activeTabProtected = this.isTabProtected(tabId);
    if (!silent) {
      void this.broadcast();
    }
  }
}
