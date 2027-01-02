export type AgentMode = 'drive' | 'guide';

export type AgentStatus =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'acting'
  | 'guiding'
  | 'awaiting_confirm'
  | 'paused'
  | 'stopped'
  | 'error';

import type { DockAnchor } from './overlay-dock';

export type ProviderId =
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'openrouter'
  | 'deepseek'
  | 'ollama'
  | 'lmstudio'
  | 'custom';

export type ApiStyle = 'openai' | 'anthropic' | 'gemini';

export type SttEngine = 'webspeech' | 'whisper' | 'gemini-live' | 'openai-realtime';
export type TtsEngine = 'browser' | 'openai' | 'off';

export type ActionRiskCategory =
  | 'payment'
  | 'delete'
  | 'submit_message'
  | 'auth_sensitive'
  | 'file_transfer'
  | 'external_nav';

export interface ProviderPreset {
  id: ProviderId;
  name: string;
  apiStyle: ApiStyle;
  baseUrl: string;
  requiresKey: boolean;
  defaultModel: string;
  models: Array<{ id: string; label: string; vision: boolean }>;
  keyPlaceholder: string;
  keyHelpUrl?: string;
  note?: string;
}

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  supportsVision: boolean;
}

export interface VoiceSettings {
  sttEngine: SttEngine;
  ttsEngine: TtsEngine;
  ttsVoice: string;
  ttsRate: number;
  openaiTtsVoice: 'alloy' | 'ash' | 'ballad' | 'coral' | 'echo' | 'fable' | 'nova' | 'onyx' | 'sage' | 'shimmer';
  openaiTtsModel: string;
  openaiRealtimeModel: string;
  openaiRealtimeEnabled: boolean;
  whisperModel: string;
  geminiLiveModel: string;
  geminiLiveVoice: string;
  geminiLiveDuplexEnabled: boolean;
  geminiLiveFrameIntervalMs: number;
  autoListenAfterReply: boolean;
  wakeWordEnabled: boolean;
  bargeInEnabled: boolean;
  speechLang: string;
}

export interface ProxyConfig {
  enabled: boolean;
  endpointUrl: string;
  authToken?: string;
  zeroDataRetention: boolean;
}

export interface SafetySettings {
  confirmCategories: Record<ActionRiskCategory, boolean>;
  maskPasswords: boolean;
  encryptSensitiveInputs: boolean;
  autoPauseLiveOnSensitive: boolean;
  maskCustomSelectors: string[];
  domainBlocklist: string[];
  pauseOnUserOverride: boolean;
  domOnlyMode: boolean;
  doubleEscKillSwitch: boolean;
}

export interface AgentTuning {
  maxSteps: number;
  stepDelayMs: number;
  screenshotMode: 'auto' | 'always' | 'never';
  screenshotMaxWidth: number;
  screenshotQuality: number;
  showSetOfMarks: boolean;
  streamActions: boolean;
  autoOpenOverlay: boolean;
  temperature: number;
  imageModel: string;
  fallbackEnabled: boolean;
  fallbackModels: string[];
}

export interface EnterprisePolicyConfig {
  enabled: boolean;
  orgName?: string;
  allowedDomains: string[];
  blockedDomains: string[];
  requireConfirmAllWrites: boolean;
  disableCloudAudio: boolean;
  enforceZeroKnowledgeVault: boolean;
  maxStepsCap?: number;
}

export interface VectraSettings {
  activeProvider: ProviderId;
  providers: Record<ProviderId, ProviderConfig>;
  mode: AgentMode;
  voice: VoiceSettings;
  safety: SafetySettings;
  tuning: AgentTuning;
  proxyConfig?: ProxyConfig;
  enterprisePolicy?: EnterprisePolicyConfig;
  customSystemPrompt: string;
}

export interface ElementRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DomElementInfo {
  id: number;
  tag: string;
  role?: string;
  type?: string;
  text: string;
  ariaLabel?: string;
  placeholder?: string;
  name?: string;
  href?: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  editable?: boolean;
  sensitive?: boolean;
  inIframe?: boolean;
  inNav?: boolean;
  rect: ElementRect;
}

