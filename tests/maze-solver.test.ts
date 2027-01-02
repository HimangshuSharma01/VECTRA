import assert from 'node:assert/strict';
import test from 'node:test';
import { solveMazeFromImageData } from '../src/shared/maze-solver';

function fillRect(
  data: Uint8ClampedArray,
  W: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number
): void {
  for (let py = y; py < y + h; py++) {
    for (let px = x; px < x + w; px++) {
      const i = (py * W + px) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
}

test('solveMazeFromImageData ignores colorful photo above maze and traces exact corridor path', () => {
  const W = 400;
  const H = 400;
  const data = new Uint8ClampedArray(W * H * 4);
  // White page background
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  // Colorful photo above the maze (must be ignored!)
  fillRect(data, W, 80, 10, 220, 120, 190, 120, 70);
  fillRect(data, W, 80, 90, 220, 40, 80, 140, 60);

  // Draw a crisp 180x180 black-and-white maze at (80, 160) with a Google-Docs-like blue border
  const mx = 80;
  const my = 160;
  const size = 180;
  // Blue selection frame
  fillRect(data, W, mx - 4, my - 4, size + 8, 2, 66, 133, 244);
  fillRect(data, W, mx - 4, my + size + 2, size + 8, 2, 66, 133, 244);
  fillRect(data, W, mx - 4, my - 4, 2, size + 8, 66, 133, 244);
  fillRect(data, W, mx + size + 2, my - 4, 2, size + 8, 66, 133, 244);

  // Outer black box
  fillRect(data, W, mx, my, size, size, 0, 0, 0);

  // Carve winding white corridors (20px wide) with clear top-left entrance and bottom-right exit
  fillRect(data, W, mx + 20, my, 20, 100, 255, 255, 255);        // down from top entrance
  fillRect(data, W, mx + 20, my + 80, 120, 20, 255, 255, 255);    // right
  fillRect(data, W, mx + 120, my + 80, 20, 60, 255, 255, 255);    // down
  fillRect(data, W, mx + 40, my + 120, 100, 20, 255, 255, 255);   // left
  fillRect(data, W, mx + 40, my + 120, 20, 40, 255, 255, 255);    // down
  fillRect(data, W, mx + 40, my + 140, 120, 20, 255, 255, 255);   // right
  fillRect(data, W, mx + 140, my + 140, 20, 40, 255, 255, 255);   // down to bottom exit
  // Add a dead-end decoy branch + internal stripes so tile detector sees maze density
  fillRect(data, W, mx + 60, my + 20, 100, 20, 255, 255, 255);
  fillRect(data, W, mx + 140, my + 20, 20, 40, 255, 255, 255);
  fillRect(data, W, mx + 60, my + 50, 80, 16, 255, 255, 255);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.ok(res.points.length >= 4);

  // Every single waypoint MUST lie inside the maze bounds (NOT on the colorful photo above!)
  for (const [px, py] of res.points) {
    const x = (px / 1000) * W;
    const y = (py / 1000) * H;
    assert.ok(x >= mx - 2 && x <= mx + size + 2, `x=${x} escaped maze bounds`);
    assert.ok(y >= my - 2 && y <= my + size + 2, `y=${y} escaped maze bounds`);
    // Ensure waypoint is strictly inside a white corridor, NEVER on a black wall pixel
    const idx = (Math.round(y) * W + Math.round(x)) * 4;
    assert.ok(data[idx]! > 200, `waypoint (${Math.round(x)}, ${Math.round(y)}) hit a black wall!`);
  }
});

test('solveMazeFromImageData never cuts across walls on tight corners and ignores dark photo below gutter', () => {
  const W = 400;
  const H = 520;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  const mx = 60;
  const my = 40;
  const size = 280;
  fillRect(data, W, mx, my, size, size, 0, 0, 0);

  // Tight 14px winding white corridors with many 90-degree corners
  fillRect(data, W, mx, my + 14, 42, 14, 255, 255, 255);         // left entrance
  fillRect(data, W, mx + 28, my + 14, 14, 56, 255, 255, 255);    // down
  fillRect(data, W, mx + 28, my + 56, 84, 14, 255, 255, 255);    // right
  fillRect(data, W, mx + 98, my + 14, 14, 56, 255, 255, 255);    // up
  fillRect(data, W, mx + 98, my + 14, 70, 14, 255, 255, 255);    // right
  fillRect(data, W, mx + 154, my + 14, 14, 140, 255, 255, 255);  // down
  fillRect(data, W, mx + 70, my + 140, 98, 14, 255, 255, 255);   // left
  fillRect(data, W, mx + 70, my + 140, 14, 98, 255, 255, 255);   // down
  fillRect(data, W, mx + 70, my + 224, 182, 14, 255, 255, 255);  // right
  fillRect(data, W, mx + 238, my + 182, 14, 56, 255, 255, 255);  // up
  fillRect(data, W, mx + 238, my + 182, 42, 14, 255, 255, 255);  // right exit
  // Decoy maze texture inside top-right/bottom-left
  fillRect(data, W, mx + 196, my + 42, 56, 14, 255, 255, 255);
  fillRect(data, W, mx + 28, my + 112, 84, 14, 255, 255, 255);
  fillRect(data, W, mx + 28, my + 196, 28, 56, 255, 255, 255);

  // Dark low-saturation photo below a 20px white gutter (must be trimmed away!)
  fillRect(data, W, mx, my + size + 20, size, 120, 42, 48, 44);
  fillRect(data, W, mx + 40, my + size + 40, 80, 70, 110, 95, 85);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.ok(res.bounds);
  assert.ok(
    res.bounds.y + res.bounds.h <= ((my + size + 10) / H) * 1000,
    `bounds leaked into photo below: y=${res.bounds.y}, h=${res.bounds.h}`
  );

  // Verify EVERY straight segment between consecutive waypoints stays strictly off black walls
  let wallHits = 0;
  for (let i = 0; i < res.points.length - 1; i++) {
    const x0 = (res.points[i]![0] / 1000) * W;
    const y0 = (res.points[i]![1] / 1000) * H;
    const x1 = (res.points[i + 1]![0] / 1000) * W;
    const y1 = (res.points[i + 1]![1] / 1000) * H;
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    for (let s = 0; s <= steps; s++) {
      const px = Math.min(W - 1, Math.max(0, Math.round(x0 + ((x1 - x0) * s) / Math.max(1, steps))));
      const py = Math.min(H - 1, Math.max(0, Math.round(y0 + ((y1 - y0) * s) / Math.max(1, steps))));
      const idx = (py * W + px) * 4;
      if (data[idx]! < 80) wallHits++;
    }
  }
  assert.equal(wallHits, 0, `simplified maze path crossed ${wallHits} black wall pixels!`);
});

test('solveMazeFromImageData solves closed-border maze between colored start and end icons', () => {
  const W = 400;
  const H = 400;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  // Outer closed black box with white interior and thick black inner walls (no border openings!)
  const mx = 60;
  const my = 40;
  const size = 280;
  fillRect(data, W, mx, my, size, size, 255, 255, 255);
  // Closed outer frame (6px thick)
  fillRect(data, W, mx, my, size, 6, 0, 0, 0);
  fillRect(data, W, mx, my + size - 6, size, 6, 0, 0, 0);
  fillRect(data, W, mx, my, 6, size, 0, 0, 0);
  fillRect(data, W, mx + size - 6, my, 6, size, 0, 0, 0);
  // Internal maze walls creating a winding corridor from top-left to bottom-right
  fillRect(data, W, mx + 6, my + 70, 210, 6, 0, 0, 0);
  fillRect(data, W, mx + 70, my + 140, 204, 6, 0, 0, 0);
  fillRect(data, W, mx + 6, my + 210, 210, 6, 0, 0, 0);
  // Extra vertical dividers so tile detector registers maze-like flips
  fillRect(data, W, mx + 110, my + 6, 6, 40, 0, 0, 0);
  fillRect(data, W, mx + 160, my + 30, 6, 40, 0, 0, 0);
  fillRect(data, W, mx + 110, my + 100, 6, 40, 0, 0, 0);
  fillRect(data, W, mx + 170, my + 146, 6, 40, 0, 0, 0);

  // Colored start icon (yellow "bee" with black stripe) in top-left room
  fillRect(data, W, mx + 20, my + 20, 24, 20, 245, 205, 45);
  fillRect(data, W, mx + 28, my + 20, 4, 20, 0, 0, 0);

  // Colored end icon (yellow/green "flower") in bottom-right room
  fillRect(data, W, mx + 236, my + 232, 22, 22, 240, 200, 50);
  fillRect(data, W, mx + 245, my + 254, 4, 14, 70, 165, 65);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.match(res.message, /icons/i);
  assert.ok(res.points.length >= 4);

  const start = res.points[0]!;
  const end = res.points[res.points.length - 1]!;
  assert.ok(start[0] < 350 && start[1] < 320, `unexpected start ${start}`);
  assert.ok(end[0] > 650 && end[1] > 680, `unexpected end ${end}`);

  // Zero black wall crossings
  let wallHits = 0;
  for (let i = 0; i < res.points.length - 1; i++) {
    const x0 = (res.points[i]![0] / 1000) * W;
    const y0 = (res.points[i]![1] / 1000) * H;
    const x1 = (res.points[i + 1]![0] / 1000) * W;
    const y1 = (res.points[i + 1]![1] / 1000) * H;
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    for (let s = 0; s <= steps; s++) {
      const px = Math.min(W - 1, Math.max(0, Math.round(x0 + ((x1 - x0) * s) / Math.max(1, steps))));
      const py = Math.min(H - 1, Math.max(0, Math.round(y0 + ((y1 - y0) * s) / Math.max(1, steps))));
      const idx = (py * W + px) * 4;
      const lum = 0.299 * data[idx]! + 0.587 * data[idx + 1]! + 0.114 * data[idx + 2]!;
      const sat = Math.max(data[idx]!, data[idx + 1]!, data[idx + 2]!) - Math.min(data[idx]!, data[idx + 1]!, data[idx + 2]!);
      if (sat < 30 && lum < 80) wallHits++;
    }
  }
  assert.equal(wallHits, 0, `closed-border icon maze crossed ${wallHits} black wall pixels!`);
});

test('solveMazeFromImageData strips dark Chrome image-viewer background and solves maze', () => {
  const W = 440;
  const H = 400;
  const data = new Uint8ClampedArray(W * H * 4);
  // Dark Chrome standalone image viewer background (#0e0e0e)
  fillRect(data, W, 0, 0, W, H, 14, 14, 14);
  // Centered white image card
  fillRect(data, W, 90, 60, 260, 280, 255, 255, 255);

  const mx = 120;
  const my = 90;
  const size = 200;
  fillRect(data, W, mx, my, size, size, 0, 0, 0);
  fillRect(data, W, mx + 20, my, 20, 100, 255, 255, 255);
  fillRect(data, W, mx + 20, my + 80, 140, 20, 255, 255, 255);
  fillRect(data, W, mx + 140, my + 80, 20, 80, 255, 255, 255);
  fillRect(data, W, mx + 60, my + 140, 100, 20, 255, 255, 255);
  fillRect(data, W, mx + 60, my + 140, 20, 60, 255, 255, 255);
  fillRect(data, W, mx + 60, my + 20, 100, 20, 255, 255, 255);
  fillRect(data, W, mx + 140, my + 20, 20, 40, 255, 255, 255);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.ok(res.bounds);
  assert.ok(res.bounds.x > 200 && res.bounds.x < 330, `failed to trim dark left frame: x=${res.bounds.x}`);
  assert.ok(
    res.bounds.x + res.bounds.w < 790,
    `failed to trim dark right frame: right=${res.bounds.x + res.bounds.w}`
  );
  assert.ok(res.points.length >= 4);
});

test('solveMazeFromImageData solves colored-wall maze via adaptive luminance fallback', () => {
  const W = 360;
  const H = 360;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 250, 250, 250);

  const mx = 80;
  const my = 80;
  const size = 200;
  // Saturated royal-blue maze walls (skipped by strict B&W Pass 1, solved by adaptive Pass 2!)
  fillRect(data, W, mx, my, size, size, 25, 75, 165);
  fillRect(data, W, mx + 20, my, 20, 100, 250, 250, 250);
  fillRect(data, W, mx + 20, my + 80, 140, 20, 250, 250, 250);
  fillRect(data, W, mx + 140, my + 80, 20, 80, 250, 250, 250);
  fillRect(data, W, mx + 40, my + 140, 120, 20, 250, 250, 250);
  fillRect(data, W, mx + 40, my + 140, 20, 40, 250, 250, 250);
  fillRect(data, W, mx + 40, my + 160, 120, 20, 250, 250, 250);
  fillRect(data, W, mx + 140, my + 160, 20, 40, 250, 250, 250);
  fillRect(data, W, mx + 60, my + 20, 100, 20, 250, 250, 250);
  fillRect(data, W, mx + 140, my + 20, 20, 40, 250, 250, 250);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.ok(res.points.length >= 4, `expected >=4 waypoints, got ${res.points.length}: ${res.message}`);
});

test('solveMazeFromImageData ignores pale green graph-paper gridlines on dark Google Images preview cards', () => {
  const W = 440;
  const H = 480;
  const data = new Uint8ClampedArray(W * H * 4);
  // Google Images dark-mode preview background (#202124) with white header title speckles
  fillRect(data, W, 0, 0, W, H, 32, 33, 36);
  fillRect(data, W, 65, 22, 110, 12, 235, 235, 235);
  fillRect(data, W, 340, 22, 16, 16, 225, 225, 225);

  // White image card inside dark preview
  const cx = 60;
  const cy = 60;
  const cw = 320;
  const ch = 260;
  fillRect(data, W, cx, cy, cw, ch, 255, 255, 255);

  // Pale teal/green graph-paper grid lines covering the whole maze (must NOT trigger false icon markers!)
  for (let gx = cx; gx < cx + cw; gx += 16) {
    fillRect(data, W, gx, cy, 1, ch, 175, 212, 204);
  }
  for (let gy = cy; gy < cy + ch; gy += 16) {
    fillRect(data, W, cx, gy, cw, 1, 175, 212, 204);
  }

  // Crisp black outer maze walls with top-left entrance and bottom-right exit
  const mx = 90;
  const my = 80;
  const mw = 260;
  const mh = 220;
  fillRect(data, W, mx, my, mw, 5, 0, 0, 0);
  fillRect(data, W, mx, my + mh - 5, mw, 5, 0, 0, 0);
  fillRect(data, W, mx, my, 5, mh, 0, 0, 0);
  fillRect(data, W, mx + mw - 5, my, 5, mh, 0, 0, 0);
  // Carve entrance (top-left) and exit (bottom-right)
  fillRect(data, W, mx + 24, my, 24, 5, 255, 255, 255);
  fillRect(data, W, mx + mw - 48, my + mh - 5, 24, 5, 255, 255, 255);
  // Winding internal black walls
  fillRect(data, W, mx + 5, my + 60, 195, 5, 0, 0, 0);
  fillRect(data, W, mx + 60, my + 120, 195, 5, 0, 0, 0);
  fillRect(data, W, mx + 5, my + 170, 195, 5, 0, 0, 0);
  fillRect(data, W, mx + 90, my + 5, 5, 35, 0, 0, 0);
  fillRect(data, W, mx + 150, my + 25, 5, 35, 0, 0, 0);
  fillRect(data, W, mx + 120, my + 65, 5, 35, 0, 0, 0);
  fillRect(data, W, mx + 170, my + 125, 5, 30, 0, 0, 0);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.match(res.message, /entrance to exit/i, `expected entrance-to-exit solve, got: ${res.message}`);
  assert.ok(res.points.length >= 4);
  const start = res.points[0]!;
  const end = res.points[res.points.length - 1]!;
  assert.ok(start[1] < 260, `start did not begin at top entrance: ${start}`);
  assert.ok(end[1] > 560, `end did not finish at bottom exit: ${end}`);
});

test('solveMazeFromImageData never shrinks a spacious large-cell maze into a quadrant', () => {
  const W = 700;
  const H = 560;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  // Red Pinterest-style badge at top-left outside maze
  fillRect(data, W, 70, 12, 36, 18, 200, 20, 30);

  // Spacious maze with huge 50px white corridors and 6px rounded-style black walls
  const mx = 100;
  const my = 40;
  const mw = 400;
  const mh = 360;
  fillRect(data, W, mx, my, mw, 6, 0, 0, 0);
  fillRect(data, W, mx, my + mh - 6, mw, 6, 0, 0, 0);
  fillRect(data, W, mx, my, 6, mh, 0, 0, 0);
  fillRect(data, W, mx + mw - 6, my, 6, mh, 0, 0, 0);
  // Wide top-left entrance and bottom-right exit
  fillRect(data, W, mx + 20, my, 40, 6, 255, 255, 255);
  fillRect(data, W, mx + mw - 60, my + mh - 6, 40, 6, 255, 255, 255);
  // Spacious internal walls (big white corridors > 55px tall)
  fillRect(data, W, mx + 6, my + 120, 300, 6, 0, 0, 0);
  fillRect(data, W, mx + 100, my + 240, 294, 6, 0, 0, 0);

  // Blog caption text below a wide white gutter
  fillRect(data, W, mx, my + mh + 70, 220, 12, 70, 70, 70);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.ok(res.bounds);
  // Must span FULL maze height (my=40..400 -> y≈71..714), NEVER shrink into a quadrant!
  assert.ok(res.bounds.y < 100, `top trimmed inside maze: y=${res.bounds.y}`);
  assert.ok(res.bounds.y + res.bounds.h > 680, `bottom trimmed short: ${res.bounds.y + res.bounds.h}`);
  assert.ok(res.points[0]![1] < 110, `start missed top-left entrance: ${res.points[0]}`);
  assert.ok(res.points[res.points.length - 1]![1] > 690, `end missed bottom-right exit: ${res.points[res.points.length - 1]}`);
});

test('solveMazeFromImageData solves circular maze with single top entrance and center goal (ignoring clipped bar below)', () => {
  const W = 460;
  const H = 480;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  const cx = 230;
  const cy = 215;
  const rOuter = 175;
  const rMid = 115;
  const rInner = 52;
  const ringThickness = 6;

  // Draw concentric black rings + circular gaps
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      const onOuter = Math.abs(r - rOuter) <= ringThickness / 2 && !(deg >= 262 && deg <= 278); // top gap (12 o'clock)
      const onMid = Math.abs(r - rMid) <= ringThickness / 2 && !(deg >= 82 && deg <= 98);       // bottom gap (6 o'clock)
      const onInner = Math.abs(r - rInner) <= ringThickness / 2 && !(deg >= 352 || deg <= 8);   // right gap (3 o'clock)
      // Add radial spokes so tile density matches a real circular maze
      const spoke =
        (Math.abs(deg - 180) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 130) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 220) < 1.8 && r > rInner && r < rMid);
      if (onOuter || onMid || onInner || spoke) {
        const i = (y * W + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }
  }
  // Thin clipped black bar at bottom simulating a second maze peeking below
  fillRect(data, W, 90, 445, 280, 35, 0, 0, 0);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.match(res.message, /outer entrance to center/i, res.message);
  const start = res.points[0]!;
  const end = res.points[res.points.length - 1]!;
  assert.ok(start[1] < 220, `expected start near top gap, got ${start}`);
  assert.ok(Math.hypot((end[0] / 1000) * W - cx, (end[1] / 1000) * H - cy) < rInner, `expected end inside center circle, got ${end}`);
});

