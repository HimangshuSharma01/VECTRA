import { planCanvasShapesLayout } from './media';
import type { DrawShapeSpec } from './types';

export interface ExcalidrawElementLike {
  id: string;
  type: 'rectangle' | 'ellipse' | 'diamond' | 'arrow' | 'line' | 'text' | 'freedraw';
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: 'hachure' | 'cross-hatch' | 'solid';
  strokeWidth: number;
  strokeStyle: 'solid' | 'dashed' | 'dotted';
  roughness: number;
  opacity: number;
  groupIds: string[];
  frameId: null;
  index: string;
  roundness: { type: number } | null;
  seed: number;
  version: number;
  versionNonce: number;
  isDeleted: boolean;
  boundElements: Array<{ id: string; type: 'text' | 'arrow' }> | null;
  updated: number;
  link: null;
  locked: boolean;
  // Shape-specific optional fields
  points?: Array<[number, number]>;
  lastCommittedPoint?: null;
  startBinding?: null;
  endBinding?: null;
  startArrowhead?: 'arrow' | 'dot' | 'bar' | 'triangle' | null;
  endArrowhead?: 'arrow' | 'dot' | 'bar' | 'triangle' | null;
  elbowed?: boolean;
  text?: string;
  rawText?: string;
  fontSize?: number;
  fontFamily?: number;
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  containerId?: string | null;
  originalText?: string;
  autoResize?: boolean;
  lineHeight?: number;
  pressures?: number[];
  simulatePressure?: boolean;
}

export interface ExcalidrawClipboardPayload {
  type: 'excalidraw/clipboard';
  elements: ExcalidrawElementLike[];
  files: Record<string, never>;
}

export type PresetDiagramKind = 'p-vs-np' | 'ml-types' | 'system-arch';

/**
 * Detects requests to frame, center, zoom-to-fit, or navigate to existing drawings or images
 * on an infinite canvas (e.g. Excalidraw):
 *   - "fit everything", "zoom to fit", "drag it to visible area", "show the whole drawing" -> 'fit'
 *   - "go to the Mona Lisa painting", "center the image", "focus on the photo" -> 'selection'
 * Returns null if the prompt is asking to create/draw something new or perform unrelated work.
 */