export interface TabInfoSummary {
  id: number;
  title: string;
  url: string;
  active: boolean;
}

export interface DomSnapshot {
  url: string;
  title: string;
  origin: string;
  viewport: {
    width: number;
    height: number;
    scrollX: number;
    scrollY: number;
    scrollHeight: number;
    scrollWidth: number;
  };
  elements: DomElementInfo[];
  pageTextExcerpt: string;
  maskedCount: number;
  timestamp: number;
}

export type CanvasTool = 'select' | 'rectangle' | 'ellipse' | 'diamond' | 'arrow' | 'line' | 'pen' | 'text' | 'none';

export interface DrawShapeSpec {
  kind: 'rectangle' | 'ellipse' | 'diamond' | 'arrow' | 'line' | 'text' | 'stroke';
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  label?: string;
  points?: Array<[number, number]>;
}

export type AgentAction =
  | { type: 'say'; text: string }
  | { type: 'click'; id?: number; label?: string; x?: number; y?: number; button?: 'left' | 'right'; reason?: string }
  | { type: 'double_click'; id?: number; label?: string; x?: number; y?: number; reason?: string }
  | {
      type: 'type';
      id?: number;
      label?: string;
      x?: number;
      y?: number;
      text: string;
      clear?: boolean;
      pressEnter?: boolean;
      reason?: string;
    }
  | { type: 'select'; id: number; value: string; reason?: string }
  | { type: 'hover'; id?: number; label?: string; x?: number; y?: number; reason?: string }
  | {
      type: 'scroll';
      direction: 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom';
      amount?: number;
      id?: number;
      reason?: string;
    }
  | {
      type: 'zoom';
      direction?: 'in' | 'out' | 'reset' | 'fit' | 'selection';
      factor?: number;
      reason?: string;
    }
  | {
      type: 'press';
      key: string;
      modifiers?: Array<'ctrl' | 'shift' | 'alt' | 'meta'>;
      reason?: string;
    }
  | { type: 'navigate'; url: string; reason?: string }
  | { type: 'go_back'; reason?: string }
  | { type: 'go_forward'; reason?: string }
  | { type: 'reload'; reason?: string }
  | { type: 'new_tab'; url?: string; reason?: string }
  | { type: 'switch_tab'; tabId: number; reason?: string }
  | { type: 'close_tab'; tabId?: number; reason?: string }
  | { type: 'split_screen'; tabId?: number; reason?: string }
  | { type: 'save_notes'; title?: string; content: string }
  | { type: 'write_notes'; text?: string; reason?: string }
  | {
      type: 'drag';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      tool?: CanvasTool;
      label?: string;
      steps?: number;
      reason?: string;
    }
  | {
      type: 'draw_stroke';
      points: Array<[number, number]>;
      tool?: 'pen' | 'line' | 'arrow';
      reason?: string;
    }
  | {
      type: 'draw_shapes';
      shapes: DrawShapeSpec[];
      clearCanvas?: boolean;
      reason?: string;
    }
  | { type: 'generate_image'; prompt: string; paste?: boolean; reason?: string }
  | { type: 'draw_diagram'; title?: string; svg: string; paste?: boolean }
  | { type: 'copy_image'; id?: number; label?: string; x?: number; y?: number; reason?: string }
  | { type: 'paste_image'; placement?: 'end' | 'start' | 'cursor'; maxWidth?: number; reason?: string }
  | { type: 'resize_image'; direction?: 'smaller' | 'larger' | 'fit'; widthInches?: number; percent?: number; reason?: string }
  | { type: 'attach_file'; name?: string; reason?: string }
  | { type: 'wait'; ms?: number; reason?: string }
  | {
      type: 'highlight';
      id?: number;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      label?: string;
      detail?: string;
      step?: number;
      color?: string;
      reason?: string;
    }
  | {
      type: 'arrow';
      id?: number;
      x?: number;
      y?: number;
      fromSide?: 'top' | 'bottom' | 'left' | 'right';
      label?: string;
      detail?: string;
      step?: number;
      reason?: string;
    }
  | { type: 'annotate'; id?: number; x?: number; y?: number; title?: string; text: string; step?: number }
  | {
      type: 'find_text';
      text: string;
      label?: string;
      detail?: string;
      arrows?: boolean;
      maxMatches?: number;
    }
  | {
      type: 'draw_path';
      points: Array<[number, number]>;
      label?: string;
      arrows?: boolean;
    }
  | {
      type: 'solve_maze';
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      label?: string;
    }
  | { type: 'clear_annotations' }
  | { type: 'clear_canvas' }
  | { type: 'plan'; steps: string[] }
  | { type: 'complete_step'; step: number; note?: string }
  | { type: 'ask_user'; question: string }
  | { type: 'done'; summary: string };

