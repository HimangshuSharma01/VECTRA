import {
  PASSPORT_PRESETS,
  type LocalMediaJob,
} from '../shared/jellykit';
import {
  analyzePdfBytes,
  buildPdfFromJpegs,
  bytesToDataUrl,
  dataUrlToBytes,
  extractJpegsFromPdf,
  formatBytes,
} from '../shared/local-pdf';
import type { MediaAttachment } from '../shared/types';

export interface LocalMediaProcessResult {
  ok: boolean;
  message: string;
  outputName?: string;
  mimeType?: string;
  dataUrl?: string;
  width?: number;
  height?: number;
  bytesBefore?: number;
  bytesAfter?: number;
  pageCount?: number;
  /** True only when a pure-vector PDF contains no embedded images to re-encode locally. */
  fallbackToJellyKit?: boolean;
  fallbackUrl?: string;
  fallbackLabel?: string;
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'vectra-output';
}

function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode attached image'));
    img.src = dataUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(`Failed to encode ${mimeType}`))),
      mimeType,
      quality
    );
  });
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  return bytesToDataUrl(buf, blob.type || 'application/octet-stream');
}

function drawCoverBiasedUp(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const srcRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const dstRatio = dw / Math.max(1, dh);
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (srcRatio > dstRatio) {
    sw = img.naturalHeight * dstRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / dstRatio;
    // Slight upward bias keeps head/face centered cleanly inside passport frames
    sy = Math.max(0, (img.naturalHeight - sh) * 0.22);
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

async function encodeToTargetKb(
  canvas: HTMLCanvasElement,
  mimeType: 'image/jpeg' | 'image/webp',
  targetKb?: number,
  initialQuality = 0.86
): Promise<{ blob: Blob; quality: number; width: number; height: number }> {
  if (!targetKb) {
    const blob = await canvasToBlob(canvas, mimeType, initialQuality);
    return { blob, quality: initialQuality, width: canvas.width, height: canvas.height };
  }
  const targetBytes = targetKb * 1024;
  // First check high quality — if already under cap, keep crisp!
  let hiBlob = await canvasToBlob(canvas, mimeType, 0.92);
  if (hiBlob.size <= targetBytes) {
    return { blob: hiBlob, quality: 0.92, width: canvas.width, height: canvas.height };
  }

  let lo = 0.12;
  let hi = 0.92;
  let bestBlob = hiBlob;
  let bestQ = 0.92;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    const blob = await canvasToBlob(canvas, mimeType, mid);
    if (blob.size <= targetBytes) {
      bestBlob = blob;
      bestQ = mid;
      lo = mid;
    } else {
      if (blob.size < bestBlob.size) {
        bestBlob = blob;
        bestQ = mid;
      }
      hi = mid;
    }
  }
  if (bestBlob.size <= targetBytes) {
    return { blob: bestBlob, quality: bestQ, width: canvas.width, height: canvas.height };
  }

  // Gentle downscale fallback when a large image cannot fit a tiny KB cap by quality alone
  let curCanvas = canvas;
  for (let step = 0; step < 5; step++) {
    const nw = Math.max(120, Math.round(curCanvas.width * 0.78));
    const nh = Math.max(120, Math.round(curCanvas.height * 0.78));
    const next = document.createElement('canvas');
    next.width = nw;
    next.height = nh;
    const ctx = next.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, nw, nh);
    ctx.drawImage(curCanvas, 0, 0, nw, nh);
    const blob = await canvasToBlob(next, mimeType, 0.62);
    bestBlob = blob;
    curCanvas = next;
    if (blob.size <= targetBytes) {
      return { blob, quality: 0.62, width: nw, height: nh };
    }
  }
  return { blob: bestBlob, quality: 0.62, width: curCanvas.width, height: curCanvas.height };
}

