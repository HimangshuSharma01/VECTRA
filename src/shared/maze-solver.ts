export interface MazeImageInput {
  width: number;
  height: number;
  /** RGBA pixel buffer (length = width * height * 4) */
  data: Uint8ClampedArray;
}

export interface MazeSolveResult {
  ok: boolean;
  /** Normalized waypoints in 0..1000 viewport coordinates */
  points: Array<[number, number]>;
  /** Normalized bounding box of the detected maze in 0..1000 */
  bounds?: { x: number; y: number; w: number; h: number };
  message: string;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Opening {
  x: number;
  y: number;
  side: 'top' | 'bottom' | 'left' | 'right';
  span: number;
}

function pixelLumAndSat(data: Uint8ClampedArray, idx: number): { lum: number; sat: number } {
  const r = data[idx]!;
  const g = data[idx + 1]!;
  const b = data[idx + 2]!;
  const max = r > g ? (r > b ? r : b) : g > b ? g : b;
  const min = r < g ? (r < b ? r : b) : g < b ? g : b;
  return { lum: 0.299 * r + 0.587 * g + 0.114 * b, sat: max - min };
}

/**
 * Finds the largest high-contrast, low-saturation grid-like region (a B&W maze),
 * rejecting colorful photos (e.g. dog pics), solid margins, and sparse text UI.
 */
function detectMazeBox(
  img: MazeImageInput,
  hint?: Box,
  allowColored = false,
  tileDivisor = 18
): Box | null {
  const W = img.width;
  const H = img.height;
  const search: Box = hint
    ? {
        x0: Math.max(0, Math.floor(hint.x0)),
        y0: Math.max(0, Math.floor(hint.y0)),
        x1: Math.min(W - 1, Math.ceil(hint.x1)),
        y1: Math.min(H - 1, Math.ceil(hint.y1)),
      }
    : { x0: 0, y0: 0, x1: W - 1, y1: H - 1 };

  const sw = search.x1 - search.x0 + 1;
  const sh = search.y1 - search.y0 + 1;
  if (sw < 40 || sh < 40) return null;

  // Larger tile guarantees each tile spans both walls and corridors even on thick-walled or grid-aligned mazes
  const tile = Math.max(16, Math.min(40, Math.round(Math.min(W, H) / tileDivisor)));
  const cols = Math.floor(sw / tile);
  const rows = Math.floor(sh / tile);
  if (cols < 3 || rows < 3) return null;

  const isMazeTile = new Uint8Array(cols * rows);
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      let dark = 0;
      let light = 0;
      let color = 0;
      let flips = 0;
      const sx = search.x0 + tx * tile;
      const sy = search.y0 + ty * tile;
      let total = 0;

      // Count both horizontal and vertical black<->white transitions
      for (let py = sy; py < sy + tile; py++) {
        let prevDark = -1;
        for (let px = sx; px < sx + tile; px++) {
          const { lum, sat } = pixelLumAndSat(img.data, (py * W + px) * 4);
          total++;
          const isColor = allowColored ? false : sat > 38;
          if (isColor) color++;
          const curDark = !isColor && lum < 120 ? 1 : !isColor && lum > 185 ? 0 : -1;
          if (curDark === 1) dark++;
          else if (curDark === 0) light++;
          if (curDark !== -1 && prevDark !== -1 && curDark !== prevDark) flips++;
          if (curDark !== -1) prevDark = curDark;
        }
      }
      for (let px = sx; px < sx + tile; px++) {
        let prevDark = -1;
        for (let py = sy; py < sy + tile; py++) {
          const { lum, sat } = pixelLumAndSat(img.data, (py * W + px) * 4);
          const isColor = allowColored ? false : sat > 38;
          const curDark = !isColor && lum < 120 ? 1 : !isColor && lum > 185 ? 0 : -1;
          if (curDark !== -1 && prevDark !== -1 && curDark !== prevDark) flips++;
          if (curDark !== -1) prevDark = curDark;
        }
      }

      const darkRatio = dark / total;
      const lightRatio = light / total;
      const colorRatio = color / total;
      const flipDensity = flips / total;

      const colorCheck = allowColored ? true : colorRatio <= 0.14;
      // Generous thresholds ensure spacious white corridors inside large-cell mazes
      // (e.g. 10x10 printable mazes) still register as part of the maze body!
      if (
        colorCheck &&
        darkRatio >= 0.05 &&
        darkRatio <= 0.9 &&
        lightRatio >= 0.1 &&
        flipDensity >= 0.012
      ) {
        isMazeTile[ty * cols + tx] = 1;
      }
    }
  }

  // Merge tiles within 2 grid cells (8-connected gap bridging) so wide white corridors
  // inside a large-cell maze never shatter the maze into disconnected quadrants!
  const visited = new Uint8Array(cols * rows);
  let bestScore = -1;
  let bestCount = 0;
  let bestBox: Box | null = null;
  const qx = new Int32Array(cols * rows);
  const qy = new Int32Array(cols * rows);

  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const startIdx = ty * cols + tx;
      if (!isMazeTile[startIdx] || visited[startIdx]) continue;
      let head = 0;
      let tail = 0;
      qx[tail] = tx;
      qy[tail] = ty;
      tail++;
      visited[startIdx] = 1;

      let minTx = tx;
      let maxTx = tx;
      let minTy = ty;
      let maxTy = ty;

      while (head < tail) {
        const cx = qx[head]!;
        const cy = qy[head]!;
        head++;
        if (cx < minTx) minTx = cx;
        if (cx > maxTx) maxTx = cx;
        if (cy < minTy) minTy = cy;
        if (cy > maxTy) maxTy = cy;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
            const ni = ny * cols + nx;
            if (isMazeTile[ni] && !visited[ni]) {
              visited[ni] = 1;
              qx[tail] = nx;
              qy[tail] = ny;
              tail++;
            }
          }
        }
      }

      // Strongly prefer a COMPLETE visible maze over a second maze clipped off the top/bottom edge!
      const clippedVert = minTy === 0 || maxTy === rows - 1;
      const completenessMultiplier = tail >= 8 && !clippedVert ? 1.65 : clippedVert ? 0.55 : 1.0;
      const score = tail * completenessMultiplier;

      if (score > bestScore) {
        bestScore = score;
        bestCount = tail;
        const pad = Math.max(16, Math.round(tile * 0.75));
        bestBox = {
          x0: Math.max(search.x0, search.x0 + minTx * tile - pad),
          y0: Math.max(search.y0, search.y0 + minTy * tile - pad),
          x1: Math.min(search.x1, search.x0 + (maxTx + 1) * tile + pad),
          y1: Math.min(search.y1, search.y0 + (maxTy + 1) * tile + pad),
        };
      }
    }
  }

  // Require at least a meaningful cluster (>= 4 tiles on larger tile grid)
  if (!bestBox || bestCount < 4) return hint ?? null;
  return bestBox;
}

function computeAdaptiveThreshold(img: MazeImageInput, box: Box): number | null {
  const hist = new Uint32Array(256);
  let total = 0;
  const stepY = Math.max(1, Math.floor((box.y1 - box.y0 + 1) / 140));
  const stepX = Math.max(1, Math.floor((box.x1 - box.x0 + 1) / 140));
  for (let y = box.y0; y <= box.y1; y += stepY) {
    for (let x = box.x0; x <= box.x1; x += stepX) {
      const { lum } = pixelLumAndSat(img.data, (y * img.width + x) * 4);
      hist[Math.max(0, Math.min(255, Math.round(lum)))]!++;
      total++;
    }
  }
  if (total < 100) return null;
  const percentile = (p: number): number => {
    const target = total * p;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i]!;
      if (acc >= target) return i;
    }
    return 255;
  };
  const p15 = percentile(0.15);
  const p85 = percentile(0.85);
  if (p85 - p15 < 65) return null;
  return Math.round(p15 + (p85 - p15) * 0.55);
}

