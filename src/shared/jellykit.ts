import type { MediaAttachment } from './types';

export const JELLYKIT_ORIGIN = 'https://jellykit.net';

export interface JellyKitToolDef {
  id: string;
  label: string;
  path: string;
  category: 'pdf' | 'image' | 'video' | 'dev' | 'text' | 'files';
  accepts: Array<'image' | 'pdf' | 'text' | 'video'>;
  keywords: string[];
  handledLocally?: boolean;
}

/**
 * Verified tool paths directly from https://jellykit.net/ (browser-local, zero server upload).
 */
export const JELLYKIT_TOOLS: JellyKitToolDef[] = [
  {
    id: 'passport-photo',
    label: 'Passport & ID Photo Maker',
    path: '/tools/passport-photo-grid-maker/',
    category: 'image',
    accepts: ['image'],
    keywords: ['passport', 'visa photo', 'id photo', 'uscis', '2x2', '35x45', '4x6 grid'],
    handledLocally: true,
  },
  {
    id: 'image-compress',
    label: 'Image Compressor',
    path: '/tools/image-compress/',
    category: 'image',
    accepts: ['image'],
    keywords: ['compress image', 'compress photo', 'shrink image', 'reduce image size'],
    handledLocally: true,
  },
  {
    id: 'jpg-to-png',
    label: 'JPG to PNG',
    path: '/tools/jpg-to-png/',
    category: 'image',
    accepts: ['image'],
    keywords: ['jpg to png', 'jpeg to png'],
    handledLocally: true,
  },
  {
    id: 'png-to-jpg',
    label: 'PNG to JPG',
    path: '/tools/png-to-jpg/',
    category: 'image',
    accepts: ['image'],
    keywords: ['png to jpg', 'png to jpeg'],
    handledLocally: true,
  },
  {
    id: 'webp-to-png',
    label: 'WebP to PNG',
    path: '/tools/webp-to-png/',
    category: 'image',
    accepts: ['image'],
    keywords: ['webp to png'],
    handledLocally: true,
  },
  {
    id: 'webp-to-jpg',
    label: 'WebP to JPG',
    path: '/tools/webp-to-jpg/',
    category: 'image',
    accepts: ['image'],
    keywords: ['webp to jpg', 'webp to jpeg'],
    handledLocally: true,
  },
  {
    id: 'svg-to-png',
    label: 'SVG to PNG',
    path: '/tools/svg-to-png/',
    category: 'image',
    accepts: ['image'],
    keywords: ['svg to png'],
    handledLocally: true,
  },
  {
    id: 'remove-metadata',
    label: 'Remove EXIF Metadata',
    path: '/tools/remove-metadata/',
    category: 'image',
    accepts: ['image'],
    keywords: ['remove metadata', 'strip exif', 'remove exif', 'strip gps', 'clean metadata'],
    handledLocally: true,
  },
  {
    id: 'heic-to-jpg',
    label: 'HEIC to JPG',
    path: '/tools/heic-to-jpg/',
    category: 'image',
    accepts: ['image'],
    keywords: ['heic to jpg', 'heic to jpeg', 'heic to png', 'convert heic'],
  },
  {
    id: 'remove-background',
    label: 'Background Remover',
    path: '/tools/remove-background/',
    category: 'image',
    accepts: ['image'],
    keywords: ['remove background', 'remove bg', 'cut out background', 'transparent background'],
  },
  {
    id: 'image-watermark-remover',
    label: 'Watermark Remover',
    path: '/tools/image-watermark-remover/',
    category: 'image',
    accepts: ['image'],
    keywords: ['remove watermark', 'watermark remover', 'erase watermark'],
  },
  {
    id: 'photo-editor',
    label: 'Photo Editor',
    path: '/tools/photo-editor/',
    category: 'image',
    accepts: ['image'],
    keywords: ['photo editor', 'edit photo'],
  },
  {
    id: 'pdf-compress',
    label: 'Compress PDF',
    path: '/tools/pdf-compress/',
    category: 'pdf',
    accepts: ['pdf'],
    keywords: ['compress pdf', 'shrink pdf', 'reduce pdf', 'smaller pdf'],
  },
  {
    id: 'pdf-target-size',
    label: 'Compress PDF to Target Size',
    path: '/tools/pdf-target-size-compressor/',
    category: 'pdf',
    accepts: ['pdf'],
    keywords: ['target size pdf', 'pdf under', 'pdf to 200kb', 'pdf to 1mb', 'pdf to 500kb'],
  },
  {
    id: 'pdf-merge',
    label: 'Merge PDF',
    path: '/tools/pdf-merge/',
    category: 'pdf',
    accepts: ['pdf'],
    keywords: ['merge pdf', 'combine pdf', 'join pdf'],
  },
  {
    id: 'pdf-to-jpg',
    label: 'PDF to JPG',
    path: '/tools/pdf-to-jpg/',
    category: 'pdf',
    accepts: ['pdf'],
    keywords: ['pdf to jpg', 'pdf to jpeg', 'pdf to image', 'pdf to png'],
  },
  {
    id: 'pdf-to-word',
    label: 'PDF to Word',
    path: '/tools/pdf-to-word/',
    category: 'pdf',
    accepts: ['pdf'],
    keywords: ['pdf to word', 'pdf to docx', 'pdf to doc'],
  },
  {
    id: 'pdf-to-excel',
    label: 'PDF to Excel',
    path: '/tools/pdf-to-excel/',
    category: 'pdf',
    accepts: ['pdf'],
    keywords: ['pdf to excel', 'pdf to xlsx', 'pdf to csv'],
  },
  {
    id: 'pdf-to-text',
    label: 'PDF to Text',
    path: '/tools/pdf-to-text/',
    category: 'pdf',
    accepts: ['pdf'],
    keywords: ['pdf to text', 'pdf to txt', 'extract text from pdf'],
  },
  {
    id: 'ocr-pdf',
    label: 'OCR PDF',
    path: '/tools/ocr-pdf/',
    category: 'pdf',
    accepts: ['pdf', 'image'],
    keywords: ['ocr pdf', 'scan pdf', 'extract text', 'ocr this'],
  },
  {
    id: 'pdf-unlock',
    label: 'Unlock PDF',
    path: '/tools/pdf-unlock/',
    category: 'pdf',
    accepts: ['pdf'],
    keywords: ['unlock pdf', 'decrypt pdf', 'remove pdf password'],
  },
  {
    id: 'pdf-editor',
    label: 'PDF Editor',
    path: '/tools/pdf-editor/',
    category: 'pdf',
    accepts: ['pdf'],
    keywords: ['edit pdf', 'pdf editor', 'annotate pdf', 'sign pdf', 'redact pdf'],
  },
  {
    id: 'xlsx-to-pdf',
    label: 'Excel to PDF',
    path: '/tools/xlsx-to-pdf/',
    category: 'pdf',
    accepts: ['text'],
    keywords: ['xlsx to pdf', 'excel to pdf'],
  },
  {
    id: 'epub-to-pdf',
    label: 'EPUB to PDF',
    path: '/tools/epub-to-pdf/',
    category: 'pdf',
    accepts: ['text'],
    keywords: ['epub to pdf'],
  },
  {
    id: 'video-compress',
    label: 'Compress Video',
    path: '/tools/video-compress/',
    category: 'video',
    accepts: ['video'],
    keywords: ['compress video', 'shrink video', 'reduce video size'],
  },
  {
    id: 'video-merge',
    label: 'Merge Video',
    path: '/tools/video-merge/',
    category: 'video',
    accepts: ['video'],
    keywords: ['merge video', 'combine video', 'join video'],
  },
  {
    id: 'qr-generator',
    label: 'QR Code Generator',
    path: '/tools/qr-generator/',
    category: 'dev',
    accepts: [],
    keywords: ['qr code', 'generate qr', 'make qr', 'create qr'],
  },
  {
    id: 'json-formatter',
    label: 'JSON Formatter',
    path: '/tools/json-formatter/',
    category: 'dev',
    accepts: ['text'],
    keywords: ['format json', 'prettify json', 'minify json', 'validate json'],
    handledLocally: true,
  },
  {
    id: 'base64',
    label: 'Base64 Encoder / Decoder',
    path: '/tools/base64/',
    category: 'dev',
    accepts: ['text'],
    keywords: ['base64 encode', 'base64 decode', 'to base64', 'from base64'],
    handledLocally: true,
  },
  {
    id: 'uuid-generator',
    label: 'UUID Generator',
    path: '/tools/uuid-generator/',
    category: 'dev',
    accepts: [],
    keywords: ['generate uuid', 'create uuid', 'new uuid', 'uuid v4'],
    handledLocally: true,
  },
  {
    id: 'password-generator',
    label: 'Password Generator',
    path: '/tools/password-generator/',
    category: 'dev',
    accepts: [],
    keywords: ['generate password', 'random password', 'strong password', 'create password'],
    handledLocally: true,
  },
];