export interface PlanStep {
  text: string;
  done: boolean;
}

export interface RiskAssessment {
  requiresConfirm: boolean;
  category?: ActionRiskCategory;
  reason?: string;
  targetSummary?: string;
}

export interface ConfirmRequest {
  id: string;
  action: AgentAction;
  category: ActionRiskCategory;
  reason: string;
  targetSummary: string;
  url: string;
  createdAt: number;
}

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant' | 'action' | 'system' | 'confirm';
  text: string;
  timestamp: number;
  status?: 'ok' | 'error' | 'pending' | 'denied' | 'info';
  actionType?: AgentAction['type'];
  riskCategory?: ActionRiskCategory;
  tabUrl?: string;
}

import type { GestureBinding, GestureKind } from './gesture-control';

export interface GeneratedMedia {
  dataUrl: string;
  prompt: string;
  kind: 'nano-banana' | 'diagram' | 'toolkit' | 'pdf';
  filename?: string;
  mimeType?: string;
  svg?: string;
  createdAt: number;
}

/** Lightweight metadata stored in SessionState (actual dataUrls live in memory per chat). */
export interface DownloadEntry {
  id: string;
  filename: string;
  mimeType: string;
  kind: 'pdf' | 'image' | 'diagram';
  label: string;
  sizeBytes: number;
  sizeLabel: string;
  createdAt: number;
  pageCount?: number;
  width?: number;
  height?: number;
}

export interface ExecutionMetrics {
  totalActions: number;
  verifiedActions: number;
  failedActions: number;
  safetyGatesTriggered: number;
  humanHandoffsTriggered: number;
  autoModeSwitches: number;
  maskedFieldsCount: number;
  deterministicOps: number;
  totalLatencyMs: number;
  fallbackSwitches?: number;
  macroTokensSaved?: number;
  verificationsPassed?: number;
  verificationsFlagged?: number;
}

export interface HumanHandoffState {
  kind: 'captcha' | 'two_factor';
  reason: string;
  resumeGoal: string;
  targetId?: number;
}

export interface LiveCaptionState {
  lang: string;
  source: string;
  translated: string;
  status: 'listening' | 'translating' | 'ready' | 'error';
  updatedAt: number;
}

import type { LocalMediaJob } from './jellykit';
import type { PersonalMemory } from './personal-memory';
import type { VectraSkill } from './skills';

