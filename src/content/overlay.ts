import {
  BUILTIN_ACTION_LABELS,
  GESTURE_LABELS,
  type GestureBuiltinAction,
  type GestureKind,
} from '../shared/gesture-control';
import { renderMarkdownInto } from '../shared/markdown';
import { exportSkillTemplate } from '../shared/skills';
import { computeDockAnchor, type DockAnchor } from '../shared/overlay-dock';
import { getProactiveSuggestion } from '../shared/suggestions';
import { createEmptyMetrics, getVerificationRatePct } from '../shared/telemetry';
import type { AgentMode, ConfirmRequest, MediaAttachment, SessionState } from '../shared/types';
import { visualGuide } from './cursor';

const OVERLAY_ROOT_ID = 'vectra-overlay-root';
const SUGGEST_PEEK_MS = 2000;
const HOVER_COLLAPSE_MS = 260;
const IDLE_MEDIA_PARK_MS = 2600;

export interface OverlayCallbacks {
  onSendPrompt: (text: string, attachments?: MediaAttachment[]) => void;
  onToggleVoice: (preferLive?: boolean) => void;
  onStartVoiceLive?: () => void;
  onToggleTts: () => void;
  onToggleQuiet: () => void;
  onStop: () => void;
  onSetMode: (mode: AgentMode) => void;
  onConfirm: (confirmId: string, decision: 'allow' | 'deny' | 'stop') => void;
  onOpenSidePanel: () => void;
  onClearAnnotations: () => void;
  onHide: () => void;
  onDockChange?: (anchor: DockAnchor) => void;
  onSetTranslateLang?: (lang: string) => void;
  onSetActionLiveOpen?: (open: boolean, translateLang?: string, startCamera?: boolean) => void;
  onSetGlobalCamera?: (active: boolean) => void;
  onSnapGlobalCamera?: (prompt?: string, attachOnly?: boolean) => void;
  onStartGlobalVideo?: () => void;
  onStopGlobalVideo?: () => void;
  onSyncAttachments?: (attachments: MediaAttachment[]) => void;
  onSetCameraActive?: (active: boolean) => void;
  onSendCameraFrame?: (jpegBase64: string) => void;
  onSaveMacro?: () => void;
  onRunMacro?: (id: string) => void;
  onRenameMacro?: (id: string, name: string) => void;
  onDeleteMacro?: (id: string) => void;
  onUndoCheckpoint?: () => void;
  onVerifyAudit?: () => void;
  onAddSpelling?: (wrong: string, right: string) => void;
  onDeleteSpelling?: (wrong: string) => void;
  onAddSiteNote?: (host: string, note: string) => void;
  onDeleteSiteNote?: (id: string) => void;
  onSetControlMode?: (enabled: boolean) => void;
  onAddGestureBinding?: (
    gesture: GestureKind,
    targetKind: 'action' | 'workflow' | 'task',
    targetId: string,
    label: string,
    taskPrompt?: string
  ) => void;
  onRemoveGestureBinding?: (id: string) => void;
  onTestGesture?: (gesture: GestureKind) => void;
  onSetShareTabContext?: (enabled: boolean) => void;
  onToggleTabShield?: () => void;
  onAddSkill?: (rawText: string, filename?: string) => void;
  onToggleSkill?: (id: string, enabled: boolean) => void;
  onDeleteSkill?: (id: string) => void;
}

const ICON_MIC_ON =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/></svg>';
const ICON_MIC_OFF =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M9 9v3a3 3 0 0 0 5.1 2.1"/><path d="M15 9V5a3 3 0 0 0-5.7-1.3"/><path d="M19 10a7 7 0 0 1-1 3.6"/><path d="M5 10a7 7 0 0 0 9.6 6.5"/></svg>';
const ICON_QUIET =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
const ICON_SHIELD =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';
const ICON_ACTION =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';
const ICON_WORKFLOW =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
const ICON_CHAT =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
const ICON_POPOUT =
  '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><line x1="21" y1="3" x2="13" y2="11"/><path d="M19 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6"/></svg>';
const ICON_MIN =
  '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>';
const ICON_SEND =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="13 6 19 12 13 18"/></svg>';
const ICON_STOP =
  '<svg width="9" height="9" viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="2" width="12" height="12" rx="2.5"/></svg>';
const ICON_CLOSE =
  '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
const ICON_CHEVRON_LEFT =
  '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>';
const ICON_CHEVRON_RIGHT =
  '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>';
const ICON_CHEVRON_DOWN =
  '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
const ICON_CHEVRON_UP =
  '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>';

function shortModelLabel(model?: string): string {
  if (!model) return 'auto';
  if (/flash-lite/i.test(model)) return 'flash-lite';
  if (/hydrogen/i.test(model)) return 'hydrogen';
  if (/3\.5-flash|flash/i.test(model)) return 'flash';
  return model.split('/').pop()?.slice(0, 12) ?? 'auto';
}

function getViewportMetrics(): { vw: number; vh: number; scrollbarInset: number } {
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = window.innerHeight;
  const scrollbarInset = Math.max(0, window.innerWidth - vw);
  return { vw, vh, scrollbarInset };
}

export class FloatingOverlay {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private visible = false;
  private lastState: SessionState | null = null;
  private callbacks: OverlayCallbacks;

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private collapseTimer: ReturnType<typeof setTimeout> | null = null;
  private suggestPeekTimer: ReturnType<typeof setTimeout> | null = null;
  private mediaIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private parkedInCorner = false;
  private parkAnim: Animation | null = null;

  private dragStart: {
    anchorLeft: number;
    anchorTop: number;
    clientX: number;
    clientY: number;
    isChat?: boolean;
    sawButtons?: boolean;
  } | null = null;
  private globalEventsAbort: AbortController | null = null;
  private chatPos: { left: number; top: number } | null = null;
  private didDrag = false;
  private dragging = false;
  private dockAnchor: DockAnchor = {
    zone: 'right-bottom',
    orientation: 'vertical-up',
    align: 'right',
    right: 18,
    bottom: 22,
  };

  private hoveringIsland = false;
  private hoveringSuggest = false;
  private tapExpanded = false;
  private chatOpen = false;
  private inputFocused = false;
  private actionOpen = false;
  private workflowsOpen = false;
  private downloadsOpen = false;
  private lastDownloadsSeq = 0;
  private lastDownloadsSig = '';
  private personalMemoryOpen = false;
  private lastControlSig = '';
  private renamingMacroId: string | null = null;
  private dockCamActive = false;
  private lastCameraFrameUrl = '';
  private lastHandledActionLiveReqAt = 0;
  private pendingAttachments: MediaAttachment[] = [];
  private attachMenuOpen = false;
  private videoRecording = false;
  private videoElapsedSec = 0;
  private videoTickTimer: ReturnType<typeof setInterval> | null = null;
  private lastClearedAttachmentsAt = 0;
  private activityStartedAt = 0;
  private lastActivityStatus = '';
  private activityTimer: ReturnType<typeof setInterval> | null = null;

  private suggestOpen = false;
  private suggestPeeking = false;
  private peekedHosts = new Set<string>();
  private dismissedSuggestHosts = new Set<string>();
  private lastHost = '';

  private lastShellKey = '';
  private lastMessagesSig = '';
  private lastMetaSig = '';
  private lastWorkflowsSig = '';

  constructor(callbacks: OverlayCallbacks) {
    this.callbacks = callbacks;
  }

  private ensure(): void {
    if (this.host?.isConnected && this.shadow) return;
    // Remove any orphaned VECTRA overlays left behind after extension reloads / double injections
    document.querySelectorAll(`#${OVERLAY_ROOT_ID}`).forEach((node) => node.remove());

    const host = document.createElement('div');
    host.id = OVERLAY_ROOT_ID;
    host.style.cssText =
      'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;font-family:-apple-system,BlinkMacSystemFont,ui-sans-serif,"Helvetica Neue",system-ui,sans-serif;font-feature-settings:"kern" 1,"liga" 1;letter-spacing:-0.011em;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      *, *::before, *::after { box-sizing: border-box; }
      button, input, select, textarea { font-family: inherit; -webkit-font-smoothing: antialiased; letter-spacing: -0.006em; }
      .anchor {
        position: fixed;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 10px;
        max-width: calc(100vw - 16px);
        max-height: calc(100vh - 16px);
        pointer-events: none;
        user-select: none;
      }
      .anchor > * { flex-shrink: 0; }
      .anchor.align-left { align-items: flex-start; }
      .anchor.align-center {
        left: 50%;
        transform: translateX(-50%);
        align-items: center;
      }
      .anchor.flow-down { flex-direction: column-reverse; }
      .anchor.dragging { transform: none !important; right: auto !important; bottom: auto !important; }
      .anchor.chat-docked {
        transform: none !important;
        flex-direction: column !important;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 24px);
      }
      .anchor.chat-docked:not(.chat-moved):not(.dragging) {
        right: 16px;
        bottom: 16px;
        left: auto;
        top: auto;
        align-items: flex-end;
      }
      .anchor.hidden { display: none !important; }

      .dock-row {
        position: relative;
        z-index: 2;
        display: flex;
        align-items: center;
        gap: 6px;
        pointer-events: none;
      }
      .dock-row.left-edge { flex-direction: row-reverse; }
      .dock-row.notch-row { flex-direction: column-reverse; gap: 4px; }
      .anchor.orient-vertical-up .dock-row { align-items: flex-end; }
      .anchor.orient-vertical-down .dock-row { align-items: flex-start; }