function expandBoxAlongWalls(img: MazeImageInput, box: Box, adaptiveThreshold?: number): Box {
  const isWallPx = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false;
    const { lum, sat } = pixelLumAndSat(img.data, (y * img.width + x) * 4);
    return adaptiveThreshold !== undefined ? lum < adaptiveThreshold : sat < 48 && lum < 132;
  };
  const maxExt = Math.min(80, Math.round(Math.min(img.width, img.height) * 0.14));
  let { x0, y0, x1, y1 } = box;

  // Find a strong continuous horizontal wall row near top/bottom and follow it outward left/right
  const extendHorizontal = (): void => {
    for (let y = y0; y <= y1; y++) {
      let run = 0;
      const len = x1 - x0 + 1;
      for (let x = x0; x <= x1; x++) if (isWallPx(x, y)) run++;
      if (run < len * 0.55) continue;
      for (let x = x0 - 1; x >= Math.max(0, box.x0 - maxExt); x--) {
        if (isWallPx(x, y)) x0 = Math.min(x0, x);
        else break;
      }
      for (let x = x1 + 1; x <= Math.min(img.width - 1, box.x1 + maxExt); x++) {
        if (isWallPx(x, y)) x1 = Math.max(x1, x);
        else break;
      }
    }
  };
  const extendVertical = (): void => {
    for (let x = x0; x <= x1; x++) {
      let run = 0;
      const len = y1 - y0 + 1;
      for (let y = y0; y <= y1; y++) if (isWallPx(x, y)) run++;
      if (run < len * 0.55) continue;
      for (let y = y0 - 1; y >= Math.max(0, box.y0 - maxExt); y--) {
        if (isWallPx(x, y)) y0 = Math.min(y0, y);
        else break;
      }
      for (let y = y1 + 1; y <= Math.min(img.height - 1, box.y1 + maxExt); y++) {
        if (isWallPx(x, y)) y1 = Math.max(y1, y);
        else break;
      }
    }
  };

  extendHorizontal();
  extendVertical();
  return { x0, y0, x1, y1 };
}

function buildTrimmedWallGrid(
  img: MazeImageInput,
  initialBox: Box,
  adaptiveThreshold?: number
): { grid: Uint8Array; w: number; h: number; offsetX: number; offsetY: number } | null {
  const box = expandBoxAlongWalls(img, initialBox, adaptiveThreshold);
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  if (bw < 30 || bh < 30) return null;

  // Pass 1 ignores saturated UI borders (e.g. Google Docs blue selection outline!).
  // Pass 2 (adaptiveThreshold) handles gray/blue/brown/green printed mazes.
  const raw = new Uint8Array(bw * bh);
  const isBw = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const { lum, sat } = pixelLumAndSat(img.data, ((box.y0 + y) * img.width + (box.x0 + x)) * 4);
      if (adaptiveThreshold !== undefined) {
        const isDark = lum < adaptiveThreshold;
        const isLight = lum >= Math.min(210, adaptiveThreshold + 30);
        if (isDark) raw[y * bw + x] = 1;
        if (isDark || isLight) isBw[y * bw + x] = 1;
      } else {
        const isDark = sat < 48 && lum < 132;
        const isLight = sat < 38 && lum > 182;
        if (isDark) raw[y * bw + x] = 1;
        if (isDark || isLight) isBw[y * bw + x] = 1;
      }
    }
  }

  const rowStats = (y: number, x0: number, x1: number): { wall: number; bw: number } => {
    let wCount = 0;
    let bwCount = 0;
    const len = Math.max(1, x1 - x0 + 1);
    for (let x = x0; x <= x1; x++) {
      const idx = y * bw + x;
      wCount += raw[idx]!;
      bwCount += isBw[idx]!;
    }
    return { wall: wCount / len, bw: bwCount / len };
  };
  const colStats = (x: number, y0: number, y1: number): { wall: number; bw: number } => {
    let wCount = 0;
    let bwCount = 0;
    const len = Math.max(1, y1 - y0 + 1);
    for (let y = y0; y <= y1; y++) {
      const idx = y * bw + x;
      wCount += raw[idx]!;
      bwCount += isBw[idx]!;
    }
    return { wall: wCount / len, bw: bwCount / len };
  };

  let x0 = 0;
  let x1 = bw - 1;
  let y0 = 0;
  let y1 = bh - 1;

  const trimOuterMargins = () => {
    // Use 0.035 wall threshold (not 0.2) so circular mazes' curved top/bottom/left/right
    // tangent arcs are NEVER sliced off (keeping the real outer entrance gap intact!).
    while (y0 < y1) {
      const s = rowStats(y0, x0, x1);
      if (s.wall >= 0.035 && s.bw >= 0.72) break;
      y0++;
    }
    while (y1 > y0) {
      const s = rowStats(y1, x0, x1);
      if (s.wall >= 0.035 && s.bw >= 0.72) break;
      y1--;
    }
    while (x0 < x1) {
      const s = colStats(x0, y0, y1);
      if (s.wall >= 0.035 && s.bw >= 0.72) break;
      x0++;
    }
    while (x1 > x0) {
      const s = colStats(x1, y0, y1);
      if (s.wall >= 0.035 && s.bw >= 0.72) break;
      x1--;
    }
  };

  // 1. Strip dark-mode viewer frames & Google Images header bars (#0e0e0e / #202124 with white title/icons)
  const findCardEdge = (
    start: number,
    limit: number,
    step: 1 | -1,
    statsFn: (pos: number) => { wall: number; bw: number }
  ): number => {
    if (statsFn(start).wall <= 0.55) return start;
    let darkSeen = 0;
    let whiteRun = 0;
    for (let p = start; step === 1 ? p < limit : p > limit; p += step) {
      const s = statsFn(p);
      if (s.wall > 0.55) {
        darkSeen++;
        whiteRun = 0;
      } else if (darkSeen >= 14 && s.wall < 0.12 && s.bw > 0.72) {
        whiteRun++;
        if (whiteRun >= 4) {
          return p - step * 3;
        }
      } else {
        whiteRun = 0;
      }
    }
    return start;
  };

  const midX0 = x0 + Math.floor((x1 - x0) * 0.2);
  const midX1 = x1 - Math.floor((x1 - x0) * 0.2);
  const midY0 = y0 + Math.floor((y1 - y0) * 0.2);
  const midY1 = y1 - Math.floor((y1 - y0) * 0.2);
  const maxFrameScanY = Math.min(Math.floor((y1 - y0) * 0.4), 240);
  const maxFrameScanX = Math.min(Math.floor((x1 - x0) * 0.4), 200);
  y0 = findCardEdge(y0, y0 + maxFrameScanY, 1, (y) => rowStats(y, midX0, midX1));
  y1 = findCardEdge(y1, y1 - maxFrameScanY, -1, (y) => rowStats(y, midX0, midX1));
  x0 = findCardEdge(x0, x0 + maxFrameScanX, 1, (x) => colStats(x, midY0, midY1));
  x1 = findCardEdge(x1, x1 - maxFrameScanX, -1, (x) => colStats(x, midY0, midY1));

  // 2. Trim blank outer page margins first so subsequent gutter check measures true maze width/height
  trimOuterMargins();

  // 3. Drop any DETACHED outer strip (e.g. a dark dog photo below the maze or side thumbnails)
  //    separated by a true pure-white gutter (>= 6 consecutive rows/cols with < 1.2% dark pixels).
  //    Never eats into real maze interiors (whose outer side walls keep every row/col >= 2%).
  const dropDetachedOuterStrip = (
    start: number,
    limit: number,
    step: 1 | -1,
    statsFn: (pos: number) => { wall: number; bw: number }
  ): number => {
    let sawContent = false;
    let whiteRun = 0;
    for (let p = start; step === 1 ? p < limit : p > limit; p += step) {
      const s = statsFn(p);
      if (s.wall >= 0.04) {
        sawContent = true;
        whiteRun = 0;
      } else if (sawContent && s.wall < 0.012) {
        whiteRun++;
        if (whiteRun >= 3) {
          return p;
        }
      } else {
        whiteRun = 0;
      }
    }
    return start;
  };

  const maxGutterY = Math.min(Math.floor((y1 - y0) * 0.35), 220);
  const maxGutterX = Math.min(Math.floor((x1 - x0) * 0.35), 220);
  y1 = dropDetachedOuterStrip(y1, y1 - maxGutterY, -1, (y) => rowStats(y, x0, x1));
  y0 = dropDetachedOuterStrip(y0, y0 + maxGutterY, 1, (y) => rowStats(y, x0, x1));
  x1 = dropDetachedOuterStrip(x1, x1 - maxGutterX, -1, (x) => colStats(x, y0, y1));
  x0 = dropDetachedOuterStrip(x0, x0 + maxGutterX, 1, (x) => colStats(x, y0, y1));

  // 4. Final tight snap onto the real outer black maze walls
  trimOuterMargins();

  // 4b. Strip a thin solid-black bar peeking at the bottom/top edge (e.g. a clipped second
  //     rectangular maze or Google Docs bottom footer bar) — even if a rounded UI button
  //     partially overlaps the outer 1-4 rows! Verified by open white outer wings right beside the bar.
  const stripSolidUnconnectedEdgeBar = (fromBottom: boolean): void => {
    const len = x1 - x0 + 1;
    const wing = Math.max(8, Math.floor(len * 0.12));
    const maxBar = Math.min(48, Math.floor((y1 - y0) * 0.14));
    let barRows = 0;
    let sawSolid = false;
    while (barRows < maxBar && y1 > y0 + 20) {
      const y = fromBottom ? y1 - barRows : y0 + barRows;
      const density = rowStats(y, x0, x1).wall;
      if (density >= 0.78) {
        sawSolid = true;
        barRows++;
      } else if (!sawSolid && barRows < 5 && density >= 0.45) {
        // Skip outer partially occluded rows (e.g. rounded floating UI button on top of the black bar)
        barRows++;
      } else if (sawSolid && density >= 0.55) {
        barRows++;
      } else {
        break;
      }
    }
    if (!sawSolid || barRows < 2 || barRows >= maxBar) return;
    const adjY = fromBottom ? y1 - barRows : y0 + barRows;
    const leftWing = rowStats(adjY, x0, x0 + wing).wall;
    const rightWing = rowStats(adjY, x1 - wing, x1).wall;
    if (leftWing < 0.06 && rightWing < 0.06) {
      if (fromBottom) y1 -= barRows;
      else y0 += barRows;
      trimOuterMargins();
    }
  };
  stripSolidUnconnectedEdgeBar(true);
  stripSolidUnconnectedEdgeBar(false);

  const tw = x1 - x0 + 1;
  const th = y1 - y0 + 1;
  if (tw < 24 || th < 24) return null;

  const grid = new Uint8Array(tw * th);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      grid[y * tw + x] = raw[(y0 + y) * bw + (x0 + x)]!;
    }
  }

  return { grid, w: tw, h: th, offsetX: box.x0 + x0, offsetY: box.y0 + y0 };
}

