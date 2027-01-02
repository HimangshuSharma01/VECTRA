import { computeArrowAndCalloutLayout, type CalloutSide } from '../shared/callout-layout';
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
        min-width: 170px;
        max-width: 300px;
        padding: 10px 12px;
        border-radius: 12px;
        background: rgba(8, 8, 8, 0.96);
        border: 1.5px solid rgba(255, 255, 255, 0.72);
        color: #f5f5f5;
        font: 500 12.5px/1.44 -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(0, 0, 0, 0.9);
        backdrop-filter: blur(18px);
        pointer-events: auto;
      }
      .callout-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 3px;
      }
      .callout-title {
        font-size: 12.5px;
        font-weight: 700;
        color: #ffffff;
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .callout-step {
        display: inline-grid;
        place-items: center;
        min-width: 18px;
        height: 18px;
        padding: 0 4px;
        border-radius: 999px;
        background: #ffffff;
        color: #000000;
        font-size: 10.5px;
        font-weight: 800;
      }
      .callout-close {
        all: unset;
        width: 20px;
        height: 20px;
        flex: 0 0 20px;
        border-radius: 50%;
        display: grid;
        place-items: center;
        color: #a3a3a3;
        font-size: 14px;
        line-height: 1;
        cursor: pointer;
        border: 1px solid rgba(255, 255, 255, 0.22);
      }
      .callout-close:hover {
        background: #ffffff;
        color: #000000;
        border-color: #ffffff;
      }
      .callout-body {
        font-size: 12px;
        color: #e5e5e5;
      }
      svg.arrows {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        pointer-events: none;
        overflow: visible;
      }
      .arrow-halo {
        fill: none;
        stroke: #000000;
        stroke-width: 7;
        stroke-linecap: round;
        opacity: 0.85;
      }
      .arrow-path {
        fill: none;
        stroke: #ffffff;
        stroke-width: 3.2;
        stroke-linecap: round;
        animation: od-draw 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
      }
      @keyframes od-draw {
        from { opacity: 0.15; }
        to { opacity: 1; }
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
        <marker id="od-guide-arrow" markerWidth="10" markerHeight="10" refX="6" refY="5" orient="auto">
          <polygon points="0 1.2, 8.8 5, 0 8.8" fill="#000000" stroke="#ffffff" stroke-width="1.2" />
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
    // Only frame the viewport while actively listening, thinking, acting, guiding, or confirming
    // AND this tab is visible with the overlay active. Never leave a glowing border on background/closed tabs.
    const isActive =
      overlayVisible &&
      !document.hidden &&
      (status === 'listening' ||
        status === 'thinking' ||
        status === 'acting' ||
        status === 'guiding' ||
        status === 'awaiting_confirm');
    if (!isActive) {
      if (this.borderEl) {
        this.borderEl.className = 'screen-border';
        this.borderEl.removeAttribute('data-state');
      }
      return;
    }
    this.ensure();
    if (!this.borderEl) return;
    this.borderEl.setAttribute('data-state', status);
    this.borderEl.className = 'screen-border active';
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

  highlight(
    rect: ElementRect,
    opts: {
      label?: string;
      detail?: string;
      step?: number;
      color?: string;
      calloutPos?: { left: number; top: number };
    } = {}
  ): void {
    this.ensure();
    if (!this.annotationBox) return;

    const hl = document.createElement('div');
    hl.className = 'highlight';
    hl.style.left = `${rect.x - 4}px`;
    hl.style.top = `${rect.y - 4}px`;
    hl.style.width = `${rect.w + 8}px`;
    hl.style.height = `${rect.h + 8}px`;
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

    if (opts.label || opts.detail) {
      this.placeCallout(
        rect,
        {
          title: opts.label,
          body: opts.detail,
          step: opts.step,
          fixedPos: opts.calloutPos,
        },
        false
      );
    }
  }

  arrow(
    targetRect: ElementRect,
    opts: {
      fromSide?: CalloutSide;
      label?: string;
      detail?: string;
      step?: number;
    } = {}
  ): void {
    this.ensure();
    if (!this.svgLayer || !this.annotationBox) return;

    // Render & measure the callout first so arrow + callout share one overlap-proof layout
    // (never covers Compose in top-left, Upgrade in top-right, or fields below "New Message"!).
    let calloutEl: HTMLDivElement | null = null;
    let cw = 230;
    let ch = 64;
    if (opts.label || opts.detail) {
      calloutEl = this.createCalloutElement({
        title: opts.label,
        body: opts.detail,
        step: opts.step,
      });
      calloutEl.style.visibility = 'hidden';
      calloutEl.style.top = '12px';
      calloutEl.style.left = '12px';
      this.annotationBox.appendChild(calloutEl);
      cw = calloutEl.offsetWidth || 230;
      ch = calloutEl.offsetHeight || 64;
    }

    const layout = computeArrowAndCalloutLayout({
      target: targetRect,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      calloutSize: { w: cw, h: ch },
      preferredSide: opts.fromSide,
    });

    const { sx, sy, qx, qy, tx, ty } = layout.arrow;
    const d = `M ${sx} ${sy} Q ${qx} ${qy} ${tx} ${ty}`;
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('class', 'guide-path-group');

    const halo = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    halo.setAttribute('class', 'arrow-halo');
    halo.setAttribute('d', d);
    group.appendChild(halo);

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'arrow-path');
    path.setAttribute('d', d);
    path.setAttribute('marker-end', 'url(#od-arrowhead)');
    group.appendChild(path);

    this.svgLayer.appendChild(group);

    this.highlight(targetRect, { step: opts.step });
    if (calloutEl) {
      calloutEl.style.left = `${layout.callout.left}px`;
      calloutEl.style.top = `${layout.callout.top}px`;
      calloutEl.style.visibility = 'visible';
    }
  }

  annotate(rect: ElementRect, text: string, step?: number, title?: string): void {
    this.ensure();
    this.placeCallout(rect, { title, body: text, step });
  }

  /**
   * Draws a high-contrast directional polyline path overlay (black outline + white core + arrowheads)
   * so traced routes/solutions remain clearly visible on BOTH light (e.g. white maze) and dark surfaces.
   */
  drawPath(
    points: Array<{ x: number; y: number }>,
    opts: { label?: string; arrows?: boolean } = {}
  ): void {
    if (points.length < 2) return;
    this.ensure();
    if (!this.svgLayer || !this.annotationBox) return;

    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('class', 'guide-path-group');

    const d = points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');

    // Outer crisp white halo so the path stands out unmistakably over both black walls and white corridors
    const halo = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    halo.setAttribute('d', d);
    halo.setAttribute('fill', 'none');
    halo.setAttribute('stroke', '#ffffff');
    halo.setAttribute('stroke-width', '6.5');
    halo.setAttribute('stroke-linecap', 'round');
    halo.setAttribute('stroke-linejoin', 'round');
    halo.setAttribute('opacity', '0.94');
    group.appendChild(halo);

    // High-contrast crimson core so solved maze routes are immediately readable
    const core = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    core.setAttribute('d', d);
    core.setAttribute('fill', 'none');
    core.setAttribute('stroke', '#e11d48');
    core.setAttribute('stroke-width', '3');
    core.setAttribute('stroke-linecap', 'round');
    core.setAttribute('stroke-linejoin', 'round');
    group.appendChild(core);

    // Spaced directional arrowheads so dense maze turns stay clean and readable
    if (opts.arrows !== false) {
      let lastArrowX = -999;
      let lastArrowY = -999;
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i]!;
        const b = points[i + 1]!;
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        const isLast = i === points.length - 2;
        if (!isLast && segLen < 24) continue;
        const mx = isLast ? b.x : (a.x + b.x) / 2;
        const my = isLast ? b.y : (a.y + b.y) / 2;
        if (!isLast && Math.hypot(mx - lastArrowX, my - lastArrowY) < 34) continue;
        lastArrowX = mx;
        lastArrowY = my;
        const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        const tri = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        tri.setAttribute('points', '-4.5,-4 5.5,0 -4.5,4');
        tri.setAttribute('fill', '#e11d48');
        tri.setAttribute('stroke', '#ffffff');
        tri.setAttribute('stroke-width', '1.3');
        tri.setAttribute('transform', `translate(${mx.toFixed(1)}, ${my.toFixed(1)}) rotate(${angle.toFixed(1)})`);
        group.appendChild(tri);
      }
    }

    this.svgLayer.appendChild(group);

    // Clear emerald Start dot
    const start = points[0]!;
    const startBadge = document.createElement('div');
    startBadge.className = 'step-badge';
    startBadge.style.left = `${start.x}px`;
    startBadge.style.top = `${start.y}px`;
    startBadge.style.background = '#10b981';
    startBadge.style.color = '#ffffff';
    startBadge.textContent = 'S';
    this.annotationBox.appendChild(startBadge);

    if (opts.label) {
      // Compute full bounding box of the path/maze so the popup sits cleanly OUTSIDE and never blocks the solution!
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      const pad = 16;
      this.placeCallout(
        {
          x: minX - pad,
          y: minY - pad,
          w: maxX - minX + pad * 2,
          h: maxY - minY + pad * 2,
        },
        { title: opts.label },
        true
      );
    }
  }

  private createCalloutElement(opts: {
    title?: string;
    body?: string;
    step?: number;
  }): HTMLDivElement {
    const callout = document.createElement('div');
    callout.className = 'callout';

    const head = document.createElement('div');
    head.className = 'callout-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'callout-title';
    if (opts.step !== undefined) {
      const stepEl = document.createElement('span');
      stepEl.className = 'callout-step';
      stepEl.textContent = String(opts.step);
      titleWrap.appendChild(stepEl);
    }
    if (opts.title) {
      titleWrap.appendChild(document.createTextNode(opts.title));
    }
    head.appendChild(titleWrap);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'callout-close';
    closeBtn.setAttribute('aria-label', 'Close guide note');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.clearAnnotations();
    });
    head.appendChild(closeBtn);
    callout.appendChild(head);

    if (opts.body) {
      const bodyEl = document.createElement('div');
      bodyEl.className = 'callout-body';
      bodyEl.textContent = opts.body;
      callout.appendChild(bodyEl);
    }
    return callout;
  }

  private placeCallout(
    rect: ElementRect,
    opts: {
      title?: string;
      body?: string;
      step?: number;
      fixedPos?: { left: number; top: number };
    },
    avoidCoveringRect = false
  ): void {
    if (!this.annotationBox) return;
    const callout = this.createCalloutElement(opts);

    // Measure first so positioning never clips past any viewport edge
    callout.style.visibility = 'hidden';
    callout.style.top = '12px';
    callout.style.left = '12px';
    this.annotationBox.appendChild(callout);

    const cw = callout.offsetWidth || 220;
    const ch = callout.offsetHeight || 64;
    const margin = 12;
    const gap = avoidCoveringRect ? 24 : 14;
    let top = margin;
    let left = margin;

    if (opts.fixedPos) {
      top = opts.fixedPos.top;
      left = opts.fixedPos.left;
    } else if (avoidCoveringRect) {
      // Pick the first side that keeps the popup completely outside the maze/path bounding box
      const candidates = [
        // Right side (great when a maze sits on the left/center of Docs!)
        { ok: rect.x + rect.w + gap + cw + margin <= window.innerWidth, top: Math.max(margin, Math.min(window.innerHeight - ch - margin, rect.y)), left: rect.x + rect.w + gap },
        // Below (keeps top entrance clearly visible!)
        { ok: rect.y + rect.h + gap + ch + margin <= window.innerHeight, top: rect.y + rect.h + gap, left: Math.max(margin, Math.min(window.innerWidth - cw - margin, rect.x + Math.max(0, (rect.w - cw) / 2))) },
        // Above (only with ample clearance above the top maze wall)
        { ok: rect.y - gap - ch >= margin, top: rect.y - gap - ch, left: Math.max(margin, Math.min(window.innerWidth - cw - margin, rect.x + Math.max(0, (rect.w - cw) / 2))) },
        // Left side
        { ok: rect.x - gap - cw >= margin, top: Math.max(margin, Math.min(window.innerHeight - ch - margin, rect.y)), left: rect.x - gap - cw },
      ];
      const best = candidates.find((c) => c.ok);
      if (best) {
        top = best.top;
        left = best.left;
      } else {
        // Fallback: top-right corner away from the start badge
        top = Math.max(margin, Math.min(window.innerHeight - ch - margin, 68));
        left = Math.max(margin, window.innerWidth - cw - margin);
      }
    } else {
      const spaceLeft = rect.x - margin;
      const spaceRight = window.innerWidth - (rect.x + rect.w) - margin;
      const spaceAbove = rect.y - margin;
      if (spaceLeft < cw * 0.6 && spaceRight >= cw + gap) {
        left = rect.x + rect.w + gap;
        top = Math.max(margin, Math.min(window.innerHeight - ch - margin, rect.y + (rect.h - ch) / 2));
      } else if (spaceRight < cw * 0.6 && spaceLeft >= cw + gap) {
        left = rect.x - cw - gap;
        top = Math.max(margin, Math.min(window.innerHeight - ch - margin, rect.y + (rect.h - ch) / 2));
      } else if (spaceAbove >= ch + gap) {
        top = rect.y - ch - gap;
        left = Math.max(margin, Math.min(window.innerWidth - cw - margin, rect.x));
      } else {
        top = Math.min(window.innerHeight - ch - margin, rect.y + rect.h + gap);
        left = Math.max(margin, Math.min(window.innerWidth - cw - margin, rect.x));
      }
    }

    callout.style.top = `${top}px`;
    callout.style.left = `${left}px`;
    callout.style.visibility = 'visible';
  }

  clearAnnotations(): void {
    if (this.annotationBox) this.annotationBox.innerHTML = '';
    if (this.svgLayer) {
      this.svgLayer.querySelectorAll('path.arrow-path, g.guide-path-group').forEach((n) => n.remove());
    }
    if (this.hideCursorTimer) {
      clearTimeout(this.hideCursorTimer);
      this.hideCursorTimer = null;
    }
    this.cursorEl?.classList.remove('visible');
    if (this.shadow) {
      this.shadow
        .querySelectorAll('.ripple, .typing-halo, .scroll-indicator')
        .forEach((n) => n.remove());
    }
  }
}

export const visualGuide = new VisualGuideLayer();