export interface SessionState {
  status: AgentStatus;
  mode: AgentMode;
  activeTabId: number | null;
  activeUrl: string;
  caption: string;
  interimTranscript: string;
  pendingConfirm: ConfirmRequest | null;
  pendingHandoff?: HumanHandoffState | null;
  step: number;
  maxSteps: number;
  planSteps: PlanStep[];
  etaText?: string;
  etaTotalMs?: number;
  overlayVisible: boolean;
  lastError: string | null;
  isVoiceActive: boolean;
  liveReconnecting?: boolean;
  isSpeaking: boolean;
  ttsEnabled: boolean;
  annotationsCount: number;
  transcript: TranscriptEntry[];
  activeProvider: ProviderId;
  activeModel: string;
  lastStepMs?: number | null;
  metrics?: ExecutionMetrics;
  lastScreenshotDataUrl?: string | null;
  lastGeneratedMedia?: GeneratedMedia | null;
  downloads?: DownloadEntry[];
  openDownloadsSeq?: number;
  liveAudioMutedForPrivacy?: boolean;
  undoAvailable?: number;
  macros?: Array<{
    id: string;
    name: string;
    hostPattern: string;
    stepCount: number;
    runCount: number;
    estimatedTokensSaved: number;
  }>;
  lastRunRecordableSteps?: number;
  auditChainCount?: number;
  auditChainValid?: boolean;
  dockAnchor?: DockAnchor | null;
  quietMode?: boolean;
  translateLang?: string;
  liveCaption?: LiveCaptionState | null;
  pendingActionLiveOpen?: { translateLang?: string; requestedAt: number } | null;
  actionLiveOpen?: boolean;
  actionLiveActive?: boolean;
  actionCameraActive?: boolean;
  queuedAttachmentNames?: string[];
  attachmentsClearedAt?: number;
  personalMemory?: PersonalMemory;
  downgradedModelNote?: string | null;
  controlModeEnabled?: boolean;
  gestureBindings?: GestureBinding[];
  lastGestureLabel?: string | null;
  activeTabTitle?: string;
  activeTabFaviconUrl?: string;
  shareTabContext?: boolean;
  /** Chrome tab IDs shielded from VECTRA automation, screenshots, and voice commands. */
  restrictedTabIds?: number[];
  /** True when the tab displaying this state snapshot is currently shielded/protected. */
  activeTabProtected?: boolean;
  skills?: VectraSkill[];
}

export interface MediaAttachment {
  id: string;
  kind: 'image' | 'pdf' | 'text' | 'video';
  name: string;
  mimeType: string;
  dataUrl?: string;
  textContent?: string;
  /** Extracted JPEG data URLs for short video clips (Gemini Vision analyzes keyframes natively). */
  frames?: string[];
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  text: string;
  imageDataUrl?: string;
  /** Additional inline media data URLs (e.g. PDFs, extra photos, or short video keyframes). */
  extraMediaDataUrls?: string[];
}

export interface ActionExecResult {
  ok: boolean;
  message: string;
  targetText?: string;
  targetHref?: string;
  rect?: ElementRect;
}