test('solveMazeFromImageData prefers complete visible maze over clipped partial second maze at bottom edge', () => {
  const W = 400;
  const H = 500;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  // Complete upper maze at y=30..230
  const mx = 100;
  const my = 30;
  const size = 200;
  fillRect(data, W, mx, my, size, size, 0, 0, 0);
  fillRect(data, W, mx + 20, my, 20, 100, 255, 255, 255);
  fillRect(data, W, mx + 20, my + 80, 140, 20, 255, 255, 255);
  fillRect(data, W, mx + 140, my + 80, 20, 80, 255, 255, 255);
  fillRect(data, W, mx + 40, my + 140, 120, 20, 255, 255, 255);
  fillRect(data, W, mx + 40, my + 140, 20, 40, 255, 255, 255);
  fillRect(data, W, mx + 40, my + 160, 120, 20, 255, 255, 255);
  fillRect(data, W, mx + 140, my + 160, 20, 40, 255, 255, 255);

  // Clipped partial lower maze touching bottom edge y=330..500
  fillRect(data, W, 60, 330, 280, 170, 0, 0, 0);
  fillRect(data, W, 80, 330, 20, 170, 255, 255, 255);
  fillRect(data, W, 120, 360, 180, 20, 255, 255, 255);
  fillRect(data, W, 120, 410, 180, 20, 255, 255, 255);
  fillRect(data, W, 120, 460, 180, 20, 255, 255, 255);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.ok(res.bounds);
  assert.ok(res.bounds.y + res.bounds.h < 560, `picked clipped lower maze instead of complete upper maze: ${JSON.stringify(res.bounds)}`);
});

