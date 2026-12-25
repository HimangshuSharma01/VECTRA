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
  private lastState: SessionState | null = null;
  private callbacks: OverlayCallbacks;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private dragStart: { right: number; top: number; clientX: number; clientY: number } | null = null;
  private customPos: { right: number; top: number } | null = null;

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
        top: 50%;
        right: 12px;
        transform: translateY(-50%);
        display: flex;
        flex-direction: row-reverse;
        align-items: center;
        gap: 10px;
        pointer-events: none;
        user-select: none;
      }
      .wrap.hidden { display: none; }
      .capsule {
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        width: 42px;
        padding: 7px 5px;
        border-radius: 999px;
        background: rgba(0, 0, 0, 0.92);
        border: 1px solid rgba(255, 255, 255, 0.24);
        box-shadow:
          0 14px 36px rgba(0, 0, 0, 0.65),
          0 0 0 1px rgba(255, 255, 255, 0.05) inset;
        backdrop-filter: blur(20px);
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
      .mode-toggle {
        display: flex;
        flex-direction: column;
        padding: 2px;
        gap: 2px;
        border-radius: 999px;
        background: #111111;
        border: 1px solid rgba(255, 255, 255, 0.2);
      }
      .mode-btn {
        border: 0;
        background: transparent;
        color: #a3a3a3;
        font-size: 10px;
        font-weight: 700;
        width: 24px;
        height: 22px;
        padding: 0;
        border-radius: 999px;
        cursor: pointer;
        display: grid;
        place-items: center;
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
        <div class="mode-toggle" role="group" aria-label="Agent mode">
          <button class="mode-btn drive active" id="driveBtn" title="Drive: clicks & types autonomously">D</button>
          <button class="mode-btn guide" id="guideBtn" title="Guide: highlights & arrows only">G</button>
        </div>
        <button class="icon-btn mic" id="micBtn" title="Voice input (Alt+Shift+Space)">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
            <rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/>
          </svg>
        </button>
        <button class="icon-btn stop hidden" id="stopBtn" title="Stop (Esc twice)">
          <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="2" width="12" height="12" rx="2.5"/></svg>
        </button>
        <button class="icon-btn" id="panelBtn" title="Open Side Panel">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
            <rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>
          </svg>
        </button>
        <button class="icon-btn" id="closeBtn" title="Close & clear screen">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
            <path d="M18 6L6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>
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
    const miniOrb = s.getElementById('miniOrb') as HTMLDivElement;
    const micBtn = s.getElementById('micBtn') as HTMLButtonElement;
    const stopBtn = s.getElementById('stopBtn') as HTMLButtonElement;
    const panelBtn = s.getElementById('panelBtn') as HTMLButtonElement;
    const closeBtn = s.getElementById('closeBtn') as HTMLButtonElement;
    const driveBtn = s.getElementById('driveBtn') as HTMLButtonElement;
    const guideBtn = s.getElementById('guideBtn') as HTMLButtonElement;

    const startDrag = (ev: MouseEvent) => {
      if (ev.button !== 0) return;
      const r = wrap.getBoundingClientRect();
      const right = Math.max(8, window.innerWidth - r.right);
      this.dragStart = { right, top: r.top, clientX: ev.clientX, clientY: ev.clientY };
      this.customPos = { right, top: r.top };
      wrap.style.transform = 'none';
      wrap.style.left = 'auto';
      wrap.style.bottom = 'auto';
      wrap.style.right = `${right}px`;
      wrap.style.top = `${r.top}px`;
    };
    let dragged = false;
    dragOrb.addEventListener('mousedown', (ev) => {
      dragged = false;
      startDrag(ev);
    });
    window.addEventListener('mousemove', (ev) => {
      if (!this.dragStart) return;
      const dx = ev.clientX - this.dragStart.clientX;
      const dy = ev.clientY - this.dragStart.clientY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragged = true;
      const right = Math.max(8, Math.min(window.innerWidth - 52, this.dragStart.right - dx));
      const top = Math.max(8, Math.min(window.innerHeight - 60, this.dragStart.top + dy));
      this.customPos = { right, top };
      wrap.style.right = `${right}px`;
      wrap.style.top = `${top}px`;
    });
    window.addEventListener('mouseup', () => {
      this.dragStart = null;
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
    stopBtn.addEventListener('click', () => this.callbacks.onStop());
    panelBtn.addEventListener('click', () => this.callbacks.onOpenSidePanel());
    closeBtn.addEventListener('click', () => this.callbacks.onHide());
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible) this.ensure();
    visualGuide.setScreenBorder(this.lastState?.status ?? 'idle', visible);
    this.render();
  }

  focusInput(): void {
    this.callbacks.onOpenSidePanel();
  }

  updateState(state: SessionState): void {
    this.lastState = state;
    if (state.overlayVisible !== this.visible) {
      this.visible = state.overlayVisible;
      if (this.visible) this.ensure();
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
    const voiceHint = document.createElement('div');
    voiceHint.style.cssText = 'font-size:10.5px;color:#a3a3a3;margin-top:6px;';
    voiceHint.textContent = 'Say "Allow", "Deny", or "Stop"';
    body.appendChild(voiceHint);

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
    const dragOrb = this.shadow.getElementById('dragOrb')!;
    const driveBtn = this.shadow.getElementById('driveBtn')!;
    const guideBtn = this.shadow.getElementById('guideBtn')!;
    const micBtn = this.shadow.getElementById('micBtn')!;
    const stopBtn = this.shadow.getElementById('stopBtn')!;

    wrap.classList.toggle('hidden', !this.visible);
    if (this.customPos) {
      wrap.style.transform = 'none';
      wrap.style.left = 'auto';
      wrap.style.bottom = 'auto';
      wrap.style.right = `${this.customPos.right}px`;
      wrap.style.top = `${this.customPos.top}px`;
    }
    miniOrb.classList.toggle('hidden', !this.minimized);
    capsule.classList.toggle('hidden', this.minimized);

    const st = this.lastState;
    if (!st) return;

    capsule.setAttribute('data-status', st.status);
    dragOrb.title = `${st.interimTranscript?.trim() || st.caption || 'Ready'} — drag to move, click to minimize`;

    const busy =
      st.status === 'thinking' ||
      st.status === 'acting' ||
      st.status === 'guiding' ||
      st.status === 'awaiting_confirm';
    stopBtn.classList.toggle('hidden', !busy);

    driveBtn.classList.toggle('active', st.mode === 'drive');
    guideBtn.classList.toggle('active', st.mode === 'guide');
    micBtn.classList.toggle('active', st.isVoiceActive);

    this.renderConfirm(st.pendingConfirm);
  }
}
