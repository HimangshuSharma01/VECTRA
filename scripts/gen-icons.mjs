import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Pure-Node PNG writer matching the VECTRA App orbital planet logo
// across Chrome extension icon sizes (16, 32, 48, 128).
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, combined, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, lo = 0, hi = 1) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size * 0.5;
  const cy = size * 0.5;
  const cornerR = size * 0.22;
  const half = size * 0.46;

  // Tilted ellipse parameters matching the VECTRA App orbital ring
  const angle = -0.34;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const orbitRx = size * 0.34;
  const orbitRy = size * 0.125;
  const sphereR = size * 0.215;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded-square SDF
      const dx = Math.abs(x + 0.5 - cx) - (half - cornerR);
      const dy = Math.abs(y + 0.5 - cy) - (half - cornerR);
      const dist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - cornerR;
      const alphaBg = clamp(1 - dist / 1.5);
      if (alphaBg <= 0) continue;

      // Obsidian gradient background
      const nx = (x - cx) / size;
      const ny = (y - cy) / size;
      const glowTop = Math.exp(-((nx + 0.22) ** 2 + (ny + 0.35) ** 2) * 5.2);
      let r = 8 + glowTop * 46;
      let g = 9 + glowTop * 60;
      let b = 13 + glowTop * 112;

      // Subtle glass border
      const edgeGlow = Math.exp(-((dist + 1.2) ** 2) / 3.0) * 0.28;
      r += edgeGlow * 170;
      g += edgeGlow * 195;
      b += edgeGlow * 255;

      // Outer ambient aura
      const dCenter = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const aura = Math.exp(-((dCenter / (size * 0.29)) ** 2)) * 0.42;
      r += aura * 115;
      g += aura * 155;
      b += aura * 245;

      // Ring ellipse coordinates + smooth front/back blend to avoid a hard seam at ry = 0
      const rx = (x + 0.5 - cx) * cosA - (y + 0.5 - cy) * sinA;
      const ry = (x + 0.5 - cx) * sinA + (y + 0.5 - cy) * cosA;
      const normEll = Math.hypot(rx / orbitRx, ry / orbitRy);
      const ringDist = Math.abs(normEll - 1) * orbitRy;
      const ringThickness = Math.max(1.25, size * 0.02);
      const ringAlpha = clamp(1 - ringDist / ringThickness);
      const frontBlend = smoothstep(-orbitRy * 0.22, orbitRy * 0.22, ry);

      const violet = clamp((rx / orbitRx + 1) * 0.5);
      const backR = 190 * (1 - violet) + 175 * violet;
      const backG = 212 * (1 - violet) + 150 * violet;
      const backB = 255;
      const spec = clamp(Math.cos(Math.atan2(ry / orbitRy, rx / orbitRx) - 0.8));
      const frontR = 195 + spec * 60;
      const frontG = 212 + spec * 43;
      const frontB = 255;

      const rr = backR * (1 - frontBlend) + frontR * frontBlend;
      const rg = backG * (1 - frontBlend) + frontG * frontBlend;
      const rb = backB * (1 - frontBlend) + frontB * frontBlend;
      const ringWeight = 0.5 * (1 - frontBlend) + (0.76 + spec * 0.22) * frontBlend;

      // Orbit ring (back half behind planet)
      if (ry <= 0 && ringAlpha > 0) {
        const k = ringAlpha * ringWeight;
        r = r * (1 - k) + rr * k;
        g = g * (1 - k) + rg * k;
        b = b * (1 - k) + rb * k;
      }

      // Luminous planet sphere
      if (dCenter <= sphereR + 1.5) {
        const sa = clamp((sphereR + 1.5 - dCenter) / 1.5);
        const lx = (x + 0.5 - (cx - sphereR * 0.34)) / (sphereR * 1.35);
        const ly = (y + 0.5 - (cy - sphereR * 0.38)) / (sphereR * 1.35);
        const ld = clamp(Math.hypot(lx, ly));
        const sr = 255 * (1 - ld) ** 1.6 + 111 * (1 - ld * 0.55) + 22 * ld;
        const sg = 255 * (1 - ld) ** 1.5 + 132 * (1 - ld * 0.55) + 26 * ld;
        const sb = 255 * (1 - ld) ** 1.2 + 220 * (1 - ld * 0.4) + 48 * ld;
        r = r * (1 - sa) + clamp(sr / 255) * 255 * sa;
        g = g * (1 - sa) + clamp(sg / 255) * 255 * sa;
        b = b * (1 - sa) + clamp(sb / 255) * 255 * sa;
      }

      // Orbit ring (front half across planet)
      if (ry > 0 && ringAlpha > 0) {
        const k = ringAlpha * ringWeight;
        r = r * (1 - k) + rr * k;
        g = g * (1 - k) + rg * k;
        b = b * (1 - k) + rb * k;
      }

      const i = (y * size + x) * 4;
      rgba[i] = Math.round(clamp(r / 255) * 255);
      rgba[i + 1] = Math.round(clamp(g / 255) * 255);
      rgba[i + 2] = Math.round(clamp(b / 255) * 255);
      rgba[i + 3] = Math.round(alphaBg * 255);
    }
  }
  return encodePng(size, size, rgba);
}

const outDir = path.resolve('icons');
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(outDir, `icon${size}.png`), renderIcon(size));
}
console.log('Generated VECTRA App logo icons: 16, 32, 48, 128');