test('solveMazeFromImageData finds true 12-o-clock entrance even with stray outer line and occluded bottom bar', () => {
  const W = 540;
  const H = 480;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  const cx = 250;
  const cy = 225;
  const rOuter = 190;
  const rMid = 128;
  const rInner = 58;
  const t = 6;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      const onOuter = Math.abs(r - rOuter) <= t / 2 && !(deg >= 262 && deg <= 278);
      const onMid = Math.abs(r - rMid) <= t / 2 && !(deg >= 82 && deg <= 98);
      const onInner = Math.abs(r - rInner) <= t / 2 && !(deg >= 352 || deg <= 8);
      const spoke =
        (Math.abs(deg - 180) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 135) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 215) < 1.8 && r > rInner && r < rMid);
      if (onOuter || onMid || onInner || spoke) {
        const i = (y * W + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }
  }
  // Stray diagonal line outside the right side (simulating bad prior annotation)
  for (let s = 0; s <= 240; s++) {
    const lx = Math.round(410 + (s / 240) * 105);
    const ly = Math.round(25 + (s / 240) * 260);
    fillRect(data, W, lx, ly, 3, 3, 0, 0, 0);
  }
  // Solid black footer strip partially occluded by a rounded white UI pill on bottom rows
  fillRect(data, W, 65, 452, 370, 22, 0, 0, 0);
  fillRect(data, W, 110, 466, 130, 12, 235, 240, 245);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.match(res.message, /outer entrance to center/i, res.message);
  const startPx = { x: (res.points[0]![0] / 1000) * W, y: (res.points[0]![1] / 1000) * H };
  const endPx = {
    x: (res.points[res.points.length - 1]![0] / 1000) * W,
    y: (res.points[res.points.length - 1]![1] / 1000) * H,
  };
  assert.ok(Math.abs(startPx.x - cx) < 28 && startPx.y < cy - rOuter + 28, `expected 12-o-clock start, got ${JSON.stringify(startPx)}`);
  assert.ok(Math.hypot(endPx.x - cx, endPx.y - cy) < rInner, `expected center end, got ${JSON.stringify(endPx)}`);
});