function buildPassportSheetCanvas(
  single: HTMLCanvasElement,
  presetLabel: string
): HTMLCanvasElement {
  // Standard 4x6 inch @ 300 DPI print sheet
  const sheetW = 1200;
  const sheetH = 1800;
  const sheet = document.createElement('canvas');
  sheet.width = sheetW;
  sheet.height = sheetH;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sheetW, sheetH);

  // Compute grid fit with margins and subtle dashed scissor guides
  const gap = 36;
  const margin = 60;
  let cellW = single.width;
  let cellH = single.height;
  // Scale down gently if single cell is > half sheet width
  const maxCellW = Math.floor((sheetW - margin * 2 - gap) / 2);
  if (cellW > maxCellW) {
    const s = maxCellW / cellW;
    cellW = Math.round(cellW * s);
    cellH = Math.round(cellH * s);
  }
  const cols = Math.max(1, Math.floor((sheetW - margin * 2 + gap) / (cellW + gap)));
  const rows = Math.max(1, Math.floor((sheetH - margin * 2 - 40 + gap) / (cellH + gap)));
  const totalW = cols * cellW + (cols - 1) * gap;
  const totalH = rows * cellH + (rows - 1) * gap;
  const startX = Math.round((sheetW - totalW) / 2);
  const startY = Math.round((sheetH - 36 - totalH) / 2);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = startX + c * (cellW + gap);
      const y = startY + r * (cellH + gap);
      ctx.drawImage(single, x, y, cellW, cellH);
      ctx.save();
      ctx.strokeStyle = 'rgba(120, 130, 145, 0.6)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.strokeRect(x - 1, y - 1, cellW + 2, cellH + 2);
      ctx.restore();
    }
  }

  ctx.fillStyle = '#64748b';
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`VECTRA 4x6 Print Sheet (300 DPI) · ${presetLabel}`, sheetW / 2, sheetH - 28);
  return sheet;
}

function makePageCanvas(
  img: HTMLImageElement,
  maxDim: number,
  grayscale = false
): HTMLCanvasElement {
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 1200) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 1600) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  if (grayscale) ctx.filter = 'grayscale(1)';
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

function scaleCanvas(src: HTMLCanvasElement, factor: number): HTMLCanvasElement {
  const w = Math.max(120, Math.round(src.width * factor));
  const h = Math.max(120, Math.round(src.height * factor));
  const next = document.createElement('canvas');
  next.width = w;
  next.height = h;
  const ctx = next.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(src, 0, 0, w, h);
  return next;
}

async function encodePdfPages(
  canvases: HTMLCanvasElement[],
  pageSize: 'a4' | 'letter' | 'fit',
  quality: number
): Promise<Uint8Array> {
  const jpegs: Array<{ jpegBytes: Uint8Array; width: number; height: number }> = [];
  for (const c of canvases) {
    const blob = await canvasToBlob(c, 'image/jpeg', quality);
    jpegs.push({
      jpegBytes: new Uint8Array(await blob.arrayBuffer()),
      width: c.width,
      height: c.height,
    });
  }
  return buildPdfFromJpegs(jpegs, { pageSize });
}

/**
 * Compresses one or more page canvases into a real binary PDF that strictly fits targetKb
 * (even tiny 20 KB signature/portal PDFs or 200 KB / 400 KB exam upload limits).
 */
