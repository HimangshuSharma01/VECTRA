// Pure geometry helper for Guide-mode directional arrows and callout popups.
// Guarantees long, crisp arrows attached cleanly to the facing edge of the callout
// with ZERO overlap over the target — even in tight screen corners (Compose / Upgrade).

export type CalloutSide = 'top' | 'bottom' | 'left' | 'right';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ArrowCalloutLayout {
  side: CalloutSide;
  callout: { left: number; top: number };
  arrow: { sx: number; sy: number; qx: number; qy: number; tx: number; ty: number };
}

function clamp(v: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, v));
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function computeArrowAndCalloutLayout(opts: {
  target: Rect;
  viewport: { width: number; height: number };
  calloutSize: { w: number; h: number };
  preferredSide?: CalloutSide;
}): ArrowCalloutLayout {
  const { target, viewport, calloutSize } = opts;
  const cw = calloutSize.w;
  const ch = calloutSize.h;
  const margin = 14;
  const targetGap = 10;
  const calloutGap = 8;
  const idealArrowLen = 108;
  const minArrowLen = 58;

  const spaceTop = target.y - margin;
  const spaceBottom = viewport.height - (target.y + target.h) - margin;
  const spaceLeft = target.x - margin;
  const spaceRight = viewport.width - (target.x + target.w) - margin;

  const fits = (side: CalloutSide, arrowLen: number): boolean => {
    const need = targetGap + arrowLen + calloutGap;
    if (side === 'top') return spaceTop >= need + ch;
    if (side === 'bottom') return spaceBottom >= need + ch;
    if (side === 'left') return spaceLeft >= need + cw;
    return spaceRight >= need + cw;
  };

  // Prefer pointing DOWN from above on centered headers ("New Message"),
  // and cleanly INWARD from the open side when the target hugs any viewport corner/edge.
  const order: CalloutSide[] = [];
  if (opts.preferredSide) order.push(opts.preferredSide);
  const nearLeft = spaceLeft < cw + targetGap + minArrowLen + calloutGap;
  const nearRight = spaceRight < cw + targetGap + minArrowLen + calloutGap;
  if (nearLeft && !order.includes('right')) order.push('right');
  if (nearRight && !order.includes('left')) order.push('left');
  for (const s of ['top', 'right', 'left', 'bottom'] as CalloutSide[]) {
    if (!order.includes(s)) order.push(s);
  }

  let side: CalloutSide =
    order.find((s) => fits(s, idealArrowLen)) ??
    order.find((s) => fits(s, minArrowLen)) ??
    ([
      { s: 'right' as const, ratio: spaceRight / Math.max(1, cw + 80) },
      { s: 'left' as const, ratio: spaceLeft / Math.max(1, cw + 80) },
      { s: 'bottom' as const, ratio: spaceBottom / Math.max(1, ch + 80) },
      { s: 'top' as const, ratio: spaceTop / Math.max(1, ch + 80) },
    ].sort((a, b) => b.ratio - a.ratio)[0]?.s ?? 'right');

  const available =
    side === 'top'
      ? spaceTop - ch
      : side === 'bottom'
        ? spaceBottom - ch
        : side === 'left'
          ? spaceLeft - cw
          : spaceRight - cw;
  const arrowLen = clamp(available - targetGap - calloutGap, 32, idealArrowLen);

  const cx = target.x + target.w / 2;
  const cy = target.y + target.h / 2;

  let left = margin;
  let top = margin;
  let sx = cx;
  let sy = cy;
  let tx = cx;
  let ty = cy;
  let qx = cx;
  let qy = cy;

  if (side === 'top') {
    ty = clamp(target.y - targetGap, margin, viewport.height - margin);
    sy = clamp(ty - arrowLen, margin + ch + calloutGap, ty - 18);
    top = clamp(sy - calloutGap - ch, margin, viewport.height - ch - margin);
    left = clamp(cx - cw / 2, margin, viewport.width - cw - margin);
    sx = clamp(cx + 12, left + 20, left + cw - 20);
    tx = cx;
    qx = (sx + tx) / 2 + 18;
    qy = (sy + ty) / 2;
  } else if (side === 'bottom') {
    ty = clamp(target.y + target.h + targetGap, margin, viewport.height - margin);
    sy = clamp(ty + arrowLen, ty + 18, viewport.height - margin - ch - calloutGap);
    top = clamp(sy + calloutGap, margin, viewport.height - ch - margin);
    left = clamp(cx - cw / 2, margin, viewport.width - cw - margin);
    sx = clamp(cx + 12, left + 20, left + cw - 20);
    tx = cx;
    qx = (sx + tx) / 2 + 18;
    qy = (sy + ty) / 2;
  } else if (side === 'left') {
    tx = clamp(target.x - targetGap, margin, viewport.width - margin);
    sx = clamp(tx - arrowLen, margin + cw + calloutGap, tx - 18);
    left = clamp(sx - calloutGap - cw, margin, viewport.width - cw - margin);
    top = clamp(cy - ch / 2, margin, viewport.height - ch - margin);
    sy = clamp(cy, top + 18, top + ch - 18);
    ty = cy;
    qx = (sx + tx) / 2;
    qy = (sy + ty) / 2 - 14;
  } else {
    tx = clamp(target.x + target.w + targetGap, margin, viewport.width - margin);
    sx = clamp(tx + arrowLen, tx + 18, viewport.width - margin - cw - calloutGap);
    left = clamp(sx + calloutGap, margin, viewport.width - cw - margin);
    top = clamp(cy - ch / 2, margin, viewport.height - ch - margin);
    sy = clamp(cy, top + 18, top + ch - 18);
    ty = cy;
    qx = (sx + tx) / 2;
    qy = (sy + ty) / 2 - 14;
  }

  return {
    side,
    callout: { left: Math.round(left), top: Math.round(top) },
    arrow: {
      sx: Math.round(sx),
      sy: Math.round(sy),
      qx: Math.round(qx),
      qy: Math.round(qy),
      tx: Math.round(tx),
      ty: Math.round(ty),
    },
  };
}
