/**
 * Zero-dependency binary PDF helpers (pure TypeScript — runs in Node, Service Worker, and Offscreen).
 * Builds RFC-compliant multi-page PDFs from JPEG byte arrays using /DCTDecode XObjects,
 * and inspects existing PDF headers/page counts without uploading bytes anywhere.
 */

export interface PdfJpegInput {
  jpegBytes: Uint8Array;
  width: number;
  height: number;
}

export interface BuildPdfOptions {
  pageSize?: 'a4' | 'letter' | 'fit';
  marginPt?: number;
  title?: string;
}

export interface PdfInspection {
  isPdf: boolean;
  version: string;
  pageCount: number;
  byteLength: number;
  encrypted: boolean;
}

const PAGE_DIMS_PT: Record<'a4' | 'letter', { w: number; h: number }> = {
  a4: { w: 595.28, h: 841.89 },
  letter: { w: 612, h: 792 },
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function dataUrlToBytes(dataUrl: string): { mimeType: string; bytes: Uint8Array } {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error('Invalid data URL');
  const mimeType = (m[1] || 'application/octet-stream').toLowerCase();
  if (m[2]) {
    return { mimeType, bytes: base64ToUint8(m[3]!) };
  }
  const decoded = decodeURIComponent(m[3] || '');
  return { mimeType, bytes: new TextEncoder().encode(decoded) };
}

export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType};base64,${uint8ToBase64(bytes)}`;
}

/**
 * Extracts width & height from a JPEG byte stream by scanning SOF markers.
 */
export function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1]!;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const segLen = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (segLen < 2 || offset + 2 + segLen > bytes.length) break;
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7) {
      const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
      if (width > 0 && height > 0) return { width, height };
    }
    offset += 2 + segLen;
  }
  return null;
}

/**
 * Locally inspects a PDF byte buffer without uploading anything.
 */
export function analyzePdfBytes(bytes: Uint8Array): PdfInspection {
  const headerSlice = bytes.subarray(0, Math.min(bytes.length, 32));
  const header = new TextDecoder('latin1').decode(headerSlice);
  const verMatch = /%PDF-(\d+\.\d+)/.exec(header);
  if (!verMatch) {
    return { isPdf: false, version: '', pageCount: 0, byteLength: bytes.length, encrypted: false };
  }
  const body = new TextDecoder('latin1').decode(bytes);
  // Count `/Type /Page` (excluding `/Type /Pages`)
  const pageMatches = body.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  const encrypted = /\/Encrypt\b/.test(body);
  return {
    isPdf: true,
    version: verMatch[1]!,
    pageCount: pageMatches ? pageMatches.length : 0,
    byteLength: bytes.length,
    encrypted,
  };
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function pdfNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Assembles one or more JPEG images into a clean, valid PDF document with exact xref offsets.
 */
export function buildPdfFromJpegs(
  images: PdfJpegInput[],
  opts: BuildPdfOptions = {}
): Uint8Array {
  if (images.length === 0) {
    throw new Error('At least one JPEG image is required to build a PDF');
  }
  const pageSize = opts.pageSize ?? 'a4';
  const marginPt = opts.marginPt ?? (pageSize === 'fit' ? 0 : 18);
  const enc = new TextEncoder();

  // Object layout:
  // 1: Catalog
  // 2: Pages
  // For page i (0-based):
  //   pageObj = 3 + i * 3
  //   imgObj  = 4 + i * 3
  //   contObj = 5 + i * 3
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let cursor = 0;

  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    cursor += bytes.length;
  };

  const pushObj = (objNum: number, bodyParts: Array<Uint8Array | string>) => {
    offsets[objNum] = cursor;
    push(`${objNum} 0 obj\n`);
    for (const part of bodyParts) push(part);
    push(`\nendobj\n`);
  };

  push('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const kidsRefs = images.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  pushObj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  pushObj(2, [`<< /Type /Pages /Kids [ ${kidsRefs} ] /Count ${images.length} >>`]);

  for (let i = 0; i < images.length; i++) {
    const img = images[i]!;
    const pageObj = 3 + i * 3;
    const imgObj = 4 + i * 3;
    const contObj = 5 + i * 3;

    const naturalW = Math.max(1, img.width);
    const naturalH = Math.max(1, img.height);
    let pageW: number;
    let pageH: number;
    let drawW: number;
    let drawH: number;
    let drawX: number;
    let drawY: number;

    if (pageSize === 'fit') {
      pageW = naturalW * 0.75; // 96 DPI px -> pt
      pageH = naturalH * 0.75;
      drawW = pageW;
      drawH = pageH;
      drawX = 0;
      drawY = 0;
    } else {
      const base = PAGE_DIMS_PT[pageSize];
      const landscape = naturalW > naturalH * 1.15;
      pageW = landscape ? base.h : base.w;
      pageH = landscape ? base.w : base.h;
      const availW = Math.max(10, pageW - marginPt * 2);
      const availH = Math.max(10, pageH - marginPt * 2);
      const scale = Math.min(availW / naturalW, availH / naturalH);
      drawW = naturalW * scale;
      drawH = naturalH * scale;
      drawX = (pageW - drawW) / 2;
      drawY = (pageH - drawH) / 2;
    }

    pushObj(pageObj, [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNum(pageW)} ${pdfNum(pageH)}] ` +
        `/Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contObj} 0 R >>`,
    ]);

    pushObj(imgObj, [
      `<< /Type /XObject /Subtype /Image /Width ${naturalW} /Height ${naturalH} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpegBytes.length} >>\nstream\n`,
      img.jpegBytes,
      '\nendstream',
    ]);

    const streamStr = `q\n${pdfNum(drawW)} 0 0 ${pdfNum(drawH)} ${pdfNum(drawX)} ${pdfNum(drawY)} cm\n/Im0 Do\nQ\n`;
    const streamBytes = enc.encode(streamStr);
    pushObj(contObj, [
      `<< /Length ${streamBytes.length} >>\nstream\n`,
      streamBytes,
      '\nendstream',
    ]);
  }

  const totalObjs = 3 + images.length * 3;
  const xrefStart = cursor;
  push(`xref\n0 ${totalObjs}\n`);
  push('0000000000 65535 f \n');
  for (let i = 1; i < totalObjs; i++) {
    const off = offsets[i] ?? 0;
    push(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  return concatBytes(chunks);
}

/**
 * Extracts raw /DCTDecode JPEG streams directly from a PDF byte buffer.
 * Works on every PNG/image-to-PDF conversion, scanner PDF, camera PDF, and signature PDF
 * without requiring PDF.js or uploading bytes anywhere.
 */
export function extractJpegsFromPdf(pdfBytes: Uint8Array): PdfJpegInput[] {
  const results: PdfJpegInput[] = [];
  const raw = new TextDecoder('latin1').decode(pdfBytes);
  const streamToken = 'stream';
  const endToken = 'endstream';
  let cursor = 0;

  while (cursor < raw.length) {
    const streamIdx = raw.indexOf(streamToken, cursor);
    if (streamIdx === -1) break;
    // Ensure we matched standalone `stream`, not `endstream`
    if (streamIdx >= 3 && raw.slice(streamIdx - 3, streamIdx) === 'end') {
      cursor = streamIdx + streamToken.length;
      continue;
    }
    const afterStream = streamIdx + streamToken.length;
    let dataStart = afterStream;
    if (raw[dataStart] === '\r' && raw[dataStart + 1] === '\n') dataStart += 2;
    else if (raw[dataStart] === '\n' || raw[dataStart] === '\r') dataStart += 1;
    else {
      cursor = afterStream;
      continue;
    }

    const dictStart = Math.max(0, streamIdx - 600);
    const dictSlice = raw.slice(dictStart, streamIdx);
    const isJpegDict = /\/DCTDecode\b/.test(dictSlice) || /\/Subtype\s*\/Image\b/.test(dictSlice);

    const endIdx = raw.indexOf(endToken, dataStart);
    if (endIdx === -1) break;
    let dataEnd = endIdx;
    if (raw[dataEnd - 2] === '\r' && raw[dataEnd - 1] === '\n') dataEnd -= 2;
    else if (raw[dataEnd - 1] === '\n' || raw[dataEnd - 1] === '\r') dataEnd -= 1;

    if (isJpegDict && dataEnd > dataStart + 12) {
      const slice = pdfBytes.subarray(dataStart, dataEnd);
      if (slice[0] === 0xff && slice[1] === 0xd8) {
        const dims = parseJpegDimensions(slice);
        if (dims) {
          results.push({ jpegBytes: new Uint8Array(slice), width: dims.width, height: dims.height });
        }
      }
    }

    cursor = endIdx + endToken.length;
  }

  // Fallback raw SOI..EOI scan for unusual PDFs whose dict spans >600 chars
  if (results.length === 0) {
    let i = 0;
    while (i + 4 < pdfBytes.length) {
      if (pdfBytes[i] === 0xff && pdfBytes[i + 1] === 0xd8 && pdfBytes[i + 2] === 0xff) {
        let j = i + 3;
        while (j + 1 < pdfBytes.length) {
          if (pdfBytes[j] === 0xff && pdfBytes[j + 1] === 0xd9) {
            const candidate = pdfBytes.subarray(i, j + 2);
            const dims = parseJpegDimensions(candidate);
            if (dims && candidate.length > 64) {
              results.push({ jpegBytes: new Uint8Array(candidate), width: dims.width, height: dims.height });
              i = j + 2;
              break;
            }
          }
          j++;
        }
      }
      i++;
    }
  }

  return results;
}