test('solveMazeFromImageData never returns a fake 2-waypoint line when a dark chat card sits in bottom-right corner', () => {
  const W = 560;
  const H = 480;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  const cx = 250;
  const cy = 225;
  const rOuter = 190;
  const rMid = 128;
  const rInner = 58;
  const t = 6;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      const onOuter = Math.abs(r - rOuter) <= t / 2 && !(deg >= 262 && deg <= 278);
      const onMid = Math.abs(r - rMid) <= t / 2 && !(deg >= 82 && deg <= 98);
      const onInner = Math.abs(r - rInner) <= t / 2 && !(deg >= 352 || deg <= 8);
      const spoke =
        (Math.abs(deg - 180) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 135) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 215) < 1.8 && r > rInner && r < rMid);
      if (onOuter || onMid || onInner || spoke) {
        const i = (y * W + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }
  }
  // Dark floating chat panel overlapping bottom-right corner + thin scrollbar on right edge
  fillRect(data, W, 420, 290, 130, 180, 22, 24, 30);
  fillRect(data, W, 542, 30, 4, 210, 160, 165, 175);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  if (res.ok) {
    assert.ok(res.points.length >= 4, `fake short line returned: ${JSON.stringify(res)}`);
    assert.match(res.message, /outer entrance to center/i, res.message);
    const startPx = { x: (res.points[0]![0] / 1000) * W, y: (res.points[0]![1] / 1000) * H };
    assert.ok(startPx.x < cx + 50, `escaped into right white margin: ${JSON.stringify(startPx)}`);
  }
});