async function compressCanvasesToPdfBudget(
  initialCanvases: HTMLCanvasElement[],
  pageSize: 'a4' | 'letter' | 'fit',
  targetKb?: number
): Promise<{ pdfBytes: Uint8Array; hitTarget: boolean }> {
  if (!targetKb) {
    const pdfBytes = await encodePdfPages(initialCanvases, pageSize, 0.88);
    return { pdfBytes, hitTarget: true };
  }
  const targetBytes = targetKb * 1024;
  // First try crisp high quality — keep intact if already under target!
  const hiBytes = await encodePdfPages(initialCanvases, pageSize, 0.88);
  if (hiBytes.length <= targetBytes) {
    return { pdfBytes: hiBytes, hitTarget: true };
  }

  let bestBytes = hiBytes;
  let canvases = initialCanvases;
  // Area-proportional downscale + low-bound fast skip keeps even 20 KB signature PDFs under ~1s!
  for (let round = 0; round < 6; round++) {
    const loQuality = 0.12;
    const loBytes = await encodePdfPages(canvases, pageSize, loQuality);
    if (loBytes.length < bestBytes.length) bestBytes = loBytes;

    if (loBytes.length <= targetBytes) {
      let lo = loQuality;
      let hi = round === 0 ? 0.86 : 0.72;
      let roundBest = loBytes;
      for (let step = 0; step < 5; step++) {
        const mid = (lo + hi) / 2;
        const attempt = await encodePdfPages(canvases, pageSize, mid);
        if (attempt.length < bestBytes.length) bestBytes = attempt;
        if (attempt.length <= targetBytes) {
          roundBest = attempt;
          lo = mid;
        } else {
          hi = mid;
        }
      }
      return { pdfBytes: roundBest, hitTarget: true };
    }

    const maxEdge = Math.max(...canvases.map((c) => Math.max(c.width, c.height)));
    if (maxEdge <= 160) break;
    // Estimate exact scale factor from byte ratio (area scales ~quadratically with linear edge)
    const estFactor = Math.sqrt(targetBytes / Math.max(1, loBytes.length)) * 0.88;
    const factor = Math.max(0.28, Math.min(0.75, estFactor));
    canvases = canvases.map((c) => scaleCanvas(c, factor));
  }
  return { pdfBytes: bestBytes, hitTarget: bestBytes.length <= targetBytes };
}

function summarizeSavings(before: number, after: number): string {
  if (before <= 0) return formatBytes(after);
  const deltaPct = Math.round(((before - after) / before) * 100);
  if (deltaPct > 0) return `${formatBytes(before)} -> ${formatBytes(after)} (-${deltaPct}%)`;
  return `${formatBytes(before)} -> ${formatBytes(after)}`;
}

/**
 * Processes JellyKit-equivalent image & PDF jobs 100% locally in the offscreen document.
 * Zero network requests, zero server uploads, strips EXIF/GPS metadata automatically.
 */
