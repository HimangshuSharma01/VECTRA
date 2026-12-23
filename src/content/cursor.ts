import type { AgentStatus, ElementRect } from '../shared/types';

const ANNOTATIONS_ROOT_ID = 'vectra-annotations-root';

class VisualGuideLayer {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private borderEl: HTMLDivElement | null = null;
  private cursorEl: HTMLDivElement | null = null;
  private annotationBox: HTMLDivElement | null = null;
  private svgLayer: SVGSVGElement | null = null;
  private cursorX = -100;
  private cursorY = -100;
  private hideCursorTimer: ReturnType<typeof setTimeout> | null = null;

  private ensure(): ShadowRoot {
    if (this.host?.isConnected && this.shadow) return this.shadow;

    const host = document.createElement('div');
    host.id = ANNOTATIONS_ROOT_ID;
    host.style.cssText =
      'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483644;overflow:hidden;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      @property --od-border-angle {
        syntax: '<angle>';
        inherits: false;
        initial-value: 0deg;
      }
      * { box-sizing: border-box; }

      /* Gemini Live-style moving white screen-share border */
      .screen-border {
        position: fixed;
        inset: 0;
        pointer-events: none;
        opacity: 0;
        transition: opacity 260ms ease;
      }
      .screen-border.subtle {
        opacity: 0.45;
      }
      .screen-border.active {
        opacity: 1;
      }
      /* Outer hairline dark contrast backing so white border reads on bright white pages too */
      .screen-border::before {
        content: '';
        position: fixed;
        inset: 0;
        padding: 4px;
        background: conic-gradient(
          from var(--od-border-angle),
          rgba(255, 255, 255, 0.14) 0deg,
          rgba(255, 255, 255, 0.22) 150deg,
          rgba(255, 255, 255, 0.96) 245deg,
          rgba(255, 255, 255, 1) 295deg,
          rgba(255, 255, 255, 0.24) 345deg,
          rgba(255, 255, 255, 0.14) 360deg
        );
        -webkit-mask:
          linear-gradient(#000 0 0) content-box,
          linear-gradient(#000 0 0);
        -webkit-mask-composite: xor;
        mask:
          linear-gradient(#000 0 0) content-box,
          linear-gradient(#000 0 0);
        mask-composite: exclude;
        filter: drop-shadow(0 0 10px rgba(255, 255, 255, 0.65));
        animation: od-border-orbit 3.2s linear infinite;
      }
      /* Soft inner glowing frame (Gemini Live atmosphere, pure white) */
      .screen-border::after {
        content: '';
        position: fixed;
        inset: 0;
        box-shadow:
          inset 0 0 0 1px rgba(0, 0, 0, 0.42),
          inset 0 0 26px rgba(255, 255, 255, 0.22),
          inset 0 0 6px rgba(255, 255, 255, 0.52);
        animation: od-border-breathe 2.4s ease-in-out infinite;
      }
      .screen-border.subtle::before {
        animation-duration: 9s;
        filter: drop-shadow(0 0 4px rgba(255, 255, 255, 0.35));
      }
      .screen-border.subtle::after {
        box-shadow:
          inset 0 0 0 1px rgba(0, 0, 0, 0.28),
          inset 0 0 12px rgba(255, 255, 255, 0.1);
        animation: none;
      }
      .screen-border[data-state="awaiting_confirm"]::before {
        animation-duration: 1.4s;
      }
      .screen-border[data-state="listening"]::before {
        animation-duration: 2.2s;
      }
      @keyframes od-border-orbit {
        from { --od-border-angle: 0deg; }
        to { --od-border-angle: 360deg; }
      }
      @keyframes od-border-breathe {
        0%, 100% { opacity: 0.72; }
        50% { opacity: 1; }
      }

      .agent-cursor {
        position: fixed;
        top: 0;
        left: 0;
        pointer-events: none;
        opacity: 0;
        transition:
          transform 380ms cubic-bezier(0.22, 1, 0.36, 1),
          opacity 220ms ease;
        filter: drop-shadow(0 4px 12px rgba(0, 0, 0, 0.65));
        will-change: transform;
      }
      .agent-cursor.visible { opacity: 1; }
      .agent-cursor-tag {
        position: absolute;
        left: 18px;
        top: 18px;
        padding: 3px 8px;
        border-radius: 999px;
        background: #000000;
        border: 1px solid rgba(255, 255, 255, 0.55);
        color: #ffffff;
        font: 600 11px/1.2 -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
        letter-spacing: 0.01em;
        white-space: nowrap;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
      }
      .ripple {
        position: fixed;
        border-radius: 999px;
        border: 2.5px solid #ffffff;
        background: rgba(255, 255, 255, 0.16);
        box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55);
        pointer-events: none;
        transform: translate(-50%, -50%) scale(0.2);
        animation: od-ripple 560ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
      @keyframes od-ripple {
        0% { width: 16px; height: 16px; opacity: 1; transform: translate(-50%, -50%) scale(0.4); }
        100% { width: 64px; height: 64px; opacity: 0; transform: translate(-50%, -50%) scale(1.1); }
      }
      .typing-halo {
        position: fixed;
        border: 2px solid #ffffff;
        border-radius: 8px;
        box-shadow:
          0 0 0 2px rgba(0, 0, 0, 0.65),
          0 0 22px rgba(255, 255, 255, 0.45);
        pointer-events: none;
        animation: od-fadeout 900ms ease forwards;
      }
      @keyframes od-fadeout {
        0% { opacity: 1; }
        70% { opacity: 0.9; }
        100% { opacity: 0; }
      }
      .annotations {
        position: fixed;
        inset: 0;
        pointer-events: none;
      }
      .highlight {
        position: fixed;
        border: 2.5px solid #ffffff;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.08);
        box-shadow:
          0 0 0 2px rgba(0, 0, 0, 0.72),
          0 0 28px rgba(255, 255, 255, 0.45);
        animation: od-pulse 1.8s ease-in-out infinite;
      }
      @keyframes od-pulse {
        0%, 100% { box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.72), 0 0 18px rgba(255, 255, 255, 0.35); }
        50% { box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.85), 0 0 36px rgba(255, 255, 255, 0.72); }
      }
      .step-badge {
        position: fixed;
        min-width: 24px;
        height: 24px;
        padding: 0 6px;
        border-radius: 999px;
        background: #ffffff;
        color: #000000;
        border: 1.5px solid #000000;
        font: 700 12px/21px -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
        text-align: center;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.55);
        transform: translate(-50%, -50%);
      }
      .callout {
        position: fixed;
        max-width: 280px;
        padding: 9px 13px;
        border-radius: 12px;
        background: rgba(0, 0, 0, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.45);
        color: #ffffff;
        font: 500 12.5px/1.42 -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
        backdrop-filter: blur(14px);
      }
      .callout strong {
        color: #ffffff;
        margin-right: 5px;
      }
      svg.arrows {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        pointer-events: none;
        overflow: visible;
      }
      .arrow-path {
        fill: none;
        stroke: #ffffff;
        stroke-width: 3.5;
        stroke-linecap: round;
        filter: drop-shadow(0 0 3px rgba(0, 0, 0, 0.9)) drop-shadow(0 0 10px rgba(255, 255, 255, 0.55));
        animation: od-draw 520ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
      }
      @keyframes od-draw {
        from { stroke-dashoffset: 320; opacity: 0.2; }
        to { stroke-dashoffset: 0; opacity: 1; }
      }
      .scroll-indicator {
        position: fixed;
        left: 50%;
        padding: 6px 14px;
        border-radius: 999px;
        background: rgba(0, 0, 0, 0.92);
        border: 1px solid rgba(255, 255, 255, 0.4);
        color: #ffffff;
        font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
        transform: translateX(-50%);
        animation: od-fadeout 750ms ease forwards;
      }
    `;
    shadow.appendChild(style);

    const border = document.createElement('div');
    border.className = 'screen-border';
    shadow.appendChild(border);
    this.borderEl = border;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'arrows');
    svg.innerHTML = `
      <defs>
        <marker id="od-arrowhead" markerWidth="11" markerHeight="11" refX="8" refY="5.5" orient="auto">
          <polygon points="0 1, 10 5.5, 0 10" fill="#ffffff" stroke="#000000" stroke-width="0.8" />
        </marker>
      </defs>
    `;
    shadow.appendChild(svg);
    this.svgLayer = svg;

    const box = document.createElement('div');
    box.className = 'annotations';
    shadow.appendChild(box);
    this.annotationBox = box;

    const cursor = document.createElement('div');
    cursor.className = 'agent-cursor';
    cursor.innerHTML = `
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
        <path d="M4 3L19.5 11.2L12.6 13.4L9.8 20.5L4 3Z" fill="#ffffff" stroke="#000000" stroke-width="1.8" stroke-linejoin="round"/>
      </svg>
      <div class="agent-cursor-tag">VECTRA</div>
    `;
    shadow.appendChild(cursor);
    this.cursorEl = cursor;

    document.documentElement.appendChild(host);
    this.host = host;
    this.shadow = shadow;
    return shadow;
  }

  setScreenBorder(status: AgentStatus, overlayVisible: boolean): void {
    const isActive =
      status === 'listening' ||
      status === 'thinking' ||
      status === 'acting' ||
      status === 'guiding' ||
      status === 'awaiting_confirm';
    if (!isActive && !overlayVisible) {
      if (this.borderEl) {
        this.borderEl.className = 'screen-border';
        this.borderEl.removeAttribute('data-state');
      }
      return;
    }
    this.ensure();
    if (!this.borderEl) return;
    this.borderEl.setAttribute('data-state', status);
    this.borderEl.className = isActive ? 'screen-border active' : 'screen-border subtle';
  }

  async moveTo(x: number, y: number, label = 'VECTRA'): Promise<void> {
    this.ensure();
    if (!this.cursorEl) return;
    if (this.hideCursorTimer) clearTimeout(this.hideCursorTimer);

    const tag = this.cursorEl.querySelector('.agent-cursor-tag');
    if (tag) tag.textContent = label;

    const clampedX = Math.max(4, Math.min(window.innerWidth - 10, x));
    const clampedY = Math.max(4, Math.min(window.innerHeight - 10, y));

    if (this.cursorX < 0) {
      this.cursorEl.style.transition = 'opacity 200ms ease';
      this.cursorEl.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
      void this.cursorEl.offsetWidth;
      this.cursorEl.style.transition =
        'transform 380ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease';
    }

    this.cursorEl.classList.add('visible');
    this.cursorEl.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
    this.cursorX = clampedX;
    this.cursorY = clampedY;

    await new Promise((r) => setTimeout(r, 340));

    this.hideCursorTimer = setTimeout(() => {
      this.cursorEl?.classList.remove('visible');
    }, 3500);
  }

  clickRipple(x: number, y: number): void {
    const shadow = this.ensure();
    const ring = document.createElement('div');
    ring.className = 'ripple';
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    shadow.appendChild(ring);
    setTimeout(() => ring.remove(), 600);
  }

  typingHalo(rect: ElementRect): void {
    const shadow = this.ensure();
    const halo = document.createElement('div');
    halo.className = 'typing-halo';
    halo.style.left = `${rect.x - 4}px`;
    halo.style.top = `${rect.y - 4}px`;
    halo.style.width = `${rect.w + 8}px`;
    halo.style.height = `${rect.h + 8}px`;
    shadow.appendChild(halo);
    setTimeout(() => halo.remove(), 950);
  }

  scrollIndicator(direction: string): void {
    const shadow = this.ensure();
    const badge = document.createElement('div');
    badge.className = 'scroll-indicator';
    badge.style.top = direction === 'up' || direction === 'top' ? '88px' : `${window.innerHeight - 54}px`;
    badge.textContent = `Scrolling ${direction}`;
    shadow.appendChild(badge);
    setTimeout(() => badge.remove(), 780);
  }

  highlight(rect: ElementRect, opts: { label?: string; step?: number; color?: string } = {}): void {
    this.ensure();
    if (!this.annotationBox) return;

    const hl = document.createElement('div');
    hl.className = 'highlight';
    hl.style.left = `${rect.x - 5}px`;
    hl.style.top = `${rect.y - 5}px`;
    hl.style.width = `${rect.w + 10}px`;
    hl.style.height = `${rect.h + 10}px`;
    if (opts.color) {
      hl.style.borderColor = opts.color;
    }
    this.annotationBox.appendChild(hl);

    if (opts.step !== undefined) {
      const badge = document.createElement('div');
      badge.className = 'step-badge';
      badge.style.left = `${Math.max(16, rect.x - 4)}px`;
      badge.style.top = `${Math.max(16, rect.y - 4)}px`;
      badge.textContent = String(opts.step);
      this.annotationBox.appendChild(badge);
    }

    if (opts.label) {
      this.placeCallout(rect, opts.label, opts.step);
    }
  }

  arrow(
    targetRect: ElementRect,
    opts: { fromSide?: 'top' | 'bottom' | 'left' | 'right'; label?: string; step?: number } = {}
  ): void {
    this.ensure();
    if (!this.svgLayer) return;

    const cx = targetRect.x + targetRect.w / 2;
    const cy = targetRect.y + targetRect.h / 2;
    const side =
      opts.fromSide ??
      (targetRect.y > 220
        ? 'top'
        : targetRect.x > 260
          ? 'left'
          : targetRect.x + targetRect.w < window.innerWidth - 260
            ? 'right'
            : 'bottom');

    let sx = cx;
    let sy = cy;
    let tx = cx;
    let ty = cy;
    let qx = cx;
    let qy = cy;

    const len = 110;
    if (side === 'top') {
      tx = cx;
      ty = Math.max(12, targetRect.y - 8);
      sx = cx - 44;
      sy = Math.max(16, ty - len);
      qx = cx + 18;
      qy = (sy + ty) / 2;
    } else if (side === 'bottom') {
      tx = cx;
      ty = Math.min(window.innerHeight - 12, targetRect.y + targetRect.h + 8);
      sx = cx + 44;
      sy = Math.min(window.innerHeight - 16, ty + len);
      qx = cx - 18;
      qy = (sy + ty) / 2;
    } else if (side === 'left') {
      tx = Math.max(12, targetRect.x - 8);
      ty = cy;
      sx = Math.max(16, tx - len - 20);
      sy = cy - 36;
      qx = (sx + tx) / 2;
      qy = cy + 16;
    } else {
      tx = Math.min(window.innerWidth - 12, targetRect.x + targetRect.w + 8);
      ty = cy;
      sx = Math.min(window.innerWidth - 16, tx + len + 20);
      sy = cy - 36;
      qx = (sx + tx) / 2;
      qy = cy + 16;
    }

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'arrow-path');
    path.setAttribute('d', `M ${sx} ${sy} Q ${qx} ${qy} ${tx} ${ty}`);
    path.setAttribute('stroke-dasharray', '320');
    path.setAttribute('marker-end', 'url(#od-arrowhead)');
    this.svgLayer.appendChild(path);

    this.highlight(targetRect, { label: opts.label, step: opts.step });
  }

  annotate(rect: ElementRect, text: string, step?: number): void {
    this.ensure();
    this.placeCallout(rect, text, step);
  }

  private placeCallout(rect: ElementRect, text: string, step?: number): void {
    if (!this.annotationBox) return;
    const callout = document.createElement('div');
    callout.className = 'callout';
    if (step !== undefined) {
      const strong = document.createElement('strong');
      strong.textContent = `${step}.`;
      callout.appendChild(strong);
    }
    callout.appendChild(document.createTextNode(text));

    const preferBelow = rect.y + rect.h + 78 < window.innerHeight;
    const top = preferBelow ? rect.y + rect.h + 12 : Math.max(12, rect.y - 68);
    const left = Math.max(12, Math.min(window.innerWidth - 292, rect.x));
    callout.style.top = `${top}px`;
    callout.style.left = `${left}px`;
    this.annotationBox.appendChild(callout);
  }

  clearAnnotations(): void {
    if (this.annotationBox) this.annotationBox.innerHTML = '';
    if (this.svgLayer) {
      this.svgLayer.querySelectorAll('path.arrow-path').forEach((n) => n.remove());
    }
  }
}

export const visualGuide = new VisualGuideLayer();
