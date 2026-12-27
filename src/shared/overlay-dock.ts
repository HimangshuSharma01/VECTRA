// Pure viewport dock geometry helper for VECTRA's draggable AssistiveTouch / Dynamic Island.
// Determines whether the pill expands as a top-center notch, vertically upwards (right-bottom / left-bottom),
// vertically downwards (right-top / left-top), or horizontally (open middle areas).

export type DockZone =
  | 'top-notch'
  | 'right-top'
  | 'right-bottom'
  | 'left-top'
  | 'left-bottom'
  | 'horizontal';

export interface DockAnchor {
  zone: DockZone;
  orientation: 'notch' | 'vertical-up' | 'vertical-down' | 'horizontal';
  align: 'center' | 'right' | 'left';
  /** CSS offsets in px (only the relevant edge pair is populated so growth goes into open space!) */
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

export const DOT_SIZE = 46;
export const EDGE_THRESHOLD_X = 110;
export const TOP_NOTCH_MAX_Y = 78;

export function computeDockZone(
  centerX: number,
  centerY: number,
  viewportW: number,
  viewportH: number
): DockZone {
  const vw = Math.max(320, viewportW);
  const vh = Math.max(320, viewportH);

  // Top-center notch zone (MacBook / Dynamic Island bezel feel)
  if (centerY <= TOP_NOTCH_MAX_Y && centerX >= vw * 0.28 && centerX <= vw * 0.72) {
    return 'top-notch';
  }

  // Rightmost edge: expand vertically (downwards near top, upwards near bottom/middle-bottom)
  if (vw - centerX <= EDGE_THRESHOLD_X) {
    return centerY < vh * 0.48 ? 'right-top' : 'right-bottom';
  }

  // Leftmost edge: mirror vertically so nothing ever clips left
  if (centerX <= EDGE_THRESHOLD_X) {
    return centerY < vh * 0.48 ? 'left-top' : 'left-bottom';
  }

  return 'horizontal';
}

export function computeDockAnchor(opts: {
  rectLeft: number;
  rectTop: number;
  rectWidth: number;
  rectHeight: number;
  viewportW: number;
  viewportH: number;
  /** Extra right-side gap to stay clear of Chrome's overlay/classic vertical scrollbar */
  scrollbarInset?: number;
}): DockAnchor {
  const vw = Math.max(320, opts.viewportW);
  const vh = Math.max(320, opts.viewportH);
  const sb = Math.max(0, opts.scrollbarInset ?? 0);
  const margin = 10;
  const rightMargin = Math.max(margin, sb + 10);

  const cx = opts.rectLeft + opts.rectWidth / 2;
  const cy = opts.rectTop + opts.rectHeight / 2;
  const zone = computeDockZone(cx, cy, vw, vh);

  if (zone === 'top-notch') {
    return {
      zone,
      orientation: 'notch',
      align: 'center',
      top: 0,
    };
  }

  if (zone === 'right-top') {
    return {
      zone,
      orientation: 'vertical-down',
      align: 'right',
      right: rightMargin,
      top: clamp(Math.round(opts.rectTop), margin, Math.max(margin, vh - DOT_SIZE - margin)),
    };
  }

  if (zone === 'right-bottom') {
    const rawBottom = Math.round(vh - (opts.rectTop + opts.rectHeight));
    return {
      zone,
      orientation: 'vertical-up',
      align: 'right',
      right: rightMargin,
      bottom: clamp(rawBottom, margin, Math.max(margin, vh - DOT_SIZE - margin)),
    };
  }

  if (zone === 'left-top') {
    return {
      zone,
      orientation: 'vertical-down',
      align: 'left',
      left: margin,
      top: clamp(Math.round(opts.rectTop), margin, Math.max(margin, vh - DOT_SIZE - margin)),
    };
  }

  if (zone === 'left-bottom') {
    const rawBottom = Math.round(vh - (opts.rectTop + opts.rectHeight));
    return {
      zone,
      orientation: 'vertical-up',
      align: 'left',
      left: margin,
      bottom: clamp(rawBottom, margin, Math.max(margin, vh - DOT_SIZE - margin)),
    };
  }

  // Open middle area: expand horizontally from whichever side keeps it fully visible
  const top = clamp(Math.round(opts.rectTop), margin, Math.max(margin, vh - DOT_SIZE - margin));
  const alignRight = cx > vw * 0.55;
  if (alignRight) {
    const rawRight = Math.round(vw - (opts.rectLeft + opts.rectWidth));
    return {
      zone,
      orientation: 'horizontal',
      align: 'right',
      right: clamp(rawRight, rightMargin, Math.max(rightMargin, vw - DOT_SIZE - margin)),
      top,
    };
  }
  return {
    zone,
    orientation: 'horizontal',
    align: 'left',
    left: clamp(Math.round(opts.rectLeft), margin, Math.max(margin, vw - DOT_SIZE - rightMargin)),
    top,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