function findPerimeterOpenings(grid: Uint8Array, w: number, h: number): Opening[] {
  const openings: Opening[] = [];

  const scanLine = (
    length: number,
    side: Opening['side'],
    isOpenAt: (i: number) => boolean,
    toCoord: (i: number) => { x: number; y: number }
  ): void => {
    let runStart = -1;
    for (let i = 0; i <= length; i++) {
      const open = i < length && isOpenAt(i);
      if (open && runStart === -1) {
        runStart = i;
      } else if (!open && runStart !== -1) {
        const span = i - runStart;
        const touchesCorner = runStart <= 1 || i >= length - 1;
        // Accept corner entrances/exits if wide enough (>=4px), ignore 1-2px JPEG specks
        if (span >= (touchesCorner ? 4 : 3)) {
          const mid = Math.floor((runStart + i - 1) / 2);
          const c = toCoord(mid);
          openings.push({ x: c.x, y: c.y, side, span });
        }
        runStart = -1;
      }
    }
  };

  // Sample 1-2px inward on each outer edge so faint outer anti-aliasing doesn't close real openings
  const openDepth = (x: number, y: number, dx: number, dy: number): boolean => {
    for (let d = 0; d <= 2; d++) {
      const nx = x + dx * d;
      const ny = y + dy * d;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (grid[ny * w + nx] === 1) return false;
    }
    return true;
  };

  scanLine(w, 'top', (x) => openDepth(x, 0, 0, 1), (x) => ({ x, y: 1 }));
  scanLine(w, 'bottom', (x) => openDepth(x, h - 1, 0, -1), (x) => ({ x, y: h - 2 }));
  scanLine(h, 'left', (y) => openDepth(0, y, 1, 0), (y) => ({ x: 1, y }));
  scanLine(h, 'right', (y) => openDepth(w - 1, y, -1, 0), (y) => ({ x: w - 2, y }));

  return openings;
}

function computeDistanceToWall(grid: Uint8Array, w: number, h: number, cap = 10): Uint8Array {
  const dist = new Uint8Array(w * h);
  const qx = new Int32Array(w * h);
  const qy = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  dist.fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (grid[idx] === 1) {
        dist[idx] = 0;
        qx[tail] = x;
        qy[tail] = y;
        tail++;
      }
    }
  }

  while (head < tail) {
    const cx = qx[head]!;
    const cy = qy[head]!;
    const cd = dist[cy * w + cx]!;
    head++;
    if (cd >= cap) continue;
    const nd = cd + 1;
    if (cx > 0 && dist[cy * w + cx - 1]! > nd) {
      dist[cy * w + cx - 1] = nd;
      qx[tail] = cx - 1;
      qy[tail] = cy;
      tail++;
    }
    if (cx + 1 < w && dist[cy * w + cx + 1]! > nd) {
      dist[cy * w + cx + 1] = nd;
      qx[tail] = cx + 1;
      qy[tail] = cy;
      tail++;
    }
    if (cy > 0 && dist[(cy - 1) * w + cx]! > nd) {
      dist[(cy - 1) * w + cx] = nd;
      qx[tail] = cx;
      qy[tail] = cy - 1;
      tail++;
    }
    if (cy + 1 < h && dist[(cy + 1) * w + cx]! > nd) {
      dist[(cy + 1) * w + cx] = nd;
      qx[tail] = cx;
      qy[tail] = cy + 1;
      tail++;
    }
  }

  return dist;
}

function bfsPath(
  grid: Uint8Array,
  dist: Uint8Array,
  w: number,
  h: number,
  start: { x: number; y: number },
  end: { x: number; y: number },
  minClearance: number
): Array<{ x: number; y: number }> | null {
  const startIdx = start.y * w + start.x;
  const endIdx = end.y * w + end.x;
  if (grid[startIdx] === 1 || grid[endIdx] === 1) return null;

  // Dial's 8-bucket weighted shortest path: stays naturally centered down curved/tight corridors
  // instead of hugging black walls (cost 1 for dist >= 3, 2 for dist === 2, 6 for dist <= 1).
  const size = w * h;
  const parent = new Int32Array(size);
  parent.fill(-1);
  const gCost = new Int32Array(size);
  gCost.fill(0x3fffffff);
  const NUM_BUCKETS = 8;
  const buckets: number[][] = Array.from({ length: NUM_BUCKETS }, () => []);

  gCost[startIdx] = 0;
  parent[startIdx] = startIdx;
  buckets[0]!.push(startIdx);
  let curCost = 0;
  let remaining = 1;
  let found = false;

  while (remaining > 0) {
    const bIdx = curCost % NUM_BUCKETS;
    const bucket = buckets[bIdx]!;
    if (bucket.length === 0) {
      curCost++;
      continue;
    }
    const cur = bucket.pop()!;
    remaining--;
    if (gCost[cur]! < curCost) continue;
    if (cur === endIdx) {
      found = true;
      break;
    }
    const cx = cur % w;
    const cy = (cur - cx) / w;

    const tryStep = (nx: number, ny: number): void => {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
      const ni = ny * w + nx;
      if (grid[ni] === 1) return;
      const d = dist[ni]!;
      // Allow stepping onto start/end doorway pixels even if close to outer wall edge
      if (ni !== endIdx && d < minClearance) return;
      const stepCost = d >= 3 ? 1 : d === 2 ? 2 : 6;
      const nextCost = curCost + stepCost;
      if (nextCost < gCost[ni]!) {
        gCost[ni] = nextCost;
        parent[ni] = cur;
        buckets[nextCost % NUM_BUCKETS]!.push(ni);
        remaining++;
      }
    };

    tryStep(cx + 1, cy);
    tryStep(cx - 1, cy);
    tryStep(cx, cy + 1);
    tryStep(cx, cy - 1);
  }

  if (!found) return null;
  const rev: Array<{ x: number; y: number }> = [];
  let p = endIdx;
  while (p !== startIdx) {
    const px = p % w;
    const py = (p - px) / w;
    rev.push({ x: px, y: py });
    p = parent[p]!;
  }
  rev.push(start);
  rev.reverse();
  return rev;
}