export type PassportPresetId = 'us' | 'in' | 'eu' | 'uk' | 'jp' | 'au';

export interface PassportPresetSpec {
  id: PassportPresetId;
  label: string;
  widthPx: number;
  heightPx: number;
  sizeLabel: string;
  defaultTargetKb?: number;
}

export const PASSPORT_PRESETS: Record<PassportPresetId, PassportPresetSpec> = {
  us: {
    id: 'us',
    label: 'US / USCIS 2x2 in',
    widthPx: 600,
    heightPx: 600,
    sizeLabel: '2x2 in @ 300 DPI',
    defaultTargetKb: 240,
  },
  in: {
    id: 'in',
    label: 'India 35x45 mm',
    widthPx: 413,
    heightPx: 531,
    sizeLabel: '35x45 mm @ 300 DPI',
    defaultTargetKb: 200,
  },
  eu: {
    id: 'eu',
    label: 'EU / Schengen 35x45 mm',
    widthPx: 413,
    heightPx: 531,
    sizeLabel: '35x45 mm @ 300 DPI',
  },
  uk: {
    id: 'uk',
    label: 'UK 35x45 mm',
    widthPx: 413,
    heightPx: 531,
    sizeLabel: '35x45 mm @ 300 DPI',
  },
  jp: {
    id: 'jp',
    label: 'Japan 35x45 mm',
    widthPx: 413,
    heightPx: 531,
    sizeLabel: '35x45 mm @ 300 DPI',
  },
  au: {
    id: 'au',
    label: 'Australia 35x45 mm',
    widthPx: 413,
    heightPx: 531,
    sizeLabel: '35x45 mm @ 300 DPI',
  },
};