test('solveMazeFromImageData solves 2-gap circular maze even when center circle is closed', () => {
  const W = 460;
  const H = 460;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  const cx = 230;
  const cy = 230;
  const rOuter = 175;
  const rMid = 115;
  const rInner = 52;
  const t = 6;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      const onOuter =
        Math.abs(r - rOuter) <= t / 2 &&
        !(deg >= 262 && deg <= 278) &&
        !(deg >= 82 && deg <= 98);
      const onMid =
        Math.abs(r - rMid) <= t / 2 &&
        !(deg >= 172 && deg <= 188) &&
        !(deg >= 352 || deg <= 8);
      // Solid filled center disk (no center goal room!)
      const solidCenter = r <= rInner;
      const spoke =
        (Math.abs(deg - 230) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 45) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 135) < 1.8 && r > rInner && r < rMid);
      if (onOuter || onMid || solidCenter || spoke) {
        const i = (y * W + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }
  }

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.ok(res.points.length >= 6);
  const start = res.points[0]!;
  const end = res.points[res.points.length - 1]!;
  assert.ok(start[1] < 200, `expected top outer entrance, got ${start}`);
  assert.ok(end[1] > 800, `expected bottom outer exit, got ${end}`);
});

test('solveMazeFromImageData solves inverted dark-mode maze (white walls on dark background)', () => {
  const W = 400;
  const H = 400;
  const data = new Uint8ClampedArray(W * H * 4);
  // Dark background
  fillRect(data, W, 0, 0, W, H, 16, 18, 22);

  const mx = 80;
  const my = 80;
  const size = 240;
  // Bright white walls on dark corridor interior
  fillRect(data, W, mx, my, size, 6, 240, 242, 245);
  fillRect(data, W, mx, my + size - 6, size, 6, 240, 242, 245);
  fillRect(data, W, mx, my, 6, size, 240, 242, 245);
  fillRect(data, W, mx + size - 6, my, 6, size, 240, 242, 245);
  // Top-left entrance & bottom-right exit
  fillRect(data, W, mx + 24, my, 24, 6, 16, 18, 22);
  fillRect(data, W, mx + size - 48, my + size - 6, 24, 6, 16, 18, 22);
  // Internal walls
  fillRect(data, W, mx + 6, my + 60, 170, 6, 240, 242, 245);
  fillRect(data, W, mx + 64, my + 120, 170, 6, 240, 242, 245);
  fillRect(data, W, mx + 6, my + 180, 170, 6, 240, 242, 245);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.ok(res.points.length >= 4);
  assert.ok(res.points[0]![1] < 280, `unexpected start ${res.points[0]}`);
  assert.ok(res.points[res.points.length - 1]![1] > 720, `unexpected end ${res.points[res.points.length - 1]}`);
});