/** Ensures a straight segment from a -> b never touches any wall pixel (optionally keeping a buffer). */
function hasClearLine(
  grid: Uint8Array,
  w: number,
  h: number,
  a: { x: number; y: number },
  b: { x: number; y: number },
  minWallClearance = 0
): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  if (steps === 0) return grid[a.y * w + a.x] === 0;
  for (let s = 0; s <= steps; s++) {
    const px = Math.round(a.x + (dx * s) / steps);
    const py = Math.round(a.y + (dy * s) / steps);
    if (px < 0 || py < 0 || px >= w || py >= h) return false;
    if (grid[py * w + px] === 1) return false;
    if (minWallClearance > 0 && s > 0 && s < steps) {
      for (let oy = -minWallClearance; oy <= minWallClearance; oy++) {
        for (let ox = -minWallClearance; ox <= minWallClearance; ox++) {
          if (ox === 0 && oy === 0) continue;
          const nx = px + ox;
          const ny = py + oy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && grid[ny * w + nx] === 1) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

/** Keeps exact wall-free corridor corners (stays >= 1px off walls so curved arcs never graze black!). */
function simplifyPath(
  path: Array<{ x: number; y: number }>,
  grid: Uint8Array,
  w: number,
  h: number
): Array<{ x: number; y: number }> {
  if (path.length <= 2) return path;

  // Step 1: exact orthogonal corner extraction (100% lossless, zero wall crossings)
  const corners: Array<{ x: number; y: number }> = [path[0]!];
  for (let i = 1; i < path.length - 1; i++) {
    const prev = corners[corners.length - 1]!;
    const cur = path[i]!;
    const next = path[i + 1]!;
    const dx1 = Math.sign(cur.x - prev.x);
    const dy1 = Math.sign(cur.y - prev.y);
    const dx2 = Math.sign(next.x - cur.x);
    const dy2 = Math.sign(next.y - cur.y);
    if (dx1 === dx2 && dy1 === dy2) continue;
    corners.push(cur);
  }
  corners.push(path[path.length - 1]!);

  // Step 2: greedy line-of-sight pruning keeping at least 1px clearance off every wall pixel
  // (never lets diagonal shortcuts kiss curved wall edges or anti-aliased borders!)
  const simplified: Array<{ x: number; y: number }> = [corners[0]!];
  let anchor = 0;
  while (anchor < corners.length - 1) {
    let farthest = anchor + 1;
    const limit = Math.min(corners.length - 1, anchor + 28);
    for (let j = limit; j > anchor + 1; j--) {
      if (hasClearLine(grid, w, h, corners[anchor]!, corners[j]!, 1)) {
        farthest = j;
        break;
      }
    }
    simplified.push(corners[farthest]!);
    anchor = farthest;
  }
  return simplified;
}

interface MarkerCluster {
  cx: number;
  cy: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  count: number;
}

/**
 * Finds distinct colored start/end marker icons inside a closed-border B&W maze
 * (e.g. a bee & flower, mouse & cheese, red/green dots, flags) by clustering
 * saturated pixels strictly inside the outer maze walls.
 */
function findColoredMarkerClusters(
  img: MazeImageInput,
  offsetX: number,
  offsetY: number,
  w: number,
  h: number
): MarkerCluster[] {
  const margin = Math.max(8, Math.round(Math.min(w, h) * 0.025));
  const cell = Math.max(10, Math.round(Math.min(w, h) / 28));
  const cols = Math.ceil(w / cell);
  const rows = Math.ceil(h / cell);
  const cellCounts = new Int32Array(cols * rows);
  const cellSumX = new Float64Array(cols * rows);
  const cellSumY = new Float64Array(cols * rows);
  const cellMinX = new Int32Array(cols * rows).fill(w);
  const cellMinY = new Int32Array(cols * rows).fill(h);
  const cellMaxX = new Int32Array(cols * rows).fill(-1);
  const cellMaxY = new Int32Array(cols * rows).fill(-1);
  let totalSat = 0;
  let totalSampled = 0;

  for (let y = margin; y < h - margin; y++) {
    const imgY = offsetY + y;
    for (let x = margin; x < w - margin; x++) {
      const imgX = offsetX + x;
      const { lum, sat } = pixelLumAndSat(img.data, (imgY * img.width + imgX) * 4);
      totalSampled++;
      if (sat < 30 || lum < 35) continue;
      totalSat++;
      const ci = Math.floor(y / cell) * cols + Math.floor(x / cell);
      cellCounts[ci] = cellCounts[ci]! + 1;
      cellSumX[ci] = cellSumX[ci]! + x;
      cellSumY[ci] = cellSumY[ci]! + y;
      if (x < cellMinX[ci]!) cellMinX[ci] = x;
      if (y < cellMinY[ci]!) cellMinY[ci] = y;
      if (x > cellMaxX[ci]!) cellMaxX[ci] = x;
      if (y > cellMaxY[ci]!) cellMaxY[ci] = y;
    }
  }

  // Reject graph-paper grid lines, tinted backgrounds, and watermarks spread across the whole maze!
  if (totalSampled > 0 && totalSat / totalSampled > 0.08) {
    return [];
  }

  const visited = new Uint8Array(cols * rows);
  const qx = new Int32Array(cols * rows);
  const qy = new Int32Array(cols * rows);
  const clusters: MarkerCluster[] = [];

  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const start = cy * cols + cx;
      if (cellCounts[start] === 0 || visited[start]) continue;
      let head = 0;
      let tail = 0;
      qx[tail] = cx;
      qy[tail] = cy;
      tail++;
      visited[start] = 1;

      let count = 0;
      let sumX = 0;
      let sumY = 0;
      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;

      while (head < tail) {
        const gx = qx[head]!;
        const gy = qy[head]!;
        head++;
        const gi = gy * cols + gx;
        count += cellCounts[gi]!;
        sumX += cellSumX[gi]!;
        sumY += cellSumY[gi]!;
        if (cellMinX[gi]! < minX) minX = cellMinX[gi]!;
        if (cellMinY[gi]! < minY) minY = cellMinY[gi]!;
        if (cellMaxX[gi]! > maxX) maxX = cellMaxX[gi]!;
        if (cellMaxY[gi]! > maxY) maxY = cellMaxY[gi]!;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = gx + dx;
            const ny = gy + dy;
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
            const ni = ny * cols + nx;
            if (cellCounts[ni]! > 0 && !visited[ni]) {
              visited[ni] = 1;
              qx[tail] = nx;
              qy[tail] = ny;
              tail++;
            }
          }
        }
      }

      const cw = maxX - minX + 1;
      const ch = maxY - minY + 1;
      // Real start/end icons (bee, flower, dots, flags) are compact; ignore huge grid/background clusters
      if (count >= 8 && cw <= w * 0.25 && ch <= h * 0.25) {
        clusters.push({
          cx: Math.round(sumX / count),
          cy: Math.round(sumY / count),
          minX,
          minY,
          maxX,
          maxY,
          count,
        });
      }
    }
  }

  clusters.sort((a, b) => b.count - a.count);
  return clusters.slice(0, 8);
}