export type LocalMediaJob =
  | {
      kind: 'image_passport';
      preset: PassportPresetId;
      sheet4x6: boolean;
      targetKb?: number;
      bgHex: string;
    }
  | {
      kind: 'image_resize';
      width?: number;
      height?: number;
      scalePct?: number;
      maxEdge?: number;
      format?: 'png' | 'jpeg' | 'webp';
      targetKb?: number;
    }
  | {
      kind: 'image_compress';
      targetKb?: number;
      quality?: number;
      format?: 'jpeg' | 'webp';
    }
  | {
      kind: 'image_convert';
      format: 'png' | 'jpeg' | 'webp';
      quality?: number;
    }
  | {
      kind: 'image_strip_metadata';
      format?: 'png' | 'jpeg' | 'webp';
    }
  | {
      kind: 'image_transform';
      rotateDeg?: 90 | 180 | 270;
      flipH?: boolean;
      flipV?: boolean;
      grayscale?: boolean;
      invert?: boolean;
    }
  | {
      kind: 'images_to_pdf';
      pageSize: 'a4' | 'letter' | 'fit';
      targetKb?: number;
      grayscale?: boolean;
    }
  | {
      kind: 'pdf_compress';
      targetKb?: number;
      grayscale?: boolean;
    }
  | {
      kind: 'pdf_info';
    };

export type LocalTextUtilKind =
  | 'uuid'
  | 'password'
  | 'base64_encode'
  | 'base64_decode'
  | 'url_encode'
  | 'url_decode'
  | 'json_format'
  | 'json_minify'
  | 'word_count';

export type LocalToolkitRequest =
  | { mode: 'media'; job: LocalMediaJob; label: string; requires: 'image' | 'pdf' }
  | { mode: 'text'; util: LocalTextUtilKind; payload: string; label: string; count?: number }
  | { mode: 'downloads' }
  | { mode: 'jellykit_web'; tool: JellyKitToolDef; url: string; reason: string };