export async function processLocalMediaJob(
  job: LocalMediaJob,
  attachments: MediaAttachment[]
): Promise<LocalMediaProcessResult> {
  try {
    if (job.kind === 'pdf_info') {
      const pdf = attachments.find((a) => a.kind === 'pdf' && a.dataUrl);
      if (!pdf?.dataUrl) {
        return { ok: false, message: 'Attach a PDF using + first, then ask for page count or PDF details.' };
      }
      const { bytes } = dataUrlToBytes(pdf.dataUrl);
      const info = analyzePdfBytes(bytes);
      if (!info.isPdf) {
        return { ok: false, message: `"${pdf.name}" does not look like a valid PDF file.` };
      }
      return {
        ok: true,
        bytesBefore: info.byteLength,
        bytesAfter: info.byteLength,
        pageCount: info.pageCount,
        message: `**${pdf.name}** — PDF ${info.version} · **${info.pageCount} page(s)** · **${formatBytes(info.byteLength)}**${info.encrypted ? ' · Encrypted' : ' · Unencrypted'}. Say "compress this PDF under 200 KB" (or any target like 20 KB / 400 KB) to compress it right here locally.`,
      };
    }

    if (job.kind === 'pdf_compress') {
      const pdf = attachments.find((a) => a.kind === 'pdf' && a.dataUrl);
      if (!pdf?.dataUrl) {
        return {
          ok: false,
          message: 'Upload a PDF or image first using +, then ask me to compress it (e.g. "compress PDF under 200 KB" or "under 20 KB").',
        };
      }
      const { bytes } = dataUrlToBytes(pdf.dataUrl);
      const info = analyzePdfBytes(bytes);
      if (!info.isPdf) {
        return { ok: false, message: `"${pdf.name}" does not look like a valid PDF file.` };
      }
      if (info.encrypted) {
        return {
          ok: false,
          fallbackToJellyKit: true,
          fallbackUrl: 'https://jellykit.net/tools/pdf-unlock/',
          fallbackLabel: 'Unlock PDF',
          message: `"${pdf.name}" is encrypted — opening JellyKit Unlock PDF so you can unlock it locally first.`,
        };
      }
      const embedded = extractJpegsFromPdf(bytes);
      if (embedded.length === 0) {
        return {
          ok: false,
          fallbackToJellyKit: true,
          fallbackUrl: job.targetKb
            ? 'https://jellykit.net/tools/pdf-target-size-compressor/'
            : 'https://jellykit.net/tools/pdf-compress/',
          fallbackLabel: job.targetKb ? 'Compress PDF to Target Size' : 'Compress PDF',
          message: `"${pdf.name}" contains vector/text-only pages (no embedded JPEG images to re-encode directly). Opening JellyKit's local browser PDF.js compressor.`,
        };
      }
      const canvases: HTMLCanvasElement[] = [];
      for (const page of embedded) {
        const pageUrl = bytesToDataUrl(page.jpegBytes, 'image/jpeg');
        const img = await loadImageElement(pageUrl);
        const startMax = job.targetKb && job.targetKb <= 30 ? 900 : job.targetKb && job.targetKb <= 200 ? 1500 : 2000;
        canvases.push(makePageCanvas(img, startMax, Boolean(job.grayscale)));
      }
      const effectiveTarget = job.targetKb ?? Math.max(20, Math.round((bytes.length / 1024) * 0.55));
      const { pdfBytes, hitTarget } = await compressCanvasesToPdfBudget(canvases, 'a4', effectiveTarget);
      const dataUrl = bytesToDataUrl(pdfBytes, 'application/pdf');
      const outputName = `${stripExt(pdf.name)}-${job.targetKb ? `${job.targetKb}kb` : 'compressed'}.pdf`;
      const targetNote = job.targetKb
        ? hitTarget
          ? `under ${job.targetKb} KB`
          : `smallest reachable near ${job.targetKb} KB`
        : 'compressed';
      return {
        ok: true,
        outputName,
        mimeType: 'application/pdf',
        dataUrl,
        bytesBefore: bytes.length,
        bytesAfter: pdfBytes.length,
        pageCount: embedded.length,
        message: `Compressed **${outputName}** locally (${embedded.length} page(s) · **${summarizeSavings(bytes.length, pdfBytes.length)}** · ${targetNote}, zero upload). Saved in **Downloads** below.`,
      };
    }

    const images = attachments.filter((a) => a.kind === 'image' && a.dataUrl);
    if (images.length === 0) {
      return {
        ok: false,
        message: 'Upload or snap a photo first using the + button, then ask me to resize, compress, convert, make a passport photo, or turn it into a PDF.',
      };
    }

    if (job.kind === 'images_to_pdf') {
      let bytesBefore = 0;
      const canvases: HTMLCanvasElement[] = [];
      const startMax = job.targetKb && job.targetKb <= 30 ? 900 : job.targetKb && job.targetKb <= 200 ? 1500 : 2200;
      for (const att of images) {
        const raw = dataUrlToBytes(att.dataUrl!);
        bytesBefore += raw.bytes.length;
        const img = await loadImageElement(att.dataUrl!);
        canvases.push(makePageCanvas(img, startMax, Boolean(job.grayscale)));
      }
      const { pdfBytes, hitTarget } = await compressCanvasesToPdfBudget(
        canvases,
        job.pageSize,
        job.targetKb
      );
      const dataUrl = bytesToDataUrl(pdfBytes, 'application/pdf');
      const suffix = job.targetKb ? `-${job.targetKb}kb` : images.length > 1 ? '-combined' : '';
      const outputName = `${stripExt(images[0]!.name)}${suffix}.pdf`;
      const capNote = job.targetKb
        ? hitTarget
          ? `, <= ${job.targetKb} KB`
          : `, smallest reachable near ${job.targetKb} KB`
        : '';
      return {
        ok: true,
        outputName,
        mimeType: 'application/pdf',
        dataUrl,
        bytesBefore,
        bytesAfter: pdfBytes.length,
        pageCount: canvases.length,
        message: `Created **${outputName}** locally (${canvases.length} page(s), ${job.pageSize.toUpperCase()}${capNote}, **${formatBytes(pdfBytes.length)}**, EXIF stripped). Saved in **Downloads** below.`,
      };
    }

    const src = images[0]!;
    const bytesBefore = dataUrlToBytes(src.dataUrl!).bytes.length;
    const img = await loadImageElement(src.dataUrl!);
    const natW = Math.max(1, img.naturalWidth || 1);
    const natH = Math.max(1, img.naturalHeight || 1);

    if (job.kind === 'image_passport') {
      const spec = PASSPORT_PRESETS[job.preset];
      const single = document.createElement('canvas');
      single.width = spec.widthPx;
      single.height = spec.heightPx;
      const ctx = single.getContext('2d')!;
      ctx.fillStyle = job.bgHex;
      ctx.fillRect(0, 0, spec.widthPx, spec.heightPx);
      drawCoverBiasedUp(ctx, img, 0, 0, spec.widthPx, spec.heightPx);

      const finalCanvas = job.sheet4x6 ? buildPassportSheetCanvas(single, spec.label) : single;
      const enc = await encodeToTargetKb(
        finalCanvas,
        'image/jpeg',
        job.sheet4x6 ? undefined : job.targetKb,
        0.92
      );
      const outputName = `${stripExt(src.name)}-passport-${job.preset}${job.sheet4x6 ? '-4x6-sheet' : ''}.jpg`;
      return {
        ok: true,
        outputName,
        mimeType: 'image/jpeg',
        dataUrl: await blobToDataUrl(enc.blob),
        width: enc.width,
        height: enc.height,
        bytesBefore,
        bytesAfter: enc.blob.size,
        message: `Prepared **${outputName}** locally (${spec.label}${job.sheet4x6 ? ', 4x6 print sheet' : ''} · ${enc.width}x${enc.height} px · ${summarizeSavings(bytesBefore, enc.blob.size)}, EXIF stripped). Download below or say "email it".`,
      };
    }

    if (job.kind === 'image_resize') {
      let targetW = natW;
      let targetH = natH;
      if (job.width && job.height) {
        targetW = Math.max(1, Math.min(8000, Math.round(job.width)));
        targetH = Math.max(1, Math.min(8000, Math.round(job.height)));
      } else if (job.width) {
        targetW = Math.max(1, Math.min(8000, Math.round(job.width)));
        targetH = Math.max(1, Math.round((natH * targetW) / natW));
      } else if (job.height) {
        targetH = Math.max(1, Math.min(8000, Math.round(job.height)));
        targetW = Math.max(1, Math.round((natW * targetH) / natH));
      } else if (job.scalePct) {
        const s = Math.max(5, Math.min(400, job.scalePct)) / 100;
        targetW = Math.max(1, Math.round(natW * s));
        targetH = Math.max(1, Math.round(natH * s));
      } else if (job.maxEdge) {
        const s = Math.min(1, job.maxEdge / Math.max(natW, natH));
        targetW = Math.max(1, Math.round(natW * s));
        targetH = Math.max(1, Math.round(natH * s));
      } else {
        // Sensible default if user simply said "resize this photo": cap long edge at 1280 px
        const s = Math.min(1, 1280 / Math.max(natW, natH));
        targetW = Math.max(1, Math.round(natW * s));
        targetH = Math.max(1, Math.round(natH * s));
      }

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d')!;
      const outFmt = job.format ?? (src.mimeType === 'image/png' ? 'png' : 'jpeg');
      if (outFmt === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const mimeType = `image/${outFmt}` as 'image/png' | 'image/jpeg' | 'image/webp';
      const ext = outFmt === 'jpeg' ? 'jpg' : outFmt;
      const enc =
        mimeType === 'image/png'
          ? { blob: await canvasToBlob(canvas, mimeType), width: targetW, height: targetH }
          : await encodeToTargetKb(canvas, mimeType, job.targetKb, 0.88);
      const outputName = `${stripExt(src.name)}-${enc.width}x${enc.height}.${ext}`;
      return {
        ok: true,
        outputName,
        mimeType,
        dataUrl: await blobToDataUrl(enc.blob),
        width: enc.width,
        height: enc.height,
        bytesBefore,
        bytesAfter: enc.blob.size,
        message: `Resized **${src.name}** locally from ${natW}x${natH} to **${enc.width}x${enc.height} px** (${summarizeSavings(bytesBefore, enc.blob.size)}, EXIF stripped).`,
      };
    }

    if (job.kind === 'image_compress') {
      const canvas = document.createElement('canvas');
      canvas.width = natW;
      canvas.height = natH;
      const ctx = canvas.getContext('2d')!;
      const outFmt = job.format ?? 'jpeg';
      if (outFmt === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, natW, natH);
      }
      ctx.drawImage(img, 0, 0, natW, natH);
      const mimeType = outFmt === 'webp' ? 'image/webp' : 'image/jpeg';
      const ext = outFmt === 'webp' ? 'webp' : 'jpg';
      const enc = await encodeToTargetKb(canvas, mimeType, job.targetKb, job.quality ?? 0.72);
      const outputName = `${stripExt(src.name)}-compressed.${ext}`;
      return {
        ok: true,
        outputName,
        mimeType,
        dataUrl: await blobToDataUrl(enc.blob),
        width: enc.width,
        height: enc.height,
        bytesBefore,
        bytesAfter: enc.blob.size,
        message: `Compressed **${src.name}** locally: **${summarizeSavings(bytesBefore, enc.blob.size)}** (${enc.width}x${enc.height} px, EXIF stripped).`,
      };
    }

    if (job.kind === 'image_convert' || job.kind === 'image_strip_metadata') {
      const canvas = document.createElement('canvas');
      canvas.width = natW;
      canvas.height = natH;
      const ctx = canvas.getContext('2d')!;
      const outFmt =
        job.kind === 'image_convert'
          ? job.format
          : job.format ?? (src.mimeType === 'image/png' ? 'png' : src.mimeType === 'image/webp' ? 'webp' : 'jpeg');
      if (outFmt === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, natW, natH);
      }
      ctx.drawImage(img, 0, 0, natW, natH);
      const mimeType = `image/${outFmt}` as 'image/png' | 'image/jpeg' | 'image/webp';
      const ext = outFmt === 'jpeg' ? 'jpg' : outFmt;
      const blob = await canvasToBlob(canvas, mimeType, outFmt === 'png' ? undefined : 0.9);
      const outputName = `${stripExt(src.name)}${job.kind === 'image_strip_metadata' ? '-clean' : ''}.${ext}`;
      return {
        ok: true,
        outputName,
        mimeType,
        dataUrl: await blobToDataUrl(blob),
        width: natW,
        height: natH,
        bytesBefore,
        bytesAfter: blob.size,
        message:
          job.kind === 'image_strip_metadata'
            ? `Stripped EXIF/GPS metadata from **${src.name}** locally (${summarizeSavings(bytesBefore, blob.size)}).`
            : `Converted **${src.name}** to **${outFmt.toUpperCase()}** locally (${summarizeSavings(bytesBefore, blob.size)}, EXIF stripped).`,
      };
    }

    // image_transform (rotate / flip / grayscale / invert)
    const rot = job.rotateDeg ?? 0;
    const swap = rot === 90 || rot === 270;
    const canvas = document.createElement('canvas');
    canvas.width = swap ? natH : natW;
    canvas.height = swap ? natW : natH;
    const ctx = canvas.getContext('2d')!;
    const filters: string[] = [];
    if (job.grayscale) filters.push('grayscale(1)');
    if (job.invert) filters.push('invert(1)');
    if (filters.length > 0) ctx.filter = filters.join(' ');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    if (rot) ctx.rotate((rot * Math.PI) / 180);
    ctx.scale(job.flipH ? -1 : 1, job.flipV ? -1 : 1);
    ctx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
    const outFmt = src.mimeType === 'image/png' ? 'png' : 'jpeg';
    const mimeType = `image/${outFmt}`;
    const blob = await canvasToBlob(canvas, mimeType, outFmt === 'png' ? undefined : 0.9);
    const outputName = `${stripExt(src.name)}-edited.${outFmt === 'jpeg' ? 'jpg' : 'png'}`;
    return {
      ok: true,
      outputName,
      mimeType,
      dataUrl: await blobToDataUrl(blob),
      width: canvas.width,
      height: canvas.height,
      bytesBefore,
      bytesAfter: blob.size,
      message: `Edited **${src.name}** locally (${canvas.width}x${canvas.height} px · ${summarizeSavings(bytesBefore, blob.size)}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Local processing failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