/** Collects open corridor anchor pixels right beside/around a marker icon (avoiding icon outlines). */
function getCorridorAnchorsForMarker(
  grid: Uint8Array,
  dist: Uint8Array,
  w: number,
  h: number,
  marker: MarkerCluster
): Array<{ x: number; y: number }> {
  const anchors: Array<{ x: number; y: number }> = [];
  const seen = new Set<number>();
  const pushIfOpen = (x: number, y: number, minD: number): void => {
    const ix = Math.max(1, Math.min(w - 2, Math.round(x)));
    const iy = Math.max(1, Math.min(h - 2, Math.round(y)));
    const idx = iy * w + ix;
    if (seen.has(idx) || grid[idx] === 1 || dist[idx]! < minD) return;
    seen.add(idx);
    anchors.push({ x: ix, y: iy });
  };

  // Sample right outside each edge of the icon's bounding box first so we never start trapped inside dark icon outlines
  const pads = [6, 12, 18];
  for (const pad of pads) {
    const midX = (marker.minX + marker.maxX) / 2;
    const midY = (marker.minY + marker.maxY) / 2;
    pushIfOpen(marker.maxX + pad, midY, 2);
    pushIfOpen(marker.minX - pad, midY, 2);
    pushIfOpen(midX, marker.maxY + pad, 2);
    pushIfOpen(midX, marker.minY - pad, 2);
  }
  // Fallback: spiral outward from centroid looking for open white pixels
  const maxR = Math.max(20, Math.round(Math.min(w, h) * 0.1));
  for (const minD of [2, 1, 0]) {
    if (anchors.length >= 6) break;
    for (let r = 0; r <= maxR && anchors.length < 8; r += 3) {
      for (let a = 0; a < 8 && anchors.length < 8; a++) {
        const ang = (a * Math.PI) / 4;
        pushIfOpen(marker.cx + Math.cos(ang) * r, marker.cy + Math.sin(ang) * r, minD);
      }
    }
  }
  return anchors.slice(0, 6);
}

/** Finds open corridor pixels closest to the 4 inner corners for closed B&W mazes with no colored markers. */
function findCornerCorridorAnchors(
  grid: Uint8Array,
  dist: Uint8Array,
  w: number,
  h: number
): Array<{ x: number; y: number }> {
  const corners = [
    { tx: 0, ty: 0 },
    { tx: w - 1, ty: 0 },
    { tx: 0, ty: h - 1 },
    { tx: w - 1, ty: h - 1 },
  ];
  const out: Array<{ x: number; y: number }> = [];
  for (const c of corners) {
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    const maxW = Math.floor(w * 0.28);
    const maxH = Math.floor(h * 0.28);
    const yStart = c.ty === 0 ? 1 : h - maxH;
    const yEnd = c.ty === 0 ? maxH : h - 1;
    const xStart = c.tx === 0 ? 1 : w - maxW;
    const xEnd = c.tx === 0 ? maxW : w - 1;
    for (const minD of [2, 1, 0]) {
      if (best) break;
      for (let y = yStart; y < yEnd; y += 2) {
        for (let x = xStart; x < xEnd; x += 2) {
          const idx = y * w + x;
          if (grid[idx] === 1 || dist[idx]! < minD) continue;
          const d = Math.hypot(x - c.tx, y - c.ty);
          if (d < bestD) {
            bestD = d;
            best = { x, y };
          }
        }
      }
    }
    if (best) out.push(best);
  }
  return out;
}

function medianNum(vals: number[]): number {
  if (vals.length === 0) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Algebraic Kasa circle fit on boundary points (immune to outliers after pre-filtering). */
function fitCircleKasa(pts: Array<{ x: number; y: number }>): { cx: number; cy: number; r: number } | null {
  if (pts.length < 12) return null;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  const n = pts.length;
  for (const p of pts) {
    const z = p.x * p.x + p.y * p.y;
    sx += p.x;
    sy += p.y;
    sxx += p.x * p.x;
    syy += p.y * p.y;
    sxy += p.x * p.y;
    sz += z;
    sxz += p.x * z;
    syz += p.y * z;
  }
  const m00 = sxx - (sx * sx) / n;
  const m01 = sxy - (sx * sy) / n;
  const m11 = syy - (sy * sy) / n;
  const r0 = 0.5 * (sxz - (sx * sz) / n);
  const r1 = 0.5 * (syz - (sy * sz) / n);
  const det = m00 * m11 - m01 * m01;
  if (Math.abs(det) < 1e-6) return null;
  const cx = (m11 * r0 - m01 * r1) / det;
  const cy = (m00 * r1 - m01 * r0) / det;
  const rSq = (sz - 2 * cx * sx - 2 * cy * sy) / n + cx * cx + cy * cy;
  if (!(rSq > 100)) return null;
  return { cx, cy, r: Math.sqrt(rSq) };
}

/**
 * Fits the true outer wall ring (cx, cy, r) of a circular maze using robust medians +
 * Kasa least-squares refinement so stray lines, floating labels, or bottom UI bars never
 * pull the circle center or create false entrance gaps.
 */
function fitOuterCircle(
  grid: Uint8Array,
  w: number,
  h: number
): { cx: number; cy: number; r: number } | null {
  const midXs: number[] = [];
  const yLo = Math.floor(h * 0.2);
  const yHi = Math.floor(h * 0.8);
  const yStep = Math.max(1, Math.floor((yHi - yLo) / 60));
  for (let y = yLo; y <= yHi; y += yStep) {
    let lx = -1;
    let rx = -1;
    for (let x = 0; x < w; x++) {
      if (grid[y * w + x] === 1) {
        lx = x;
        break;
      }
    }
    for (let x = w - 1; x >= 0; x--) {
      if (grid[y * w + x] === 1) {
        rx = x;
        break;
      }
    }
    if (lx >= 0 && rx > lx + w * 0.35) {
      midXs.push((lx + rx) / 2);
    }
  }

  const midYs: number[] = [];
  const xLo = Math.floor(w * 0.2);
  const xHi = Math.floor(w * 0.8);
  const xStep = Math.max(1, Math.floor((xHi - xLo) / 60));
  for (let x = xLo; x <= xHi; x += xStep) {
    let ty = -1;
    let by = -1;
    for (let y = 0; y < h; y++) {
      if (grid[y * w + x] === 1) {
        ty = y;
        break;
      }
    }
    for (let y = h - 1; y >= 0; y--) {
      if (grid[y * w + x] === 1) {
        by = y;
        break;
      }
    }
    if (ty >= 0 && by > ty + h * 0.35) {
      midYs.push((ty + by) / 2);
    }
  }

  if (midXs.length < 6 || midYs.length < 6) return null;
  const initCx = medianNum(midXs);
  const initCy = medianNum(midYs);
  const maxScanR = Math.min(w, h) * 0.54;

  // Cast 180 rays inward from maxScanR to find outermost ring hits around (initCx, initCy)
  const sampleHits = (cx0: number, cy0: number, rCap: number): Array<{ x: number; y: number; r: number }> => {
    const hits: Array<{ x: number; y: number; r: number }> = [];
    for (let i = 0; i < 180; i++) {
      const theta = (i * Math.PI * 2) / 180;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      for (let r = Math.floor(rCap); r >= Math.floor(rCap * 0.55); r--) {
        const px = Math.round(cx0 + cosT * r);
        const py = Math.round(cy0 + sinT * r);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        if (grid[py * w + px] === 1) {
          hits.push({ x: px, y: py, r });
          break;
        }
      }
    }
    return hits;
  };

  const roughHits = sampleHits(initCx, initCy, maxScanR);
  if (roughHits.length < 100) return null;
  // Use a 16px histogram mode instead of naive median so a dark floating widget/panel
  // overlapping one quadrant never drags the initial radius off the true circular ring.
  const binSize = 12;
  const bins = new Map<number, number>();
  for (const p of roughHits) {
    const b = Math.round(p.r / binSize);
    bins.set(b, (bins.get(b) ?? 0) + 1);
  }
  let modeBin = 0;
  let modeCount = -1;
  for (const [b, c] of bins) {
    if (c > modeCount) {
      modeCount = c;
      modeBin = b;
    }
  }
  const seedR = modeBin * binSize > 0 ? modeBin * binSize : medianNum(roughHits.map((p) => p.r));
  const tol = Math.max(10, seedR * 0.08);
  const inliers = roughHits.filter((p) => Math.abs(p.r - seedR) <= tol);
  const fit = fitCircleKasa(inliers) ?? { cx: initCx, cy: initCy, r: seedR };

  // Re-verify inlier tightness & radial residual (rejects squares/rectangles!)
  const verified = sampleHits(fit.cx, fit.cy, Math.min(Math.max(w, h) * 0.55, fit.r * 1.12));
  const bandTol = Math.max(7, fit.r * 0.045);
  const tight = verified.filter((p) => Math.abs(p.r - fit.r) <= bandTol);
  if (tight.length < 110) return null;
  const finalFit = fitCircleKasa(tight) ?? fit;
  let sumSq = 0;
  for (const p of tight) {
    const dr = Math.hypot(p.x - finalFit.cx, p.y - finalFit.cy) - finalFit.r;
    sumSq += dr * dr;
  }
  const rms = Math.sqrt(sumSq / tight.length);
  if (rms > Math.max(6, finalFit.r * 0.036)) return null;
  // Distinguish a real circle from a solid-black filled square maze:
  // at distance 1.30*r along the 4 diagonals, at least 3 of 4 outer corners MUST be white
  // (allowing 1 corner to be occluded by a dark floating chat widget or tooltip).
  let whiteDiags = 0;
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    const dx = Math.round(finalFit.cx + sx * finalFit.r * 0.92);
    const dy = Math.round(finalFit.cy + sy * finalFit.r * 0.92);
    if (dx < 0 || dy < 0 || dx >= w || dy >= h || grid[dy * w + dx] === 0) {
      whiteDiags++;
    }
  }
  if (whiteDiags < 3) return null;
  return finalFit;
}

