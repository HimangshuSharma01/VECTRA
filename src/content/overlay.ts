import type { AgentMode, ConfirmRequest, SessionState } from '../shared/types';
import { visualGuide } from './cursor';

const OVERLAY_ROOT_ID = 'vectra-overlay-root';

export interface OverlayCallbacks {
  onSendPrompt: (text: string) => void;
  onToggleVoice: () => void;
  onToggleTts: () => void;
  onStop: () => void;
  onSetMode: (mode: AgentMode) => void;
  onConfirm: (confirmId: string, decision: 'allow' | 'deny' | 'stop') => void;
  onOpenSidePanel: () => void;
  onClearAnnotations: () => void;
  onHide: () => void;
}

export class FloatingOverlay {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private visible = false;
  private minimized = false;
  private inputOpen = false;
  private lastState: SessionState | null = null;
  private callbacks: OverlayCallbacks;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private dragOffset: { x: number; y: number } | null = null;
  private customPos: { left: number; top: number } | null = null;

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
      .wrap {
        position: fixed;
        top: 16px;
        left: 50%;
        transform: translateX(-50%);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        pointer-events: none;
        user-select: none;
      }
      .wrap.hidden { display: none; }
      .capsule {
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 340px;
        max-width: min(620px, 92vw);
        padding: 7px 10px 7px 9px;
        border-radius: 999px;
        background: rgba(0, 0, 0, 0.92);
        border: 1px solid rgba(255, 255, 255, 0.22);
        box-shadow:
          0 16px 44px rgba(0, 0, 0, 0.65),
          0 0 0 1px rgba(255, 255, 255, 0.06) inset;
        backdrop-filter: blur(22px);
        color: #ffffff;
        transition: border-color 180ms ease, box-shadow 180ms ease;
      }
      .capsule[data-status="listening"],
      .capsule[data-status="thinking"],
      .capsule[data-status="acting"],
      .capsule[data-status="guiding"],
      .capsule[data-status="awaiting_confirm"] {
        border-color: rgba(255, 255, 255, 0.78);
        box-shadow: 0 16px 44px rgba(0, 0, 0, 0.72), 0 0 24px rgba(255, 255, 255, 0.22);
      }
      .orb-btn {
        position: relative;
        width: 30px;
        height: 30px;
        flex: 0 0 30px;
        border-radius: 50%;
        border: 0;
        padding: 0;
        cursor: grab;
        background: transparent;
        display: grid;
        place-items: center;
      }
      .orb-btn:active { cursor: grabbing; }
      .orb {
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background: radial-gradient(circle at 30% 30%, #ffffff, #a3a3a3 55%, #171717 100%);
        box-shadow: 0 0 14px rgba(255, 255, 255, 0.38);
      }
      .capsule[data-status="listening"] .orb {
        animation: od-orb-pulse 1.1s ease-in-out infinite;
      }
      .capsule[data-status="thinking"] .orb {
        background: conic-gradient(from 0deg, #ffffff, #262626, #d4d4d4, #000000, #ffffff);
        animation: od-spin 1.1s linear infinite;
      }
      .capsule[data-status="acting"] .orb {
        background: radial-gradient(circle at 30% 30%, #ffffff, #e5e5e5 55%, #262626 100%);
        animation: od-orb-pulse 1.2s ease-in-out infinite;
      }
      .capsule[data-status="guiding"] .orb {
        background: radial-gradient(circle at 30% 30%, #ffffff, #a3a3a3 60%, #000000 100%);
        box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.6);
      }
      .capsule[data-status="awaiting_confirm"] .orb,
      .capsule[data-status="error"] .orb {
        background: radial-gradient(circle at 30% 30%, #ffffff, #737373 55%, #000000 100%);
        animation: od-orb-pulse 0.85s ease-in-out infinite;
      }
      @keyframes od-spin { to { transform: rotate(360deg); } }
      @keyframes od-orb-pulse {
        0%, 100% { transform: scale(1); filter: brightness(1); }
        50% { transform: scale(1.16); filter: brightness(1.22); }
      }
      .caption {
        flex: 1 1 auto;
        min-width: 110px;
        max-width: 290px;
        font-size: 12.5px;
        line-height: 1.25;
        color: #f5f5f5;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        cursor: grab;
      }
      .step-pill {
        font-size: 10px;
        font-weight: 700;
        padding: 2px 6px;
        border-radius: 999px;
        background: #171717;
        color: #ffffff;
        border: 1px solid rgba(255, 255, 255, 0.35);
      }
      .mode-toggle {
        display: inline-flex;
        padding: 2px;
        border-radius: 999px;
        background: #111111;
        border: 1px solid rgba(255, 255, 255, 0.2);
      }
      .mode-btn {
        border: 0;
        background: transparent;
        color: #a3a3a3;
        font-size: 10.5px;
        font-weight: 600;
        padding: 3px 8px;
        border-radius: 999px;
        cursor: pointer;
        transition: all 140ms ease;
      }
      .mode-btn.active,
      .mode-btn.guide.active {
        background: #ffffff;
        color: #000000;
      }
      .icon-btn {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: #141414;
        color: #e5e5e5;
        display: grid;
        place-items: center;
        cursor: pointer;
        padding: 0;
        transition: all 140ms ease;
      }
      .icon-btn:hover { background: #262626; color: #ffffff; border-color: rgba(255, 255, 255, 0.35); }
      .icon-btn.mic.active {
        background: #ffffff;
        color: #000000;
        border-color: #ffffff;
        box-shadow: 0 0 16px rgba(255, 255, 255, 0.55);
      }
      .icon-btn.stop {
        background: #ffffff;
        color: #000000;
        border-color: #ffffff;
      }
      .icon-btn.stop:hover { background: #d4d4d4; color: #000000; }
      .mini-orb {
        pointer-events: auto;
        width: 44px;
        height: 44px;
        border-radius: 50%;
        background: #000000;
        border: 1px solid rgba(255, 255, 255, 0.5);
        display: grid;
        place-items: center;
        cursor: pointer;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
      }
      .drawer {
        pointer-events: auto;
        width: min(500px, 92vw);
        background: rgba(0, 0, 0, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.25);
        border-radius: 16px;
        padding: 10px;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.72);
        backdrop-filter: blur(22px);
        display: flex;
        gap: 8px;
        align-items: center;
      }
      .drawer input {
        flex: 1;
        background: #0d0d0d;
        border: 1px solid rgba(255, 255, 255, 0.24);
        border-radius: 10px;
        padding: 8px 12px;
        color: #ffffff;
        font-size: 13px;
        outline: none;
        font-family: inherit;
      }
      .drawer input:focus { border-color: #ffffff; }
      .send-btn {
        border: 0;
        border-radius: 10px;
        background: #ffffff;
        color: #000000;
        font-weight: 700;
        font-size: 12.5px;
        padding: 8px 14px;
        cursor: pointer;
      }
      .confirm-card {
        pointer-events: auto;
        width: min(460px, 92vw);
        background: rgba(0, 0, 0, 0.96);
        border: 1.5px solid #ffffff;
        border-radius: 16px;
        padding: 12px 14px;
        box-shadow: 0 20px 52px rgba(0, 0, 0, 0.75), 0 0 24px rgba(255, 255, 255, 0.16);
        backdrop-filter: blur(22px);
        color: #ffffff;
      }
      .confirm-head {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        font-weight: 700;
        color: #ffffff;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        margin-bottom: 5px;
      }
      .confirm-body { font-size: 12.5px; line-height: 1.4; color: #e5e5e5; margin-bottom: 10px; }
      .confirm-target {
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-size: 11px;
        color: #ffffff;
        background: #141414;
        border: 1px solid rgba(255, 255, 255, 0.2);
        padding: 4px 8px;
        border-radius: 6px;
        margin-top: 6px;
        word-break: break-word;
      }
      .confirm-actions { display: flex; gap: 8px; justify-content: flex-end; }
      .c-btn {
        border: 1px solid rgba(255, 255, 255, 0.35);
        background: #0d0d0d;
        color: #ffffff;
        font-size: 12px;
        font-weight: 600;
        padding: 6px 12px;
        border-radius: 9px;
        cursor: pointer;
      }
      .c-btn.allow { background: #ffffff; border-color: #ffffff; color: #000000; }
      .c-btn.stop { background: #1a1a1a; border-color: #ffffff; color: #ffffff; }
      .toast {
        pointer-events: none;
        padding: 6px 12px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 600;
        background: #000000;
        border: 1px solid rgba(255, 255, 255, 0.55);
        color: #ffffff;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65);
      }
      .toast.warn,
      .toast.error,
      .toast.ok { border-color: #ffffff; color: #ffffff; }
      .hidden { display: none !important; }
    `;
    shadow.appendChild(style);

    const wrap = document.createElement('div');
    wrap.className = 'wrap hidden';
    wrap.id = 'wrap';
    wrap.innerHTML = `
      <div class="mini-orb hidden" id="miniOrb" title="Expand VECTRA">
        <div class="orb"></div>
      </div>
      <div class="capsule" id="capsule" data-status="idle">
        <button class="orb-btn" id="dragOrb" title="Drag VECTRA (click to minimize)"><div class="orb"></div></button>
        <div class="caption" id="caption" title="Drag to move">Ready — talk or type</div>
        <span class="step-pill hidden" id="stepPill"></span>
        <div class="mode-toggle" role="group" aria-label="Agent mode">
          <button class="mode-btn drive active" id="driveBtn" title="Drive: clicks & types autonomously">Drive</button>
          <button class="mode-btn guide" id="guideBtn" title="Guide: highlights & arrows only">Guide</button>
        </div>
        <button class="icon-btn mic" id="micBtn" title="Voice input (Alt+Shift+Space)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
            <rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/>
          </svg>
        </button>
        <button class="icon-btn" id="ttsBtn" title="Toggle voice replies (chat only when muted)">
          <svg id="ttsOn" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
          </svg>
          <svg id="ttsOff" class="hidden" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>
          </svg>
        </button>
        <button class="icon-btn" id="typeBtn" title="Type command">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h8"/>
          </svg>
        </button>
        <button class="icon-btn stop hidden" id="stopBtn" title="Stop (Esc twice)">
          <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="2" width="12" height="12" rx="2.5"/></svg>
        </button>
        <button class="icon-btn hidden" id="clearAnnBtn" title="Clear guide overlays">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
            <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>
          </svg>
        </button>
        <button class="icon-btn" id="panelBtn" title="Open Side Panel">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
            <rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>
          </svg>
        </button>
        <button class="icon-btn" id="closeBtn" title="Hide capsule (Alt+Shift+D)">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
            <path d="M18 6L6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>
      <form class="drawer hidden" id="inputDrawer">
        <input id="promptInput" type="text" placeholder="Ask VECTRA to do or show something on this page..." autocomplete="off" />
        <button class="send-btn" type="submit">Go</button>
      </form>
      <div class="confirm-card hidden" id="confirmCard"></div>
      <div class="toast hidden" id="toast"></div>
    `;

    shadow.appendChild(wrap);
    document.documentElement.appendChild(host);
    this.host = host;
    this.shadow = shadow;
    this.bindEvents();
  }

  private bindEvents(): void {
    const s = this.shadow!;
    const wrap = s.getElementById('wrap') as HTMLDivElement;
    const dragOrb = s.getElementById('dragOrb') as HTMLButtonElement;
    const caption = s.getElementById('caption') as HTMLDivElement;
    const miniOrb = s.getElementById('miniOrb') as HTMLDivElement;
    const micBtn = s.getElementById('micBtn') as HTMLButtonElement;
    const ttsBtn = s.getElementById('ttsBtn') as HTMLButtonElement;
    const typeBtn = s.getElementById('typeBtn') as HTMLButtonElement;
    const stopBtn = s.getElementById('stopBtn') as HTMLButtonElement;
    const clearAnnBtn = s.getElementById('clearAnnBtn') as HTMLButtonElement;
    const panelBtn = s.getElementById('panelBtn') as HTMLButtonElement;
    const closeBtn = s.getElementById('closeBtn') as HTMLButtonElement;
    const driveBtn = s.getElementById('driveBtn') as HTMLButtonElement;
    const guideBtn = s.getElementById('guideBtn') as HTMLButtonElement;
    const drawer = s.getElementById('inputDrawer') as HTMLFormElement;
    const input = s.getElementById('promptInput') as HTMLInputElement;

    const startDrag = (ev: MouseEvent) => {
      if (ev.button !== 0) return;
      const r = wrap.getBoundingClientRect();
      this.dragOffset = { x: ev.clientX - r.left, y: ev.clientY - r.top };
      wrap.style.transform = 'none';
      wrap.style.left = `${r.left}px`;
      wrap.style.top = `${r.top}px`;
    };
    let dragged = false;
    caption.addEventListener('mousedown', (ev) => {
      dragged = false;
      startDrag(ev);
    });
    dragOrb.addEventListener('mousedown', (ev) => {
      dragged = false;
      startDrag(ev);
    });
    window.addEventListener('mousemove', (ev) => {
      if (!this.dragOffset) return;
      dragged = true;
      const left = Math.max(8, Math.min(window.innerWidth - 120, ev.clientX - this.dragOffset.x));
      const top = Math.max(8, Math.min(window.innerHeight - 60, ev.clientY - this.dragOffset.y));
      this.customPos = { left, top };
      wrap.style.left = `${left}px`;
      wrap.style.top = `${top}px`;
    });
    window.addEventListener('mouseup', () => {
      this.dragOffset = null;
    });
    dragOrb.addEventListener('click', () => {
      if (dragged) return;
      this.minimized = true;
      this.render();
    });
    miniOrb.addEventListener('click', () => {
      this.minimized = false;
      this.render();
    });

    driveBtn.addEventListener('click', () => this.callbacks.onSetMode('drive'));
    guideBtn.addEventListener('click', () => this.callbacks.onSetMode('guide'));
    micBtn.addEventListener('click', () => this.callbacks.onToggleVoice());
    ttsBtn.addEventListener('click', () => this.callbacks.onToggleTts());
    typeBtn.addEventListener('click', () => {
      this.inputOpen = !this.inputOpen;
      this.render();
      if (this.inputOpen) setTimeout(() => input.focus(), 20);
    });
    stopBtn.addEventListener('click', () => this.callbacks.onStop());
    clearAnnBtn.addEventListener('click', () => this.callbacks.onClearAnnotations());
    panelBtn.addEventListener('click', () => this.callbacks.onOpenSidePanel());
    closeBtn.addEventListener('click', () => this.callbacks.onHide());

    drawer.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const val = input.value.trim();
      if (!val) return;
      input.value = '';
      this.inputOpen = false;
      this.callbacks.onSendPrompt(val);
      this.render();
    });

    // Prevent host page hotkeys from firing while user types in VECTRA prompt box
    input.addEventListener('keydown', (ev) => ev.stopPropagation());
    input.addEventListener('keyup', (ev) => ev.stopPropagation());
    input.addEventListener('keypress', (ev) => ev.stopPropagation());
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible) this.ensure();
    visualGuide.setScreenBorder(this.lastState?.status ?? 'idle', visible);
    this.render();
  }

  focusInput(): void {
    this.visible = true;
    this.minimized = false;
    this.inputOpen = true;
    this.ensure();
    this.render();
    const input = this.shadow?.getElementById('promptInput') as HTMLInputElement | null;
    setTimeout(() => input?.focus(), 30);
  }

  updateState(state: SessionState): void {
    this.lastState = state;
    if (state.overlayVisible && !this.visible) {
      this.visible = true;
      this.ensure();
    }
    visualGuide.setScreenBorder(state.status, this.visible);
    this.render();
  }

  showToast(text: string, tone: 'info' | 'warn' | 'error' | 'ok' = 'info'): void {
    this.ensure();
    const wrap = this.shadow?.getElementById('wrap');
    const toast = this.shadow?.getElementById('toast');
    if (!toast || !wrap) return;
    wrap.classList.remove('hidden');
    toast.className = `toast ${tone}`;
    toast.textContent = text;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      toast.className = 'toast hidden';
      if (!this.visible) wrap.classList.add('hidden');
    }, 3200);
  }

  private renderConfirm(req: ConfirmRequest | null): void {
    const card = this.shadow?.getElementById('confirmCard');
    if (!card) return;
    if (!req || this.minimized || !this.visible) {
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

    const actions = document.createElement('div');
    actions.className = 'confirm-actions';

    const stopBtn = document.createElement('button');
    stopBtn.className = 'c-btn stop';
    stopBtn.textContent = 'Stop task';
    stopBtn.onclick = () => this.callbacks.onConfirm(req.id, 'stop');

    const denyBtn = document.createElement('button');
    denyBtn.className = 'c-btn';
    denyBtn.textContent = 'Deny & skip';
    denyBtn.onclick = () => this.callbacks.onConfirm(req.id, 'deny');

    const allowBtn = document.createElement('button');
    allowBtn.className = 'c-btn allow';
    allowBtn.textContent = 'Allow once';
    allowBtn.onclick = () => this.callbacks.onConfirm(req.id, 'allow');

    actions.append(stopBtn, denyBtn, allowBtn);
    card.append(head, body, actions);
  }

  private render(): void {
    if (!this.shadow) return;
    const wrap = this.shadow.getElementById('wrap')!;
    const capsule = this.shadow.getElementById('capsule')!;
    const miniOrb = this.shadow.getElementById('miniOrb')!;
    const caption = this.shadow.getElementById('caption')!;
    const stepPill = this.shadow.getElementById('stepPill')!;
    const driveBtn = this.shadow.getElementById('driveBtn')!;
    const guideBtn = this.shadow.getElementById('guideBtn')!;
    const micBtn = this.shadow.getElementById('micBtn')!;
    const ttsOn = this.shadow.getElementById('ttsOn')!;
    const ttsOff = this.shadow.getElementById('ttsOff')!;
    const stopBtn = this.shadow.getElementById('stopBtn')!;
    const clearAnnBtn = this.shadow.getElementById('clearAnnBtn')!;
    const drawer = this.shadow.getElementById('inputDrawer')!;

    wrap.classList.toggle('hidden', !this.visible);
    if (this.customPos) {
      wrap.style.transform = 'none';
      wrap.style.left = `${this.customPos.left}px`;
      wrap.style.top = `${this.customPos.top}px`;
    }
    miniOrb.classList.toggle('hidden', !this.minimized);
    capsule.classList.toggle('hidden', this.minimized);
    drawer.classList.toggle('hidden', !this.inputOpen || this.minimized || !this.visible);

    const st = this.lastState;
    if (!st) return;

    capsule.setAttribute('data-status', st.status);
    caption.textContent = st.interimTranscript?.trim() || st.caption || 'Ready';
    caption.title = caption.textContent;

    const busy =
      st.status === 'thinking' ||
      st.status === 'acting' ||
      st.status === 'guiding' ||
      st.status === 'awaiting_confirm';
    stopBtn.classList.toggle('hidden', !busy);

    stepPill.classList.toggle('hidden', !busy || st.step <= 0);
    stepPill.textContent = `${st.step}/${st.maxSteps}`;

    driveBtn.classList.toggle('active', st.mode === 'drive');
    guideBtn.classList.toggle('active', st.mode === 'guide');
    micBtn.classList.toggle('active', st.isVoiceActive);
    ttsOn.classList.toggle('hidden', !st.ttsEnabled);
    ttsOff.classList.toggle('hidden', st.ttsEnabled);
    clearAnnBtn.classList.toggle('hidden', st.annotationsCount <= 0);

    this.renderConfirm(st.pendingConfirm);
  }
}