// Runtime messages across extension contexts
export type ExtMessage =
  // UI / Content -> Background
  | { type: 'VECTRA_GET_STATE' }
  | {
      type: 'VECTRA_RUN_PROMPT';
      text: string;
      mode?: AgentMode;
      source?: 'text' | 'voice';
      attachments?: MediaAttachment[];
    }
  | { type: 'VECTRA_STOP'; reason?: string }
  | { type: 'VECTRA_PAUSE'; reason?: string }
  | { type: 'VECTRA_RESUME' }
  | { type: 'VECTRA_SET_MODE'; mode: AgentMode }
  | { type: 'VECTRA_TOGGLE_OVERLAY'; visible?: boolean; closeSidePanel?: boolean }
  | { type: 'VECTRA_SET_DOCK_ANCHOR'; anchor: DockAnchor }
  | { type: 'VECTRA_OPEN_SIDEPANEL' }
  | { type: 'VECTRA_OPEN_OPTIONS' }
  | { type: 'VECTRA_OPEN_WORKFLOWS'; macroId?: string }
  | { type: 'VECTRA_MACROS_UPDATED' }
  | { type: 'VECTRA_OPEN_MIC_PERMISSION' }
  | { type: 'VECTRA_OPEN_CAMERA_PERMISSION' }
  | { type: 'VECTRA_CLEAR_HISTORY' }
  | { type: 'VECTRA_CLEAR_ANNOTATIONS' }
  | { type: 'VECTRA_DISMISS_ALL' }
  | { type: 'VECTRA_PASTE_LAST_IMAGE' }
  | { type: 'VECTRA_GET_DOWNLOAD_FILE'; id: string }
  | { type: 'VECTRA_CLEAR_DOWNLOADS' }
  | { type: 'VECTRA_RUN_PRESET_DIAGRAM'; kind: 'p-vs-np' | 'ml-types' | 'system-arch' }
  | { type: 'VECTRA_SOLVE_MAZE_NOW' }
  | { type: 'VECTRA_RESUME_HANDOFF' }
  | { type: 'VECTRA_DISMISS_HANDOFF' }
  | { type: 'VECTRA_UNDO_CHECKPOINT' }
  | { type: 'VECTRA_SAVE_MACRO'; name?: string }
  | { type: 'VECTRA_RENAME_MACRO'; id: string; name: string }
  | { type: 'VECTRA_RUN_MACRO'; id: string }
  | { type: 'VECTRA_DELETE_MACRO'; id: string }
  | { type: 'VECTRA_VERIFY_AUDIT' }
  | { type: 'VECTRA_ADD_SPELLING'; wrong: string; right: string }
  | { type: 'VECTRA_DELETE_SPELLING'; wrong: string }
  | { type: 'VECTRA_ADD_SITE_NOTE'; host: string; note: string }
  | { type: 'VECTRA_DELETE_SITE_NOTE'; id: string }
  | { type: 'VECTRA_SET_CONTROL_MODE'; enabled: boolean }
  | {
      type: 'VECTRA_ADD_GESTURE_BINDING';
      gesture: GestureKind;
      targetKind: 'action' | 'workflow' | 'task';
      targetId: string;
      label: string;
      taskPrompt?: string;
    }
  | { type: 'VECTRA_REMOVE_GESTURE_BINDING'; id: string }
  | { type: 'VECTRA_TEST_GESTURE'; gesture: GestureKind }
  | { type: 'VECTRA_SET_SHARE_TAB_CONTEXT'; enabled: boolean }
  | { type: 'VECTRA_TOGGLE_TAB_SHIELD'; tabId?: number; restricted?: boolean }
  | { type: 'VECTRA_ADD_SKILL'; rawText: string; filename?: string }
  | { type: 'VECTRA_TOGGLE_SKILL'; id: string; enabled: boolean }
  | { type: 'VECTRA_DELETE_SKILL'; id: string }
  | { type: 'VECTRA_SET_QUIET_MODE'; quiet: boolean }
  | { type: 'VECTRA_SET_TRANSLATE_LANG'; lang: string }
  | { type: 'VECTRA_ACTION_CAMERA_ACTIVE'; active: boolean }
  | { type: 'VECTRA_ACTION_CAMERA_FRAME'; jpegBase64: string }
  | { type: 'VECTRA_SET_ACTION_LIVE_OPEN'; open: boolean; translateLang?: string; startCamera?: boolean }
  | { type: 'VECTRA_GLOBAL_CAMERA_SET'; active: boolean }
  | { type: 'VECTRA_GLOBAL_CAMERA_SNAP'; prompt?: string; attachOnly?: boolean }
  | { type: 'VECTRA_GLOBAL_CAMERA_VIDEO_START' }
  | { type: 'VECTRA_GLOBAL_CAMERA_VIDEO_STOP' }
  | { type: 'VECTRA_SYNC_ATTACHMENTS'; attachments: MediaAttachment[] }
  | { type: 'VECTRA_CONFIRM_RESPONSE'; confirmId: string; decision: 'allow' | 'deny' | 'stop' }
  | { type: 'VECTRA_SET_PROVIDER'; provider: ProviderId; model?: string }
  | { type: 'VECTRA_TEST_CONNECTION'; provider: ProviderId; config: ProviderConfig }
  | { type: 'VECTRA_VOICE_START'; preferLive?: boolean }
  | { type: 'VECTRA_VOICE_STOP' }
  | { type: 'VECTRA_VOICE_INTERIM'; text: string }
  | { type: 'VECTRA_VOICE_FINAL'; text: string }
  | { type: 'VECTRA_VOICE_STATE'; isVoiceActive: boolean; isSpeaking?: boolean; error?: string }
  | { type: 'VECTRA_SPEAK'; text: string; interrupt?: boolean }
  | { type: 'VECTRA_STOP_SPEAKING' }
  | { type: 'VECTRA_SET_TTS'; enabled: boolean }
  | { type: 'VECTRA_SETTINGS_UPDATED' }
  | { type: 'VECTRA_CAPTURE_PREVIEW' }
  | { type: 'VECTRA_PING_CONTENT' }
  | { type: 'VECTRA_USER_OVERRIDE'; reason: string }
  // Background -> Content
  | { type: 'CONTENT_STATE_SYNC'; state: SessionState; settings?: Partial<VectraSettings> }
  | { type: 'CONTENT_SET_OVERLAY'; visible: boolean }
  | { type: 'CONTENT_SET_CAPTURE_STEALTH'; hidden: boolean }
  | { type: 'CONTENT_FOCUS_INPUT' }
  | { type: 'CONTENT_TOGGLE_MINI_CHAT' }
  | { type: 'CONTENT_SNAPSHOT'; showMarks: boolean; maskPasswords: boolean; customSelectors: string[] }
  | { type: 'CONTENT_EXTRACT_MEDIA_CONTEXT' }
  | { type: 'CONTENT_MASK_SENSITIVE'; maskPasswords: boolean; customSelectors: string[]; showMarks: boolean }
  | { type: 'CONTENT_UNMASK_SENSITIVE' }
  | { type: 'CONTENT_EXEC_ACTION'; action: AgentAction; mode: AgentMode }
  | { type: 'CONTENT_CLEAR_ANNOTATIONS' }
  | { type: 'CONTENT_FIND_IMAGE_URL'; id?: number; label?: string; x?: number; y?: number }
  | {
      type: 'CONTENT_PASTE_IMAGE';
      dataUrl: string;
      filename: string;
      svg?: string;
      copyOnly?: boolean;
      placement?: 'end' | 'start' | 'cursor';
      maxWidth?: number;
    }
  | { type: 'CONTENT_ATTACH_FILE'; attachments: MediaAttachment[] }
  | { type: 'CONTENT_GMAIL_COMPOSE'; to?: string; subject?: string; body?: string }
  | { type: 'CONTENT_GMAIL_SEND' }
  | { type: 'CONTENT_CHESS_INSPECT' }
  | { type: 'CONTENT_CHESS_HINT'; maxDepth?: number; timeBudgetMs?: number }
  | { type: 'CONTENT_CHESS_MOVE'; maxDepth?: number; timeBudgetMs?: number }
  | { type: 'CONTENT_VOICE_CONTROL'; command: 'start' | 'stop' }
  | { type: 'SIDEPANEL_VOICE_CONTROL'; command: 'start' | 'stop' }
  | { type: 'SIDEPANEL_ACTION_CONTROL'; command: 'open' | 'close'; translateLang?: string }
  | { type: 'CONTENT_ACTION_CONTROL'; command: 'open' | 'close'; translateLang?: string }
  | { type: 'CONTENT_CAMERA_FRAME'; dataUrl: string }
  | {
      type: 'CONTENT_CAMERA_CAPTURED';
      kind: 'image' | 'video';
      dataUrl?: string;
      frames?: string[];
      name: string;
      mimeType: string;
      error?: string;
    }
  | { type: 'CONTENT_TOAST'; text: string; tone?: 'info' | 'warn' | 'error' | 'ok' }
  // Offscreen relay
  | {
      type: 'OFFSCREEN_START_WHISPER';
      apiKey: string;
      baseUrl: string;
      model: string;
      lang?: string;
    }
  | { type: 'OFFSCREEN_STOP_WHISPER' }
  | {
      type: 'OFFSCREEN_START_OPENAI_REALTIME';
      apiKey: string;
      baseUrl: string;
      model: string;
      voiceName: string;
      systemInstruction: string;
      enableTools?: boolean;
    }
  | { type: 'OFFSCREEN_STOP_OPENAI_REALTIME' }
  | {
      type: 'OFFSCREEN_OPENAI_RT_TOOL_RESPONSE';
      callId: string;
      response: Record<string, unknown>;
    }
  | { type: 'OFFSCREEN_OPENAI_RT_SEND_TEXT'; text: string }
  | {
      type: 'OFFSCREEN_START_GEMINI_LIVE';
      apiKey: string;
      model: string;
      voiceName: string;
      systemInstruction: string;
      enableTools?: boolean;
    }
  | { type: 'OFFSCREEN_STOP_GEMINI_LIVE' }
  | { type: 'OFFSCREEN_SET_GEMINI_LIVE_MUTED'; muted: boolean }
  | { type: 'OFFSCREEN_SET_QUIET_MODE'; quiet: boolean }
  | { type: 'OFFSCREEN_SET_TRANSLATE_LANG'; lang: string }
  | { type: 'OFFSCREEN_SET_CONTROL_MODE'; enabled: boolean }
  | { type: 'OFFSCREEN_GEMINI_SEND_TEXT'; text: string }
  | { type: 'OFFSCREEN_GEMINI_SEND_FRAME'; jpegBase64: string }
  | {
      type: 'OFFSCREEN_GEMINI_TOOL_RESPONSE';
      id: string;
      name: string;
      response: Record<string, unknown>;
    }
  | {
      type: 'OFFSCREEN_SPEAK_OPENAI';
      text: string;
      apiKey: string;
      baseUrl: string;
      model: string;
      voice: string;
    }
  | { type: 'OFFSCREEN_STOP_AUDIO' }
  | { type: 'OFFSCREEN_START_CAMERA' }
  | { type: 'OFFSCREEN_STOP_CAMERA' }
  | { type: 'OFFSCREEN_CAMERA_SNAP'; prompt?: string; attachOnly?: boolean }
  | { type: 'OFFSCREEN_PROCESS_MEDIA_JOB'; job: LocalMediaJob; attachments: MediaAttachment[] }
  | { type: 'OFFSCREEN_EVENT'; event: OffscreenEvent };