function isCircularTrimmedShape(grid: Uint8Array, w: number, h: number): boolean {
  const aspect = w / Math.max(1, h);
  if (aspect < 0.6 || aspect > 1.65) return false;
  const cornerCheck = Math.max(6, Math.round(Math.min(w, h) * 0.08));
  let lightCorners = 0;
  for (const [bx, by] of [
    [0, 0],
    [w - cornerCheck, 0],
    [0, h - cornerCheck],
    [w - cornerCheck, h - cornerCheck],
  ] as const) {
    let cornerDark = 0;
    let cornerTotal = 0;
    for (let y = by; y < by + cornerCheck; y++) {
      for (let x = bx; x < bx + cornerCheck; x++) {
        cornerTotal++;
        if (grid[y * w + x] === 1) cornerDark++;
      }
    }
    if (cornerTotal > 0 && cornerDark / cornerTotal <= 0.14) {
      lightCorners++;
    }
  }
  // Allow 1 occluded corner (e.g. a floating chat widget or tooltip overlapping bottom-right)
  return lightCorners >= 3;
}

/**
 * Sanity check rejecting fake straight-line / page-margin "solutions" (such as 2 waypoints
 * across empty white space beside a circular maze or Docs scrollbar).
 */
function isPlausibleMazePath(
  path: Array<{ x: number; y: number }>,
  simplified: Array<{ x: number; y: number }>,
  grid: Uint8Array,
  w: number,
  h: number
): boolean {
  if (simplified.length < 4 || path.length < Math.min(w, h) * 0.3) return false;
  const sampleCount = Math.min(24, path.length - 2);
  if (sampleCount < 2) return false;
  let enclosedCount = 0;
  for (let s = 0; s < sampleCount; s++) {
    const idx = 1 + Math.floor((s * (path.length - 2)) / sampleCount);
    const p = path[idx]!;
    let hitRight = false;
    let hitLeft = false;
    let hitDown = false;
    let hitUp = false;
    const cast = (dx: number, dy: number): boolean => {
      let cx = p.x + dx;
      let cy = p.y + dy;
      while (cx >= 0 && cy >= 0 && cx < w && cy < h) {
        if (grid[cy * w + cx] === 1) return true;
        cx += dx;
        cy += dy;
      }
      return false;
    };
    hitRight = cast(1, 0);
    hitLeft = cast(-1, 0);
    hitDown = cast(0, 1);
    hitUp = cast(0, -1);
    const sidesHit = Number(hitRight) + Number(hitLeft) + Number(hitDown) + Number(hitUp);
    // Inside a real maze corridor, walls enclose at least 3 sides (doorway shafts leave 1 side open)
    // and sandwich the corridor on an opposite axis. Empty white margins fail both checks.
    if (sidesHit >= 3 && ((hitLeft && hitRight) || (hitUp && hitDown))) {
      enclosedCount++;
    }
  }
  return enclosedCount / sampleCount >= 0.65;
}

/**
 * Detects & solves circular (polar) mazes that have a real outer-ring radial entrance gap
 * and an open white goal circle at the center (or two real outer-ring gaps).
 */