      /* Tiny arrow handle beside the orb / below the notch to pop out site suggestions */
      .suggest-arrow {
        pointer-events: auto;
        width: 22px;
        height: 30px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: rgba(8, 8, 8, 0.92);
        color: #d4d4d4;
        display: grid;
        place-items: center;
        cursor: pointer;
        padding: 0;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.52);
        backdrop-filter: blur(18px);
        transition: all 160ms ease;
      }
      .suggest-arrow.notch-arrow {
        width: 34px;
        height: 16px;
        border-radius: 0 0 10px 10px;
        border-top: 0;
      }
      .suggest-arrow:hover {
        color: #ffffff;
        border-color: rgba(255, 255, 255, 0.65);
        background: #141414;
      }
      .suggest-arrow.open {
        background: #ffffff;
        color: #000000;
        border-color: #ffffff;
      }

      /* Antigravity frosted obsidian glass surface shared across dot / notch / pill / running / chat dock */
      .surface {
        position: relative;
        z-index: 4;
        pointer-events: auto;
        background: linear-gradient(180deg, rgba(20, 23, 31, 0.90) 0%, rgba(11, 13, 18, 0.94) 100%);
        color: #f4f6fb;
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow:
          0 24px 64px rgba(0, 0, 0, 0.68),
          0 0 0 0.5px rgba(255, 255, 255, 0.06) inset,
          0 1px 0 rgba(255, 255, 255, 0.08) inset;
        backdrop-filter: blur(34px) saturate(165%);
        overflow: hidden;
        transition: border-color 200ms ease, box-shadow 240ms ease, background 200ms ease;
      }
      .surface[data-active="true"] {
        border-color: rgba(186, 208, 255, 0.36);
        box-shadow:
          0 26px 70px rgba(0, 0, 0, 0.72),
          0 0 28px rgba(138, 180, 248, 0.16),
          0 1px 0 rgba(255, 255, 255, 0.14) inset;
      }

      /* Idle AssistiveTouch orb */
      .surface.dot {
        width: 48px;
        height: 48px;
        border-radius: 50%;
        display: grid;
        place-items: center;
        cursor: grab;
        background: radial-gradient(circle at 50% 30%, rgba(36, 42, 58, 0.90) 0%, rgba(12, 14, 20, 0.94) 76%);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow:
          0 12px 32px rgba(0, 0, 0, 0.56),
          0 0 0 1px rgba(255, 255, 255, 0.06) inset;
        transition: opacity 260ms ease, transform 240ms cubic-bezier(0.22, 1, 0.36, 1), border-color 200ms ease, box-shadow 240ms ease;
      }
      .anchor.media-parked .surface.dot {
        opacity: 0.56;
      }
      .anchor.media-parked .surface.dot:hover,
      .surface.dot:hover {
        opacity: 1;
        transform: scale(1.06);
        border-color: rgba(196, 214, 255, 0.52);
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.7), 0 0 22px rgba(138, 180, 248, 0.28);
      }
      .surface.dot:active { cursor: grabbing; transform: scale(0.96); }
      .dot-ring {
        width: 34px;
        height: 34px;
        border-radius: 50%;
        border: 1.25px solid rgba(255, 255, 255, 0.22);
        display: grid;
        place-items: center;
        background: radial-gradient(circle at 50% 35%, rgba(255, 255, 255, 0.14) 0%, rgba(138, 180, 248, 0.06) 100%);
        box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.04) inset;
        pointer-events: none;
      }

      /* Top-center idle MacBook Dynamic Island Notch */
      .surface.dot-notch {
        min-width: 132px;
        height: 28px;
        padding: 0 15px;
        border-radius: 0 0 16px 16px;
        border-top: 0;
        border-color: rgba(255, 255, 255, 0.12);
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        cursor: grab;
        background: rgba(10, 11, 15, 0.94);
        backdrop-filter: blur(28px) saturate(160%);
        box-shadow: 0 12px 34px rgba(0, 0, 0, 0.74);
      }
      .surface.dot-notch:active { cursor: grabbing; }
      .surface.dot-notch .orb { width: 12px; height: 12px; }
      .surface.dot-notch .orb::before { inset: -2.5px; }
      .notch-label {
        font-size: 9.5px;
        font-weight: 600;
        letter-spacing: 0.14em;
        color: #e6ebf5;
        pointer-events: none;
      }
      .notch-live-dot {
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: #a5c4ff;
        box-shadow: 0 0 8px rgba(165, 196, 255, 0.95);
        animation: v-pulse 1.2s ease-in-out infinite;
        pointer-events: none;
      }

      /* Hover-expanded horizontal pill (open middle area) */
      .surface.pill-horizontal {
        height: 44px;
        border-radius: 999px;
        display: flex;
        align-items: center;
        padding: 0 8px;
        gap: 6px;
      }

      /* Hover-expanded flush top-center Dynamic Island Notch */
      .surface.pill-notch {
        height: 44px;
        border-radius: 0 0 22px 22px;
        border-top: 0;
        display: flex;
        align-items: center;
        padding: 0 12px;
        gap: 7px;
      }

      /* Hover-expanded vertical pill (right/left edge -> never clips off-screen!) */
      .surface.pill-vertical-up,
      .surface.pill-vertical-down {
        width: 46px;
        border-radius: 999px;
        display: flex;
        align-items: center;
        padding: 8px 0;
        gap: 7px;
      }
      .surface.pill-vertical-up { flex-direction: column-reverse; }
      .surface.pill-vertical-down { flex-direction: column; }

      /* Active task / listening live pill */
      .surface.running {
        width: 356px;
        max-width: 92vw;
        height: 46px;
        border-radius: 999px;
        display: flex;
        align-items: center;
        padding: 0 8px;
        gap: 7px;
      }
      .surface.running.notch-running {
        height: 46px;
        border-radius: 0 0 22px 22px;
        border-top: 0;
        padding: 0 12px;
      }

      /* Industry-standard compact floating Mini Chat dock */
      .surface.chat {
        width: 380px;
        max-width: calc(100vw - 32px);
        height: 484px;
        max-height: calc(100vh - 32px);
        min-height: 240px;
        border-radius: 20px;
        display: flex;
        flex-direction: column;
        animation: v-pop-in 170ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      /* When floating Action Live camera sits above Mini Chat, gracefully share vertical space */
      .anchor.chat-docked.has-action-pop .surface.chat {
        height: 292px;
        max-height: calc(100vh - 392px);
        min-height: 196px;
      }

      .orb-btn {
        border: 0;
        background: transparent;
        padding: 0;
        width: 26px;
        height: 26px;
        flex: 0 0 26px;
        display: grid;
        place-items: center;
        cursor: grab;
      }
      .orb-btn:active { cursor: grabbing; }
      /* Signature Antigravity Orbital Core — weightless luminous sphere + tilted orbit ring */
      .orb {
        position: relative;
        width: 19px;
        height: 19px;
        flex: 0 0 19px;
        border-radius: 50%;
        background: radial-gradient(circle at 34% 28%, #ffffff 0%, #dce7ff 34%, #6f84dc 68%, #161a2c 100%);
        box-shadow:
          0 0 12px rgba(138, 180, 248, 0.42),
          0 0 2px rgba(255, 255, 255, 0.85),
          inset 0 0 5px rgba(255, 255, 255, 0.55);
        animation: v-ag-float 3.4s ease-in-out infinite;
      }
      .orb::before {
        content: '';
        position: absolute;
        inset: -3.5px;
        border-radius: 50%;
        border: 1px solid rgba(190, 212, 255, 0.36);
        border-top-color: rgba(255, 255, 255, 0.94);
        border-right-color: rgba(167, 139, 250, 0.55);
        transform: rotateX(64deg) rotateZ(0deg);
        animation: v-ag-orbit 5.2s linear infinite;
        pointer-events: none;
      }
      .orb::after {
        content: '';
        position: absolute;
        inset: -2px;
        border-radius: 50%;
        background: conic-gradient(from 0deg, transparent 0deg, rgba(255, 255, 255, 0.62) 55deg, rgba(167, 139, 250, 0.38) 115deg, transparent 195deg);
        -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 1.5px), #000 calc(100% - 0.5px));
        mask: radial-gradient(farthest-side, transparent calc(100% - 1.5px), #000 calc(100% - 0.5px));
        animation: v-spin 3.4s linear infinite;
        pointer-events: none;
      }
      .surface.dot .orb { width: 17px; height: 17px; }
      .surface[data-status="listening"] .orb {
        box-shadow: 0 0 18px rgba(138, 180, 248, 0.72), 0 0 0 3px rgba(138, 180, 248, 0.16);
        animation: v-ag-sonar 1.4s ease-in-out infinite;
      }
      .surface[data-status="acting"] .orb,
      .surface[data-status="guiding"] .orb {
        animation: v-ag-float 1.6s ease-in-out infinite;
      }
      .surface[data-status="acting"] .orb::before,
      .surface[data-status="guiding"] .orb::before {
        animation-duration: 1.8s;
      }
      .surface[data-status="thinking"] .orb::after {
        background: conic-gradient(from 0deg, #ffffff 0deg, #8ab4f8 90deg, #c4b5fd 180deg, transparent 270deg, #ffffff 360deg);
        animation: v-spin 0.9s linear infinite;
      }
      .surface[data-status="awaiting_confirm"] .orb,
      .surface[data-status="error"] .orb {
        box-shadow: 0 0 16px rgba(255, 255, 255, 0.78);
        animation: v-pulse 0.85s ease-in-out infinite;
      }
      @keyframes v-spin { to { transform: rotate(360deg); } }
      @keyframes v-ag-orbit {
        from { transform: rotateX(64deg) rotateZ(0deg); }
        to { transform: rotateX(64deg) rotateZ(360deg); }
      }
      @keyframes v-ag-float {
        0%, 100% { transform: translateY(0px) scale(1); }
        50% { transform: translateY(-1.2px) scale(1.03); }
      }
      @keyframes v-ag-sonar {
        0%, 100% { transform: scale(1); box-shadow: 0 0 12px rgba(138, 180, 248, 0.5), 0 0 0 0px rgba(138, 180, 248, 0.35); }
        50% { transform: scale(1.08); box-shadow: 0 0 18px rgba(186, 208, 255, 0.85), 0 0 0 6px rgba(138, 180, 248, 0); }
      }
      @keyframes v-pulse {
        0%, 100% { transform: scale(1); box-shadow: 0 0 10px rgba(255,255,255,0.48); }
        50% { transform: scale(1.12); box-shadow: 0 0 18px rgba(255,255,255,0.9); }
      }

      .brand {
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.08em;
        color: #f4f6fb;
        cursor: grab;
        white-space: nowrap;
      }
      .meta {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        line-height: 1.24;
      }
      .meta-title {
        font-size: 11.5px;
        font-weight: 600;
        letter-spacing: -0.01em;
        color: #f4f6fb;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .meta-sub {
        font-size: 9.8px;
        color: #9aa3b2;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .mode-chip {
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.055);
        color: #d6dceb;
        border-radius: 999px;
        height: 24px;
        min-width: 24px;
        font-size: 10px;
        font-weight: 700;
        cursor: pointer;
        padding: 0 6px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
        transition: all 150ms ease;
      }
      .mode-chip:hover { background: rgba(255, 255, 255, 0.14); color: #ffffff; border-color: rgba(190, 212, 255, 0.45); }
      .mode-chip.guide { background: linear-gradient(135deg, #ffffff 0%, #dce7ff 100%); color: #0a0b0e; border-color: transparent; }

      .icon-btn {
        width: 26px;
        height: 26px;
        flex: 0 0 26px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.048);
        color: #cfd6e4;
        display: grid;
        place-items: center;
        cursor: pointer;
        padding: 0;
        transition: all 150ms ease;
      }
      .icon-btn:hover { background: rgba(255, 255, 255, 0.12); color: #ffffff; border-color: rgba(190, 212, 255, 0.36); }
      .icon-btn.mic.active,
      .icon-btn.quiet.active,
      .icon-btn.action.active,
      .icon-btn.wf.active { background: linear-gradient(135deg, #ffffff 0%, #dce7ff 100%); color: #0a0b0e; border-color: transparent; box-shadow: 0 0 12px rgba(138, 180, 248, 0.28); }
      .icon-btn.wf { position: relative; }
      .wf-dot {
        position: absolute;
        top: 2px;
        right: 2px;
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: #a5c4ff;
      }
      .icon-btn.wf.active .wf-dot { background: #0a0b0e; }

      .chat-toolbar {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 7px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(255, 255, 255, 0.018);
        flex: 0 0 auto;
      }
      .dock-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 26px;
        padding: 0 11px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.13);
        background: rgba(255, 255, 255, 0.045);
        color: #e6ebf5;
        font-size: 10.5px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        transition: all 140ms ease;
      }
      .dock-pill:hover { border-color: rgba(255, 255, 255, 0.52); background: #1a1a1a; color: #ffffff; }
      .dock-pill.active { background: #ffffff; color: #000000; border-color: #ffffff; }
      .dock-action-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: currentColor;
        opacity: 0.72;
      }
      .dock-pill.active .dock-action-dot {
        opacity: 1;
        animation: v-pulse 1.2s ease-in-out infinite;
      }
      .wf-badge {
        min-width: 14px;
        height: 14px;
        padding: 0 3px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.16);
        color: #ffffff;
        font-size: 9px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .dock-pill.active .wf-badge { background: #000000; color: #ffffff; }
      .dock-tok-meta {
        margin-left: auto;
        font-size: 9.5px;
        color: #8a8a8a;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .dock-wf-card {
        margin: 8px 12px 0;
        padding: 9px 10px;
        border-radius: 14px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: #0c0c0c;
        display: flex;
        flex-direction: column;
        gap: 7px;
        flex: 0 0 auto;
        max-height: 210px;
        overflow-y: auto;
      }
      .dock-card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .dock-card-label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 9.5px;
        font-weight: 700;
        letter-spacing: 0.08em;
        color: #e5e5e5;
        white-space: nowrap;
      }
      .cam-live-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: #ffffff;
        box-shadow: 0 0 8px rgba(255, 255, 255, 0.85);
        animation: v-pulse 1.2s ease-in-out infinite;
        flex: 0 0 6px;
      }
      .dock-end-btn {
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: #141414;
        color: #f5f5f5;
        font-size: 9.5px;
        font-weight: 600;
        height: 22px;
        padding: 0 9px;
        border-radius: 999px;
        cursor: pointer;
        transition: all 140ms ease;
      }
      .dock-end-btn:hover { background: #ffffff; color: #000000; border-color: #ffffff; }
      .dock-link-btn {
        border: 0;
        background: transparent;
        color: #d4d4d4;
        text-decoration: underline;
        font-size: 10px;
        cursor: pointer;
        padding: 0;
      }
      .dock-link-btn:hover { color: #ffffff; }
      .dock-video-wrap {
        position: relative;
        flex: 0 0 auto;
        width: 100%;
        aspect-ratio: 4 / 3;
        max-height: min(312px, 46vh);
        border-radius: 13px;
        overflow: hidden;
        background: #000000;
        border: 1px solid rgba(255, 255, 255, 0.14);
      }
      .dock-video-wrap video,
      .dock-video-wrap img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center;
        display: block;
      }
      .dock-video-wrap img.mirrored { transform: scaleX(-1); }
      /* Antigravity floating card for Action Live camera & Workflows */
      .notch-pop {
        position: relative;
        z-index: 3;
        pointer-events: auto;
        width: 384px;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 76px);
        overflow-y: auto;
        border-radius: 20px;
        background: linear-gradient(180deg, rgba(20, 23, 31, 0.92) 0%, rgba(11, 13, 18, 0.95) 100%);
        color: #f4f6fb;
        border: 1px solid rgba(255, 255, 255, 0.13);
        box-shadow:
          0 24px 64px rgba(0, 0, 0, 0.72),
          0 1px 0 rgba(255, 255, 255, 0.08) inset;
        padding: 11px 12px 12px;
        backdrop-filter: blur(34px) saturate(165%);
        display: flex;
        flex-direction: column;
        gap: 9px;
        animation: v-pop-in 180ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .anchor.chat-docked .notch-pop {
        width: 380px;
        max-width: calc(100vw - 32px);
        max-height: min(420px, calc(100vh - 230px));
      }
      .notch-pop .dock-video-wrap {
        aspect-ratio: 4 / 3;
        max-height: min(312px, 46vh);
      }
      .anchor.chat-docked .notch-pop .dock-video-wrap {
        aspect-ratio: 4 / 3;
        max-height: min(286px, 42vh);
      }
      .dock-plus-btn {
        width: 26px;
        height: 26px;
        flex: 0 0 26px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: #141414;
        color: #f5f5f5;
        font-size: 16px;
        line-height: 1;
        display: grid;
        place-items: center;
        cursor: pointer;
        padding: 0;
      }
      .dock-plus-btn:hover { border-color: #ffffff; color: #ffffff; }
      .dock-attach-menu {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 4px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: #0d0d0d;
      }
      .dock-attach-item {
        width: 100%;
        text-align: left;
        border: 0;
        background: transparent;
        color: #f5f5f5;
        font-size: 10.5px;
        padding: 5px 8px;
        border-radius: 6px;
        cursor: pointer;
      }
      .dock-attach-item:hover { background: #1e1e1e; }
      .dock-attach-strip {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
      }
      .dock-attach-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 6px 2px 3px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: #141414;
        color: #f5f5f5;
        font-size: 9.5px;
        max-width: 100%;
      }
      .dock-attach-chip img {
        width: 18px;
        height: 18px;
        border-radius: 4px;
        object-fit: cover;
      }
      .dock-attach-chip-name {
        max-width: 110px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dock-attach-chip button {
        border: 0;
        background: transparent;
        color: #a3a3a3;
        cursor: pointer;
        font-size: 12px;
        line-height: 1;
        padding: 0 2px;
      }
      .dock-video-rec-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 4px 8px;
        border-radius: 8px;
        background: #141414;
        border: 1px solid rgba(255, 255, 255, 0.45);
        font-size: 10px;
        color: #ffffff;
      }
      .dock-activity {
        position: relative;
        overflow: hidden;
        padding: 6px 8px 6px;
        border-radius: 9px;
        background: #0d0d0d;
        border: 1px solid rgba(255, 255, 255, 0.26);
      }
      .dock-act-rail {
        position: absolute;
        left: 0;
        right: 0;
        top: 0;
        height: 2px;
        background: rgba(255, 255, 255, 0.1);
        overflow: hidden;
      }
      .dock-act-shimmer {
        width: 38%;
        height: 100%;
        background: linear-gradient(90deg, transparent, #ffffff, transparent);
        animation: v-dock-shimmer 1.15s ease-in-out infinite;
      }
      @keyframes v-dock-shimmer {
        0% { transform: translateX(-110%); }
        100% { transform: translateX(300%); }
      }
      .dock-act-row {
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .dock-act-dots {
        display: inline-flex;
        gap: 2.5px;
      }
      .dock-act-dots span {
        width: 3.5px;
        height: 3.5px;
        border-radius: 50%;
        background: #ffffff;
        animation: v-dock-dot 1s ease-in-out infinite;
      }
      .dock-act-dots span:nth-child(2) { animation-delay: 0.16s; }
      .dock-act-dots span:nth-child(3) { animation-delay: 0.32s; }
      @keyframes v-dock-dot {
        0%, 80%, 100% { opacity: 0.25; transform: scale(0.8); }
        40% { opacity: 1; transform: scale(1.2); }
      }
      .dock-act-phase { font-size: 9px; font-weight: 800; letter-spacing: 0.08em; color: #ffffff; }
      .dock-act-time { margin-left: auto; font-size: 9px; font-variant-numeric: tabular-nums; color: #a8b3c7; }
      .dock-act-detail { margin-top: 2px; font-size: 10px; color: #d4d4d4; line-height: 1.3; word-break: break-word; }
      .dock-video-fb {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 5px;
        padding: 8px;
        text-align: center;
        font-size: 10px;
        color: #a3a3a3;
      }
      .dock-controls {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
      }
      .dock-mini-btn {
        height: 22px;
        padding: 0 8px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: #141414;
        color: #e5e5e5;
        font-size: 9.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .dock-mini-btn:hover { border-color: #ffffff; }
      .dock-mini-btn.active { background: #ffffff; color: #000000; border-color: #ffffff; }
      .dock-mini-btn:disabled { opacity: 0.42; cursor: default; }
      .dock-lang-select {
        height: 22px;
        padding: 0 6px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: #141414;
        color: #f5f5f5;
        font-size: 9.5px;
        outline: none;
        margin-left: auto;
      }
      .dock-control-box {
        padding: 8px 9px;
        border-radius: 12px;
        background: rgba(16, 19, 28, 0.84);
        border: 1px solid rgba(255, 255, 255, 0.11);
        backdrop-filter: blur(22px) saturate(150%);
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .dock-control-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        font-size: 10px;
        color: #e8ecf5;
      }
      .dock-ctrl-badge {
        flex: 0 0 auto;
        font-size: 8.5px;
        font-weight: 600;
        letter-spacing: 0.03em;
        text-transform: uppercase;
        padding: 1px 5px;
        border-radius: 999px;
        border: 1px solid rgba(165, 196, 255, 0.28);
        color: #a5c4ff;
        background: rgba(165, 196, 255, 0.08);
      }
      .dock-control-add {
        display: flex;
        align-items: center;
        gap: 4px;
      }
      .dock-control-sel {
        flex: 1;
        min-width: 0;
        height: 24px;
        padding: 0 6px;
        border-radius: 7px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: #f4f6fb;
        font-size: 10px;
        outline: none;
      }
      .dock-control-task-input {
        width: 100%;
        height: 26px;
        padding: 0 8px;
        border-radius: 7px;
        border: 1px solid rgba(165, 196, 255, 0.28);
        background: rgba(8, 10, 15, 0.72);
        color: #f4f6fb;
        font-size: 10px;
        outline: none;
      }
      .dock-control-task-input::placeholder { color: #7f899c; }
      .dock-caption-box {
        padding: 7px 9px;
        border-radius: 10px;
        background: rgba(10, 12, 18, 0.85);
        border: 1px solid rgba(255, 255, 255, 0.12);
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .dock-cap-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 8.5px;
        font-weight: 700;
        letter-spacing: 0.06em;
        color: #d4d4d4;
      }
      .dock-cap-src {
        font-size: 9.5px;
        color: #a3a3a3;
        line-height: 1.28;
        word-break: break-word;
      }
      .dock-cap-txt {
        font-size: 11.5px;
        font-weight: 600;
        color: #ffffff;
        line-height: 1.35;
        word-break: break-word;
        max-height: 54px;
        overflow-y: auto;
      }
      .dock-wf-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 4px;
      }
      .dock-wf-cell {
        padding: 4px 6px;
        border-radius: 6px;
        background: #121212;
        border: 1px solid rgba(255, 255, 255, 0.12);
      }
      .dock-wf-val { font-size: 11px; font-weight: 700; color: #ffffff; }
      .dock-wf-lbl { font-size: 8.5px; color: #a3a3a3; }
      .dock-wf-row {
        display: flex;
        flex-direction: column;
        gap: 3px;
        padding: 6px 7px;
        border-radius: 8px;
        background: #121212;
        border: 1px solid rgba(255, 255, 255, 0.14);
      }
      .dock-wf-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 5px;
      }
      .dock-wf-name {
        font-size: 10.5px;
        font-weight: 600;
        color: #ffffff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        flex: 1;
      }
      .dock-wf-meta { font-size: 9px; color: #a3a3a3; }
      .dock-wf-play {
        border: 0;
        background: #ffffff;
        color: #000000;
        font-size: 9px;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 999px;
        cursor: pointer;
      }
      .dock-wf-input {
        flex: 1;
        min-width: 0;
        border: 1px solid rgba(255, 255, 255, 0.45);
        background: #000000;
        color: #ffffff;
        border-radius: 5px;
        padding: 2px 5px;
        font-size: 10px;
        outline: none;
      }

      .stop-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 24px;
        padding: 0 9px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.65);
        background: #171717;
        color: #ffffff;
        font-size: 10.5px;
        font-weight: 700;
        cursor: pointer;
        flex: 0 0 auto;
      }
      .stop-pill:hover { background: #ffffff; color: #000000; }

      /* Floating Mini Chat interior */
      .anchor.chat-docked.chat-moved,
      .anchor.chat-docked.dragging {
        right: auto;
        bottom: auto;
        align-items: flex-start;
      }
      .chat-head {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 11px 12px 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.09);
        flex: 0 0 auto;
        cursor: grab;
        touch-action: none;
      }
      .chat-head:active { cursor: grabbing; }
      .chat-head .meta-title { font-size: 12px; letter-spacing: 0.04em; }
      .chat-head .meta-sub { font-size: 10px; color: #9a9a9a; }
      .chat-plan {
        padding: 6px 12px;
        font-size: 10px;
        color: #d4d4d4;
        background: rgba(255, 255, 255, 0.035);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex: 0 0 auto;
      }
      .chat-plan-step {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .chat-media-dl {
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: rgba(255, 255, 255, 0.1);
        color: #f5f5f5;
        border-radius: 6px;
        font-size: 10px;
        font-weight: 600;
        padding: 3px 8px;
        cursor: pointer;
        flex: 0 0 auto;
      }
      .chat-media-dl:hover {
        background: rgba(255, 255, 255, 0.18);
      }
      .dl-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        max-height: 180px;
        overflow-y: auto;
      }
      .dl-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 8px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.045);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .dl-meta {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .dl-name {
        font-size: 11px;
        font-weight: 500;
        color: #f3f4f6;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .dl-sub {
        font-size: 9.5px;
        color: #9ca3af;
      }
      .dl-empty {
        font-size: 10.5px;
        color: #9ca3af;
        padding: 4px 2px;
      }
      .chat-body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 12px 12px 8px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        user-select: text;
      }
      .chat-body::-webkit-scrollbar { width: 4px; }
      .chat-body::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.18); border-radius: 99px; }
      .chat-empty {
        margin: auto;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        text-align: center;
        padding: 12px 14px;
      }
      .chat-empty-orb {
        position: relative;
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: radial-gradient(circle at 34% 28%, #ffffff 0%, #dce7ff 32%, #6f84dc 66%, #161a2c 100%);
        box-shadow: 0 0 26px rgba(138, 180, 248, 0.38), inset 0 0 8px rgba(255, 255, 255, 0.55);
        animation: v-ag-float 3.6s ease-in-out infinite;
      }
      .chat-empty-orb::before {
        content: '';
        position: absolute;
        inset: -7px;
        border-radius: 50%;
        border: 1px solid rgba(190, 212, 255, 0.38);
        border-top-color: rgba(255, 255, 255, 0.92);
        border-right-color: rgba(167, 139, 250, 0.5);
        animation: v-ag-orbit 6s linear infinite;
      }
      .chat-empty-title {
        font-size: 12.5px;
        font-weight: 600;
        color: #f5f5f5;
        letter-spacing: -0.01em;
      }
      .chat-empty-sub {
        font-size: 11px;
        color: #8f8f8f;
        line-height: 1.42;
        max-width: 248px;
      }
      .chat-starters {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 6px;
        margin-top: 4px;
      }
      .starter-chip {
        height: 27px;
        padding: 0 12px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.13);
        background: rgba(255, 255, 255, 0.045);
        color: #dce2ee;
        font-size: 10.5px;
        font-weight: 500;
        cursor: pointer;
        transition: all 150ms ease;
      }
      .starter-chip:hover {
        background: linear-gradient(135deg, #ffffff 0%, #dce7ff 100%);
        color: #0a0b0e;
        border-color: transparent;
      }
      .msg {
        max-width: 88%;
        font-size: 12px;
        line-height: 1.44;
        padding: 8px 11px;
        border-radius: 14px;
        word-break: break-word;
      }
      .msg.user {
        align-self: flex-end;
        background: linear-gradient(135deg, #f2f5fc 0%, #e4ebfa 100%);
        color: #0b0e16;
        font-weight: 500;
        border-bottom-right-radius: 5px;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.22);
      }
      .msg.assistant {
        align-self: flex-start;
        background: rgba(24, 28, 39, 0.78);
        color: #eef2fa;
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-bottom-left-radius: 5px;
      }
      .msg.action {
        align-self: flex-start;
        font-size: 10.5px;
        color: #b7c1d4;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.1);
        padding: 4px 10px;
        border-radius: 999px;
      }
      .msg.system {
        align-self: center;
        font-size: 10.5px;
        color: #9a9a9a;
        background: transparent;
        padding: 2px 6px;
        text-align: center;
      }
      .msg.error {
        align-self: flex-start;
        font-size: 11px;
        color: #ffffff;
        background: rgba(255, 255, 255, 0.12);
        border: 1px solid rgba(255, 255, 255, 0.55);
      }
      .md-rich { display: flex; flex-direction: column; gap: 4px; }
      .md-p { margin: 0; line-height: 1.44; }
      .md-h { font-weight: 700; color: #ffffff; margin-top: 2px; }
      .md-h1 { font-size: 13px; }
      .md-h2 { font-size: 12.5px; }
      .md-h3 { font-size: 11.8px; }
      .md-list { margin: 0; padding-left: 15px; display: flex; flex-direction: column; gap: 2px; }
      .md-hr { border: 0; border-top: 1px solid rgba(255, 255, 255, 0.14); margin: 3px 0; }
      .md-inline-code {
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-size: 10.5px;
        background: #171717;
        border: 1px solid rgba(255, 255, 255, 0.18);
        border-radius: 4px;
        padding: 0.5px 4px;
        color: #ffffff;
      }
      .md-link { color: #a5c4ff; text-decoration: underline; text-underline-offset: 2px; }
      .md-table-wrap {
        width: 100%;
        overflow-x: auto;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(10, 12, 18, 0.72);
      }
      .md-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 10.5px;
        line-height: 1.38;
      }
      .md-table th,
      .md-table td {
        padding: 5px 7px;
        text-align: left;
        vertical-align: top;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      .md-table th {
        font-weight: 600;
        color: #f4f6fb;
        background: rgba(255, 255, 255, 0.05);
      }
      .md-table tr:last-child td { border-bottom: 0; }
      .share-tab-pill {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 4px 8px 4px 7px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.05);
        color: #dbe2f0;
        font-size: 10px;
        max-width: 100%;
      }
      .share-tab-pill img {
        width: 13px;
        height: 13px;
        border-radius: 3px;
        flex: 0 0 13px;
      }
      .share-tab-pill span {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .share-tab-pill button {
        border: 0;
        background: transparent;
        color: #9aa3b2;
        cursor: pointer;
        font-size: 12px;
        line-height: 1;
        padding: 0 2px;
      }
      .share-tab-pill.shielded {
        border-color: rgba(165, 196, 255, 0.34);
        background: rgba(96, 130, 210, 0.14);
        color: #cfe0ff;
      }
      .icon-btn.shield.active {
        color: #a5c4ff;
        background: rgba(165, 196, 255, 0.16);
        border-color: rgba(165, 196, 255, 0.38);
      }
      .share-tab-pill button:hover { color: #ffffff; }
      .share-tab-off {
        align-self: flex-start;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: transparent;
        color: #9aa3b2;
        border-radius: 999px;
        font-size: 9.8px;
        padding: 2px 9px;
        cursor: pointer;
      }
      .share-tab-off:hover { color: #f4f6fb; border-color: rgba(190, 212, 255, 0.36); }
      .md-code-wrap {
        border-radius: 8px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: #050505;
      }
      .md-code-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 3px 7px;
        background: #121212;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        font-size: 9.5px;
        color: #a3a3a3;
        text-transform: uppercase;
      }
      .md-copy-btn {
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: #1a1a1a;
        color: #f5f5f5;
        border-radius: 999px;
        font-size: 9px;
        font-weight: 600;
        padding: 1px 6px;
        cursor: pointer;
      }
      .md-copy-btn:hover { background: #ffffff; color: #000000; border-color: #ffffff; }
      .md-pre {
        margin: 0;
        padding: 6px 8px;
        overflow-x: auto;
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-size: 10.5px;
        line-height: 1.38;
        color: #f5f5f5;
      }
      .msg-fix-link {
        margin-left: 6px;
        border: 0;
        background: transparent;
        color: #d4d4d4;
        font-size: 9.5px;
        text-decoration: underline;
        cursor: pointer;
        padding: 0;
      }
      .msg-fix-link:hover { color: #ffffff; }

      .chat-foot {
        padding: 8px 11px 11px;
        border-top: 1px solid rgba(255, 255, 255, 0.09);
        flex: 0 0 auto;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .chat-sugg-toggle {
        align-self: flex-start;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        background: rgba(255, 255, 255, 0.05);
        color: #d4d4d4;
        font-size: 10px;
        font-weight: 600;
        padding: 2px 9px;
        border-radius: 999px;
        cursor: pointer;
      }
      .chat-sugg-toggle:hover { color: #ffffff; border-color: rgba(255,255,255,0.45); }
      .chat-form {
        display: flex;
        align-items: center;
        gap: 6px;
        background: rgba(255, 255, 255, 0.065);
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 16px;
        padding: 5px 6px;
        transition: border-color 150ms ease, background 150ms ease;
      }
      .chat-form:focus-within {
        border-color: rgba(255, 255, 255, 0.55);
        background: rgba(255, 255, 255, 0.09);
      }
      .chat-input {
        flex: 1;
        min-width: 0;
        height: 28px;
        border: 0;
        outline: 0;
        background: transparent;
        color: #ffffff;
        font-family: inherit;
        font-size: 12px;
        line-height: 28px;
        user-select: text;
        -webkit-user-select: text;
        pointer-events: auto;
        cursor: text;
        caret-color: #ffffff;
      }
      .chat-input::placeholder { color: #7a7a7a; }
      .send-btn {
        width: 26px;
        height: 26px;
        flex: 0 0 26px;
        border-radius: 50%;
        border: 0;
        background: #ffffff;
        color: #000000;
        display: grid;
        place-items: center;
        cursor: pointer;
        padding: 0;
      }
      .send-btn:hover { opacity: 0.88; }

      /* Compact suggestion feed popover (peeks 2s then tucks back inside the orb / notch) */
      .suggest-pop {
        pointer-events: auto;
        width: 280px;
        max-width: 88vw;
        border-radius: 16px;
        background: rgba(8, 8, 8, 0.96);
        color: #f5f5f5;
        border: 1px solid rgba(255, 255, 255, 0.24);
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.64);
        padding: 9px 11px 8px;
        backdrop-filter: blur(20px);
        animation: v-pop-in 190ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      @keyframes v-pop-in {
        from { opacity: 0; transform: scale(0.95); }
        to { opacity: 1; transform: scale(1); }
      }
      .s-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 3px; }
      .s-badge { font-size: 9.5px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #a3a3a3; }
      .s-x { border: 0; background: transparent; color: #a3a3a3; cursor: pointer; font-size: 13px; line-height: 1; padding: 0 2px; }
      .s-x:hover { color: #ffffff; }
      .s-q { font-size: 11px; color: #e5e5e5; margin: 0 0 7px; line-height: 1.35; }
      .s-row { display: flex; flex-wrap: wrap; gap: 5px; }
      .s-btn {
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.26);
        background: transparent;
        color: #f5f5f5;
        font-size: 10px;
        font-weight: 600;
        padding: 4px 9px;
        cursor: pointer;
      }
      .s-btn.primary { background: #ffffff; color: #000000; border-color: #ffffff; }
      .s-btn:hover { opacity: 0.88; }
      .peek-track {
        height: 2px;
        width: 100%;
        margin-top: 8px;
        border-radius: 99px;
        background: rgba(255, 255, 255, 0.12);
        overflow: hidden;
      }
      .peek-fill {
        height: 100%;
        background: rgba(255, 255, 255, 0.72);
        animation: v-shrink ${SUGGEST_PEEK_MS}ms linear forwards;
      }
      @keyframes v-shrink { from { width: 100%; } to { width: 0%; } }

      .confirm-card {
        pointer-events: auto;
        width: min(340px, 92vw);
        background: rgba(0, 0, 0, 0.96);
        border: 1.5px solid #ffffff;
        border-radius: 16px;
        padding: 12px 14px;
        box-shadow: 0 20px 52px rgba(0, 0, 0, 0.78), 0 0 24px rgba(255, 255, 255, 0.16);
        color: #ffffff;
      }
      .confirm-head { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
      .confirm-body { font-size: 11.5px; line-height: 1.4; color: #e5e5e5; margin-bottom: 10px; }
      .confirm-target {
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-size: 10.5px;
        color: #ffffff;
        background: #141414;
        border: 1px solid rgba(255, 255, 255, 0.2);
        padding: 4px 8px;
        border-radius: 6px;
        margin-top: 6px;
        word-break: break-word;
      }
      .confirm-actions { display: flex; gap: 6px; justify-content: flex-end; }
      .c-btn {
        border: 1px solid rgba(255, 255, 255, 0.35);
        background: #0d0d0d;
        color: #ffffff;
        font-size: 11px;
        font-weight: 600;
        padding: 5px 10px;
        border-radius: 9px;
        cursor: pointer;
      }
      .c-btn.allow { background: #ffffff; border-color: #ffffff; color: #000000; }

      .toast {
        pointer-events: none;
        padding: 5px 12px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 600;
        background: #000000;
        border: 1px solid rgba(255, 255, 255, 0.55);
        color: #ffffff;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65);
      }
      .hidden { display: none !important; }
    `;
    shadow.appendChild(style);

    const anchor = document.createElement('div');
    anchor.className = 'anchor hidden';
    anchor.id = 'anchor';
    anchor.innerHTML = `
      <div class="toast hidden" id="toast"></div>
      <div class="confirm-card hidden" id="confirmCard"></div>
      <div class="notch-pop hidden" id="actionPop"></div>
      <div class="notch-pop hidden" id="wfPop"></div>
      <div class="suggest-pop hidden" id="suggestPop"></div>
      <div class="dock-row" id="dockRow">
        <button class="suggest-arrow hidden" id="suggestArrow" type="button" title="Toggle suggestions"></button>
        <div class="surface dot" id="surface" data-status="idle" data-active="false"></div>
      </div>
    `;

    shadow.appendChild(anchor);
    document.documentElement.appendChild(host);
    this.host = host;
    this.shadow = shadow;
    this.bindGlobalEvents();
  }

  private bindGlobalEvents(): void {
    this.globalEventsAbort?.abort();
    const ac = new AbortController();
    this.globalEventsAbort = ac;
    const sig = ac.signal;

    const s = this.shadow!;
    const anchor = s.getElementById('anchor') as HTMLDivElement;
    const surface = s.getElementById('surface') as HTMLDivElement;
    const suggestPop = s.getElementById('suggestPop') as HTMLDivElement;
    const suggestArrow = s.getElementById('suggestArrow') as HTMLButtonElement;

    // Prevent host pages (Google '/', YouTube 'space'/'k', Gmail 'c', etc.) from hijacking typing or focus inside VECTRA
    for (const evtName of ['keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'paste', 'compositionstart', 'compositionend']) {
      anchor.addEventListener(evtName, (ev) => {
        ev.stopPropagation();
      });
    }
    anchor.addEventListener('mousedown', (ev) => {
      ev.stopPropagation();
    });

    surface.addEventListener('mouseenter', () => {
      this.hoveringIsland = true;
      this.clearCollapseTimer();
      this.cancelMediaIdleAndWake();
      if (!this.chatOpen && !this.isBusy() && !this.dragging) {
        this.render();
      }
    });
    surface.addEventListener('mouseleave', () => {
      this.hoveringIsland = false;
      this.scheduleCollapse();
      this.scheduleMediaIdlePark();
    });
    anchor.addEventListener('mousedown', () => {
      this.cancelMediaIdleAndWake();
    }, true);
    anchor.addEventListener('focusin', () => {
      this.cancelMediaIdleAndWake();
    });
    anchor.addEventListener('focusout', () => {
      setTimeout(() => this.scheduleMediaIdlePark(), 80);
    });

    // Trigger AssistiveTouch corner parking ONLY when real video/movie media is actively playing
    const onMediaEvent = () => {
      if (this.isDistractionMediaPlaying()) {
        this.scheduleMediaIdlePark();
      } else {
        this.clearMediaIdleTimer();
        if (this.parkedInCorner) {
          this.parkedInCorner = false;
          this.shadow?.getElementById('anchor')?.classList.remove('media-parked');
        }
      }
    };
    document.addEventListener('play', onMediaEvent, { capture: true, signal: sig });
    document.addEventListener('playing', onMediaEvent, { capture: true, signal: sig });
    document.addEventListener('pause', onMediaEvent, { capture: true, signal: sig });
    document.addEventListener('ended', onMediaEvent, { capture: true, signal: sig });
    document.addEventListener('fullscreenchange', onMediaEvent, { signal: sig });

    suggestArrow.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.clearSuggestPeek();
      this.suggestPeeking = false;
      this.suggestOpen = !this.suggestOpen;
      this.renderSuggestUI();
    });

    suggestPop.addEventListener('mouseenter', () => {
      this.hoveringSuggest = true;
      this.clearSuggestPeek();
    });
    suggestPop.addEventListener('mouseleave', () => {
      this.hoveringSuggest = false;
      if (this.suggestPeeking) {
        this.scheduleSuggestPeekTuck();
      }
    });

    const finishDrag = () => {
      if (!this.dragStart) return;
      const wasDragging = this.dragging;
      const wasChatDrag = Boolean(this.dragStart.isChat);
      this.dragStart = null;
      this.dragging = false;
      if (wasDragging) {
        anchor.classList.remove('dragging');
        if (wasChatDrag) {
          this.applyAnchorPosition(anchor, true);
          return;
        }
        const sr = surface.getBoundingClientRect();
        const { vw, vh, scrollbarInset } = getViewportMetrics();
        this.dockAnchor = computeDockAnchor({
          rectLeft: sr.left,
          rectTop: sr.top,
          rectWidth: sr.width,
          rectHeight: sr.height,
          viewportW: vw,
          viewportH: vh,
          scrollbarInset,
        });
        this.lastShellKey = '';
        this.callbacks.onDockChange?.(this.dockAnchor);
        this.render();
      }
    };

    window.addEventListener(
      'mousemove',
      (ev) => {
        if (!this.dragStart) return;
        if (ev.buttons > 0) {
          this.dragStart.sawButtons = true;
        } else if (this.dragStart.sawButtons) {
          finishDrag();
          return;
        }
        const dx = ev.clientX - this.dragStart.clientX;
        const dy = ev.clientY - this.dragStart.clientY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
          this.didDrag = true;
          this.dragging = true;
          anchor.classList.add('dragging');
        }
        if (!this.dragging) return;
        const { vw, vh } = getViewportMetrics();
        let left: number;
        let top: number;
        if (this.dragStart.isChat) {
          const clamped = this.clampChatPos(
            anchor,
            this.dragStart.anchorLeft + dx,
            this.dragStart.anchorTop + dy
          );
          left = clamped.left;
          top = clamped.top;
          anchor.classList.add('chat-moved');
          this.chatPos = clamped;
        } else {
          const maxLeft = Math.max(8, vw - 56);
          const maxTop = Math.max(0, vh - 56);
          left = Math.max(8, Math.min(maxLeft, this.dragStart.anchorLeft + dx));
          top = Math.max(0, Math.min(maxTop, this.dragStart.anchorTop + dy));
        }
        anchor.style.left = `${left}px`;
        anchor.style.top = `${top}px`;
        anchor.style.right = 'auto';
        anchor.style.bottom = 'auto';
      },
      { signal: sig }
    );

    window.addEventListener('mouseup', finishDrag, { signal: sig });
    window.addEventListener('pointercancel', () => this.resetInteractionLocks(), { signal: sig });

    window.addEventListener(
      'resize',
      () => {
        if (!this.visible) return;
        if (this.chatOpen) {
          if (this.chatPos) {
            this.applyAnchorPosition(anchor, true);
          }
          return;
        }
        const sr = surface.getBoundingClientRect();
        if (sr.width === 0) return;
        const { vw, vh, scrollbarInset } = getViewportMetrics();
        this.dockAnchor = computeDockAnchor({
          rectLeft: sr.left,
          rectTop: sr.top,
          rectWidth: sr.width,
          rectHeight: sr.height,
          viewportW: vw,
          viewportH: vh,
          scrollbarInset,
        });
        this.applyAnchorPosition(anchor, false);
      },
      { signal: sig }
    );

    // Clear stale hover/drag locks whenever the user switches tabs, minimizes Chrome, or returns via BFCache
    const resetOnHideOrBlur = () => {
      this.resetInteractionLocks();
    };
    window.addEventListener('blur', resetOnHideOrBlur, { signal: sig });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) {
          this.resetInteractionLocks();
        } else if (this.visible) {
          this.resetInteractionLocks();
          this.lastShellKey = '';
          this.lastMetaSig = '';
          this.render();
        }
      },
      { signal: sig }
    );
    window.addEventListener(
      'pageshow',
      () => {
        this.resetInteractionLocks();
        this.lastShellKey = '';
        this.lastMetaSig = '';
        if (this.visible) {
          this.render();
        }
      },
      { signal: sig }
    );
  }

  private resetInteractionLocks(): void {
    this.hoveringIsland = false;
    this.hoveringSuggest = false;
    this.dragging = false;
    this.dragStart = null;
    this.didDrag = false;
    this.clearCollapseTimer();
    this.clearSuggestPeek();
    this.clearMediaIdleTimer();
    this.shadow?.getElementById('anchor')?.classList.remove('dragging');
  }

  private clearMediaIdleTimer(): void {
    if (this.mediaIdleTimer) {
      clearTimeout(this.mediaIdleTimer);
      this.mediaIdleTimer = null;
    }
  }

  private cancelMediaIdleAndWake(): void {
    this.clearMediaIdleTimer();
    if (this.parkAnim) {
      this.parkAnim.cancel();
      this.parkAnim = null;
    }
    this.shadow?.getElementById('anchor')?.classList.remove('media-parked');
  }

  /**
   * Returns true only when actively playing video/movie media could be distracted by the overlay
   * (e.g., YouTube, Netflix, Prime Video, Disney+, Twitch, fullscreen video).
   * Paused videos and tiny muted landing-page hero loops return false so VECTRA stays put.
   */
  private isDistractionMediaPlaying(): boolean {
    if (document.getElementById('vectra-video-fs-style')) return true;
    const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('video'));
    return videos.some((v) => {
      if (v.paused || v.ended || v.readyState < 2) return false;
      const r = v.getBoundingClientRect();
      if (r.width < 180 || r.height < 100) return false;
      const isLargeCinema = r.width >= window.innerWidth * 0.42 && r.height >= window.innerHeight * 0.32;
      return !v.muted || isLargeCinema || Boolean(document.fullscreenElement);
    });
  }

  private canAutoParkInCorner(): boolean {
    if (!this.visible || !this.isDistractionMediaPlaying()) return false;
    if (
      this.dragging ||
      this.hoveringIsland ||
      this.hoveringSuggest ||
      this.inputFocused ||
      this.actionOpen ||
      this.workflowsOpen ||
      this.attachMenuOpen ||
      this.videoRecording ||
      this.suggestOpen ||
      this.isBusy() ||
      this.lastState?.isVoiceActive ||
      this.lastState?.liveReconnecting
    ) {
      return false;
    }
    const input = this.shadow?.getElementById('chatInput') as HTMLInputElement | null;
    if (input && input.value.trim().length > 0) return false;
    return true;
  }

  private scheduleMediaIdlePark(): void {
    this.clearMediaIdleTimer();
    if (!this.canAutoParkInCorner()) return;
    if (this.parkedInCorner && !this.chatOpen && !this.tapExpanded && this.dockAnchor.zone === 'right-bottom') {
      return;
    }
    this.mediaIdleTimer = setTimeout(() => {
      this.mediaIdleTimer = null;
      if (!this.canAutoParkInCorner()) return;
      this.parkInBottomRightCorner();
    }, IDLE_MEDIA_PARK_MS);
  }

  private parkInBottomRightCorner(): void {
    const anchor = this.shadow?.getElementById('anchor') as HTMLDivElement | null;
    if (!anchor) return;
    const before = anchor.getBoundingClientRect();
    const wasBig = this.chatOpen || before.width > 120;

    this.chatOpen = false;
    this.workflowsOpen = false;
    this.attachMenuOpen = false;
    this.tapExpanded = false;
    this.hoveringIsland = false;
    this.inputFocused = false;
    this.chatPos = null;
    this.parkedInCorner = true;
    this.dockAnchor = {
      zone: 'right-bottom',
      orientation: 'vertical-up',
      align: 'right',
      right: 18,
      bottom: 22,
    };
    this.lastShellKey = '';
    this.lastMetaSig = '';
    this.render();
    anchor.classList.add('media-parked');

    const after = anchor.getBoundingClientRect();
    if (before.width > 0 && after.width > 0 && typeof anchor.animate === 'function') {
      const dx = before.left + before.width / 2 - (after.left + after.width / 2);
      const dy = before.top + before.height / 2 - (after.top + after.height / 2);
      if (this.parkAnim) this.parkAnim.cancel();
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4 || wasBig) {
        this.parkAnim = anchor.animate(
          [
            {
              transform: `translate3d(${dx}px, ${dy}px, 0) scale(${wasBig ? 1.4 : 1.08})`,
              opacity: 0.96,
            },
            {
              transform: 'translate3d(0, 0, 0) scale(1)',
              opacity: 1,
            },
          ],
          {
            duration: 540,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'none',
          }
        );
        this.parkAnim.onfinish = () => {
          this.parkAnim = null;
        };
      }
    }
  }

  private clampChatPos(anchor: HTMLDivElement, left: number, top: number): { left: number; top: number } {
    const { vw, vh } = getViewportMetrics();
    const w = anchor.offsetWidth || 380;
    const h = anchor.offsetHeight || 484;
    const maxLeft = Math.max(8, vw - w - 8);
    const maxTop = Math.max(8, vh - h - 8);
    return {
      left: Math.max(8, Math.min(maxLeft, Math.round(left))),
      top: Math.max(8, Math.min(maxTop, Math.round(top))),
    };
  }

  private applyAnchorPosition(anchor: HTMLDivElement, isChat: boolean): void {
    const hasActionPop = this.visible && isChat && this.actionOpen;
    anchor.classList.toggle('chat-docked', isChat);
    anchor.classList.toggle('has-action-pop', hasActionPop);
    anchor.classList.toggle('align-left', !isChat && this.dockAnchor.align === 'left');
    anchor.classList.toggle('align-center', !isChat && this.dockAnchor.align === 'center');
    anchor.classList.toggle('orient-vertical-up', !isChat && this.dockAnchor.orientation === 'vertical-up');
    anchor.classList.toggle('orient-vertical-down', !isChat && this.dockAnchor.orientation === 'vertical-down');

    if (isChat) {
      anchor.classList.remove('flow-down');
      if (this.chatPos) {
        const clamped = this.clampChatPos(anchor, this.chatPos.left, this.chatPos.top);
        this.chatPos = clamped;
        anchor.classList.add('chat-moved');
        anchor.style.left = `${clamped.left}px`;
        anchor.style.top = `${clamped.top}px`;
        anchor.style.right = 'auto';
        anchor.style.bottom = 'auto';
      } else {
        anchor.classList.remove('chat-moved');
        anchor.style.left = '';
        anchor.style.right = '';
        anchor.style.top = '';
        anchor.style.bottom = '';
      }
      return;
    }
    anchor.classList.remove('chat-moved');
    if (this.dragging) return;

    const { vh } = getViewportMetrics();
    const isHorizBottom =
      this.dockAnchor.orientation === 'horizontal' &&
      this.dockAnchor.top !== undefined &&
      this.dockAnchor.top > vh * 0.52;
    const flowDown =
      this.dockAnchor.orientation === 'notch' ||
      this.dockAnchor.orientation === 'vertical-down' ||
      (this.dockAnchor.orientation === 'horizontal' && !isHorizBottom);
    anchor.classList.toggle('flow-down', flowDown);

    // Clear all edges first so switching between chat-docked / notch / bottom / horizontal never leaves stale offsets
    anchor.style.left = '';
    anchor.style.right = '';
    anchor.style.top = '';
    anchor.style.bottom = '';

    if (this.dockAnchor.align !== 'center') {
      if (this.dockAnchor.left !== undefined) anchor.style.left = `${this.dockAnchor.left}px`;
      if (this.dockAnchor.right !== undefined) anchor.style.right = `${this.dockAnchor.right}px`;
    }
    if (isHorizBottom && this.dockAnchor.top !== undefined) {
      const bottomOffset = Math.max(12, Math.min(vh - 60, Math.round(vh - this.dockAnchor.top - 46)));
      anchor.style.bottom = `${bottomOffset}px`;
    } else {
      if (this.dockAnchor.top !== undefined) anchor.style.top = `${this.dockAnchor.top}px`;
      if (this.dockAnchor.bottom !== undefined) anchor.style.bottom = `${this.dockAnchor.bottom}px`;
    }
  }

  /** True ONLY when an actual agent task is executing (NOT merely when continuous Live mic is listening). */
  private isTaskRunning(): boolean {
    const st = this.lastState;
    if (!st) return false;
    return (
      st.status === 'thinking' ||
      st.status === 'acting' ||
      st.status === 'guiding' ||
      st.status === 'awaiting_confirm'
    );
  }

  private isBusy(): boolean {
    const st = this.lastState;
    if (!st) return false;
    return (
      st.isVoiceActive ||
      Boolean(st.liveReconnecting) ||
      st.status === 'listening' ||
      this.isTaskRunning()
    );
  }

  handleActionControl(command: 'open' | 'close', translateLang?: string): void {
    if (command === 'open') {
      this.actionOpen = true;
      this.workflowsOpen = false;
      this.suggestOpen = false;
      this.suggestPeeking = false;
      this.clearSuggestPeek();
      this.dockCamActive = true;
      if (translateLang && translateLang !== 'off') {
        this.callbacks.onSetTranslateLang?.(translateLang);
      }
      if (!this.visible) {
        this.visible = true;
        this.ensure();
      }
      this.render();
    } else {
      this.actionOpen = false;
      this.dockCamActive = false;
      this.lastCameraFrameUrl = '';
      this.render();
    }
  }

  setCameraFrame(dataUrl: string): void {
    this.lastCameraFrameUrl = dataUrl;
    this.dockCamActive = true;
    const popImg = this.shadow?.getElementById('actionPopImg') as HTMLImageElement | null;
    const popFb = this.shadow?.getElementById('actionPopFb') as HTMLDivElement | null;
    const popBadge = this.shadow?.getElementById('actionPopBadge') as HTMLSpanElement | null;
    const popCamBtn = this.shadow?.getElementById('actionPopCamBtn') as HTMLButtonElement | null;
    if (popImg && this.actionOpen) {
      popImg.src = dataUrl;
      popImg.classList.remove('hidden');
      popFb?.classList.add('hidden');
      if (popBadge) popBadge.textContent = 'ACTION LIVE · CAMERA + VOICE';
      if (popCamBtn) {
        popCamBtn.classList.add('active');
        popCamBtn.textContent = 'Cam ON';
      }
    }
  }

  handleCameraCaptured(msg: {
    kind: 'image' | 'video';
    dataUrl?: string;
    frames?: string[];
    name: string;
    mimeType: string;
    error?: string;
  }): void {
    if (msg.kind === 'video') {
      this.clearVideoTick();
      this.videoRecording = false;
    }
    if (msg.error) {
      this.showToast(msg.error, 'warn');
      this.renderAttachUI();
      return;
    }
    if (msg.kind === 'image' && msg.dataUrl) {
      this.pendingAttachments.push({
        id: `photo-${Date.now()}`,
        kind: 'image',
        name: msg.name,
        mimeType: msg.mimeType,
        dataUrl: msg.dataUrl,
      });
      this.callbacks.onSyncAttachments?.(this.pendingAttachments);
    } else if (msg.kind === 'video' && msg.frames?.length) {
      this.pendingAttachments.push({
        id: `video-${Date.now()}`,
        kind: 'video',
        name: msg.name,
        mimeType: msg.mimeType,
        frames: msg.frames,
      });
      this.callbacks.onSyncAttachments?.(this.pendingAttachments);
    }
    if (!this.chatOpen) {
      this.chatOpen = true;
      this.render();
    } else {
      this.renderAttachUI();
    }
    setTimeout(() => {
      (this.shadow?.getElementById('chatInput') as HTMLInputElement | null)?.focus();
    }, 30);
  }

  private clearVideoTick(): void {
    if (this.videoTickTimer) {
      clearInterval(this.videoTickTimer);
      this.videoTickTimer = null;
    }
  }

  private toggleActionPopupOrCard(forceOpen?: boolean, translateLang?: string): void {
    const nextOpen = forceOpen !== undefined ? forceOpen : !this.actionOpen;
    if (nextOpen) {
      this.actionOpen = true;
      this.workflowsOpen = false;
      this.suggestOpen = false;
      this.suggestPeeking = false;
      this.clearSuggestPeek();
      this.dockCamActive = true;
      this.callbacks.onSetActionLiveOpen?.(true, translateLang, true);
      this.render();
    } else {
      this.actionOpen = false;
      this.dockCamActive = false;
      this.lastCameraFrameUrl = '';
      this.callbacks.onSetActionLiveOpen?.(false);
      this.render();
    }
  }

  private toggleWorkflowsPopupOrCard(forceOpen?: boolean): void {
    const nextOpen = forceOpen !== undefined ? forceOpen : !this.workflowsOpen;
    this.workflowsOpen = nextOpen;
    if (nextOpen) {
      this.actionOpen = false;
      this.suggestOpen = false;
      this.suggestPeeking = false;
      this.clearSuggestPeek();
      this.lastWorkflowsSig = '';
    }
    this.render();
  }

  private renderAttachUI(): void {
    const surface = this.shadow?.getElementById('surface') as HTMLDivElement | null;
    if (!surface) return;
    const menu = surface.querySelector('#dockAttachMenu') as HTMLDivElement | null;
    if (menu) menu.classList.toggle('hidden', !this.attachMenuOpen);

    const recBar = surface.querySelector('#dockVideoRecBar') as HTMLDivElement | null;
    const recTxt = surface.querySelector('#dockVideoRecTxt') as HTMLSpanElement | null;
    if (recBar) recBar.classList.toggle('hidden', !this.videoRecording);
    if (recTxt) recTxt.textContent = `Recording clip (${this.videoElapsedSec}s / 12s)`;

    const strip = surface.querySelector('#dockAttachStrip') as HTMLDivElement | null;
    if (!strip) return;
    strip.classList.toggle('hidden', this.pendingAttachments.length === 0);
    strip.innerHTML = '';
    for (const att of this.pendingAttachments) {
      const chip = document.createElement('div');
      chip.className = 'dock-attach-chip';
      const src = att.kind === 'image' ? att.dataUrl : att.kind === 'video' ? att.frames?.[0] : undefined;
      if (src) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = att.name;
        chip.appendChild(img);
      }
      const nm = document.createElement('span');
      nm.className = 'dock-attach-chip-name';
      nm.textContent = `${att.kind === 'video' ? 'Video: ' : att.kind === 'pdf' ? 'PDF: ' : ''}${att.name}`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.onclick = () => {
        this.pendingAttachments = this.pendingAttachments.filter((a) => a.id !== att.id);
        this.renderAttachUI();
        this.callbacks.onSyncAttachments?.(this.pendingAttachments);
      };
      chip.append(nm, rm);
      strip.appendChild(chip);
    }
  }

  private exportTraceJson(st: SessionState): void {
    const m = st.metrics ?? createEmptyMetrics();
    const rate = getVerificationRatePct(m);
    const payload = {
      exportedAt: new Date().toISOString(),
      provider: st.activeProvider,
      model: st.activeModel,
      activeUrl: st.activeUrl,
      metrics: m,
      verificationRatePct: rate,
      auditChainCount: st.auditChainCount ?? 0,
      auditChainValid: st.auditChainValid ?? null,
      planSteps: st.planSteps,
      transcript: st.transcript,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vectra-trace-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private syncNotchActionPop(st: SessionState): void {
    const pop = this.shadow?.getElementById('actionPop') as HTMLDivElement | null;
    if (!pop) return;
    // Unified floating Action Live card: sits ABOVE Mini Chat when chatOpen, and cleanly outside Notch/Orb when minimized
    const showPop = this.visible && this.actionOpen;
    if (!showPop) {
      pop.classList.add('hidden');
      if (!this.actionOpen) {
        pop.innerHTML = '';
        pop.dataset.built = '';
      }
      return;
    }
    pop.classList.remove('hidden');
    if (pop.dataset.built !== '1') {
      pop.dataset.built = '1';
      pop.innerHTML = `
        <div class="dock-card-head">
          <span class="dock-card-label"><span class="cam-live-dot" id="actionPopLiveDot"></span><span id="actionPopBadge">ACTION LIVE · CAMERA + VOICE</span></span>
          <button class="dock-end-btn" id="actionPopEndBtn" type="button">End</button>
        </div>
        <div class="dock-video-wrap">
          <img id="actionPopImg" class="hidden mirrored" alt="Live camera preview" />
          <div class="dock-video-fb" id="actionPopFb">
            <span>Starting MacBook camera...</span>
          </div>
        </div>
        <div class="dock-controls">
          <button class="dock-mini-btn active" id="actionPopCamBtn" type="button">Cam ON</button>
          <button class="dock-mini-btn" id="actionPopSnapBtn" type="button">Snap Lens</button>
          <button class="dock-mini-btn" id="actionPopControlBtn" type="button" title="Gesture Control mode — trigger actions or workflows with hand signs (thumbs up, victory 2 fingers, etc.)">Control</button>
          <select class="dock-lang-select" id="actionPopLangSel" title="Live translation language">
            <option value="off">Translate: Off</option>
            <option value="English">To English</option>
            <option value="Hindi">To Hindi</option>
            <option value="Spanish">To Spanish</option>
            <option value="French">To French</option>
            <option value="German">To German</option>
            <option value="Japanese">To Japanese</option>
            <option value="Chinese">To Chinese</option>
            <option value="Korean">To Korean</option>
            <option value="Arabic">To Arabic</option>
          </select>
        </div>
        <div class="dock-control-box hidden" id="actionPopControlBox"></div>
        <div class="dock-caption-box hidden" id="actionPopCapBox">
          <div class="dock-cap-head">
            <span id="actionPopCapLabel">LIVE CAPTION</span>
            <span id="actionPopCapStatus">Listening</span>
          </div>
          <div class="dock-cap-src hidden" id="actionPopCapSrc" dir="auto"></div>
          <div class="dock-cap-txt" id="actionPopCapTxt" dir="auto">Speak now — live translation will appear here.</div>
        </div>
      `;
      pop.querySelector('#actionPopEndBtn')?.addEventListener('click', () => {
        this.toggleActionPopupOrCard(false);
      });
      pop.querySelector('#actionPopCamBtn')?.addEventListener('click', () => {
        const next = !this.dockCamActive;
        this.dockCamActive = next;
        if (!next) {
          this.lastCameraFrameUrl = '';
          const img = pop.querySelector('#actionPopImg') as HTMLImageElement | null;
          const fb = pop.querySelector('#actionPopFb') as HTMLDivElement | null;
          img?.classList.add('hidden');
          if (fb) {
            fb.classList.remove('hidden');
            fb.textContent = 'Screen + voice active — click Camera for Lens';
          }
        }
        this.callbacks.onSetGlobalCamera?.(next);
        this.syncNotchActionPop(this.lastState ?? st);
      });
      pop.querySelector('#actionPopSnapBtn')?.addEventListener('click', () => {
        this.callbacks.onSnapGlobalCamera?.(
          'Identify what is in this photo (brand, model, details, and key info) like Google Lens.',
          false
        );
        if (!this.chatOpen) {
          this.chatOpen = true;
          this.render();
        }
      });
      pop.querySelector('#actionPopControlBtn')?.addEventListener('click', () => {
        const nextEnabled = !Boolean((this.lastState ?? st).controlModeEnabled);
        this.callbacks.onSetControlMode?.(nextEnabled);
      });
      pop.querySelector('#actionPopLangSel')?.addEventListener('change', (ev) => {
        const nextLang = (ev.target as HTMLSelectElement).value;
        this.callbacks.onSetTranslateLang?.(nextLang);
      });
    }

    const img = pop.querySelector('#actionPopImg') as HTMLImageElement | null;
    const fb = pop.querySelector('#actionPopFb') as HTMLDivElement | null;
    const camBtn = pop.querySelector('#actionPopCamBtn') as HTMLButtonElement | null;
    const badge = pop.querySelector('#actionPopBadge') as HTMLSpanElement | null;
    const liveDot = pop.querySelector('#actionPopLiveDot') as HTMLSpanElement | null;
    if (this.dockCamActive && this.lastCameraFrameUrl && img) {
      img.src = this.lastCameraFrameUrl;
      img.classList.remove('hidden');
      fb?.classList.add('hidden');
    } else if (!this.dockCamActive && img) {
      img.classList.add('hidden');
      if (fb) {
        fb.classList.remove('hidden');
        fb.textContent = 'Screen + voice active — click Camera for Lens';
      }
    }
    if (camBtn) {
      camBtn.classList.toggle('active', this.dockCamActive);
      camBtn.textContent = this.dockCamActive ? 'Cam ON' : 'Camera';
    }
    if (liveDot) {
      liveDot.style.opacity = this.dockCamActive ? '1' : '0.45';
    }
    if (badge) {
      badge.textContent = this.dockCamActive
        ? 'ACTION LIVE · CAMERA + VOICE'
        : 'ACTION LIVE · SCREEN + VOICE';
    }
    const langSel = pop.querySelector('#actionPopLangSel') as HTMLSelectElement | null;
    const activeLang = st.translateLang && st.translateLang !== 'off' ? st.translateLang : 'off';
    if (langSel && langSel.value !== activeLang) langSel.value = activeLang;

    const ctrlBtn = pop.querySelector('#actionPopControlBtn') as HTMLButtonElement | null;
    if (ctrlBtn) {
      ctrlBtn.classList.toggle('active', Boolean(st.controlModeEnabled));
      ctrlBtn.textContent = st.controlModeEnabled ? 'Control ON' : 'Control';
    }
    const ctrlBox = pop.querySelector('#actionPopControlBox') as HTMLDivElement | null;
    if (ctrlBox) {
      ctrlBox.classList.toggle('hidden', !st.controlModeEnabled);
      if (st.controlModeEnabled) {
        const sig = JSON.stringify({
          b: st.gestureBindings ?? [],
          m: (st.macros ?? []).map((m) => [m.id, m.name]),
          g: st.lastGestureLabel ?? '',
        });
        if (sig !== this.lastControlSig) {
          this.lastControlSig = sig;
          this.renderControlBox(ctrlBox, st);
        }
      } else {
        this.lastControlSig = '';
      }
    }

    this.updateCaptionBox(
      pop.querySelector('#actionPopCapBox') as HTMLDivElement | null,
      pop.querySelector('#actionPopCapLabel') as HTMLSpanElement | null,
      pop.querySelector('#actionPopCapStatus') as HTMLSpanElement | null,
      pop.querySelector('#actionPopCapSrc') as HTMLDivElement | null,
      pop.querySelector('#actionPopCapTxt') as HTMLDivElement | null,
      st
    );
  }

  private renderControlBox(box: HTMLDivElement, st: SessionState): void {
    box.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'dock-cap-head';
    const title = document.createElement('span');
    title.textContent = 'GESTURE CONTROL';
    const status = document.createElement('span');
    status.textContent = st.lastGestureLabel || 'Show hand sign...';
    head.append(title, status);
    box.appendChild(head);

    const bindings = st.gestureBindings ?? [];
    for (const b of bindings) {
      const row = document.createElement('div');
      row.className = 'dock-control-row';
      const txt = document.createElement('span');
      txt.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;';
      txt.textContent = `${GESTURE_LABELS[b.gesture]} -> ${b.label}`;
      if (b.taskPrompt) txt.title = b.taskPrompt;
      row.appendChild(txt);
      if (b.targetKind === 'workflow' || b.targetKind === 'task') {
        const badge = document.createElement('span');
        badge.className = 'dock-ctrl-badge';
        badge.textContent = b.targetKind === 'workflow' ? 'Flow' : 'Task';
        row.appendChild(badge);
      }
      const runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'dock-link-btn';
      runBtn.textContent = 'Test';
      runBtn.title = `Test ${GESTURE_LABELS[b.gesture]}`;
      runBtn.onclick = () => this.callbacks.onTestGesture?.(b.gesture);
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'dock-link-btn';
      delBtn.textContent = '×';
      delBtn.title = 'Remove binding';
      delBtn.onclick = () => this.callbacks.onRemoveGestureBinding?.(b.id);
      row.append(runBtn, delBtn);
      box.appendChild(row);
    }

    const addRow = document.createElement('div');
    addRow.className = 'dock-control-add';

    const gSel = document.createElement('select');
    gSel.className = 'dock-control-sel';
    for (const [k, label] of Object.entries(GESTURE_LABELS) as Array<[GestureKind, string]>) {
      const opt = document.createElement('option');
      opt.value = k;
      opt.textContent = label;
      gSel.appendChild(opt);
    }

    const tSel = document.createElement('select');
    tSel.className = 'dock-control-sel';
    const actGroup = document.createElement('optgroup');
    actGroup.label = 'Quick Actions';
    for (const [k, label] of Object.entries(BUILTIN_ACTION_LABELS) as Array<[GestureBuiltinAction, string]>) {
      const opt = document.createElement('option');
      opt.value = `action:${k}:${label}`;
      opt.textContent = label;
      actGroup.appendChild(opt);
    }
    tSel.appendChild(actGroup);

    const macros = st.macros ?? [];
    if (macros.length > 0) {
      const wfGroup = document.createElement('optgroup');
      wfGroup.label = 'Saved Workflows';
      for (const macro of macros) {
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
    taskInput.className = 'dock-control-task-input hidden';
    taskInput.placeholder = 'e.g. Email manager: I have completed the work';
    tSel.addEventListener('change', () => {
      taskInput.classList.toggle('hidden', tSel.value !== 'task:custom');
      if (tSel.value === 'task:custom') taskInput.focus();
    });

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'dock-wf-play';
    addBtn.textContent = 'Add';
    addBtn.onclick = () => {
      const g = gSel.value as GestureKind;
      if (tSel.value === 'task:custom') {
        const promptText = taskInput.value.trim();
        if (!promptText) {
          taskInput.focus();
          return;
        }
        const label = promptText.length > 38 ? `${promptText.slice(0, 35).trim()}...` : promptText;
        this.callbacks.onAddGestureBinding?.(g, 'task', 'task', label, promptText);
        taskInput.value = '';
        return;
      }
      const parts = tSel.value.split(':');
      const kind = parts[0] === 'workflow' ? 'workflow' : 'action';
      const targetId = parts[1] ?? 'go_back';
      const label = parts.slice(2).join(':') || targetId;
      this.callbacks.onAddGestureBinding?.(g, kind, targetId, label);
    };

    addRow.append(gSel, tSel, addBtn);
    box.append(addRow, taskInput);
  }

  private syncNotchWorkflowsPop(st: SessionState): void {
    const pop = this.shadow?.getElementById('wfPop') as HTMLDivElement | null;
    if (!pop) return;
    const showPop = this.visible && !this.chatOpen && this.workflowsOpen;
    if (!showPop) {
      pop.classList.add('hidden');
      return;
    }
    pop.classList.remove('hidden');
    const wfSig = JSON.stringify({
      m: st.macros ?? [],
      sk: (st.skills ?? []).map((s) => [s.id, s.name, s.enabled]),
      u: st.undoAvailable ?? 0,
      r: st.lastRunRecordableSteps ?? 0,
      a: st.auditChainCount ?? 0,
      v: st.auditChainValid ?? null,
      t: st.metrics?.totalActions ?? 0,
      s: st.metrics?.macroTokensSaved ?? 0,
      ren: this.renamingMacroId,
      mem: st.personalMemory ?? null,
      memOpen: this.personalMemoryOpen,
      pop: true,
    });
    if (wfSig !== this.lastWorkflowsSig) {
      this.lastWorkflowsSig = wfSig;
      this.renderDockWorkflows(pop, st);
    }
  }

  private updateCaptionBox(
    capBox: HTMLDivElement | null,
    capLabel: HTMLSpanElement | null,
    capStatus: HTMLSpanElement | null,
    capSrc: HTMLDivElement | null,
    capTxt: HTMLDivElement | null,
    st: SessionState
  ): void {
    if (!capBox) return;
    const activeLang = st.translateLang && st.translateLang !== 'off' ? st.translateLang : 'off';
    const cap = st.liveCaption;
    if (activeLang === 'off' && !cap) {
      capBox.classList.add('hidden');
      return;
    }
    const lang = cap?.lang || activeLang;
    capBox.classList.remove('hidden');
    if (capLabel) capLabel.textContent = `LIVE CAPTION · ${lang.toUpperCase()}`;
    if (capStatus) {
      capStatus.textContent =
        cap?.status === 'translating'
          ? 'Translating...'
          : cap?.status === 'ready'
            ? 'Live'
            : cap?.status === 'error'
              ? 'Error'
              : 'Listening';
    }
    if (capSrc) {
      if (cap?.source?.trim()) {
        capSrc.textContent = `Heard: ${cap.source}`;
        capSrc.classList.remove('hidden');
      } else {
        capSrc.classList.add('hidden');
      }
    }
    if (capTxt) {
      capTxt.textContent = cap?.translated?.trim()
        ? cap.translated
        : st.quietMode
          ? `Silent captions ready — speak to translate into ${lang}.`
          : `Speak now — live ${lang} translation will appear here.`;
    }
  }

  private startDrag(ev: MouseEvent, isChat = false): void {
    if (ev.button !== 0 || !this.shadow || (!isChat && this.chatOpen)) return;
    ev.preventDefault();
    this.didDrag = false;
    const anchor = this.shadow.getElementById('anchor') as HTMLDivElement;
    const r = anchor.getBoundingClientRect();
    this.dragStart = {
      anchorLeft: r.left,
      anchorTop: r.top,
      clientX: ev.clientX,
      clientY: ev.clientY,
      isChat,
      sawButtons: ev.buttons > 0,
    };
  }

  private clearCollapseTimer(): void {
    if (this.collapseTimer) {
      clearTimeout(this.collapseTimer);
      this.collapseTimer = null;
    }
  }

  private scheduleCollapse(): void {
    this.clearCollapseTimer();
    if (this.hoveringIsland || this.chatOpen || this.isBusy() || this.inputFocused) return;
    this.collapseTimer = setTimeout(() => {
      if (!this.hoveringIsland && !this.chatOpen && !this.isBusy() && !this.inputFocused) {
        this.tapExpanded = false;
        this.render();
      }
    }, HOVER_COLLAPSE_MS);
  }

  private clearSuggestPeek(): void {
    if (this.suggestPeekTimer) {
      clearTimeout(this.suggestPeekTimer);
      this.suggestPeekTimer = null;
    }
  }

  private scheduleSuggestPeekTuck(): void {
    this.clearSuggestPeek();
    if (!this.suggestPeeking || this.hoveringSuggest) return;
    this.suggestPeekTimer = setTimeout(() => {
      if (!this.hoveringSuggest && this.suggestPeeking) {
        this.suggestPeeking = false;
        this.suggestOpen = false;
        this.renderSuggestUI();
      }
    }, SUGGEST_PEEK_MS);
  }

  private maybeAutoPeekSuggestion(): void {
    const host = location.hostname.toLowerCase();
    if (host !== this.lastHost) {
      this.lastHost = host;
      this.suggestOpen = false;
      this.suggestPeeking = false;
      this.clearSuggestPeek();
    }
    if (!this.visible || this.peekedHosts.has(host) || this.dismissedSuggestHosts.has(host)) return;
    if (!getProactiveSuggestion(location.href)) return;
    this.peekedHosts.add(host);
    this.suggestOpen = true;
    this.suggestPeeking = true;
    this.scheduleSuggestPeekTuck();
  }

  /** Temporarily hides the overlay during pixel-level captures (e.g. solve_maze) without losing chat/panel state. */
  setCaptureStealth(hidden: boolean): void {
    if (this.host) {
      this.host.style.visibility = hidden ? 'hidden' : '';
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.resetInteractionLocks();
    this.lastShellKey = '';
    this.lastMetaSig = '';
    if (visible) {
      this.ensure();
      if (this.lastState?.actionLiveOpen) {
        this.actionOpen = true;
      }
      const { scrollbarInset } = getViewportMetrics();
      if (this.dockAnchor.right !== undefined) {
        this.dockAnchor = {
          ...this.dockAnchor,
          right: Math.max(18, scrollbarInset + 10),
        };
      }
      this.maybeAutoPeekSuggestion();
    } else {
      this.clearVideoTick();
      this.dockCamActive = false;
      this.lastCameraFrameUrl = '';
      this.tapExpanded = false;
      this.chatOpen = false;
      this.actionOpen = false;
      this.workflowsOpen = false;
      this.attachMenuOpen = false;
      this.suggestOpen = false;
      this.suggestPeeking = false;
      this.inputFocused = false;
      const pop = this.shadow?.getElementById('actionPop') as HTMLDivElement | null;
      if (pop) {
        pop.dataset.built = '';
      }
    }
    visualGuide.setScreenBorder(this.lastState?.status ?? 'idle', visible);
    this.render();
  }

  focusInput(): void {
    this.visible = true;
    this.chatOpen = true;
    this.workflowsOpen = false;
    this.suggestOpen = false;
    this.suggestPeeking = false;
    this.clearSuggestPeek();
    this.ensure();
    this.render();
    setTimeout(() => {
      (this.shadow?.getElementById('chatInput') as HTMLInputElement | null)?.focus();
    }, 30);
  }

  toggleMiniChat(): boolean {
    if (this.visible && this.chatOpen) {
      this.chatOpen = false;
      this.workflowsOpen = false;
      this.attachMenuOpen = false;
      this.tapExpanded = false;
      this.hoveringIsland = false;
      this.inputFocused = false;
      this.render();
      this.scheduleMediaIdlePark();
      return false;
    }
    this.parkedInCorner = false;
    this.cancelMediaIdleAndWake();
    this.focusInput();
    return true;
  }

  updateState(state: SessionState): void {
    this.lastState = state;
    const isActiveNow =
      state.status === 'thinking' ||
      state.status === 'acting' ||
      state.status === 'guiding' ||
      state.status === 'awaiting_confirm' ||
      state.isVoiceActive ||
      Boolean(state.liveReconnecting);
    if (isActiveNow) {
      this.parkedInCorner = false;
      this.cancelMediaIdleAndWake();
    } else if (this.visible) {
      this.scheduleMediaIdlePark();
    }
    if (!this.dragging && !this.parkedInCorner && state.dockAnchor) {
      const a = state.dockAnchor;
      const b = this.dockAnchor;
      const changed =
        a.zone !== b.zone ||
        a.orientation !== b.orientation ||
        a.align !== b.align ||
        a.left !== b.left ||
        a.right !== b.right ||
        a.top !== b.top ||
        a.bottom !== b.bottom;
      if (changed) {
        this.dockAnchor = { ...a };
        this.lastShellKey = '';
      }
    }
    if (state.overlayVisible !== this.visible) {
      this.visible = state.overlayVisible;
      this.resetInteractionLocks();
      this.lastShellKey = '';
      this.lastMetaSig = '';
      if (this.visible) {
        this.ensure();
        if (state.actionLiveOpen) {
          this.actionOpen = true;
        }
        this.maybeAutoPeekSuggestion();
        this.scheduleMediaIdlePark();
      } else {
        this.clearVideoTick();
        this.dockCamActive = false;
        this.lastCameraFrameUrl = '';
        this.chatOpen = false;
        this.actionOpen = false;
        this.workflowsOpen = false;
        this.attachMenuOpen = false;
        this.tapExpanded = false;
        this.suggestOpen = false;
        this.suggestPeeking = false;
        const pop = this.shadow?.getElementById('actionPop') as HTMLDivElement | null;
        if (pop) {
          pop.dataset.built = '';
        }
      }
    }
    if (
      this.visible &&
      state.pendingActionLiveOpen &&
      state.pendingActionLiveOpen.requestedAt > this.lastHandledActionLiveReqAt &&
      Date.now() - state.pendingActionLiveOpen.requestedAt < 15000
    ) {
      this.lastHandledActionLiveReqAt = state.pendingActionLiveOpen.requestedAt;
      this.handleActionControl('open', state.pendingActionLiveOpen.translateLang);
      return;
    }
    visualGuide.setScreenBorder(state.status, this.visible);
    this.render();
  }

  showToast(text: string, tone: 'info' | 'warn' | 'error' | 'ok' = 'info'): void {
    this.ensure();
    const anchor = this.shadow?.getElementById('anchor');
    const toast = this.shadow?.getElementById('toast');
    if (!toast || !anchor) return;
    anchor.classList.remove('hidden');
    toast.className = `toast ${tone}`;
    toast.textContent = text;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      toast.className = 'toast hidden';
      if (!this.visible) anchor.classList.add('hidden');
    }, 3200);
  }

  private renderConfirm(req: ConfirmRequest | null): void {
    const card = this.shadow?.getElementById('confirmCard');
    if (!card) return;
    if (!req || !this.visible) {
      card.classList.add('hidden');
      card.innerHTML = '';
      return;
    }
    card.classList.remove('hidden');
    card.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'confirm-head';
    head.textContent = `Confirm ${req.category.replace('_', ' ')}`;

    const body = document.createElement('div');
    body.className = 'confirm-body';
    body.textContent = req.reason;
    const target = document.createElement('div');
    target.className = 'confirm-target';
    target.textContent = req.targetSummary;
    body.appendChild(target);
    const voiceHint = document.createElement('div');
    voiceHint.style.cssText = 'font-size:10px;color:#a3a3a3;margin-top:6px;';
    voiceHint.textContent = 'Say "Allow" to proceed · "Don\'t allow" to stop';
    body.appendChild(voiceHint);

    const actions = document.createElement('div');
    actions.className = 'confirm-actions';
    const stopBtn = document.createElement('button');
    stopBtn.className = 'c-btn';
    stopBtn.textContent = 'Stop task';
    stopBtn.onclick = () => this.callbacks.onConfirm(req.id, 'stop');
    const denyBtn = document.createElement('button');
    denyBtn.className = 'c-btn';
    denyBtn.textContent = 'Deny';
    denyBtn.onclick = () => this.callbacks.onConfirm(req.id, 'deny');
    const allowBtn = document.createElement('button');
    allowBtn.className = 'c-btn allow';
    allowBtn.textContent = 'Allow once';
    allowBtn.onclick = () => this.callbacks.onConfirm(req.id, 'allow');
    actions.append(stopBtn, denyBtn, allowBtn);
    card.append(head, body, actions);
  }

  private renderSuggestUI(): void {
    const pop = this.shadow?.getElementById('suggestPop');
    const arrow = this.shadow?.getElementById('suggestArrow');
    const dockRow = this.shadow?.getElementById('dockRow');
    if (!pop || !arrow || !dockRow) return;
    const host = location.hostname.toLowerCase();
    const suggestion =
      this.visible && !this.dismissedSuggestHosts.has(host)
        ? getProactiveSuggestion(location.href)
        : null;

    const isNotch = !this.chatOpen && this.dockAnchor.orientation === 'notch';
    const isLeft = !this.chatOpen && this.dockAnchor.align === 'left';
    dockRow.classList.toggle('left-edge', isLeft);
    dockRow.classList.toggle('notch-row', isNotch);

    if (!suggestion) {
      arrow.classList.add('hidden');
      pop.classList.add('hidden');
      pop.innerHTML = '';
      return;
    }

    if (this.chatOpen) {
      arrow.classList.add('hidden');
    } else {
      arrow.classList.remove('hidden');
      arrow.classList.toggle('open', this.suggestOpen);
      arrow.classList.toggle('notch-arrow', isNotch);
      arrow.innerHTML = isNotch
        ? this.suggestOpen
          ? ICON_CHEVRON_UP
          : ICON_CHEVRON_DOWN
        : isLeft
          ? this.suggestOpen
            ? ICON_CHEVRON_LEFT
            : ICON_CHEVRON_RIGHT
          : this.suggestOpen
            ? ICON_CHEVRON_RIGHT
            : ICON_CHEVRON_LEFT;
      arrow.title = this.suggestOpen ? 'Tuck suggestions' : `Suggestions for ${suggestion.badge}`;
    }

    if (!this.suggestOpen) {
      pop.classList.add('hidden');
      pop.innerHTML = '';
      return;
    }

    pop.classList.remove('hidden');
    pop.innerHTML = '';

    const head = document.createElement('div');
    head.className = 's-head';
    const badge = document.createElement('span');
    badge.className = 's-badge';
    badge.textContent = suggestion.badge;
    const xBtn = document.createElement('button');
    xBtn.className = 's-x';
    xBtn.type = 'button';
    xBtn.textContent = '×';
    xBtn.title = 'Tuck into button';
    xBtn.onclick = () => {
      this.clearSuggestPeek();
      this.suggestPeeking = false;
      this.suggestOpen = false;
      this.renderSuggestUI();
    };
    head.append(badge, xBtn);

    const q = document.createElement('p');
    q.className = 's-q';
    q.textContent = suggestion.question;

    const row = document.createElement('div');
    row.className = 's-row';
    for (const opt of suggestion.options.slice(0, 3)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `s-btn${opt.primary ? ' primary' : ''}`;
      btn.textContent = opt.label;
      btn.onclick = () => {
        this.clearSuggestPeek();
        this.suggestPeeking = false;
        this.suggestOpen = false;
        if (opt.action === 'dismiss') {
          this.dismissedSuggestHosts.add(host);
          this.renderSuggestUI();
        } else if (opt.action === 'focus_input') {
          this.focusInput();
        } else if (opt.action === 'preset' && opt.presetAction) {
          const presetPrompts: Record<NonNullable<typeof opt.presetAction>, string> = {
            'ml-types': 'Draw an ML Types flowchart diagram on this Excalidraw canvas.',
            'p-vs-np': 'Draw a P vs NP Venn diagram on this Excalidraw canvas.',
            'system-arch': 'Draw a VECTRA system architecture diagram on this Excalidraw canvas.',
            solve_maze: 'Solve the visible maze on this page.',
          };
          this.callbacks.onSetMode(opt.presetAction === 'solve_maze' ? 'guide' : 'drive');
          this.callbacks.onSendPrompt(presetPrompts[opt.presetAction]);
          this.renderSuggestUI();
        } else if (opt.prompt) {
          if (opt.mode) this.callbacks.onSetMode(opt.mode);
          this.callbacks.onSendPrompt(opt.prompt);
          this.renderSuggestUI();
        }
      };
      row.appendChild(btn);
    }

    pop.append(head, q, row);
    if (this.suggestPeeking) {
      const track = document.createElement('div');
      track.className = 'peek-track';
      track.innerHTML = '<div class="peek-fill"></div>';
      pop.appendChild(track);
    }
  }

  private renderChatContents(surface: HTMLDivElement, st: SessionState): void {
    const taskRunning = this.isTaskRunning();
    const modelTag = shortModelLabel(st.activeModel);

    const micActive = Boolean(st.isVoiceActive || st.liveReconnecting);
    const sub = surface.querySelector('#chatSub');
    if (sub) {
      sub.textContent = st.quietMode
        ? 'Quiet · say "Hey Vectra"'
        : taskRunning
          ? `${st.caption || st.status} · ${modelTag}`
          : st.isVoiceActive
            ? `Listening · ${modelTag}`
            : st.liveReconnecting
              ? `Reconnecting · ${modelTag}`
              : `Auto · ${modelTag}`;
    }
    const modeBtn = surface.querySelector('#modeBtn') as HTMLButtonElement | null;
    if (modeBtn) {
      modeBtn.textContent = st.mode === 'guide' ? 'G' : 'D';
      modeBtn.className = `mode-chip${st.mode === 'guide' ? ' guide' : ''}`;
      modeBtn.title = st.mode === 'guide' ? 'Guide mode (click for Drive)' : 'Drive mode (click for Guide)';
    }
    const micBtn = surface.querySelector('#micBtn');
    if (micBtn) {
      micBtn.className = `icon-btn mic${micActive ? ' active' : ''}`;
      micBtn.innerHTML = micActive ? ICON_MIC_ON : ICON_MIC_OFF;
    }
    const quietBtn = surface.querySelector('#quietBtn') as HTMLButtonElement | null;
    if (quietBtn) {
      quietBtn.className = `icon-btn quiet${st.quietMode ? ' active' : ''}`;
      quietBtn.title = st.quietMode
        ? 'Quiet Mode ON — click or say "Hey Vectra" to resume'
        : 'Quiet Mode — stay silent until you say "Hey Vectra"';
    }
    const dockActionBtn = surface.querySelector('#dockActionBtn') as HTMLButtonElement | null;
    if (dockActionBtn) {
      dockActionBtn.classList.toggle('active', this.actionOpen);
    }
    const dockWorkflowsBtn = surface.querySelector('#dockWorkflowsBtn') as HTMLButtonElement | null;
    if (dockWorkflowsBtn) {
      dockWorkflowsBtn.classList.toggle('active', this.workflowsOpen);
    }
    const wfCount = st.macros?.length ?? 0;
    const dockWfBadge = surface.querySelector('#dockWfBadge') as HTMLSpanElement | null;
    if (dockWfBadge) {
      dockWfBadge.textContent = String(wfCount);
      dockWfBadge.classList.toggle('hidden', wfCount === 0);
    }
    const dockTokMeta = surface.querySelector('#dockTokMeta') as HTMLSpanElement | null;
    if (dockTokMeta) {
      const saved = st.metrics?.macroTokensSaved ?? 0;
      dockTokMeta.textContent = st.downgradedModelNote
        ? st.downgradedModelNote
        : saved > 0
          ? `~${saved.toLocaleString()} saved`
          : modelTag;
      dockTokMeta.title = st.downgradedModelNote || '';
    }

    this.renderAttachUI();
    const shareSlot = surface.querySelector('#dockShareTabSlot') as HTMLDivElement | null;
    if (shareSlot) {
      shareSlot.innerHTML = '';
      const shared = st.shareTabContext !== false;
      const tabProtected = Boolean(st.activeTabProtected);
      // Always read the live DOM title & favicon first so SPA navigations (YouTube, Gmail, etc.) never display a stale tab!
      const liveTitle = (document.title || '').replace(/^\(\d+\)\s*/, '').trim();
      const tabTitle = (liveTitle || st.activeTabTitle || location.hostname || 'this tab').trim();
      const pageIconEl = document.querySelector<HTMLLinkElement>(
        'link[rel="shortcut icon"], link[rel="icon"], link[rel~="icon"]'
      );
      const urlMatchesPage = Boolean(st.activeUrl && st.activeUrl.startsWith(location.origin));
      const faviconUrl =
        (urlMatchesPage ? st.activeTabFaviconUrl : '') ||
        pageIconEl?.href ||
        `${location.origin}/favicon.ico`;
      if (tabProtected) {
        const pill = document.createElement('div');
        pill.className = 'share-tab-pill shielded';
        const label = document.createElement('span');
        label.textContent = 'Tab protected — VECTRA will not read or touch it';
        const unlockBtn = document.createElement('button');
        unlockBtn.type = 'button';
        unlockBtn.textContent = 'Unlock';
        unlockBtn.title = 'Allow VECTRA on this tab again';
        unlockBtn.onclick = () => this.callbacks.onToggleTabShield?.();
        pill.append(label, unlockBtn);
        shareSlot.appendChild(pill);
      } else if (shared) {
        const pill = document.createElement('div');
        pill.className = 'share-tab-pill';
        if (faviconUrl && /^https?:\/\//i.test(faviconUrl)) {
          const ico = document.createElement('img');
          ico.src = faviconUrl;
          ico.alt = '';
          ico.onerror = () => ico.remove();
          pill.appendChild(ico);
        }
        const label = document.createElement('span');
        label.textContent = `Sharing '${tabTitle}'`;
        label.title = `Sharing active tab context with VECTRA: ${tabTitle}`;
        const offBtn = document.createElement('button');
        offBtn.type = 'button';
        offBtn.textContent = '×';
        offBtn.title = 'Stop sharing this tab context';
        offBtn.onclick = () => this.callbacks.onSetShareTabContext?.(false);
        pill.append(label, offBtn);
        shareSlot.appendChild(pill);
      } else {
        const onBtn = document.createElement('button');
        onBtn.type = 'button';
        onBtn.className = 'share-tab-off';
        onBtn.textContent = '+ Share active tab';
        onBtn.onclick = () => this.callbacks.onSetShareTabContext?.(true);
        shareSlot.appendChild(onBtn);
      }
    }
    if (st.attachmentsClearedAt && st.attachmentsClearedAt > this.lastClearedAttachmentsAt) {
      this.lastClearedAttachmentsAt = st.attachmentsClearedAt;
      if (this.pendingAttachments.length > 0) {
        this.pendingAttachments = [];
        this.renderAttachUI();
      }
    }
    const actEl = surface.querySelector('#dockActivity') as HTMLDivElement | null;
    if (actEl) {
      const showAct =
        st.status === 'thinking' ||
        st.status === 'acting' ||
        st.status === 'guiding' ||
        st.status === 'awaiting_confirm' ||
        Boolean(st.liveReconnecting);
      actEl.classList.toggle('hidden', !showAct);
      if (!showAct) {
        if (this.activityTimer) {
          clearInterval(this.activityTimer);
          this.activityTimer = null;
        }
        this.lastActivityStatus = '';
        this.activityStartedAt = 0;
      } else {
        const key = st.liveReconnecting ? 'reconnecting' : st.status;
        if (key !== this.lastActivityStatus || !this.activityStartedAt) {
          this.lastActivityStatus = key;
          this.activityStartedAt = Date.now();
        }
        const phase = st.liveReconnecting
          ? 'RECONNECTING'
          : st.status === 'thinking'
            ? 'PROCESSING'
            : st.status === 'acting'
              ? 'ACTING'
              : st.status === 'guiding'
                ? 'GUIDING'
                : 'CONFIRM NEEDED';
        const pEl = actEl.querySelector('#dockActPhase');
        const dEl = actEl.querySelector('#dockActDetail');
        if (pEl) pEl.textContent = st.step > 0 && st.status !== 'awaiting_confirm' ? `${phase} · ${modelTag}` : phase;
        if (dEl) dEl.textContent = st.caption?.trim() || 'Analyzing page & planning next step...';
        const tick = () => {
          const tEl = this.shadow?.getElementById('dockActTime');
          if (tEl && this.activityStartedAt) {
            const elapsed = `${((Date.now() - this.activityStartedAt) / 1000).toFixed(1)}s`;
            tEl.textContent = st.etaText ? `${elapsed} · ETA ${st.etaText}` : elapsed;
          }
        };
        tick();
        if (!this.activityTimer) this.activityTimer = setInterval(tick, 200);
      }
    }

    // Workflows & Tokens drawer inside the floating dock
    const wfCard = surface.querySelector('#dockWfCard') as HTMLDivElement | null;
    if (wfCard) {
      wfCard.classList.toggle('hidden', !this.workflowsOpen);
      if (this.workflowsOpen) {
        const wfSig = JSON.stringify({
          m: st.macros ?? [],
          sk: (st.skills ?? []).map((s) => [s.id, s.name, s.enabled]),
          u: st.undoAvailable ?? 0,
          r: st.lastRunRecordableSteps ?? 0,
          a: st.auditChainCount ?? 0,
          v: st.auditChainValid ?? null,
          t: st.metrics?.totalActions ?? 0,
          s: st.metrics?.macroTokensSaved ?? 0,
          ren: this.renamingMacroId,
          mem: st.personalMemory ?? null,
          memOpen: this.personalMemoryOpen,
        });
        if (wfSig !== this.lastWorkflowsSig) {
          this.lastWorkflowsSig = wfSig;
          this.renderDockWorkflows(wfCard, st);
        }
      }
    }
    const actionBtn = surface.querySelector('#chatActionBtn') as HTMLButtonElement | null;
    if (actionBtn) {
      actionBtn.innerHTML = taskRunning ? ICON_STOP : ICON_SEND;
      actionBtn.title = taskRunning ? 'Stop task' : 'Send command';
      actionBtn.type = taskRunning ? 'button' : 'submit';
    }

    const planBar = surface.querySelector('#chatPlan') as HTMLDivElement | null;
    if (planBar) {
      if (st.planSteps.length > 1) {
        const doneCount = st.planSteps.filter((p) => p.done).length;
        const current = st.planSteps.find((p) => !p.done) ?? st.planSteps[st.planSteps.length - 1];
        planBar.classList.remove('hidden');
        planBar.innerHTML = `<span class="chat-plan-step"></span><span>${doneCount}/${st.planSteps.length}${st.etaText ? ` · ${st.etaText}` : ''}</span>`;
        planBar.querySelector('.chat-plan-step')!.textContent = (current?.text ?? '').replace(
          /\{\{VECTRA_(OTP|PHONE|EMAIL)_\d+\}\}/g,
          '[ENCRYPTED $1]'
        );
      } else {
        planBar.classList.add('hidden');
      }
    }

    const dlList = st.downloads ?? [];
    if (st.openDownloadsSeq && st.openDownloadsSeq !== this.lastDownloadsSeq) {
      this.lastDownloadsSeq = st.openDownloadsSeq;
      this.downloadsOpen = true;
      this.workflowsOpen = false;
    }
    const dockDownloadsBtn = surface.querySelector('#dockDownloadsBtn') as HTMLButtonElement | null;
    if (dockDownloadsBtn) {
      dockDownloadsBtn.classList.toggle('active', this.downloadsOpen);
    }
    const dockDlBadge = surface.querySelector('#dockDlBadge') as HTMLSpanElement | null;
    if (dockDlBadge) {
      dockDlBadge.textContent = String(dlList.length);
      dockDlBadge.classList.toggle('hidden', dlList.length === 0);
    }
    const dlCard = surface.querySelector('#dockDlCard') as HTMLDivElement | null;
    if (dlCard) {
      dlCard.classList.toggle('hidden', !this.downloadsOpen);
      if (this.downloadsOpen) {
        const dlSig = dlList.map((d) => `${d.id}:${d.sizeBytes}`).join('|');
        if (dlSig !== this.lastDownloadsSig) {
          this.lastDownloadsSig = dlSig;
          dlCard.innerHTML = '';
          const head = document.createElement('div');
          head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;';
          const title = document.createElement('span');
          title.style.cssText = 'font-size:10px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#a1a1aa;';
          title.textContent = `Downloads (${dlList.length})`;
          head.appendChild(title);
          if (dlList.length > 0) {
            const clr = document.createElement('button');
            clr.type = 'button';
            clr.className = 'chat-media-dl';
            clr.textContent = 'Clear';
            clr.onclick = () => {
              this.lastDownloadsSig = '';
              void chrome.runtime.sendMessage({ type: 'VECTRA_CLEAR_DOWNLOADS' });
            };
            head.appendChild(clr);
          }
          dlCard.appendChild(head);
          if (dlList.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'dl-empty';
            empty.textContent = 'Generated PDFs, passport photos, and resized images for this chat appear here.';
            dlCard.appendChild(empty);
          } else {
            const listEl = document.createElement('div');
            listEl.className = 'dl-list';
            for (const item of dlList) {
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
              btn.className = 'chat-media-dl';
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
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                  });
              };
              row.append(meta, btn);
              listEl.appendChild(row);
            }
            dlCard.appendChild(listEl);
          }
        }
      }
    }

    const mediaBar = surface.querySelector('#chatMediaBar') as HTMLDivElement | null;
    if (mediaBar) {
      const m = st.lastGeneratedMedia;
      const showMedia = Boolean(!this.downloadsOpen && m?.dataUrl && (m.kind === 'toolkit' || m.kind === 'pdf'));
      mediaBar.classList.toggle('hidden', !showMedia);
      if (showMedia && m) {
        const lbl = mediaBar.querySelector('#chatMediaLabel') as HTMLSpanElement | null;
        if (lbl) lbl.textContent = m.filename || m.prompt || 'Processed file';
      }
    }

    const suggToggle = surface.querySelector('#chatSuggToggle') as HTMLButtonElement | null;
    if (suggToggle) {
      const hasSugg =
        !this.dismissedSuggestHosts.has(location.hostname.toLowerCase()) &&
        Boolean(getProactiveSuggestion(location.href));
      suggToggle.classList.toggle('hidden', !hasSugg);
      suggToggle.textContent = this.suggestOpen ? 'Hide suggestions' : 'Suggestions';
    }

    const msgsSig = st.transcript
      .slice(-40)
      .map((t) => `${t.id}:${t.role}:${t.status ?? ''}:${t.text.length}`)
      .join('|');
    const body = surface.querySelector('#chatBody') as HTMLDivElement | null;
    if (body && msgsSig !== this.lastMessagesSig) {
      this.lastMessagesSig = msgsSig;
      body.innerHTML = '';
      const items = st.transcript.slice(-40);
      if (items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'chat-empty';
        const orb = document.createElement('div');
        orb.className = 'chat-empty-orb';
        const title = document.createElement('div');
        title.className = 'chat-empty-title';
        title.textContent = 'Ready on this page';
        const sub = document.createElement('div');
        sub.className = 'chat-empty-sub';
        sub.textContent = 'Drive actions, drop files, or launch Action Live camera above this dock.';
        const starters = document.createElement('div');
        starters.className = 'chat-starters';
        const chips: Array<{ label: string; run: () => void }> = [
          {
            label: 'Guide this page',
            run: () => {
              this.callbacks.onSetMode('guide');
              this.callbacks.onSendPrompt('Guide me through this page step by step.');
            },
          },
          {
            label: 'Summarize',
            run: () => {
              this.callbacks.onSendPrompt('Summarize this page concisely.');
            },
          },
          {
            label: 'Action Live',
            run: () => {
              this.toggleActionPopupOrCard(true);
            },
          },
        ];
        for (const c of chips) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'starter-chip';
          btn.textContent = c.label;
          btn.onclick = c.run;
          starters.appendChild(btn);
        }
        empty.append(orb, title, sub, starters);
        body.appendChild(empty);
      } else {
        for (const item of items) {
          const el = document.createElement('div');
          const cls =
            item.status === 'error'
              ? 'error'
              : item.role === 'user'
                ? 'user'
                : item.role === 'assistant'
                  ? 'assistant'
                  : item.role === 'action'
                    ? 'action'
                    : 'system';
          el.className = `msg ${cls}`;
          const displayText = item.text.replace(/^\[Voice\]\s*/i, '');
          if (item.role === 'assistant') {
            renderMarkdownInto(el, displayText);
          } else {
            el.textContent = displayText;
          }
          if (item.role === 'action' && item.status === 'error') {
            const fixBtn = document.createElement('button');
            fixBtn.type = 'button';
            fixBtn.className = 'msg-fix-link';
            fixBtn.textContent = 'Fix';
            fixBtn.title = 'Save a local correction rule for this site';
            fixBtn.onclick = () => {
              this.workflowsOpen = true;
              this.personalMemoryOpen = true;
              this.lastWorkflowsSig = '';
              this.render();
            };
            el.appendChild(fixBtn);
          }
          body.appendChild(el);
        }
      }
      body.scrollTop = body.scrollHeight;
    }
  }

  private render(): void {
    if (!this.shadow) return;
    const anchor = this.shadow.getElementById('anchor') as HTMLDivElement;
    const surface = this.shadow.getElementById('surface') as HTMLDivElement;

    anchor.classList.toggle('hidden', !this.visible);
    if (!this.visible) return;

    const st = this.lastState;
    if (!st) return;

    const busy =
      st.status === 'thinking' ||
      st.status === 'acting' ||
      st.status === 'guiding' ||
      st.status === 'awaiting_confirm';
    const expanded = this.hoveringIsland || this.tapExpanded || st.isVoiceActive || Boolean(st.liveReconnecting);
    const shellKind: 'chat' | 'running' | 'pill' | 'dot' = this.chatOpen
      ? 'chat'
      : busy
        ? 'running'
        : expanded
          ? 'pill'
          : 'dot';
    const orient = this.dockAnchor.orientation;
    const shellKey = `${shellKind}:${orient}`;

    this.applyAnchorPosition(anchor, shellKind === 'chat');

    if (shellKind === 'dot') {
      surface.className = orient === 'notch' ? 'surface dot-notch' : 'surface dot';
    } else if (shellKind === 'pill') {
      surface.className = `surface pill-${orient}`;
    } else if (shellKind === 'running') {
      surface.className = orient === 'notch' ? 'surface running notch-running' : 'surface running';
    } else {
      surface.className = 'surface chat';
    }
    surface.setAttribute('data-status', st.status);
    surface.setAttribute('data-active', String(busy || st.isVoiceActive));

    const modelTag = shortModelLabel(st.activeModel);
    const stepText =
      st.planSteps.length > 1
        ? `Step ${Math.min(st.planSteps.length, st.planSteps.filter((p) => p.done).length + 1)}/${st.planSteps.length}`
        : st.status === 'guiding'
          ? 'Guiding'
          : st.status === 'thinking'
            ? 'Thinking'
            : 'Running';
    const micOn = Boolean(st.isVoiceActive || st.liveReconnecting);
    const wfCount = st.macros?.length ?? 0;
    const metaSig = `${shellKey}|${st.mode}|${micOn}|${Boolean(st.quietMode)}|${this.actionOpen}|${this.workflowsOpen}|${this.downloadsOpen}|${(st.downloads?.length ?? 0)}|${wfCount > 0}|${modelTag}|${stepText}|${st.caption}`;

    if (shellKey !== this.lastShellKey || (shellKind !== 'chat' && metaSig !== this.lastMetaSig)) {
      this.lastShellKey = shellKey;
      this.lastMetaSig = metaSig;
      this.lastMessagesSig = '';
      surface.innerHTML = '';

      if (shellKind === 'dot') {
        surface.innerHTML =
          orient === 'notch'
            ? `<span class="orb"></span><span class="notch-label">${st.quietMode ? 'QUIET' : 'VECTRA'}</span>${this.actionOpen ? '<span class="notch-live-dot" title="Action Live active"></span>' : ''}`
            : `<div class="dot-ring"><span class="orb"></span></div>`;
        surface.title = st.quietMode
          ? 'Quiet Mode ON — hover for options or say "Hey Vectra"'
          : 'Hover for options · Click to expand · Drag to any edge or top center';
        surface.onmousedown = (ev) => this.startDrag(ev);
        surface.onclick = () => {
          if (this.didDrag) {
            this.didDrag = false;
            return;
          }
          this.tapExpanded = true;
          this.render();
        };
      } else if (shellKind === 'pill') {
        surface.onmousedown = null;
        surface.onclick = null;
        const isVertical = orient === 'vertical-up' || orient === 'vertical-down';
        surface.innerHTML = `
          <button class="orb-btn" id="dragOrb" type="button" title="Drag VECTRA"><span class="orb"></span></button>
          ${isVertical ? '' : `<span class="brand" id="dragBrand">${st.quietMode ? 'QUIET' : 'VECTRA'}</span>`}
          <button class="mode-chip${st.mode === 'guide' ? ' guide' : ''}" id="modeBtn" type="button" title='${st.mode === 'guide' ? 'Guide mode (click for Drive)' : 'Drive mode (click for Guide)'}'>${st.mode === 'guide' ? 'G' : 'D'}</button>
          <button class="icon-btn mic${micOn ? ' active' : ''}" id="micBtn" type="button" title="Toggle live mic">${micOn ? ICON_MIC_ON : ICON_MIC_OFF}</button>
          <button class="icon-btn quiet${st.quietMode ? ' active' : ''}" id="quietBtn" type="button" title='${st.quietMode ? 'Quiet Mode ON — click or say "Hey Vectra"' : 'Quiet Mode — stay silent until "Hey Vectra"'}'>${ICON_QUIET}</button>
          <button class="icon-btn action${this.actionOpen ? ' active' : ''}" id="pillActionBtn" type="button" title="Open Action Live (Camera, Lens & Live Translation)">${ICON_ACTION}</button>
          <button class="icon-btn wf${this.workflowsOpen ? ' active' : ''}" id="pillWorkflowsBtn" type="button" title="Open Workflows & Tokens Saved">${ICON_WORKFLOW}${wfCount > 0 ? '<span class="wf-dot"></span>' : ''}</button>
          <button class="icon-btn" id="chatOpenBtn" type="button" title="Expand floating chat">${ICON_CHAT}</button>
          <button class="icon-btn" id="closeBtn" type="button" title="Close & clear screen">${ICON_CLOSE}</button>
        `;
      } else if (shellKind === 'running') {
        surface.onmousedown = null;
        surface.onclick = null;
        surface.innerHTML = `
          <button class="orb-btn" id="dragOrb" type="button" title="Drag VECTRA"><span class="orb"></span></button>
          <div class="meta">
            <span class="meta-title"></span>
            <span class="meta-sub"></span>
          </div>
          <button class="mode-chip${st.mode === 'guide' ? ' guide' : ''}" id="modeBtn" type="button" title='${st.mode === 'guide' ? 'Guide mode (click for Drive)' : 'Drive mode (click for Guide)'}'>${st.mode === 'guide' ? 'G' : 'D'}</button>
          <button class="icon-btn mic${micOn ? ' active' : ''}" id="micBtn" type="button" title="Toggle live mic">${micOn ? ICON_MIC_ON : ICON_MIC_OFF}</button>
          <button class="icon-btn quiet${st.quietMode ? ' active' : ''}" id="quietBtn" type="button" title='${st.quietMode ? 'Quiet Mode ON — click or say "Hey Vectra"' : 'Quiet Mode — keep working silently'}'>${ICON_QUIET}</button>
          <button class="stop-pill" id="stopBtn" type="button" title="Stop task">${ICON_STOP}<span>Stop</span></button>
          <button class="icon-btn" id="chatOpenBtn" type="button" title="Open floating chat">${ICON_CHAT}</button>
        `;
        surface.querySelector('.meta-title')!.textContent = `${stepText} · ${st.caption || ''}`;
        surface.querySelector('.meta-sub')!.textContent = st.quietMode
          ? `Quiet · say "Hey Vectra"`
          : `${modelTag} · VECTRA`;
      } else {
        surface.onmousedown = null;
        surface.onclick = null;
        surface.innerHTML = `
          <div class="chat-head">
            <span class="orb"></span>
            <div class="meta">
              <span class="meta-title">VECTRA</span>
              <span class="meta-sub" id="chatSub"></span>
            </div>
            <button class="mode-chip${st.mode === 'guide' ? ' guide' : ''}" id="modeBtn" type="button" title='${st.mode === 'guide' ? 'Guide mode (click for Drive)' : 'Drive mode (click for Guide)'}'>${st.mode === 'guide' ? 'G' : 'D'}</button>
            <button class="icon-btn shield${st.activeTabProtected ? ' active' : ''}" id="shieldBtn" type="button" title='${st.activeTabProtected ? 'Tab protected — click to allow VECTRA on this tab' : 'Protect this tab — VECTRA will not touch or read it'}'>${ICON_SHIELD}</button>
            <button class="icon-btn quiet${st.quietMode ? ' active' : ''}" id="quietBtn" type="button" title="Quiet Mode — stay silent until you say Hey Vectra">${ICON_QUIET}</button>
            <button class="icon-btn" id="sidePanelBtn" type="button" title="Open full Side Panel">${ICON_POPOUT}</button>
            <button class="icon-btn" id="minBtn" type="button" title="Collapse to AssistiveTouch button">${ICON_MIN}</button>
            <button class="icon-btn" id="closeBtn" type="button" title="Close & clear screen">${ICON_CLOSE}</button>
          </div>
          <div class="chat-toolbar">
            <button class="dock-pill${this.actionOpen ? ' active' : ''}" id="dockActionBtn" type="button" title="Toggle Action Live floating camera panel above this chat"><span class="dock-action-dot"></span><span>Action</span></button>
            <button class="dock-pill${this.workflowsOpen ? ' active' : ''}" id="dockWorkflowsBtn" type="button" title="Workflows, 0-Token Replay & Audit Log"><span>Workflows</span><span class="wf-badge hidden" id="dockWfBadge">0</span></button>
            <button class="dock-pill${this.downloadsOpen ? ' active' : ''}" id="dockDownloadsBtn" type="button" title="Downloads created in this chat"><span>Downloads</span><span class="wf-badge hidden" id="dockDlBadge">0</span></button>
            <span class="dock-tok-meta" id="dockTokMeta"></span>
          </div>
          <div class="dock-wf-card hidden" id="dockWfCard"></div>
          <div class="dock-wf-card hidden" id="dockDlCard"></div>
          <div class="chat-plan hidden" id="chatPlan"></div>
          <div class="chat-plan hidden" id="chatMediaBar">
            <span class="chat-plan-step" id="chatMediaLabel"></span>
            <button class="chat-media-dl" id="chatMediaDlBtn" type="button">Download</button>
          </div>
          <div class="chat-body" id="chatBody"></div>
          <div class="chat-foot">
            <button class="chat-sugg-toggle hidden" id="chatSuggToggle" type="button">Suggestions</button>
            <div class="dock-activity hidden" id="dockActivity">
              <div class="dock-act-rail"><div class="dock-act-shimmer"></div></div>
              <div class="dock-act-row">
                <span class="dock-act-dots" aria-hidden="true"><span></span><span></span><span></span></span>
                <span class="dock-act-phase" id="dockActPhase">PROCESSING</span>
                <span class="dock-act-time" id="dockActTime">0.0s</span>
              </div>
              <div class="dock-act-detail" id="dockActDetail">Working on your request...</div>
            </div>
            <div class="dock-video-rec-bar hidden" id="dockVideoRecBar">
              <span id="dockVideoRecTxt">Recording clip (0s / 12s)</span>
              <button class="dock-wf-play" id="dockVideoStopBtn" type="button">Stop</button>
            </div>
            <div class="dock-attach-strip hidden" id="dockAttachStrip"></div>
            <div class="dock-attach-menu hidden" id="dockAttachMenu">
              <button class="dock-attach-item" id="dockMenuUploadBtn" type="button">Upload file, PDF, or image</button>
              <button class="dock-attach-item" id="dockMenuSkillBtn" type="button">Add skill (SKILL.md / JSON)</button>
              <button class="dock-attach-item" id="dockMenuPhotoBtn" type="button">Take photo (Lens)</button>
              <button class="dock-attach-item" id="dockMenuVideoBtn" type="button">Shoot short video (12s)</button>
            </div>
            <input id="dockFileInput" type="file" class="hidden" accept="image/*,.pdf,.txt,.md,.csv,.json,.js,.ts,.py,.java,.html,.css" multiple />
            <input id="dockSkillInput" type="file" class="hidden" accept=".md,.markdown,.txt,.json" />
            <div id="dockShareTabSlot"></div>
            <form class="chat-form" id="chatForm">
              <button class="dock-plus-btn" id="dockPlusBtn" type="button" title="Attach file, take Lens photo, or record 12s video">+</button>
              <button class="icon-btn mic" id="micBtn" type="button" title="Toggle voice"></button>
              <input class="chat-input" id="chatInput" type="text" placeholder="Ask VECTRA anything..." autocomplete="off" />
              <button class="send-btn" id="chatActionBtn" type="submit" title="Send command"></button>
            </form>
          </div>
        `;
      }

      surface.querySelector('.chat-head')?.addEventListener('mousedown', (ev) => {
        if ((ev.target as HTMLElement | null)?.closest('button')) return;
        this.startDrag(ev as MouseEvent, true);
      });
      surface.querySelector('.chat-head')?.addEventListener('dblclick', (ev) => {
        if ((ev.target as HTMLElement | null)?.closest('button')) return;
        this.chatPos = null;
        const anchor = this.shadow?.getElementById('anchor') as HTMLDivElement | null;
        if (anchor) this.applyAnchorPosition(anchor, true);
      });
      surface.querySelector('#dragOrb')?.addEventListener('mousedown', (ev) => this.startDrag(ev as MouseEvent));
      surface.querySelector('#dragBrand')?.addEventListener('mousedown', (ev) => this.startDrag(ev as MouseEvent));
      surface.querySelector('#modeBtn')?.addEventListener('click', () => {
        this.callbacks.onSetMode(this.lastState?.mode === 'guide' ? 'drive' : 'guide');
      });
      surface.querySelector('#micBtn')?.addEventListener('click', () => this.callbacks.onToggleVoice(true));
      surface.querySelector('#shieldBtn')?.addEventListener('click', () => this.callbacks.onToggleTabShield?.());
      surface.querySelector('#quietBtn')?.addEventListener('click', () => this.callbacks.onToggleQuiet());
      surface.querySelector('#pillActionBtn')?.addEventListener('click', () => {
        this.toggleActionPopupOrCard();
      });
      surface.querySelector('#pillWorkflowsBtn')?.addEventListener('click', () => {
        this.toggleWorkflowsPopupOrCard();
      });
      surface.querySelector('#dockActionBtn')?.addEventListener('click', () => {
        this.toggleActionPopupOrCard();
      });
      surface.querySelector('#dockWorkflowsBtn')?.addEventListener('click', () => {
        if (!this.workflowsOpen) this.downloadsOpen = false;
        this.toggleWorkflowsPopupOrCard();
      });
      surface.querySelector('#dockDownloadsBtn')?.addEventListener('click', () => {
        this.downloadsOpen = !this.downloadsOpen;
        if (this.downloadsOpen) {
          this.workflowsOpen = false;
          this.lastDownloadsSig = '';
        }
        this.render();
      });
      surface.querySelector('#dockPlusBtn')?.addEventListener('click', () => {
        this.attachMenuOpen = !this.attachMenuOpen;
        this.renderAttachUI();
      });
      const fileInput = surface.querySelector('#dockFileInput') as HTMLInputElement | null;
      const skillInput = surface.querySelector('#dockSkillInput') as HTMLInputElement | null;
      surface.querySelector('#dockMenuUploadBtn')?.addEventListener('click', () => {
        this.attachMenuOpen = false;
        this.renderAttachUI();
        fileInput?.click();
      });
      surface.querySelector('#dockMenuSkillBtn')?.addEventListener('click', () => {
        this.attachMenuOpen = false;
        this.renderAttachUI();
        skillInput?.click();
      });
      skillInput?.addEventListener('change', async () => {
        const f = skillInput.files?.[0];
        if (f) {
          const rawText = await f.text();
          this.callbacks.onAddSkill?.(rawText, f.name);
        }
        skillInput.value = '';
      });
      fileInput?.addEventListener('change', async () => {
        const files = Array.from(fileInput.files ?? []).slice(0, 5);
        for (const file of files) {
          if (file.type.startsWith('image/') || file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
            const dataUrl = await new Promise<string>((resolve) => {
              const fr = new FileReader();
              fr.onload = () => resolve(String(fr.result ?? ''));
              fr.readAsDataURL(file);
            });
            if (dataUrl) {
              this.pendingAttachments.push({
                id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                kind: file.type.startsWith('image/') ? 'image' : 'pdf',
                name: file.name,
                mimeType: file.type || 'application/pdf',
                dataUrl,
              });
            }
          } else {
            const textContent = await file.text();
            this.pendingAttachments.push({
              id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              kind: 'text',
              name: file.name,
              mimeType: file.type || 'text/plain',
              textContent: textContent.slice(0, 12000),
            });
          }
        }
        fileInput.value = '';
        this.renderAttachUI();
        this.callbacks.onSyncAttachments?.(this.pendingAttachments);
      });
      surface.querySelector('#dockMenuPhotoBtn')?.addEventListener('click', () => {
        this.attachMenuOpen = false;
        this.renderAttachUI();
        this.callbacks.onSnapGlobalCamera?.(undefined, true);
      });
      surface.querySelector('#dockMenuVideoBtn')?.addEventListener('click', () => {
        this.attachMenuOpen = false;
        this.videoRecording = true;
        this.videoElapsedSec = 0;
        this.renderAttachUI();
        this.callbacks.onStartGlobalVideo?.();
        this.clearVideoTick();
        this.videoTickTimer = setInterval(() => {
          this.videoElapsedSec++;
          this.renderAttachUI();
          if (this.videoElapsedSec >= 12) {
            this.clearVideoTick();
          }
        }, 1000);
      });
      surface.querySelector('#dockVideoStopBtn')?.addEventListener('click', () => {
        this.clearVideoTick();
        this.videoRecording = false;
        this.renderAttachUI();
        this.callbacks.onStopGlobalVideo?.();
      });
      surface.querySelector('#stopBtn')?.addEventListener('click', () => this.callbacks.onStop());
      surface.querySelector('#chatOpenBtn')?.addEventListener('click', () => {
        this.chatOpen = true;
        this.suggestOpen = false;
        this.suggestPeeking = false;
        this.clearSuggestPeek();
        this.render();
        setTimeout(() => {
          (this.shadow?.getElementById('chatInput') as HTMLInputElement | null)?.focus();
        }, 30);
      });
      surface.querySelector('#minBtn')?.addEventListener('click', () => {
        this.chatOpen = false;
        this.workflowsOpen = false;
        this.attachMenuOpen = false;
        this.tapExpanded = false;
        this.hoveringIsland = false;
        this.inputFocused = false;
        this.render();
      });
      surface.querySelector('#sidePanelBtn')?.addEventListener('click', () => {
        this.callbacks.onOpenSidePanel();
      });
      surface.querySelector('#closeBtn')?.addEventListener('click', () => this.callbacks.onHide());
      surface.querySelector('#chatMediaDlBtn')?.addEventListener('click', () => {
        const m = this.lastState?.lastGeneratedMedia;
        if (!m?.dataUrl) return;
        const a = document.createElement('a');
        a.href = m.dataUrl;
        a.download = m.filename || (m.kind === 'pdf' ? 'vectra-output.pdf' : 'vectra-output.jpg');
        document.body.appendChild(a);
        a.click();
        a.remove();
      });
      surface.querySelector('#chatSuggToggle')?.addEventListener('click', () => {
        this.clearSuggestPeek();
        this.suggestPeeking = false;
        this.suggestOpen = !this.suggestOpen;
        this.renderSuggestUI();
      });
      surface.querySelector('#chatActionBtn')?.addEventListener('click', (ev) => {
        if (this.isTaskRunning()) {
          ev.preventDefault();
          this.callbacks.onStop();
        }
      });

      const chatInput = surface.querySelector('#chatInput') as HTMLInputElement | null;
      chatInput?.addEventListener('focus', () => {
        this.inputFocused = true;
      });
      chatInput?.addEventListener('blur', () => {
        this.inputFocused = false;
      });
      surface.querySelector('#chatForm')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (this.isTaskRunning()) return;
        const val = (chatInput?.value ?? '').trim();
        const atts = this.pendingAttachments.length > 0 ? [...this.pendingAttachments] : undefined;
        if (!val && !atts) return;
        if (chatInput) chatInput.value = '';
        this.pendingAttachments = [];
        this.attachMenuOpen = false;
        this.renderAttachUI();
        this.callbacks.onSendPrompt(val, atts);
      });
    }

    if (shellKind === 'chat') {
      this.renderChatContents(surface, st);
    }

    this.syncNotchActionPop(st);
    this.syncNotchWorkflowsPop(st);
    this.renderSuggestUI();
    this.renderConfirm(st.pendingConfirm);
  }

  private renderDockWorkflows(card: HTMLDivElement, st: SessionState): void {
    const m = st.metrics ?? createEmptyMetrics();
    const rate = getVerificationRatePct(m);
    const aiEst = (m.totalActions ?? 0) * 1800;
    const saved = m.macroTokensSaved ?? 0;

    card.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'dock-card-head';
    const lbl = document.createElement('span');
    lbl.className = 'dock-card-label';
    lbl.textContent = 'WORKFLOWS & TOKENS';
    const closeB = document.createElement('button');
    closeB.type = 'button';
    closeB.className = 'dock-link-btn';
    closeB.textContent = 'Close';
    closeB.onclick = () => {
      this.workflowsOpen = false;
      this.render();
    };
    head.append(lbl, closeB);
    card.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'dock-wf-grid';
    const stats: Array<[string, string]> = [
      [aiEst ? `~${aiEst.toLocaleString()}` : '0', 'AI Est. tok'],
      [saved ? `~${saved.toLocaleString()}` : '0', '0-Tok Saved'],
      [m.totalActions ? `${m.verifiedActions}/${m.totalActions} (${rate}%)` : '0/0', 'Verified'],
    ];
    for (const [val, text] of stats) {
      const cell = document.createElement('div');
      cell.className = 'dock-wf-cell';
      const v = document.createElement('div');
      v.className = 'dock-wf-val';
      v.textContent = val;
      const l = document.createElement('div');
      l.className = 'dock-wf-lbl';
      l.textContent = text;
      cell.append(v, l);
      grid.appendChild(cell);
    }
    card.appendChild(grid);

    const tools = document.createElement('div');
    tools.className = 'dock-controls';

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'dock-mini-btn';
    undoBtn.textContent = `Undo (${st.undoAvailable ?? 0})`;
    undoBtn.disabled = !(st.undoAvailable && st.undoAvailable > 0);
    undoBtn.onclick = () => this.callbacks.onUndoCheckpoint?.();

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'dock-mini-btn';
    saveBtn.textContent = st.lastRunRecordableSteps
      ? `Save (${st.lastRunRecordableSteps})`
      : 'Save Workflow';
    saveBtn.disabled = !(st.lastRunRecordableSteps && st.lastRunRecordableSteps > 0);
    saveBtn.onclick = () => this.callbacks.onSaveMacro?.();

    const auditBtn = document.createElement('button');
    auditBtn.type = 'button';
    auditBtn.className = 'dock-mini-btn';
    auditBtn.textContent = `Audit (${st.auditChainCount ?? 0})`;
    auditBtn.onclick = () => this.callbacks.onVerifyAudit?.();

    const manageBtn = document.createElement('button');
    manageBtn.type = 'button';
    manageBtn.className = 'dock-mini-btn';
    manageBtn.textContent = 'Manage Workflows';
    manageBtn.onclick = () => {
      void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_WORKFLOWS' });
    };

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'dock-mini-btn';
    exportBtn.textContent = 'Export JSON';
    exportBtn.onclick = () => this.exportTraceJson(st);

    tools.append(undoBtn, saveBtn, manageBtn, auditBtn, exportBtn);
    card.appendChild(tools);

    const macros = st.macros ?? [];
    if (macros.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dock-wf-meta';
      empty.textContent = 'Run any page task once, then click Save Workflow to replay it at 0 tokens.';
      card.appendChild(empty);
    }

    for (const macro of macros.slice(0, 6)) {
      const row = document.createElement('div');
      row.className = 'dock-wf-row';
      const top = document.createElement('div');
      top.className = 'dock-wf-top';

      if (this.renamingMacroId === macro.id) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'dock-wf-input';
        inp.value = macro.name;
        const commit = () => {
          const next = inp.value.trim();
          this.renamingMacroId = null;
          if (next) this.callbacks.onRenameMacro?.(macro.id, next);
          else {
            this.lastWorkflowsSig = '';
            this.render();
          }
        };
        inp.onkeydown = (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            this.renamingMacroId = null;
            this.lastWorkflowsSig = '';
            this.render();
          }
        };
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'dock-wf-play';
        okBtn.textContent = 'Save';
        okBtn.onclick = commit;
        top.append(inp, okBtn);
        setTimeout(() => {
          inp.focus();
          inp.select();
        }, 20);
      } else {
        const nameEl = document.createElement('span');
        nameEl.className = 'dock-wf-name';
        nameEl.textContent = macro.name;
        nameEl.title = macro.name;
        const editB = document.createElement('button');
        editB.type = 'button';
        editB.className = 'dock-link-btn';
        editB.textContent = 'Edit';
        editB.title = 'Open visual workflow editor in a new tab';
        editB.onclick = () => {
          void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_WORKFLOWS', macroId: macro.id });
        };
        const renB = document.createElement('button');
        renB.type = 'button';
        renB.className = 'dock-link-btn';
        renB.textContent = 'Rename';
        renB.onclick = () => {
          this.renamingMacroId = macro.id;
          this.lastWorkflowsSig = '';
          this.render();
        };
        const playB = document.createElement('button');
        playB.type = 'button';
        playB.className = 'dock-wf-play';
        playB.textContent = 'Play';
        playB.title = 'Replay deterministically at 0 tokens';
        playB.onclick = () => this.callbacks.onRunMacro?.(macro.id);
        const delB = document.createElement('button');
        delB.type = 'button';
        delB.className = 'dock-link-btn';
        delB.textContent = '×';
        delB.title = 'Delete workflow';
        delB.onclick = () => this.callbacks.onDeleteMacro?.(macro.id);
        top.append(nameEl, editB, renB, playB, delB);
      }

      const meta = document.createElement('div');
      meta.className = 'dock-wf-meta';
      meta.textContent = `${macro.stepCount} steps · ${macro.runCount} runs · ~${macro.estimatedTokensSaved.toLocaleString()} tok saved`;
      row.append(top, meta);
      card.appendChild(row);
    }

    // Claude / Antigravity compatible SKILL.md skills manager
    const skills = st.skills ?? [];
    const skHead = document.createElement('div');
    skHead.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;padding-top:6px;margin-top:2px;border-top:1px solid rgba(255,255,255,0.09);';
    const skTitle = document.createElement('span');
    skTitle.className = 'dock-card-label';
    skTitle.textContent = `SKILLS (${skills.length})`;
    const skTpl = document.createElement('button');
    skTpl.type = 'button';
    skTpl.className = 'dock-link-btn';
    skTpl.style.fontSize = '9.5px';
    skTpl.textContent = 'SKILL.md template';
    skTpl.onclick = () => {
      const blob = new Blob([exportSkillTemplate()], { type: 'text/markdown' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'SKILL.md';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    skHead.append(skTitle, skTpl);
    card.appendChild(skHead);
    if (skills.length === 0) {
      const emptySk = document.createElement('div');
      emptySk.className = 'dock-wf-meta';
      emptySk.textContent = 'Click + -> Add skill (SKILL.md) to load Claude or Antigravity skills.';
      card.appendChild(emptySk);
    } else {
      for (const sk of skills.slice(0, 6)) {
        const sr = document.createElement('div');
        sr.className = 'dock-wf-row';
        const top = document.createElement('div');
        top.className = 'dock-wf-top';
        const nm = document.createElement('span');
        nm.className = 'dock-wf-name';
        nm.style.opacity = sk.enabled ? '1' : '0.45';
        nm.textContent = `@${sk.name}`;
        nm.title = sk.description;
        const tog = document.createElement('button');
        tog.type = 'button';
        tog.className = 'dock-link-btn';
        tog.textContent = sk.enabled ? 'On' : 'Off';
        tog.onclick = () => this.callbacks.onToggleSkill?.(sk.id, !sk.enabled);
        const runB = document.createElement('button');
        runB.type = 'button';
        runB.className = 'dock-wf-play';
        runB.textContent = 'Use';
        runB.onclick = () => {
          this.workflowsOpen = false;
          this.focusInput();
          setTimeout(() => {
            const inp = this.shadow?.getElementById('chatInput') as HTMLInputElement | null;
            if (inp) {
              inp.value = `@${sk.name} `;
              inp.focus();
            }
          }, 40);
        };
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'dock-link-btn';
        del.textContent = '×';
        del.onclick = () => this.callbacks.onDeleteSkill?.(sk.id);
        top.append(nm, tog, runB, del);
        const meta = document.createElement('div');
        meta.className = 'dock-wf-meta';
        meta.textContent = sk.description;
        sr.append(top, meta);
        card.appendChild(sr);
      }
    }

    // Discreet, local-only Personal Memory ("Teach") drawer — tucked inside Workflows, never exposed publicly
    const mem = st.personalMemory ?? { spellings: [], siteNotes: [] };
    const memCount = mem.spellings.length + mem.siteNotes.length;
    const memToggleRow = document.createElement('div');
    memToggleRow.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;padding-top:6px;margin-top:2px;border-top:1px solid rgba(255,255,255,0.09);';
    const memToggle = document.createElement('button');
    memToggle.type = 'button';
    memToggle.className = 'dock-link-btn';
    memToggle.style.fontSize = '9.5px';
    memToggle.textContent = `${this.personalMemoryOpen ? 'Hide' : 'Personal memory'} (${memCount})`;
    memToggle.onclick = () => {
      this.personalMemoryOpen = !this.personalMemoryOpen;
      this.lastWorkflowsSig = '';
      this.render();
    };
    const memHint = document.createElement('span');
    memHint.className = 'dock-wf-meta';
    memHint.textContent = 'Local only';
    memToggleRow.append(memToggle, memHint);
    card.appendChild(memToggleRow);

    if (this.personalMemoryOpen) {
      const memBox = document.createElement('div');
      memBox.style.cssText =
        'display:flex;flex-direction:column;gap:5px;padding:7px;border-radius:8px;background:#111111;border:1px solid rgba(255,255,255,0.14);';

      const spellLbl = document.createElement('div');
      spellLbl.className = 'dock-wf-meta';
      spellLbl.textContent = 'Spelling fix (e.g. Himanshu -> Himangshu)';
      const spellRow = document.createElement('div');
      spellRow.style.cssText = 'display:flex;gap:4px;align-items:center;';
      const wrongInp = document.createElement('input');
      wrongInp.type = 'text';
      wrongInp.className = 'dock-wf-input';
      wrongInp.placeholder = 'Heard';
      const rightInp = document.createElement('input');
      rightInp.type = 'text';
      rightInp.className = 'dock-wf-input';
      rightInp.placeholder = 'Spell as';
      const addSpellBtn = document.createElement('button');
      addSpellBtn.type = 'button';
      addSpellBtn.className = 'dock-wf-play';
      addSpellBtn.textContent = 'Add';
      addSpellBtn.onclick = () => {
        const w = wrongInp.value.trim();
        const r = rightInp.value.trim();
        if (!w || !r) return;
        this.callbacks.onAddSpelling?.(w, r);
        wrongInp.value = '';
        rightInp.value = '';
      };
      spellRow.append(wrongInp, rightInp, addSpellBtn);
      memBox.append(spellLbl, spellRow);

      for (const rule of mem.spellings.slice(0, 6)) {
        const item = document.createElement('div');
        item.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:4px;font-size:9.5px;color:#d4d4d4;';
        const txt = document.createElement('span');
        txt.textContent = `"${rule.wrong}" -> "${rule.right}"`;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'dock-link-btn';
        del.textContent = '×';
        del.onclick = () => this.callbacks.onDeleteSpelling?.(rule.wrong);
        item.append(txt, del);
        memBox.appendChild(item);
      }

      const noteLbl = document.createElement('div');
      noteLbl.className = 'dock-wf-meta';
      const curHost = location.hostname.replace(/^www\./i, '').toLowerCase() || '*';
      noteLbl.textContent = `Site correction (${curHost})`;
      const noteRow = document.createElement('div');
      noteRow.style.cssText = 'display:flex;gap:4px;align-items:center;';
      const noteInp = document.createElement('input');
      noteInp.type = 'text';
      noteInp.className = 'dock-wf-input';
      noteInp.placeholder = 'e.g. Always zoom 100% after drawing';
      const addNoteBtn = document.createElement('button');
      addNoteBtn.type = 'button';
      addNoteBtn.className = 'dock-wf-play';
      addNoteBtn.textContent = 'Save';
      addNoteBtn.onclick = () => {
        const n = noteInp.value.trim();
        if (!n) return;
        this.callbacks.onAddSiteNote?.(curHost, n);
        noteInp.value = '';
      };
      noteRow.append(noteInp, addNoteBtn);
      memBox.append(noteLbl, noteRow);

      for (const sn of mem.siteNotes.slice(0, 6)) {
        const item = document.createElement('div');
        item.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:4px;font-size:9.5px;color:#d4d4d4;';
        const txt = document.createElement('span');
        txt.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        txt.textContent = `[${sn.host === '*' ? 'All' : sn.host}] ${sn.note}`;
        txt.title = txt.textContent;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'dock-link-btn';
        del.textContent = '×';
        del.onclick = () => this.callbacks.onDeleteSiteNote?.(sn.id);
        item.append(txt, del);
        memBox.appendChild(item);
      }

      card.appendChild(memBox);
    }
  }
}