export type OffscreenEvent =
  | { kind: 'whisper_started' }
  | { kind: 'whisper_stopped' }
  | { kind: 'whisper_transcript'; text: string }
  | { kind: 'whisper_error'; error: string }
  | { kind: 'tts_started' }
  | { kind: 'tts_ended' }
  | { kind: 'tts_error'; error: string }
  | { kind: 'gemini_connected' }
  | { kind: 'gemini_disconnected'; reason?: string }
  | { kind: 'gemini_transcript_in'; text: string }
  | { kind: 'gemini_transcript_out'; text: string }
  | { kind: 'gemini_interrupted' }
  | { kind: 'gemini_action'; raw: string }
  | { kind: 'gemini_tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { kind: 'gemini_error'; error: string }
  | { kind: 'openai_rt_connected' }
  | { kind: 'openai_rt_disconnected'; reason?: string }
  | { kind: 'openai_rt_transcript_in'; text: string }
  | { kind: 'openai_rt_transcript_out'; text: string }
  | { kind: 'openai_rt_interrupted' }
  | { kind: 'openai_rt_tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { kind: 'openai_rt_error'; error: string }
  | { kind: 'camera_started' }
  | { kind: 'camera_stopped' }
  | { kind: 'camera_frame'; dataUrl: string }
  | { kind: 'camera_snap'; dataUrl: string; prompt?: string; attachOnly?: boolean }
  | { kind: 'camera_error'; error: string; needsPermission?: boolean }
  | { kind: 'local_gesture'; gesture: GestureKind; confidence: number; latencyMs: number }
  | { kind: 'local_gesture_status'; available: boolean; reason?: string };