export function isCanvasViewFitIntent(prompt: string): 'fit' | 'selection' | null {
  const clean = prompt.trim().replace(/\s+/g, ' ');
  if (!clean) return null;
  if (
    /\b(?:draw|create|sketch|make|generate|add|paste|copy|search|open|delete|remove|clear|erase|write)\b/i.test(
      clean
    ) &&
    !/\b(?:zoom\s+to\s+fit|fit\s+(?:it|everything|all|diagram|drawing)|can(?:'t|not)\s+see|not\s+visible|drag\s+(?:it|me)\s+(?:to|into|up))\b/i.test(
      clean
    )
  ) {
    return null;
  }

  // Whole-canvas framing requests
  if (
    /\b(?:zoom\s+to\s+fit|fit\s+(?:to\s+screen|to\s+view|everything|all|it|the\s+(?:diagram|drawing|canvas|chart|flowchart|scene))|show\s+(?:me\s+)?(?:the\s+)?(?:whole|entire|full|complete)\s+(?:diagram|drawing|canvas|chart|flowchart|scene|output|thing)|center\s+(?:the\s+)?(?:diagram|drawing|canvas|chart|flowchart|everything|all)|(?:can'?t|cannot|don'?t)\s+see\s+(?:it|what\s+you\s+drew|the\s+(?:diagram|drawing|image|picture|painting|output))|drag\s+(?:it|me|the\s+(?:diagram|drawing|canvas|view))\s+(?:up|down|left|right|into|to|back).{0,32}(?:visible|view|screen|center)|bring\s+(?:it|everything|the\s+(?:diagram|drawing|output))\s+(?:into|to)\s+(?:view|the\s+visible\s+area|center)|make\s+(?:it|the\s+(?:diagram|drawing|output))\s+visible)\b/i.test(
      clean
    )
  ) {
    return 'fit';
  }

  // Focusing / going to a specific pasted image, painting, or object on the canvas
  if (
    /\b(?:go\s+to|focus\s+on|zoom\s+(?:to|in\s+on|on)|center|show\s+me|bring|find|scroll\s+(?:me\s+)?to|move\s+(?:me\s+)?to|pan\s+to|navigate\s+to|where\s+is)\s+(?:the\s+|that\s+|my\s+)?(?:mona\s+lisa|painting|picture|photo|image|pic|drawing|diagram|flowchart|selection)\b/i.test(
      clean
    )
  ) {
    return 'selection';
  }

  return null;
}

export function isExcalidrawUrl(url?: string): boolean {
  if (!url) return false;
  return /(?:^|\.)excalidraw\.com(?:\/|$|\?)/i.test(url.replace(/^https?:\/\//i, ''));
}

/**
 * Detects fast 0-token commands to delete/clear the active Excalidraw / whiteboard canvas
 * ("delete it", "clear it", "clear canvas", "erase everything", "clear the screen", etc.),
 * without hijacking non-canvas deletions like "delete this email" or "delete the tab".
 */
export function isCanvasClearIntent(prompt: string): boolean {
  const clean = prompt.trim().replace(/\s+/g, ' ');
  if (!clean) return false;
  if (
    /\b(?:email|mail|gmail|message|msg|chat|dm|tab|window|workflow|macro|skill|file|pdf|folder|comment|post|tweet|recipient|history|note|bookmark|account|draft|item\s+from\s+cart)\b/i.test(
      clean
    )
  ) {
    return false;
  }
  return /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:delete|clear|remove|erase|wipe|reset)\s+(?:it|that|this|all|everything|the\s+(?:drawing|diagram|canvas|shapes?|box|boxes|circle|circles|ellipse|ellipses|rectangle|rectangles|whiteboard|sketch|scene|board|screen|output|thing|one|whole\s+thing))(?:\s+(?:please|now|for\s+me|completely|all))?[.!?]*$/i.test(
    clean
  );
}

/**
 * Detects unambiguous preset diagram requests on Excalidraw so they execute locally
 * (~150ms, 0 LLM tokens, mathematically nested labels) instead of slow multi-turn LLM drawing.
 */
export function matchPresetDiagramIntent(prompt: string): PresetDiagramKind | null {
  const clean = prompt.trim().replace(/\s+/g, ' ');
  if (!clean) return null;
  if (/\b(?:add\s+another|alongside|next\s+to\s+it|keep\s+the\s+(?:old|previous)|don'?t\s+(?:delete|remove|clear))\b/i.test(clean)) {
    return null;
  }
  if (
    /\b(?:draw|make|create|sketch|show|redraw|fix|replace|build|put|generate|render)\b/i.test(clean) &&
    /\bp\s*(?:vs\.?|versus|and|=|in)\s*np\b/i.test(clean)
  ) {
    return 'p-vs-np';
  }
  if (
    /\b(?:draw|make|create|sketch|redraw|build|generate)\b/i.test(clean) &&
    /\b(?:types\s+of\s+machine\s+learning|machine\s+learning\s+types|ml\s+types)\b/i.test(clean)
  ) {
    return 'ml-types';
  }
  return null;
}

function makeSeed(i: number): number {
  return (104729 + i * 7919) >>> 0;
}

function makeIndex(i: number): string {
  // Valid simple fractional-like sortable index strings accepted by Excalidraw
  const alpha = 'abcdefghijklmnopqrstuvwxyz';
  const hi = alpha[Math.floor(i / 26) % 26] ?? 'a';
  const lo = alpha[i % 26] ?? 'a';
  return `a${hi}${lo}`;
}

function makeId(prefix: string, i: number, now: number): string {
  return `vectra-${prefix}-${now.toString(36)}-${i}`;
}

function estimateTextBox(text: string, fontSize: number): { w: number; h: number } {
  const lines = text.split('\n');
  const maxChars = Math.max(1, ...lines.map((l) => l.length));
  const w = Math.max(fontSize * 1.4, Math.round(maxChars * fontSize * 0.62));
  const h = Math.max(fontSize * 1.25, Math.round(lines.length * fontSize * 1.25));
  return { w, h };
}

/**
 * Compiles VECTRA's normalized DrawShapeSpec[] (0..1000 viewport coords) into a genuine
 * native Excalidraw clipboard scene (`type: "excalidraw/clipboard"`).
 *
 * Pasting this JSON via ClipboardEvent('paste') creates 100% editable, hand-drawn
 * Excalidraw rectangles, ellipses, diamonds, arrows, and non-overlapping text labels
 * instantaneously (~40ms) with ZERO synthetic pointer drag errors or stray hotkeys.
 */
export function buildExcalidrawClipboardPayload(
  shapes: DrawShapeSpec[],
  viewportWidth: number,
  viewportHeight: number,
  now = Date.now()
): ExcalidrawClipboardPayload {
  const vw = Math.max(480, viewportWidth || 1280);
  const vh = Math.max(360, viewportHeight || 720);
  const toX = (nx: number) => Math.round((Math.max(0, Math.min(1000, nx)) / 1000) * vw);
  const toY = (ny: number) => Math.round((Math.max(0, Math.min(1000, ny)) / 1000) * vh);

  const layout = planCanvasShapesLayout(shapes);
  // Precompute pixel bounding boxes of closed shapes so standalone labels (e.g. bottom "Matrix"
  // caption) never overlap an ellipse/rectangle border line!
  const closedBoxesPx: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const it of layout) {
    const s = it.shape;
    if (
      (s.kind === 'rectangle' || s.kind === 'ellipse' || s.kind === 'diamond') &&
      s.x1 !== undefined &&
      s.y1 !== undefined &&
      s.x2 !== undefined &&
      s.y2 !== undefined
    ) {
      const lx = toX(Math.min(s.x1, s.x2));
      const ty = toY(Math.min(s.y1, s.y2));
      const rx = toX(Math.max(s.x1, s.x2));
      const by = toY(Math.max(s.y1, s.y2));
      closedBoxesPx.push({ x: lx, y: ty, w: Math.max(24, rx - lx), h: Math.max(24, by - ty) });
    }
  }
  const nudgeTextOffShapeRims = (tx: number, ty: number, tw: number, th: number): number => {
    let nextY = ty;
    const tCenterX = tx + tw / 2;
    const rimPad = 14;
    for (const box of closedBoxesPx) {
      if (tCenterX < box.x - 16 || tCenterX > box.x + box.w + 16) continue;
      // Overlapping the bottom edge (e.g. "Matrix" touching outer ellipse bottom border) -> place cleanly BELOW
      const bottomRim = box.y + box.h;
      if (nextY < bottomRim + rimPad && nextY + th > bottomRim - rimPad) {
        nextY = Math.round(bottomRim + 22);
        continue;
      }
      // Overlapping the top edge -> nudge cleanly ABOVE
      if (nextY < box.y + rimPad && nextY + th > box.y - rimPad) {
        nextY = Math.max(8, Math.round(box.y - th - 18));
      }
    }
    return nextY;
  };
  const elements: ExcalidrawElementLike[] = [];
  let seq = 0;

  const baseEl = (
    id: string,
    type: ExcalidrawElementLike['type'],
    x: number,
    y: number,
    width: number,
    height: number
  ): ExcalidrawElementLike => {
    seq++;
    return {
      id,
      type,
      x,
      y,
      width,
      height,
      angle: 0,
      strokeColor: '#1e1e1e',
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 1,
      opacity: 100,
      groupIds: [],
      frameId: null,
      index: makeIndex(seq),
      roundness:
        type === 'rectangle' || type === 'diamond'
          ? { type: 3 }
          : type === 'ellipse' || type === 'arrow' || type === 'line'
            ? { type: 2 }
            : null,
      seed: makeSeed(seq),
      version: 1,
      versionNonce: makeSeed(seq + 37),
      isDeleted: false,
      boundElements: null,
      updated: now,
      link: null,
      locked: false,
    };
  };

  for (const item of layout) {
    const { shape, labelMode, labelX, labelY } = item;

    if (shape.kind === 'stroke' && shape.points && shape.points.length >= 2) {
      const pxPts = shape.points.map(([px, py]) => [toX(px), toY(py)] as [number, number]);
      const origin = pxPts[0]!;
      const rel = pxPts.map(([px, py]) => [px - origin[0], py - origin[1]] as [number, number]);
      const xs = rel.map((p) => p[0]);
      const ys = rel.map((p) => p[1]);
      const w = Math.max(4, Math.max(...xs) - Math.min(...xs));
      const h = Math.max(4, Math.max(...ys) - Math.min(...ys));
      const el = baseEl(makeId('free', seq, now), 'freedraw', origin[0], origin[1], w, h);
      el.points = rel;
      el.pressures = [];
      el.simulatePressure = true;
      el.lastCommittedPoint = null;
      el.roundness = null;
      elements.push(el);
      continue;
    }

    if (shape.x1 === undefined || shape.y1 === undefined) continue;

    if (shape.kind === 'text') {
      const text = shape.label?.trim();
      if (!text) continue;
      const fontSize = 22;
      const box = estimateTextBox(text, fontSize);
      const tx = toX(shape.x1) - Math.round(box.w / 2);
      const rawTy = toY(shape.y1) - Math.round(box.h / 2);
      const ty = nudgeTextOffShapeRims(tx, rawTy, box.w, box.h);
      const el = baseEl(makeId('txt', seq, now), 'text', tx, ty, box.w, box.h);
      el.strokeWidth = 1;
      el.roughness = 0;
      el.text = text;
      el.rawText = text;
      el.originalText = text;
      el.fontSize = fontSize;
      el.fontFamily = 5; // Excalifont / Virgil hand-drawn
      el.textAlign = 'center';
      el.verticalAlign = 'middle';
      el.containerId = null;
      el.autoResize = true;
      el.lineHeight = 1.25;
      elements.push(el);
      continue;
    }

    if (shape.x2 === undefined || shape.y2 === undefined) continue;

    if (shape.kind === 'arrow' || shape.kind === 'line') {
      const sx = toX(shape.x1);
      const sy = toY(shape.y1);
      const ex = toX(shape.x2);
      const ey = toY(shape.y2);
      const dx = ex - sx;
      const dy = ey - sy;
      const el = baseEl(
        makeId(shape.kind, seq, now),
        shape.kind,
        sx,
        sy,
        Math.abs(dx) || 1,
        Math.abs(dy) || 1
      );
      el.points = [
        [0, 0],
        [dx, dy],
      ];
      el.lastCommittedPoint = null;
      el.startBinding = null;
      el.endBinding = null;
      el.startArrowhead = null;
      el.endArrowhead = shape.kind === 'arrow' ? 'arrow' : null;
      if (shape.kind === 'arrow') el.elbowed = false;
      elements.push(el);
      continue;
    }

    // Closed shapes: rectangle | ellipse | diamond
    if (shape.kind === 'stroke') continue;
    const x1 = toX(Math.min(shape.x1, shape.x2));
    const y1 = toY(Math.min(shape.y1, shape.y2));
    const x2 = toX(Math.max(shape.x1, shape.x2));
    const y2 = toY(Math.max(shape.y1, shape.y2));
    const w = Math.max(24, x2 - x1);
    const h = Math.max(24, y2 - y1);
    const shapeId = makeId(shape.kind, seq, now);
    const el = baseEl(shapeId, shape.kind, x1, y1, w, h);

    if (shape.kind === 'rectangle' || shape.kind === 'ellipse') {
      // Keep multi-shape inner nodes opaque white so crossing arrows stay legible;
      // keep single added boundary shapes transparent so they never hide existing drawings underneath!
      el.backgroundColor = labelMode === 'bound' && shapes.length > 1 ? '#ffffff' : 'transparent';
    }

    if (labelMode === 'bound' && shape.label?.trim()) {
      const text = shape.label.trim();
      const fontSize = Math.max(14, Math.min(24, Math.round(Math.min(w, h) * 0.22)));
      const box = estimateTextBox(text, fontSize);
      const textId = makeId('btxt', seq, now);
      el.boundElements = [{ id: textId, type: 'text' }];
      elements.push(el);

      const tEl = baseEl(
        textId,
        'text',
        Math.round(x1 + (w - box.w) / 2),
        Math.round(y1 + (h - box.h) / 2),
        box.w,
        box.h
      );
      tEl.strokeWidth = 1;
      tEl.roughness = 0;
      tEl.text = text;
      tEl.rawText = text;
      tEl.originalText = text;
      tEl.fontSize = fontSize;
      tEl.fontFamily = 5;
      tEl.textAlign = 'center';
      tEl.verticalAlign = 'middle';
      tEl.containerId = shapeId;
      tEl.autoResize = true;
      tEl.lineHeight = 1.25;
      elements.push(tEl);
      continue;
    }

    elements.push(el);

    if (labelMode === 'top_standalone' && shape.label?.trim()) {
      const text = shape.label.trim();
      const rawCy = labelY !== undefined ? toY(labelY) : Math.round(y1 + Math.max(26, h * 0.14));
      const bandPx = Math.max(20, (rawCy - y1) * 2);
      const fontSize = Math.max(15, Math.min(24, Math.round(bandPx * 0.56)));
      const box = estimateTextBox(text, fontSize);
      const cx = labelX !== undefined ? toX(labelX) : Math.round(x1 + w / 2);
      // Keep top standalone label comfortably inside the upper rim (never grazing the top stroke!)
      const minTopY = y1 + 16;
      const cy = Math.max(minTopY + Math.round(box.h / 2), rawCy);
      const tEl = baseEl(
        makeId('otxt', seq, now),
        'text',
        Math.round(x1 + (w - box.w) / 2),
        Math.round(cy - box.h / 2),
        box.w,
        box.h
      );
      // Keep horizontally centered inside the enclosing outer shape regardless of labelX nudge
      void cx;
      tEl.strokeWidth = 1;
      tEl.roughness = 0;
      tEl.text = text;
      tEl.rawText = text;
      tEl.originalText = text;
      tEl.fontSize = fontSize;
      tEl.fontFamily = 5;
      tEl.textAlign = 'center';
      tEl.verticalAlign = 'middle';
      tEl.containerId = null;
      tEl.autoResize = true;
      tEl.lineHeight = 1.25;
      elements.push(tEl);
    }
  }

  return {
    type: 'excalidraw/clipboard',
    elements,
    files: {},
  };
}

/**
 * Studio-grade, mathematically aligned preset diagram specs (0..1000 viewport coords).
 * Executed locally with zero LLM latency or coordinate drift for instant live demos.
 */
export function buildPresetShapes(kind: PresetDiagramKind): {
  title: string;
  shapes: DrawShapeSpec[];
} {
  if (kind === 'p-vs-np') {
    return {
      title: 'P vs NP Venn Diagram',
      shapes: [
        { kind: 'ellipse', x1: 270, y1: 150, x2: 730, y2: 810, label: 'NP' },
        { kind: 'ellipse', x1: 380, y1: 420, x2: 620, y2: 700, label: 'P' },
        { kind: 'text', x1: 500, y1: 870, label: 'Is P = NP? (Open Problem)' },
      ],
    };
  }

  if (kind === 'ml-types') {
    return {
      title: 'Machine Learning Types',
      shapes: [
        { kind: 'rectangle', x1: 360, y1: 160, x2: 640, y2: 275, label: 'Machine Learning' },
        { kind: 'arrow', x1: 400, y1: 275, x2: 195, y2: 470 },
        { kind: 'arrow', x1: 465, y1: 275, x2: 400, y2: 470 },
        { kind: 'arrow', x1: 535, y1: 275, x2: 600, y2: 470 },
        { kind: 'arrow', x1: 600, y1: 275, x2: 805, y2: 470 },
        { kind: 'rectangle', x1: 105, y1: 475, x2: 285, y2: 605, label: 'Supervised\nLearning' },
        { kind: 'rectangle', x1: 310, y1: 475, x2: 490, y2: 605, label: 'Semi-supervised\nLearning' },
        { kind: 'rectangle', x1: 510, y1: 475, x2: 690, y2: 605, label: 'Unsupervised\nLearning' },
        { kind: 'rectangle', x1: 715, y1: 475, x2: 895, y2: 605, label: 'Reinforcement\nLearning' },
      ],
    };
  }

  return {
    title: 'VECTRA Architecture',
    shapes: [
      { kind: 'rectangle', x1: 330, y1: 140, x2: 670, y2: 245, label: 'User (Voice / Text)' },
      { kind: 'arrow', x1: 500, y1: 245, x2: 500, y2: 335 },
      { kind: 'diamond', x1: 345, y1: 340, x2: 655, y2: 485, label: 'Drive / Guide Router' },
      { kind: 'arrow', x1: 345, y1: 412, x2: 215, y2: 560 },
      { kind: 'arrow', x1: 655, y1: 412, x2: 785, y2: 560 },
      { kind: 'rectangle', x1: 110, y1: 565, x2: 335, y2: 690, label: 'Deterministic Tools\nBFS · DOM · Scene' },
      { kind: 'rectangle', x1: 665, y1: 565, x2: 890, y2: 690, label: 'Safety & Privacy\nMask · Gate · Esc×2' },
      { kind: 'arrow', x1: 222, y1: 690, x2: 430, y2: 790 },
      { kind: 'arrow', x1: 778, y1: 690, x2: 570, y2: 790 },
      { kind: 'rectangle', x1: 350, y1: 790, x2: 650, y2: 890, label: 'Verified Action & Trace' },
    ],
  };
}
