import { computeDockAnchor, type DockAnchor } from '../shared/overlay-dock';
import { getProactiveSuggestion } from '../shared/suggestions';
import type { AgentMode, ConfirmRequest, SessionState } from '../shared/types';
import { visualGuide } from './cursor';

const OVERLAY_ROOT_ID = 'vectra-overlay-root';
const SUGGEST_PEEK_MS = 2000;
const HOVER_COLLAPSE_MS = 260;

export interface OverlayCallbacks {
  onSendPrompt: (text: string) => void;
  onToggleVoice: () => void;
  onToggleTts: () => void;
  onToggleQuiet: () => void;
  onStop: () => void;
  onSetMode: (mode: AgentMode) => void;
  onConfirm: (confirmId: string, decision: 'allow' | 'deny' | 'stop') => void;
  onOpenSidePanel: () => void;
  onClearAnnotations: () => void;
  onHide: () => void;
  onDockChange?: (anchor: DockAnchor) => void;
}

const ICON_MIC_ON =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/></svg>';
const ICON_MIC_OFF =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M9 9v3a3 3 0 0 0 5.1 2.1"/><path d="M15 9V5a3 3 0 0 0-5.7-1.3"/><path d="M19 10a7 7 0 0 1-1 3.6"/><path d="M5 10a7 7 0 0 0 9.6 6.5"/></svg>';
const ICON_QUIET =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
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

  private dragStart: {
    anchorLeft: number;
    anchorTop: number;
    clientX: number;
    clientY: number;
  } | null = null;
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

  private suggestOpen = false;
  private suggestPeeking = false;
  private peekedHosts = new Set<string>();
  private dismissedSuggestHosts = new Set<string>();
  private lastHost = '';

  private lastShellKey = '';
  private lastMessagesSig = '';
  private lastMetaSig = '';

  constructor(callbacks: OverlayCallbacks) {
    this.callbacks = callbacks;
  }

  private ensure(): void {
    if (this.host?.isConnected && this.shadow) return;

    const host = document.createElement('div');
    host.id = OVERLAY_ROOT_ID;
    host.style.cssText =
      'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;font-family:-apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      *, *::before, *::after { box-sizing: border-box; }
      .anchor {
        position: fixed;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 8px;
        pointer-events: none;
        user-select: none;
      }
      .anchor.align-left { align-items: flex-start; }
      .anchor.align-center {
        left: 50%;
        transform: translateX(-50%);
        align-items: center;
      }
      .anchor.flow-down { flex-direction: column-reverse; }
      .anchor.dragging { transform: none !important; right: auto !important; bottom: auto !important; }
      .anchor.chat-docked {
        right: 16px !important;
        bottom: 16px !important;
        left: auto !important;
        top: auto !important;
        transform: none !important;
        align-items: flex-end !important;
        flex-direction: column !important;
      }
      .anchor.hidden { display: none !important; }

      .dock-row {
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

      /* Monochrome OLED surface shared across dot / notch / pill / vertical / running / chat dock */
      .surface {
        pointer-events: auto;
        background: rgba(8, 8, 8, 0.96);
        color: #f5f5f5;
        border: 1.5px solid rgba(255, 255, 255, 0.22);
        box-shadow: 0 14px 40px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(0, 0, 0, 0.9);
        backdrop-filter: blur(22px);
        overflow: hidden;
        transition:
          width 260ms cubic-bezier(0.22, 1, 0.36, 1),
          height 260ms cubic-bezier(0.22, 1, 0.36, 1),
          border-radius 240ms cubic-bezier(0.22, 1, 0.36, 1),
          border-color 180ms ease,
          box-shadow 220ms ease;
      }
      .surface[data-active="true"] {
        border-color: rgba(255, 255, 255, 0.72);
        box-shadow: 0 16px 46px rgba(0, 0, 0, 0.74), 0 0 22px rgba(255, 255, 255, 0.18);
      }

      /* Idle AssistiveTouch circle / Android punch-hole camera dot */
      .surface.dot {
        width: 46px;
        height: 46px;
        border-radius: 50%;
        display: grid;
        place-items: center;
        cursor: grab;
        background: radial-gradient(circle at 50% 50%, rgba(28,28,28,0.96) 0%, rgba(6,6,6,0.98) 72%);
      }
      .surface.dot:active { cursor: grabbing; }
      .surface.dot:hover {
        border-color: rgba(255, 255, 255, 0.68);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.72), 0 0 16px rgba(255, 255, 255, 0.24);
      }
      .dot-ring {
        width: 32px;
        height: 32px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.2);
        display: grid;
        place-items: center;
        background: rgba(255, 255, 255, 0.04);
        pointer-events: none;
      }

      /* Top-center idle MacBook / Dynamic Island Notch */
      .surface.dot-notch {
        width: 122px;
        height: 28px;
        border-radius: 0 0 18px 18px;
        border-top: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        cursor: grab;
        background: #050505;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.7);
      }
      .surface.dot-notch:active { cursor: grabbing; }
      .surface.dot-notch .orb { width: 12px; height: 12px; }
      .notch-label {
        font-size: 9.5px;
        font-weight: 700;
        letter-spacing: 0.1em;
        color: #d4d4d4;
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

      /* Compact floating bottom-right chatbot dock (does NOT cover the whole screen) */
      .surface.chat {
        width: 338px;
        max-width: 92vw;
        height: 420px;
        max-height: 62vh;
        border-radius: 20px;
        display: flex;
        flex-direction: column;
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
      .orb {
        width: 18px;
        height: 18px;
        border-radius: 50%;
        background: radial-gradient(circle at 32% 30%, #ffffff 0%, #c8c8c8 28%, #454545 60%, #0d0d0d 100%);
        box-shadow: 0 0 10px rgba(255, 255, 255, 0.44), inset 0 0 4px rgba(255, 255, 255, 0.65);
      }
      .surface.dot .orb { width: 16px; height: 16px; }
      .surface[data-status="listening"] .orb,
      .surface[data-status="acting"] .orb,
      .surface[data-status="guiding"] .orb { animation: v-pulse 1.2s ease-in-out infinite; }
      .surface[data-status="thinking"] .orb {
        background: conic-gradient(from 0deg, #ffffff, #262626, #d4d4d4, #000000, #ffffff);
        animation: v-spin 1.05s linear infinite;
      }
      .surface[data-status="awaiting_confirm"] .orb,
      .surface[data-status="error"] .orb { animation: v-pulse 0.8s ease-in-out infinite; }
      @keyframes v-spin { to { transform: rotate(360deg); } }
      @keyframes v-pulse {
        0%, 100% { transform: scale(1); box-shadow: 0 0 8px rgba(255,255,255,0.42); }
        50% { transform: scale(1.16); box-shadow: 0 0 16px rgba(255,255,255,0.86); }
      }

      .brand {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.06em;
        color: #f5f5f5;
        cursor: grab;
        white-space: nowrap;
      }
      .meta {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        line-height: 1.22;
      }
      .meta-title {
        font-size: 11px;
        font-weight: 600;
        color: #ffffff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .meta-sub {
        font-size: 9.5px;
        color: #a3a3a3;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .mode-chip {
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: #141414;
        color: #d4d4d4;
        border-radius: 999px;
        height: 24px;
        min-width: 24px;
        font-size: 10px;
        font-weight: 800;
        cursor: pointer;
        padding: 0 6px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
        transition: all 140ms ease;
      }
      .mode-chip:hover { background: #ffffff; color: #000000; border-color: #ffffff; }
      .mode-chip.guide { background: rgba(255, 255, 255, 0.16); color: #ffffff; border-color: rgba(255,255,255,0.5); }

      .icon-btn {
        width: 26px;
        height: 26px;
        flex: 0 0 26px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.2);
        background: #141414;
        color: #e5e5e5;
        display: grid;
        place-items: center;
        cursor: pointer;
        padding: 0;
        transition: all 140ms ease;
      }
      .icon-btn:hover { background: #262626; color: #ffffff; border-color: rgba(255,255,255,0.5); }
      .icon-btn.mic.active,
      .icon-btn.quiet.active { background: #ffffff; color: #000000; border-color: #ffffff; }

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

      /* Floating bottom-right chatbot interior */
      .chat-head {
        display: flex;
        align-items: center;
        gap: 7px;
        padding: 10px 10px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        flex: 0 0 auto;
      }
      .chat-plan {
        padding: 5px 12px;
        font-size: 10px;
        color: #d4d4d4;
        background: rgba(255, 255, 255, 0.04);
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
      .chat-body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 10px 10px 6px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        user-select: text;
      }
      .chat-body::-webkit-scrollbar { width: 4px; }
      .chat-body::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.18); border-radius: 99px; }
      .chat-empty {
        margin: auto;
        text-align: center;
        font-size: 11.5px;
        color: #8a8a8a;
        line-height: 1.45;
        padding: 0 18px;
      }
      .msg {
        max-width: 88%;
        font-size: 11.5px;
        line-height: 1.38;
        padding: 7px 10px;
        border-radius: 13px;
        word-break: break-word;
      }
      .msg.user {
        align-self: flex-end;
        background: #ffffff;
        color: #000000;
        font-weight: 500;
        border-bottom-right-radius: 4px;
      }
      .msg.assistant {
        align-self: flex-start;
        background: rgba(255, 255, 255, 0.08);
        color: #f0f0f0;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-bottom-left-radius: 4px;
      }
      .msg.action {
        align-self: flex-start;
        font-size: 10.5px;
        color: #a3a3a3;
        background: rgba(255, 255, 255, 0.03);
        border: 1px dashed rgba(255, 255, 255, 0.18);
        padding: 4px 8px;
        border-radius: 999px;
      }
      .msg.system {
        align-self: center;
        font-size: 10.5px;
        color: #a3a3a3;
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

      .chat-foot {
        padding: 8px 10px 10px;
        border-top: 1px solid rgba(255, 255, 255, 0.1);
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
        padding: 2px 8px;
        border-radius: 999px;
        cursor: pointer;
      }
      .chat-sugg-toggle:hover { color: #ffffff; border-color: rgba(255,255,255,0.45); }
      .chat-form {
        display: flex;
        align-items: center;
        gap: 6px;
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.2);
        border-radius: 999px;
        padding: 4px 5px 4px 6px;
      }
      .chat-form:focus-within { border-color: rgba(255, 255, 255, 0.62); }
      .chat-input {
        flex: 1;
        min-width: 0;
        border: 0;
        outline: 0;
        background: transparent;
        color: #ffffff;
        font-size: 12px;
        user-select: text;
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
    const s = this.shadow!;
    const anchor = s.getElementById('anchor') as HTMLDivElement;
    const surface = s.getElementById('surface') as HTMLDivElement;
    const suggestPop = s.getElementById('suggestPop') as HTMLDivElement;
    const suggestArrow = s.getElementById('suggestArrow') as HTMLButtonElement;

    surface.addEventListener('mouseenter', () => {
      this.hoveringIsland = true;
      this.clearCollapseTimer();
      if (!this.chatOpen && !this.isBusy() && !this.dragging) {
        this.render();
      }
    });
    surface.addEventListener('mouseleave', () => {
      this.hoveringIsland = false;
      this.scheduleCollapse();
    });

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

    window.addEventListener('mousemove', (ev) => {
      if (!this.dragStart || this.chatOpen) return;
      const dx = ev.clientX - this.dragStart.clientX;
      const dy = ev.clientY - this.dragStart.clientY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        this.didDrag = true;
        this.dragging = true;
        anchor.classList.add('dragging');
      }
      if (!this.dragging) return;
      const { vw, vh } = getViewportMetrics();
      const left = Math.max(8, Math.min(vw - 56, this.dragStart.anchorLeft + dx));
      const top = Math.max(0, Math.min(vh - 56, this.dragStart.anchorTop + dy));
      anchor.style.left = `${left}px`;
      anchor.style.top = `${top}px`;
      anchor.style.right = 'auto';
      anchor.style.bottom = 'auto';
    });

    window.addEventListener('mouseup', () => {
      if (!this.dragStart) return;
      const wasDragging = this.dragging;
      this.dragStart = null;
      this.dragging = false;
      if (wasDragging) {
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
        anchor.classList.remove('dragging');
        this.lastShellKey = '';
        this.callbacks.onDockChange?.(this.dockAnchor);
        this.render();
      }
    });

    window.addEventListener('resize', () => {
      if (this.chatOpen || !this.visible) return;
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
    });
  }

  private applyAnchorPosition(anchor: HTMLDivElement, isChat: boolean): void {
    anchor.classList.toggle('chat-docked', isChat);
    anchor.classList.toggle('align-left', !isChat && this.dockAnchor.align === 'left');
    anchor.classList.toggle('align-center', !isChat && this.dockAnchor.align === 'center');
    const flowDown =
      !isChat &&
      (this.dockAnchor.orientation === 'notch' ||
        this.dockAnchor.orientation === 'vertical-down');
    anchor.classList.toggle('flow-down', flowDown);
    anchor.classList.toggle('orient-vertical-up', !isChat && this.dockAnchor.orientation === 'vertical-up');
    anchor.classList.toggle('orient-vertical-down', !isChat && this.dockAnchor.orientation === 'vertical-down');

    if (isChat || this.dragging) return;
    anchor.style.left = this.dockAnchor.left !== undefined ? `${this.dockAnchor.left}px` : '';
    anchor.style.right = this.dockAnchor.right !== undefined ? `${this.dockAnchor.right}px` : '';
    anchor.style.top = this.dockAnchor.top !== undefined ? `${this.dockAnchor.top}px` : '';
    anchor.style.bottom = this.dockAnchor.bottom !== undefined ? `${this.dockAnchor.bottom}px` : '';
  }

  private isBusy(): boolean {
    const st = this.lastState;
    if (!st) return false;
    return (
      st.isVoiceActive ||
      st.status === 'listening' ||
      st.status === 'thinking' ||
      st.status === 'acting' ||
      st.status === 'guiding' ||
      st.status === 'awaiting_confirm'
    );
  }

  private startDrag(ev: MouseEvent): void {
    if (ev.button !== 0 || !this.shadow || this.chatOpen) return;
    this.didDrag = false;
    const anchor = this.shadow.getElementById('anchor') as HTMLDivElement;
    const r = anchor.getBoundingClientRect();
    this.dragStart = {
      anchorLeft: r.left,
      anchorTop: r.top,
      clientX: ev.clientX,
      clientY: ev.clientY,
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

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible) {
      this.ensure();
      const { scrollbarInset } = getViewportMetrics();
      if (this.dockAnchor.right !== undefined) {
        this.dockAnchor = {
          ...this.dockAnchor,
          right: Math.max(18, scrollbarInset + 10),
        };
      }
      this.maybeAutoPeekSuggestion();
    } else {
      this.clearCollapseTimer();
      this.clearSuggestPeek();
      this.tapExpanded = false;
      this.chatOpen = false;
      this.suggestOpen = false;
      this.suggestPeeking = false;
      this.inputFocused = false;
    }
    visualGuide.setScreenBorder(this.lastState?.status ?? 'idle', visible);
    this.render();
  }

  focusInput(): void {
    this.visible = true;
    this.chatOpen = true;
    this.suggestOpen = false;
    this.suggestPeeking = false;
    this.clearSuggestPeek();
    this.ensure();
    this.render();
    setTimeout(() => {
      (this.shadow?.getElementById('chatInput') as HTMLInputElement | null)?.focus();
    }, 30);
  }

  updateState(state: SessionState): void {
    this.lastState = state;
    if (!this.dragging && state.dockAnchor) {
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
      if (this.visible) {
        this.ensure();
        this.maybeAutoPeekSuggestion();
      } else {
        this.chatOpen = false;
        this.tapExpanded = false;
        this.suggestOpen = false;
        this.suggestPeeking = false;
        this.clearSuggestPeek();
      }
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
    voiceHint.textContent = 'Say "Allow", "Deny", or "Stop"';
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
    const busy = this.isBusy();
    const modelTag = shortModelLabel(st.activeModel);

    const sub = surface.querySelector('#chatSub');
    if (sub) {
      sub.textContent = st.quietMode
        ? 'Quiet · say "Hey Vectra"'
        : st.isVoiceActive
          ? `Listening · ${modelTag}`
          : busy
            ? `${st.caption || st.status} · ${modelTag}`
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
      micBtn.className = `icon-btn mic${st.isVoiceActive ? ' active' : ''}`;
      micBtn.innerHTML = st.isVoiceActive ? ICON_MIC_ON : ICON_MIC_OFF;
    }
    const quietBtn = surface.querySelector('#quietBtn') as HTMLButtonElement | null;
    if (quietBtn) {
      quietBtn.className = `icon-btn quiet${st.quietMode ? ' active' : ''}`;
      quietBtn.title = st.quietMode
        ? 'Quiet Mode ON — click or say "Hey Vectra" to resume'
        : 'Quiet Mode — stay silent until you say "Hey Vectra"';
    }
    const actionBtn = surface.querySelector('#chatActionBtn') as HTMLButtonElement | null;
    if (actionBtn) {
      actionBtn.innerHTML = busy ? ICON_STOP : ICON_SEND;
      actionBtn.title = busy ? 'Stop task' : 'Send command';
      actionBtn.type = busy ? 'button' : 'submit';
    }

    const planBar = surface.querySelector('#chatPlan') as HTMLDivElement | null;
    if (planBar) {
      if (st.planSteps.length > 1) {
        const doneCount = st.planSteps.filter((p) => p.done).length;
        const current = st.planSteps.find((p) => !p.done) ?? st.planSteps[st.planSteps.length - 1];
        planBar.classList.remove('hidden');
        planBar.innerHTML = `<span class="chat-plan-step"></span><span>${doneCount}/${st.planSteps.length}</span>`;
        planBar.querySelector('.chat-plan-step')!.textContent = (current?.text ?? '').replace(
          /\{\{VECTRA_(OTP|PHONE|EMAIL)_\d+\}\}/g,
          '[ENCRYPTED $1]'
        );
      } else {
        planBar.classList.add('hidden');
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
        empty.textContent = 'Ask VECTRA to drive this page, open tabs simultaneously, or guide you.';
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
          el.textContent = item.text.replace(/^\[Voice\]\s*/i, '');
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
    const expanded = this.hoveringIsland || this.tapExpanded || st.isVoiceActive;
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
    const metaSig = `${shellKey}|${st.mode}|${st.isVoiceActive}|${Boolean(st.quietMode)}|${modelTag}|${stepText}|${st.caption}`;

    if (shellKey !== this.lastShellKey || (shellKind !== 'chat' && metaSig !== this.lastMetaSig)) {
      this.lastShellKey = shellKey;
      this.lastMetaSig = metaSig;
      this.lastMessagesSig = '';
      surface.innerHTML = '';

      if (shellKind === 'dot') {
        surface.innerHTML =
          orient === 'notch'
            ? `<span class="orb"></span><span class="notch-label">${st.quietMode ? 'QUIET' : 'VECTRA'}</span>`
            : '<div class="dot-ring"><span class="orb"></span></div>';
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
          <button class="icon-btn mic${st.isVoiceActive ? ' active' : ''}" id="micBtn" type="button" title="Toggle mic">${st.isVoiceActive ? ICON_MIC_ON : ICON_MIC_OFF}</button>
          <button class="icon-btn quiet${st.quietMode ? ' active' : ''}" id="quietBtn" type="button" title='${st.quietMode ? 'Quiet Mode ON — click or say "Hey Vectra"' : 'Quiet Mode — stay silent until "Hey Vectra"'}'>${ICON_QUIET}</button>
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
          <button class="icon-btn mic${st.isVoiceActive ? ' active' : ''}" id="micBtn" type="button" title="Toggle mic">${st.isVoiceActive ? ICON_MIC_ON : ICON_MIC_OFF}</button>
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
            <button class="icon-btn quiet${st.quietMode ? ' active' : ''}" id="quietBtn" type="button" title="Quiet Mode — stay silent until you say Hey Vectra">${ICON_QUIET}</button>
            <button class="icon-btn" id="sidePanelBtn" type="button" title="Open Action Live, Workflows & Settings">${ICON_POPOUT}</button>
            <button class="icon-btn" id="minBtn" type="button" title="Collapse to AssistiveTouch button">${ICON_MIN}</button>
            <button class="icon-btn" id="closeBtn" type="button" title="Close & clear screen">${ICON_CLOSE}</button>
          </div>
          <div class="chat-plan hidden" id="chatPlan"></div>
          <div class="chat-body" id="chatBody"></div>
          <div class="chat-foot">
            <button class="chat-sugg-toggle hidden" id="chatSuggToggle" type="button">Suggestions</button>
            <form class="chat-form" id="chatForm">
              <button class="icon-btn mic" id="micBtn" type="button" title="Toggle voice"></button>
              <input class="chat-input" id="chatInput" type="text" placeholder="Ask VECTRA anything..." autocomplete="off" />
              <button class="send-btn" id="chatActionBtn" type="submit" title="Send command"></button>
            </form>
          </div>
        `;
      }

      surface.querySelector('#dragOrb')?.addEventListener('mousedown', (ev) => this.startDrag(ev as MouseEvent));
      surface.querySelector('#dragBrand')?.addEventListener('mousedown', (ev) => this.startDrag(ev as MouseEvent));
      surface.querySelector('#modeBtn')?.addEventListener('click', () => {
        this.callbacks.onSetMode(this.lastState?.mode === 'guide' ? 'drive' : 'guide');
      });
      surface.querySelector('#micBtn')?.addEventListener('click', () => this.callbacks.onToggleVoice());
      surface.querySelector('#quietBtn')?.addEventListener('click', () => this.callbacks.onToggleQuiet());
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
        this.tapExpanded = false;
        this.inputFocused = false;
        this.render();
      });
      surface.querySelector('#sidePanelBtn')?.addEventListener('click', () => {
        this.callbacks.onOpenSidePanel();
      });
      surface.querySelector('#closeBtn')?.addEventListener('click', () => this.callbacks.onHide());
      surface.querySelector('#chatSuggToggle')?.addEventListener('click', () => {
        this.clearSuggestPeek();
        this.suggestPeeking = false;
        this.suggestOpen = !this.suggestOpen;
        this.renderSuggestUI();
      });
      surface.querySelector('#chatActionBtn')?.addEventListener('click', (ev) => {
        if (this.isBusy()) {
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
        if (this.isBusy()) return;
        const val = (chatInput?.value ?? '').trim();
        if (!val) return;
        if (chatInput) chatInput.value = '';
        this.callbacks.onSendPrompt(val);
      });
    }

    if (shellKind === 'chat') {
      this.renderChatContents(surface, st);
    }

    this.renderSuggestUI();
    this.renderConfirm(st.pendingConfirm);
  }
}