function findCircularMazePath(
  grid: Uint8Array,
  dist: Uint8Array,
  w: number,
  h: number,
  preFit?: { cx: number; cy: number; r: number } | null
): Array<{ x: number; y: number }> | null {
  const circle = preFit ?? fitOuterCircle(grid, w, h);
  if (!circle) return null;
  const { cx, cy, r: maxR } = circle;

  // Locate exact open goal anchor inside the center room (optional if it's a 2-gap outer-to-outer circular maze)
  let centerGoal: { x: number; y: number } | null = null;
  const maxGoalR = maxR * 0.16;
  for (const minD of [2, 1, 0]) {
    if (centerGoal) break;
    for (let rr = 0; rr <= maxGoalR && !centerGoal; rr += 2) {
      for (let a = 0; a < 16; a++) {
        const ang = (a * Math.PI * 2) / 16;
        const gx = Math.round(cx + Math.cos(ang) * rr);
        const gy = Math.round(cy + Math.sin(ang) * rr);
        if (gx < 1 || gy < 1 || gx >= w - 1 || gy >= h - 1) continue;
        const idx = gy * w + gx;
        if (grid[idx] === 0 && dist[idx]! >= minD) {
          centerGoal = { x: gx, y: gy };
          break;
        }
      }
    }
  }

  // Check STRICT radial band right on the fitted outer wall ring
  const NUM_ANGLES = 360;
  const bandInner = maxR - Math.max(5, maxR * 0.025);
  const bandOuter = maxR + Math.max(5, maxR * 0.028);
  const hasOuterWall = new Uint8Array(NUM_ANGLES);
  let wallAngles = 0;
  for (let ai = 0; ai < NUM_ANGLES; ai++) {
    const theta = (ai * Math.PI * 2) / NUM_ANGLES;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    let sawWall = false;
    for (let rr = bandInner; rr <= bandOuter; rr += 0.75) {
      const px = Math.round(cx + cosT * rr);
      const py = Math.round(cy + sinT * rr);
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      if (grid[py * w + px] === 1) {
        sawWall = true;
        break;
      }
    }
    if (sawWall) {
      hasOuterWall[ai] = 1;
      wallAngles++;
    }
  }

  // Must actually have a continuous outer ring (> 72% enclosed) with at least one doorway gap
  if (wallAngles < NUM_ANGLES * 0.72 || wallAngles >= NUM_ANGLES - 1) return null;

  // Find true angular doorway gaps flanked on both sides by solid ring wall
  const visited = new Uint8Array(NUM_ANGLES);
  const gaps: Array<{ midAngle: number; span: number }> = [];
  for (let start = 0; start < NUM_ANGLES; start++) {
    if (hasOuterWall[start] || visited[start]) continue;
    let s = start;
    while (!hasOuterWall[(s - 1 + NUM_ANGLES) % NUM_ANGLES]) {
      s = (s - 1 + NUM_ANGLES) % NUM_ANGLES;
      if (s === start) break;
    }
    let span = 0;
    let cur = s;
    while (!hasOuterWall[cur] && span < NUM_ANGLES) {
      visited[cur] = 1;
      cur = (cur + 1) % NUM_ANGLES;
      span++;
    }
    if (span >= 2 && span <= 40) {
      const midIdx = (s + Math.floor(span / 2)) % NUM_ANGLES;
      gaps.push({ midAngle: (midIdx * Math.PI * 2) / NUM_ANGLES, span });
    }
  }
  if (!gaps.length) return null;

  // Helper: verify a straight radial ray across the outer ring is COMPLETELY open white!
  const isRadialRayOpen = (theta: number, rStart: number, rEnd: number): boolean => {
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    for (let rr = rStart; rr >= rEnd; rr -= 1) {
      const px = Math.round(cx + cosT * rr);
      const py = Math.round(cy + sinT * rr);
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      if (grid[py * w + px] === 1) return false;
    }
    return true;
  };

  // Mask a temporary copy forbidding BFS from ever leaving the circle (prevents leaking into outer white margins!)
  const insideGrid = new Uint8Array(grid);
  const clampR = maxR + 1.5;
  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    for (let x = 0; x < w; x++) {
      if (Math.hypot(x - cx, dy) > clampR) {
        insideGrid[y * w + x] = 1;
      }
    }
  }

  // Sort widest real doorway gap first; collect all verified radial doorway anchors
  gaps.sort((a, b) => b.span - a.span);
  const verifiedDoors: Array<{
    entry: { x: number; y: number };
    mouth: { x: number; y: number };
    angle: number;
  }> = [];
  for (const gap of gaps.slice(0, 8)) {
    const innerDepth = Math.max(8, maxR * 0.045);
    const outerReach = maxR + 3;
    let verifiedTheta: number | null = null;
    for (const dDeg of [0, -1, 1, -2, 2]) {
      const cand = gap.midAngle + (dDeg * Math.PI) / 180;
      if (isRadialRayOpen(cand, outerReach, maxR - innerDepth)) {
        verifiedTheta = cand;
        break;
      }
    }
    if (verifiedTheta === null) continue;
    const cosT = Math.cos(verifiedTheta);
    const sinT = Math.sin(verifiedTheta);
    const entryR = maxR - innerDepth;
    const entry = {
      x: Math.max(1, Math.min(w - 2, Math.round(cx + cosT * entryR))),
      y: Math.max(1, Math.min(h - 2, Math.round(cy + sinT * entryR))),
    };
    const mouth = {
      x: Math.max(1, Math.min(w - 2, Math.round(cx + cosT * (maxR - 0.5)))),
      y: Math.max(1, Math.min(h - 2, Math.round(cy + sinT * (maxR - 0.5)))),
    };
    if (insideGrid[entry.y * w + entry.x] === 1) continue;
    verifiedDoors.push({ entry, mouth, angle: verifiedTheta });
  }

  // Primary: outer entrance -> open white center goal room
  if (centerGoal) {
    for (const door of verifiedDoors) {
      for (const clearance of [2, 1, 0]) {
        const path = bfsPath(insideGrid, dist, w, h, door.entry, centerGoal, clearance);
        if (path && path.length >= maxR * 0.5) {
          if (
            Math.hypot(door.mouth.x - door.entry.x, door.mouth.y - door.entry.y) >= 2 &&
            hasClearLine(grid, w, h, door.mouth, door.entry)
          ) {
            return [door.mouth, ...path];
          }
          return path;
        }
      }
    }
  }

  // Secondary: 2-gap circular maze (outer entrance A -> outer exit B, when center is closed/blocked)
  if (verifiedDoors.length >= 2) {
    let bestSpan = -1;
    let bestOuterPath: Array<{ x: number; y: number }> | null = null;
    for (let i = 0; i < verifiedDoors.length; i++) {
      for (let j = i + 1; j < verifiedDoors.length; j++) {
        const da = verifiedDoors[i]!;
        const db = verifiedDoors[j]!;
        const d = Math.hypot(da.mouth.x - db.mouth.x, da.mouth.y - db.mouth.y);
        if (d < maxR * 0.7 || d <= bestSpan) continue;
        for (const clearance of [2, 1, 0]) {
          const path = bfsPath(insideGrid, dist, w, h, da.entry, db.entry, clearance);
          if (path && path.length >= maxR * 0.6) {
            const full: Array<{ x: number; y: number }> = [...path];
            if (
              Math.hypot(da.mouth.x - da.entry.x, da.mouth.y - da.entry.y) >= 2 &&
              hasClearLine(grid, w, h, da.mouth, da.entry)
            ) {
              full.unshift(da.mouth);
            }
            if (
              Math.hypot(db.mouth.x - db.entry.x, db.mouth.y - db.entry.y) >= 2 &&
              hasClearLine(grid, w, h, db.entry, db.mouth)
            ) {
              full.push(db.mouth);
            }
            bestSpan = d;
            bestOuterPath = da.mouth.y <= db.mouth.y ? full : full.reverse();
            break;
          }
        }
      }
    }
    if (bestOuterPath) return bestOuterPath;
  }

  return null;
}

