import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Pure-Node PNG writer for crisp anti-aliased VECTRA glowing orb icons.
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function segDist(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  return Math.sqrt(dx * dx + dy * dy);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const rBase = size * 0.44;
  const aa = 1.4 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x - cx) / rBase;
      const ny = (y - cy) / rBase;
      const dist = Math.sqrt(nx * nx + ny * ny);

      // Rounded squircle outer dark tile
      const sx = Math.abs(nx) / 1.07;
      const sy = Math.abs(ny) / 1.07;
      const squircle = Math.pow(Math.pow(sx, 4.5) + Math.pow(sy, 4.5), 1 / 4.5);
      const bgAlpha = 1 - smoothstep(0.95 - aa * 2, 1.0 + aa * 2, squircle);

      let r = 0;
      let g = 0;
      let b = 0;
      let a = bgAlpha;

      // Subtle monochrome inner glow
      const glow = Math.exp(-dist * dist * 2.1);
      r += glow * 34;
      g += glow * 34;
      b += glow * 34;

      // Crisp monochrome white ring with subtle shaded gradient
      const angle = Math.atan2(ny, nx);
      const tGrad = 0.5 + 0.5 * Math.cos(angle - 0.8);
      const ringDist = Math.abs(dist - 0.62);
      const ringAlpha = 1 - smoothstep(0.085, 0.13 + aa, ringDist);

      const shade = Math.round(185 + tGrad * 70);
      const rr = shade;
      const rg = shade;
      const rb = shade;

      // Inner soft pure-white orb core centered slightly above center
      const coreDist = Math.sqrt(nx * nx + (ny + 0.11) * (ny + 0.11));
      const coreAlpha = 1 - smoothstep(0.21, 0.27 + aa, coreDist);
      const cVal = Math.round(225 + Math.max(0, 1 - coreDist * 2.2) * 30);
      const cr = cVal;
      const cg = cVal;
      const cb = cVal;

      // Smooth rounded downward chevron beneath the orb
      const dLeft = segDist(nx, ny, -0.22, 0.19, 0, 0.37);
      const dRight = segDist(nx, ny, 0.22, 0.19, 0, 0.37);
      const chDist = Math.min(dLeft, dRight);
      const chAlpha = 1 - smoothstep(0.052, 0.052 + aa * 2.2, chDist);

      // Composite ring
      if (ringAlpha > 0) {
        r = r * (1 - ringAlpha) + rr * ringAlpha;
        g = g * (1 - ringAlpha) + rg * ringAlpha;
        b = b * (1 - ringAlpha) + rb * ringAlpha;
      }
      // Composite glossy highlight core
      if (coreAlpha > 0) {
        const cMix = coreAlpha * 0.96;
        r = r * (1 - cMix) + cr * cMix;
        g = g * (1 - cMix) + cg * cMix;
        b = b * (1 - cMix) + cb * cMix;
      }
      // Composite rounded chevron
      if (chAlpha > 0) {
        const m = chAlpha;
        r = r * (1 - m) + 255 * m;
        g = g * (1 - m) + 255 * m;
        b = b * (1 - m) + 255 * m;
      }

      // Outer white rim on pure black squircle
      const rim = Math.exp(-Math.pow((squircle - 0.91) / 0.045, 2)) * 0.35;
      r += rim * 255;
      g += rim * 255;
      b += rim * 255;

      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(Math.max(0, Math.min(255, r)));
      rgba[idx + 1] = Math.round(Math.max(0, Math.min(255, g)));
      rgba[idx + 2] = Math.round(Math.max(0, Math.min(255, b)));
      rgba[idx + 3] = Math.round(Math.max(0, Math.min(255, a * 255)));
    }
  }
  return encodePNG(size, size, rgba);
}

const outDir = path.resolve('icons');
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(outDir, `icon${size}.png`), renderIcon(size));
}
console.log('Generated VECTRA icons: 16, 32, 48, 128');