export function parseTargetSizeKb(prompt: string): number | undefined {
  const m =
    /\b(?:under|below|max|maximum|less\s+than|target|to|within|<=?)\s*(\d+(?:\.\d+)?)\s*(kb|k|mb|m)\b/i.exec(
      prompt
    ) ?? /\b(\d+(?:\.\d+)?)\s*(kb|mb)\b/i.exec(prompt);
  if (!m) return undefined;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const unit = (m[2] || '').toLowerCase();
  const kb = unit.startsWith('m') ? num * 1024 : num;
  return Math.max(5, Math.min(25_000, Math.round(kb)));
}

function parseImageFormat(prompt: string): 'png' | 'jpeg' | 'webp' | undefined {
  const m = /\b(?:to|into|as)\s+(png|jpe?g|webp)\b/i.exec(prompt);
  if (!m) return undefined;
  const raw = m[1]!.toLowerCase();
  if (raw === 'jpg' || raw === 'jpeg') return 'jpeg';
  if (raw === 'png') return 'png';
  if (raw === 'webp') return 'webp';
  return undefined;
}

function parsePassportPreset(prompt: string): PassportPresetId {
  if (/\b(us|usa|uscis|american|green\s*card|2\s*x\s*2)\b/i.test(prompt)) return 'us';
  if (/\b(uk|british)\b/i.test(prompt)) return 'uk';
  if (/\b(eu|europe|schengen)\b/i.test(prompt)) return 'eu';
  if (/\b(japan|japanese|jp)\b/i.test(prompt)) return 'jp';
  if (/\b(australia|australian|au)\b/i.test(prompt)) return 'au';
  return 'in';
}

export function isJellyKitUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'jellykit.net' || host.endsWith('.jellykit.net');
  } catch {
    return false;
  }
}

export function buildJellyKitToolUrl(tool: JellyKitToolDef): string {
  return `${JELLYKIT_ORIGIN}${tool.path}`;
}

export function findJellyKitTool(prompt: string): JellyKitToolDef | null {
  const low = prompt.toLowerCase();
  const compact = low
    .replace(/\b(this|the|my|a|an|that|these|those|from|into|please)\b/g, ' ')
    .replace(/\bpdfs\b/g, 'pdf')
    .replace(/\bphotos\b/g, 'photo')
    .replace(/\bimages\b/g, 'image')
    .replace(/\s+/g, ' ')
    .trim();

  // Prefer exact target-size PDF compressor when user specifies a KB/MB target
  if (/\bpdf\b/.test(compact) && /\b(compress|shrink|reduce|under|below)\b/.test(compact) && parseTargetSizeKb(prompt)) {
    return JELLYKIT_TOOLS.find((t) => t.id === 'pdf-target-size') ?? null;
  }

  for (const tool of JELLYKIT_TOOLS) {
    if (tool.keywords.some((kw) => low.includes(kw) || compact.includes(kw))) {
      return tool;
    }
  }
  return null;
}

/**
 * Classifies a user prompt + queued attachments into either:
 * - `mode: 'media'` (100% local offline offscreen Canvas/PDF execution, 0 tokens, no tab opened)
 * - `mode: 'text'` (instant 0-token UUID/password/Base64/JSON/URL/word-count reply)
 * - `mode: 'jellykit_web'` (opens exact verified jellykit.net/tools/.../ route & drops queued file)
 */