function solveWithTrimmedGrid(
  img: MazeImageInput,
  trimmed: { grid: Uint8Array; w: number; h: number; offsetX: number; offsetY: number }
): MazeSolveResult | null {
  const { grid, w, h, offsetX, offsetY } = trimmed;
  const dist = computeDistanceToWall(grid, w, h, 8);
  const openings = findPerimeterOpenings(grid, w, h);

  let bestPath: Array<{ x: number; y: number }> | null = null;
  let solvedVia: 'openings' | 'circular' | 'markers' | 'corners' = 'openings';

  // 0. Circular (polar) mazes: detect directly via geometric circle fit (immune to dark widgets/cards
  //    or stray lines in corners that break rectangular corner checks).
  //    If a real circular maze ring exists, NEVER fall back to rectangular margin openings/corners!
  const fittedCircle = fitOuterCircle(grid, w, h);
  const isExactCircle = fittedCircle !== null;
  const isRoundedShape = isExactCircle || isCircularTrimmedShape(grid, w, h);
  const circPath = fittedCircle ? findCircularMazePath(grid, dist, w, h, fittedCircle) : null;
  if (circPath) {
    bestPath = circPath;
    solvedVia = 'circular';
  }

  // 1. Open-border rectangular/polygonal mazes: pick the farthest connected pair of perimeter openings
  //    (skip ONLY on true fitted circles — lets hexagonal/diamond/heart/oval shapes try doorway pairs
  //    while isPlausibleMazePath still rejects any empty-corner margin paths!).
  if (!bestPath && !isExactCircle && openings.length >= 2) {
    let bestSpanDist = -1;
    for (let i = 0; i < openings.length; i++) {
      for (let j = i + 1; j < openings.length; j++) {
        const a = openings[i]!;
        const b = openings[j]!;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < Math.min(w, h) * 0.25 || d <= bestSpanDist) continue;

        let path: Array<{ x: number; y: number }> | null = null;
        for (const clearance of [2, 1, 0]) {
          path = bfsPath(grid, dist, w, h, a, b, clearance);
          if (path) break;
        }
        if (path) {
          bestSpanDist = d;
          const aScore = a.x + a.y;
          const bScore = b.x + b.y;
          bestPath = aScore <= bScore ? path : [...path].reverse();
        }
      }
    }
  }

  // 2. Closed-border mazes with colored start/end icons (e.g. bee -> flower, mouse -> cheese, dots/flags)
  if (!bestPath) {
    const markers = findColoredMarkerClusters(img, offsetX, offsetY, w, h);
    if (markers.length >= 2) {
      let bestMarkerSpan = -1;
      for (let i = 0; i < markers.length; i++) {
        for (let j = i + 1; j < markers.length; j++) {
          const ma = markers[i]!;
          const mb = markers[j]!;
          const d = Math.hypot(ma.cx - mb.cx, ma.cy - mb.cy);
          if (d < Math.min(w, h) * 0.25 || d <= bestMarkerSpan) continue;

          const anchorsA = getCorridorAnchorsForMarker(grid, dist, w, h, ma);
          const anchorsB = getCorridorAnchorsForMarker(grid, dist, w, h, mb);
          let found: Array<{ x: number; y: number }> | null = null;
          for (const clearance of [2, 1, 0]) {
            for (const a of anchorsA) {
              for (const b of anchorsB) {
                const candidate = bfsPath(grid, dist, w, h, a, b, clearance);
                if (candidate) {
                  found = candidate;
                  break;
                }
              }
              if (found) break;
            }
            if (found) break;
          }
          if (found) {
            bestMarkerSpan = d;
            const aScore = ma.cx + ma.cy;
            const bScore = mb.cx + mb.cy;
            bestPath = aScore <= bScore ? found : [...found].reverse();
            solvedVia = 'markers';
          }
        }
      }
    }
  }

  // 3. Last fallback for closed-border rectangular B&W mazes with no colored markers: farthest connected corner corridors
  if (!bestPath && !isRoundedShape) {
    const corners = findCornerCorridorAnchors(grid, dist, w, h);
    let bestCornerSpan = -1;
    for (let i = 0; i < corners.length; i++) {
      for (let j = i + 1; j < corners.length; j++) {
        const a = corners[i]!;
        const b = corners[j]!;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < Math.min(w, h) * 0.45 || d <= bestCornerSpan) continue;
        let path: Array<{ x: number; y: number }> | null = null;
        for (const clearance of [2, 1, 0]) {
          path = bfsPath(grid, dist, w, h, a, b, clearance);
          if (path) break;
        }
        if (path) {
          bestCornerSpan = d;
          const aScore = a.x + a.y;
          const bScore = b.x + b.y;
          bestPath = aScore <= bScore ? path : [...path].reverse();
          solvedVia = 'corners';
        }
      }
    }
  }

  if (!bestPath) return null;

  const simplified = simplifyPath(bestPath, grid, w, h);
  if (solvedVia !== 'circular' && !isPlausibleMazePath(bestPath, simplified, grid, w, h)) {
    return null;
  }
  if (simplified.length < 4) return null;
  const points: Array<[number, number]> = simplified.map((p) => [
    Math.round(((offsetX + p.x) / img.width) * 10000) / 10,
    Math.round(((offsetY + p.y) / img.height) * 10000) / 10,
  ]);

  const viaNote =
    solvedVia === 'circular'
      ? ' from outer entrance to center'
      : solvedVia === 'markers'
        ? ' between start and end icons'
        : solvedVia === 'corners'
          ? ' between opposite corner corridors'
          : ' from entrance to exit';

  return {
    ok: true,
    points,
    bounds: {
      x: Math.round((offsetX / img.width) * 1000),
      y: Math.round((offsetY / img.height) * 1000),
      w: Math.round((w / img.width) * 1000),
      h: Math.round((h / img.height) * 1000),
    },
    message: `Solved maze accurately (${points.length} waypoints, 0 wall hits)${viaNote}.`,
  };
}

/**
 * Detects a maze inside a screenshot ImageData buffer and solves it with exact pixel-level BFS
 * (zero wall crossing, centered inside white corridors).
 * Supports open-border mazes, closed-border mazes with start/end icons (e.g. bee -> flower),
 * dark-mode Chrome/Google Images viewers, and non-black colored maze walls via adaptive fallback.
 */
export function solveMazeFromImageData(
  img: MazeImageInput,
  hintNormalized?: { x: number; y: number; w: number; h: number }
): MazeSolveResult {
  const hintBox: Box | undefined = hintNormalized
    ? {
        x0: (hintNormalized.x / 1000) * img.width,
        y0: (hintNormalized.y / 1000) * img.height,
        x1: ((hintNormalized.x + hintNormalized.w) / 1000) * img.width,
        y1: ((hintNormalized.y + hintNormalized.h) / 1000) * img.height,
      }
    : undefined;

  // Pass 1: strict B&W maze detection & thresholding (ignores colorful photos & blue selection frames)
  const bwBox = detectMazeBox(img, hintBox, false);
  if (bwBox) {
    const trimmed = buildTrimmedWallGrid(img, bwBox);
    if (trimmed) {
      const solved = solveWithTrimmedGrid(img, trimmed);
      if (solved) return solved;
    }
    const adaptive = computeAdaptiveThreshold(img, bwBox);
    if (adaptive !== null) {
      const adaptiveTrimmed = buildTrimmedWallGrid(img, bwBox, adaptive);
      if (adaptiveTrimmed) {
        const solved = solveWithTrimmedGrid(img, adaptiveTrimmed);
        if (solved) return solved;
      }
    }
  }

  // Pass 2: allow colored walls (blue/green/brown/gray mazes) and wider tile window to avoid corridor grid alignment
  const colorBox = detectMazeBox(img, hintBox, true, 14);
  if (!colorBox) {
    return {
      ok: false,
      points: [],
      message: 'Could not detect a clear maze on the visible screen.',
    };
  }
  const adaptive = computeAdaptiveThreshold(img, colorBox);
  if (adaptive !== null) {
    const adaptiveTrimmed = buildTrimmedWallGrid(img, colorBox, adaptive);
    if (adaptiveTrimmed) {
      const solved = solveWithTrimmedGrid(img, adaptiveTrimmed);
      if (solved) return solved;
    }
  }

  // Pass 3: inverted / dark-mode mazes (light/white/neon walls on dark/black background)
  const darkCountBox = { x0: Math.max(0, Math.floor(colorBox.x0)), y0: Math.max(0, Math.floor(colorBox.y0)), x1: Math.min(img.width - 1, Math.ceil(colorBox.x1)), y1: Math.min(img.height - 1, Math.ceil(colorBox.y1)) };
  let sampled = 0;
  let darkPx = 0;
  let brightPx = 0;
  const sStep = Math.max(1, Math.floor(Math.min(darkCountBox.x1 - darkCountBox.x0, darkCountBox.y1 - darkCountBox.y0) / 80));
  for (let y = darkCountBox.y0; y <= darkCountBox.y1; y += sStep) {
    for (let x = darkCountBox.x0; x <= darkCountBox.x1; x += sStep) {
      const { lum } = pixelLumAndSat(img.data, (y * img.width + x) * 4);
      sampled++;
      if (lum < 70) darkPx++;
      else if (lum > 180) brightPx++;
    }
  }
  if (sampled >= 100 && darkPx / sampled >= 0.55 && brightPx / sampled >= 0.06 && brightPx / sampled <= 0.45) {
    const invData = new Uint8ClampedArray(img.data.length);
    for (let i = 0; i < img.data.length; i += 4) {
      invData[i] = 255 - img.data[i]!;
      invData[i + 1] = 255 - img.data[i + 1]!;
      invData[i + 2] = 255 - img.data[i + 2]!;
      invData[i + 3] = 255;
    }
    const invImg: MazeImageInput = { width: img.width, height: img.height, data: invData };
    const invBox = detectMazeBox(invImg, hintBox, true, 14);
    if (invBox) {
      const invTrimmed = buildTrimmedWallGrid(invImg, invBox);
      if (invTrimmed) {
        const solved = solveWithTrimmedGrid(invImg, invTrimmed);
        if (solved) return solved;
      }
      const invAdaptive = computeAdaptiveThreshold(invImg, invBox);
      if (invAdaptive !== null) {
        const invAdaptTrim = buildTrimmedWallGrid(invImg, invBox, invAdaptive);
        if (invAdaptTrim) {
          const solved = solveWithTrimmedGrid(invImg, invAdaptTrim);
          if (solved) return solved;
        }
      }
    }
  }

  return {
    ok: false,
    points: [],
    message: 'Detected a maze region, but could not find a connected start-to-finish corridor path.',
  };
}