test('solveMazeFromImageData handles circular maze cropped right up to y=0 with bottom bar and dock pill', () => {
  const W = 560;
  const H = 410;
  const data = new Uint8ClampedArray(W * H * 4);
  fillRect(data, W, 0, 0, W, H, 255, 255, 255);

  const cx = 270;
  const cy = 194;
  const rOuter = 190;
  const rMid = 128;
  const rInner = 58;
  const t = 6;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      const onOuter = Math.abs(r - rOuter) <= t / 2 && !(deg >= 262 && deg <= 278);
      const onMid = Math.abs(r - rMid) <= t / 2 && !(deg >= 82 && deg <= 98);
      const onInner = Math.abs(r - rInner) <= t / 2 && !(deg >= 352 || deg <= 8);
      const spoke =
        (Math.abs(deg - 180) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 135) < 1.8 && r > rMid && r < rOuter) ||
        (Math.abs(deg - 215) < 1.8 && r > rInner && r < rMid);
      if (onOuter || onMid || onInner || spoke) {
        const i = (y * W + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }
  }
  // Thin black horizontal strip at bottom + collapsed vertical dock pill on bottom-right
  fillRect(data, W, 80, 396, 380, 12, 0, 0, 0);
  fillRect(data, W, 526, 300, 20, 96, 28, 30, 36);

  const res = solveMazeFromImageData({ width: W, height: H, data });
  assert.equal(res.ok, true, res.message);
  assert.match(res.message, /outer entrance to center/i, res.message);
  const startPx = { x: (res.points[0]![0] / 1000) * W, y: (res.points[0]![1] / 1000) * H };
  assert.ok(Math.abs(startPx.x - cx) < 28 && startPx.y < 30, `expected top gap at y=0, got ${JSON.stringify(startPx)}`);
});