export function parseLocalToolkitRequest(
  prompt: string,
  attachments: MediaAttachment[] = []
): LocalToolkitRequest | null {
  const text = prompt.trim();
  if (!text) return null;
  const low = text.toLowerCase();
  const hasImage = attachments.some((a) => a.kind === 'image');
  const hasPdf = attachments.some((a) => a.kind === 'pdf');
  const explicitJellyKit = /\b(jelly\s*kit|gel\s*kit|jellykit\.net)\b/i.test(text);

  // ── 0. Instant "show downloads" command ───────────────────────────────────
  if (
    /^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:show|open|view|list|where\s+(?:are|is))\s+(?:the\s+|my\s+|all\s+)?(?:downloads?|download\s+(?:list|section|area|files?)|generated\s+files?)[.!?]*$/i.test(
      text
    ) ||
    /^downloads?[.!?]*$/i.test(text)
  ) {
    return { mode: 'downloads' };
  }

  // ── 1. Zero-token developer / text utilities ─────────────────────────────
  const uuidMatch = /\b(?:generate|create|make|give\s+me|new)\s+(?:(\d+)\s+)?uuids?(?:\s+v4)?\b/i.exec(text);
  if (uuidMatch) {
    const count = Math.max(1, Math.min(20, Number(uuidMatch[1] || 1)));
    return { mode: 'text', util: 'uuid', payload: '', count, label: 'UUID v4' };
  }

  const pwMatch =
    /\b(?:generate|create|make|give\s+me)\s+(?:a\s+)?(?:strong\s+|random\s+|secure\s+)?password(?:\s+(?:of|length)\s+(\d+))?/i.exec(
      text
    );
  if (pwMatch && !/\b(reset|change|forgot|enter|type|fill)\b/i.test(text)) {
    const len = Math.max(8, Math.min(64, Number(pwMatch[1] || 20)));
    return { mode: 'text', util: 'password', payload: '', count: len, label: `Password (${len} chars)` };
  }

  const b64Enc = /\bbase64\s+encode\s+(.+)$/i.exec(text) ?? /\bencode\s+(.+?)\s+(?:in|to|as)\s+base64\b/i.exec(text);
  if (b64Enc) {
    return { mode: 'text', util: 'base64_encode', payload: b64Enc[1]!.trim(), label: 'Base64 Encode' };
  }
  const b64Dec = /\bbase64\s+decode\s+(.+)$/i.exec(text) ?? /\bdecode\s+(.+?)\s+from\s+base64\b/i.exec(text);
  if (b64Dec) {
    return { mode: 'text', util: 'base64_decode', payload: b64Dec[1]!.trim(), label: 'Base64 Decode' };
  }

  const urlEnc = /\burl\s+encode\s+(.+)$/i.exec(text);
  if (urlEnc) {
    return { mode: 'text', util: 'url_encode', payload: urlEnc[1]!.trim(), label: 'URL Encode' };
  }
  const urlDec = /\burl\s+decode\s+(.+)$/i.exec(text);
  if (urlDec) {
    return { mode: 'text', util: 'url_decode', payload: urlDec[1]!.trim(), label: 'URL Decode' };
  }

  const jsonFmt = /\b(?:format|prettify|beautify|validate)\s+(?:this\s+)?json\s*[:\n]\s*([\s\S]+)$/i.exec(text);
  if (jsonFmt) {
    return { mode: 'text', util: 'json_format', payload: jsonFmt[1]!.trim(), label: 'JSON Formatter' };
  }
  const jsonMin = /\bminify\s+(?:this\s+)?json\s*[:\n]\s*([\s\S]+)$/i.exec(text);
  if (jsonMin) {
    return { mode: 'text', util: 'json_minify', payload: jsonMin[1]!.trim(), label: 'JSON Minifier' };
  }
  const wcMatch = /\b(?:word|char|character)\s+count\s*[:\n]\s*([\s\S]+)$/i.exec(text);
  if (wcMatch) {
    return { mode: 'text', util: 'word_count', payload: wcMatch[1]!.trim(), label: 'Word Count' };
  }

  // ── 2. Explicit "open/use JellyKit" requests for heavy tools or general site ──
  if (explicitJellyKit && !/\b(without\s+(?:opening|using)|locally|background)\b/i.test(text)) {
    const matched = findJellyKitTool(text);
    if (matched && !matched.handledLocally) {
      return {
        mode: 'jellykit_web',
        tool: matched,
        url: buildJellyKitToolUrl(matched),
        reason: `Open JellyKit ${matched.label}`,
      };
    }
    if (/\b(open|go\s+to|launch|visit|browse)\s+(?:the\s+)?(?:jelly\s*kit|gel\s*kit|jellykit\.net)\b/i.test(text) && !matched) {
      return null; // Let normal direct navigation open https://jellykit.net
    }
  }

  // ── 3. Local background IMAGE & PDF tools (zero upload, no tab opened!) ──
  const targetKb = parseTargetSizeKb(text);

  // Passport / ID photo
  if (/\b(passport|visa\s+photo|id\s+photo|uscis\s+(?:2\s*x\s*2|photo)|4\s*x\s*6\s+(?:photo|print|grid|sheet))\b/i.test(text)) {
    const preset = parsePassportPreset(text);
    const sheet4x6 = /\b(4\s*x\s*6|sheet|grid|print\s+sheet|multiple\s+copies|tile)\b/i.test(text);
    const bgHex = /\b(blue\s+background|light\s+blue)\b/i.test(text) ? '#d9ecff' : '#ffffff';
    return {
      mode: 'media',
      requires: 'image',
      label: `Passport Photo (${PASSPORT_PRESETS[preset].label}${sheet4x6 ? ' · 4x6 sheet' : ''})`,
      job: {
        kind: 'image_passport',
        preset,
        sheet4x6,
        targetKb: targetKb ?? PASSPORT_PRESETS[preset].defaultTargetKb,
        bgHex,
      },
    };
  }

  // Images -> PDF (runs 100% locally via src/shared/local-pdf.ts — supports exact target KB too!)
  if (
    /\b(?:images?|photos?|pictures?|pics?|jpg|jpeg|png|webp|screenshot)\s+(?:to|into|as)\s+(?:a\s+)?pdf\b/i.test(text) ||
    (hasImage && /\b(?:convert|turn|make|save|export|combine|merge)\b/i.test(text) && /\bpdf\b/i.test(text))
  ) {
    const pageSize: 'a4' | 'letter' | 'fit' = /\bletter\b/i.test(text)
      ? 'letter'
      : /\bfit\b/i.test(text)
        ? 'fit'
        : 'a4';
    const grayscale = /\b(grayscale|greyscale|black\s+and\s+white|b&w)\b/i.test(text);
    return {
      mode: 'media',
      requires: 'image',
      label: targetKb
        ? `Images to PDF (${pageSize.toUpperCase()} · <= ${targetKb} KB)`
        : `Images to PDF (${pageSize.toUpperCase()})`,
      job: { kind: 'images_to_pdf', pageSize, targetKb, grayscale },
    };
  }

  // Compress PDF to exact KB/MB target LOCALLY (never dumps user onto JellyKit for image/scan/signature PDFs!)
  if (
    /\bpdf\b/i.test(text) &&
    (/\b(compress|shrink|reduce|smaller|optimize|tighter|signature)\b/i.test(text) ||
      (targetKb !== undefined && /\b(make|get|fit|under|below|to|into|size)\b/i.test(text))) &&
    !/\b(word|docx|excel|xlsx|ocr|unlock|decrypt|merge|combine|join|to\s+jpg|to\s+png|to\s+text|to\s+txt|epub)\b/i.test(
      text
    ) &&
    !(explicitJellyKit && /\b(open|use|visit|on)\s+(?:jelly\s*kit|gel\s*kit)\b/i.test(text))
  ) {
    const grayscale = /\b(grayscale|greyscale|black\s+and\s+white|b&w)\b/i.test(text);
    return {
      mode: 'media',
      requires: 'pdf',
      label: targetKb ? `Compress PDF (<= ${targetKb} KB)` : 'Compress PDF',
      job: { kind: 'pdf_compress', targetKb, grayscale },
    };
  }
  if (
    hasPdf &&
    !hasImage &&
    targetKb !== undefined &&
    !/\b(word|docx|excel|xlsx|ocr|unlock|decrypt|merge|combine|join|to\s+jpg|to\s+png|to\s+text|to\s+txt)\b/i.test(
      text
    )
  ) {
    const grayscale = /\b(grayscale|greyscale|black\s+and\s+white|b&w)\b/i.test(text);
    return {
      mode: 'media',
      requires: 'pdf',
      label: `Compress PDF (<= ${targetKb} KB)`,
      job: { kind: 'pdf_compress', targetKb, grayscale },
    };
  }

  // Resize photo/image
  if (
    /\bresize\b/i.test(text) &&
    /\b(photo|image|pic|picture|img|jpg|jpeg|png|webp|avatar|thumbnail|it|this)\b/i.test(text) &&
    !/\b(google\s+docs|docs|document\s+image)\b/i.test(text)
  ) {
    const wh = /\b(\d{2,5})\s*[x×*]\s*(\d{2,5})\s*(?:px)?\b/i.exec(text);
    const pct = /\b(\d{1,3})\s*%/i.exec(text);
    const wOnly = /\bwidth\s*(?:of|to|=|:)?\s*(\d{2,5})\s*(?:px)?\b/i.exec(text);
    const hOnly = /\bheight\s*(?:of|to|=|:)?\s*(\d{2,5})\s*(?:px)?\b/i.exec(text);
    const single = /\bto\s+(\d{2,5})\s*px\b/i.exec(text);
    const format = parseImageFormat(text);
    return {
      mode: 'media',
      requires: 'image',
      label: wh ? `Resize Image (${wh[1]}x${wh[2]})` : pct ? `Resize Image (${pct[1]}%)` : 'Resize Image',
      job: {
        kind: 'image_resize',
        width: wh ? Number(wh[1]) : wOnly ? Number(wOnly[1]) : undefined,
        height: wh ? Number(wh[2]) : hOnly ? Number(hOnly[1]) : undefined,
        scalePct: pct ? Number(pct[1]) : undefined,
        maxEdge: !wh && !wOnly && !hOnly && single ? Number(single[1]) : undefined,
        format,
        targetKb,
      },
    };
  }

  // Strip EXIF / metadata from image
  if (
    /\b(strip|remove|clean|wipe)\s+(?:the\s+)?(?:exif|gps|photo\s+metadata|image\s+metadata|metadata)\b/i.test(text) &&
    !hasPdf
  ) {
    return {
      mode: 'media',
      requires: 'image',
      label: 'Strip EXIF Metadata',
      job: { kind: 'image_strip_metadata', format: parseImageFormat(text) },
    };
  }

  // Rotate / flip / grayscale / invert image
  if (
    /\b(rotate|flip|grayscale|greyscale|black\s+and\s+white|b&w|invert\s+colors?)\b/i.test(text) &&
    (hasImage || /\b(photo|image|pic|picture|it|this)\b/i.test(text))
  ) {
    const rotMatch = /\brotate\b.*?(90|180|270)/i.exec(text);
    const rotateDeg: 90 | 180 | 270 | undefined = rotMatch
      ? (Number(rotMatch[1]) as 90 | 180 | 270)
      : /\brotate\b/i.test(text)
        ? 90
        : undefined;
    return {
      mode: 'media',
      requires: 'image',
      label: 'Transform Image',
      job: {
        kind: 'image_transform',
        rotateDeg,
        flipH: /\bflip\s+(?:horizontally|horizontal|left|right)\b/i.test(text),
        flipV: /\bflip\s+(?:vertically|vertical|upside\s+down)\b/i.test(text),
        grayscale: /\b(grayscale|greyscale|black\s+and\s+white|b&w)\b/i.test(text),
        invert: /\binvert\b/i.test(text),
      },
    };
  }

  // Compress image (local Canvas + target KB binary search)
  if (
    /\b(compress|shrink|reduce|optimize|make\s+smaller)\b/i.test(text) &&
    !(/\bpdf\b/i.test(text) || hasPdf) &&
    (hasImage || /\b(photo|image|pic|picture|jpg|jpeg|png|webp)\b/i.test(text))
  ) {
    const fmt = parseImageFormat(text);
    return {
      mode: 'media',
      requires: 'image',
      label: targetKb ? `Compress Image (<= ${targetKb} KB)` : 'Compress Image',
      job: {
        kind: 'image_compress',
        targetKb,
        format: fmt === 'webp' ? 'webp' : 'jpeg',
      },
    };
  }

  // Convert image format (PNG <-> JPG <-> WebP <-> SVG)
  const convertFmt = parseImageFormat(text);
  if (
    convertFmt &&
    /\b(convert|turn|change|export|save)\b/i.test(text) &&
    !/\b(pdf|heic|tiff|word|docx|excel)\b/i.test(text) &&
    (hasImage || /\b(photo|image|pic|picture|jpg|jpeg|png|webp|svg)\b/i.test(text))
  ) {
    return {
      mode: 'media',
      requires: 'image',
      label: `Convert Image to ${convertFmt.toUpperCase()}`,
      job: { kind: 'image_convert', format: convertFmt },
    };
  }

  // Local PDF inspection ("inspect/info/how many pages in this PDF")
  if (
    (hasPdf || /\bpdf\b/i.test(text)) &&
    /\b(how\s+many\s+pages|page\s+count|inspect\s+(?:this\s+)?pdf|pdf\s+info|pdf\s+details|is\s+(?:this\s+)?pdf\s+encrypted)\b/i.test(
      text
    )
  ) {
    return {
      mode: 'media',
      requires: 'pdf',
      label: 'Inspect PDF Locally',
      job: { kind: 'pdf_info' },
    };
  }

  // ── 4. Heavy JellyKit tools (PDF merge/Word/OCR/unlock, remove-bg, HEIC, video) ──
  const heavyTool = findJellyKitTool(text);
  if (
    heavyTool &&
    !heavyTool.handledLocally &&
    heavyTool.id !== 'pdf-compress' &&
    heavyTool.id !== 'pdf-target-size'
  ) {
    // Only hijack non-explicit prompts when clearly asking to process a PDF/video/image tool
    const clearActionVerb = /\b(compress|shrink|reduce|merge|combine|join|convert|ocr|unlock|decrypt|remove|erase|extract|edit|sign|redact|turn|make|create|generate)\b/i.test(
      low
    );
    if (clearActionVerb || explicitJellyKit || hasPdf || heavyTool.category === 'video') {
      return {
        mode: 'jellykit_web',
        tool: heavyTool,
        url: buildJellyKitToolUrl(heavyTool),
        reason: `Open JellyKit ${heavyTool.label}`,
      };
    }
  }

  return null;
}

/**
 * Executes instant 0-token local text/developer utilities (matching JellyKit's dev toolkit).
 */
export function runLocalTextUtility(
  util: LocalTextUtilKind,
  payload: string,
  count = 1
): { ok: boolean; text: string } {
  try {
    switch (util) {
      case 'uuid': {
        const list: string[] = [];
        for (let i = 0; i < count; i++) {
          list.push(globalThis.crypto.randomUUID());
        }
        return { ok: true, text: list.length === 1 ? `\`${list[0]}\`` : list.map((u) => `- \`${u}\``).join('\n') };
      }
      case 'password': {
        const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*()-_=+';
        const len = Math.max(8, Math.min(64, count));
        const bytes = new Uint8Array(len);
        globalThis.crypto.getRandomValues(bytes);
        let pw = '';
        for (let i = 0; i < len; i++) pw += alphabet[bytes[i]! % alphabet.length];
        return { ok: true, text: `Generated ${len}-char password locally:\n\`${pw}\`` };
      }
      case 'base64_encode': {
        const bytes = new TextEncoder().encode(payload);
        const b64 =
          typeof Buffer !== 'undefined'
            ? Buffer.from(bytes).toString('base64')
            : btoa(String.fromCharCode(...bytes));
        return { ok: true, text: `Base64 encoded:\n\`${b64}\`` };
      }
      case 'base64_decode': {
        const raw = payload.replace(/\s+/g, '');
        const bytes =
          typeof Buffer !== 'undefined'
            ? new Uint8Array(Buffer.from(raw, 'base64'))
            : Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
        return { ok: true, text: `Base64 decoded:\n${new TextDecoder().decode(bytes)}` };
      }
      case 'url_encode':
        return { ok: true, text: `URL encoded:\n\`${encodeURIComponent(payload)}\`` };
      case 'url_decode':
        return { ok: true, text: `URL decoded:\n${decodeURIComponent(payload)}` };
      case 'json_format': {
        const parsed = JSON.parse(payload);
        return { ok: true, text: `Valid JSON (formatted):\n\`\`\`json\n${JSON.stringify(parsed, null, 2)}\n\`\`\`` };
      }
      case 'json_minify': {
        const parsed = JSON.parse(payload);
        return { ok: true, text: `Minified JSON:\n\`\`\`json\n${JSON.stringify(parsed)}\n\`\`\`` };
      }
      case 'word_count': {
        const words = payload.trim() ? payload.trim().split(/\s+/).length : 0;
        const chars = payload.length;
        const charsNoSpace = payload.replace(/\s/g, '').length;
        const lines = payload.split(/\r?\n/).length;
        return {
          ok: true,
          text: `**${words}** words · **${chars}** chars (${charsNoSpace} without spaces) · **${lines}** line(s)`,
        };
      }
    }
  } catch (err) {
    return {
      ok: false,
      text: `Local tool error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
