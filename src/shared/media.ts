import type { DrawShapeSpec } from './types';

export interface NanoBananaResult {
  dataUrl: string;
  mimeType: string;
  textNote?: string;
}

export interface PlannedShapeDraw {
  shape: DrawShapeSpec;
  labelMode: 'bound' | 'top_standalone' | 'none';
  labelX?: number;
  labelY?: number;
}

/**
 * Returns true when the user is clearly asking to replace, fix, convert, or redraw
 * an existing canvas diagram (so we clear the old diagram instead of drawing on top of it).
 */
export function shouldClearCanvasBeforeRedraw(userGoal: string): boolean {
  const clean = userGoal.replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  // Don't wipe the canvas when the user explicitly asks to add/append alongside existing shapes
  if (/\b(add another|add a new|alongside|next to it|below it|scroll down|keep the (?:old|previous)|don'?t (?:delete|remove|clear))\b/i.test(clean)) {
    return false;
  }
  return /\b(update|replace|redo|redraw|instead|change (?:it |the |this |that )?(?:to|into)|turn (?:it |the |this )?into|switch (?:it )?to|convert (?:it |the |this )?(?:to|into)|fix (?:the |this |that )?(?:diagram|drawing|shape|chart|label)|venn diagram|circular manner|make it (?:a |an )?(?:circle|ellipse|venn|box|square|diagram)|rather than|not visible|remove the previous|delete the previous|clear (?:the )?canvas)\b/i.test(
    clean
  );
}

/**
 * Orders shapes (enclosing outer shapes -> inner shapes -> connectors/arrows -> standalone text)
 * and moves labels of enclosing outer shapes (e.g. "NP" enclosing "P" in a Venn diagram)
 * to standalone top-inner text so the inner shape NEVER covers/hides the outer label.
 */
export function planCanvasShapesLayout(shapes: DrawShapeSpec[]): PlannedShapeDraw[] {
  const isClosed = (k: DrawShapeSpec['kind']) =>
    k === 'rectangle' || k === 'ellipse' || k === 'diamond';

  const getBounds = (s: DrawShapeSpec) => {
    if (s.x1 === undefined || s.y1 === undefined || s.x2 === undefined || s.y2 === undefined) return null;
    const left = Math.max(0, Math.min(1000, Math.min(s.x1, s.x2)));
    const right = Math.max(0, Math.min(1000, Math.max(s.x1, s.x2)));
    const top = Math.max(0, Math.min(1000, Math.min(s.y1, s.y2)));
    const bottom = Math.max(0, Math.min(1000, Math.max(s.y1, s.y2)));
    const w = right - left;
    const h = bottom - top;
    return { left, right, top, bottom, w, h, area: w * h, cx: (left + right) / 2, cy: (top + bottom) / 2 };
  };

  const boundsList = shapes.map((s) => (isClosed(s.kind) ? getBounds(s) : null));
  const planned: Array<PlannedShapeDraw & { order: number; area: number }> = [];

  for (let i = 0; i < shapes.length; i++) {
    const shape = shapes[i]!;
    const b = boundsList[i];

    if (isClosed(shape.kind) && b) {
      let minInnerTop = Infinity;
      let enclosesAny = false;
      for (let j = 0; j < shapes.length; j++) {
        if (i === j) continue;
        const ob = boundsList[j];
        if (!ob) continue;
        if (
          b.area >= ob.area * 1.5 &&
          ob.cx >= b.left &&
          ob.cx <= b.right &&
          ob.cy >= b.top &&
          ob.cy <= b.bottom
        ) {
          enclosesAny = true;
          if (ob.top < minInnerTop) minInnerTop = ob.top;
        }
      }

      if (enclosesAny && shape.label?.trim()) {
        // Place outer label centered in the upper open band strictly above the inner shape!
        const gap = Math.max(0, minInnerTop - b.top);
        const labelY =
          gap >= 36
            ? Math.round(b.top + gap * 0.45)
            : Math.round(Math.max(16, b.top - 26));
        planned.push({
          shape,
          labelMode: 'top_standalone',
          labelX: Math.round(b.cx - Math.min(40, shape.label.trim().length * 5)),
          labelY,
          order: 0,
          area: b.area,
        });
      } else if (shapes.length === 1 && b.area >= 180_000 && shape.label?.trim()) {
        // Single large boundary shape added over an existing drawing (e.g. outer "NP" around existing "P"):
        // place the label near the top edge so it never covers whatever is already drawn in the center.
        planned.push({
          shape,
          labelMode: 'top_standalone',
          labelX: Math.round(b.cx),
          labelY: Math.round(b.top + Math.max(36, Math.min(64, b.h * 0.1))),
          order: 0,
          area: b.area,
        });
      } else {
        planned.push({
          shape,
          labelMode: shape.label?.trim() ? 'bound' : 'none',
          order: enclosesAny ? 0 : 1,
          area: b.area,
        });
      }
      continue;
    }

    planned.push({
      shape,
      labelMode: 'none',
      order: shape.kind === 'text' ? 3 : 2,
      area: 0,
    });
  }

  planned.sort((a, b) => a.order - b.order || b.area - a.area);
  return planned.map(({ shape, labelMode, labelX, labelY }) => ({
    shape,
    labelMode,
    labelX,
    labelY,
  }));
}

/**
 * Strips scripts, foreignObject, inline event handlers, javascript: URIs,
 * and remote external images from LLM-generated SVG markup before rendering or pasting.
 */
export function sanitizeSvg(raw: string): string {
  let svg = raw.trim();
  // Extract <svg>...</svg> if wrapped in extra whitespace/fences
  const match = /<svg[\s\S]*<\/svg>/i.exec(svg);
  if (!match) return '';
  svg = match[0];

  // Ensure XML namespace exists so browsers & Excalidraw render it reliably as an image
  if (!/\bxmlns\s*=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  // Strip dangerous container elements
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
  svg = svg.replace(/<(iframe|object|embed)[\s\S]*?<\/\1>/gi, '');
  svg = svg.replace(/<(script|foreignObject|iframe|object|embed)\b[^>]*\/?>/gi, '');

  // Strip on* event handlers (onclick, onload, onerror, ...)
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip javascript: and external http(s): href/xlink:href attributes (keeps internal #id refs & data:image)
  svg = svg.replace(
    /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript:|https?:|\/\/)[^"]*"|'\s*(?:javascript:|https?:|\/\/)[^']*')/gi,
    ''
  );
  svg = svg.replace(/url\(\s*['"]?(?:https?:|javascript:|\/\/)[^)]*\)/gi, 'none');

  return svg.trim();
}

export function svgToDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/**
 * Generates an image using Google Gemini Nano Banana (gemini-nano-banana-3 / 2.1 / 3.1-flash-image)
 * via the Gemini REST generateContent endpoint using the user's existing Gemini API key.
 */
export async function generateNanoBananaImage(opts: {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  prompt: string;
  signal?: AbortSignal;
}): Promise<NanoBananaResult> {
  const key = opts.apiKey.trim();
  if (!key) {
    throw new Error(
      'Gemini Nano Banana requires a Google Gemini API key in Settings -> Google Gemini.'
    );
  }
  const cleanPrompt = opts.prompt.trim();
  if (!cleanPrompt) {
    throw new Error('Image prompt cannot be empty.');
  }
  const base = (opts.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const model = (opts.model || 'gemini-nano-banana-3').trim().replace(/^models\//, '');
  const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: opts.signal,
    body: JSON.stringify({
      contents: [{ parts: [{ text: cleanPrompt }] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
      },
    }),
  });

  if (!resp.ok) {
    let detail = '';
    try {
      const errJson = (await resp.json()) as { error?: { message?: string } };
      detail = errJson.error?.message ?? '';
    } catch {
      detail = await resp.text().catch(() => '');
    }
    if (resp.status === 429 || resp.status === 403 || /quota|limit|billing|paid/i.test(detail)) {
      throw new Error(
        `Gemini Nano Banana (${model}) returned HTTP ${resp.status}${detail ? `: ${detail.slice(0, 160)}` : ''}. Nano Banana has 0/0 quota on Google's free tier — enable Tier 1 billing in Google AI Studio to generate photos/artworks. (For diagrams/flowcharts, ask VECTRA to draw a diagram and it will render SVG for free.)`
      );
    }
    throw new Error(
      `Gemini Nano Banana (${model}) error (${resp.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`
    );
  }

  const json = (await resp.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          inlineData?: { mimeType?: string; data?: string };
        }>;
      };
    }>;
  };

  const parts = json.candidates?.[0]?.content?.parts ?? [];
  const imagePart = parts.find((p) => p.inlineData?.data);
  if (!imagePart?.inlineData?.data) {
    const textReply = parts
      .map((p) => p.text ?? '')
      .join(' ')
      .trim();
    throw new Error(
      textReply
        ? `Nano Banana did not return an image: ${textReply.slice(0, 180)}`
        : `Nano Banana (${model}) returned no image data.`
    );
  }

  const mimeType = imagePart.inlineData.mimeType || 'image/png';
  const textNote = parts
    .filter((p) => p.text)
    .map((p) => p.text!.trim())
    .join(' ')
    .trim();

  return {
    dataUrl: `data:${mimeType};base64,${imagePart.inlineData.data}`,
    mimeType,
    textNote: textNote || undefined,
  };
}

/**
 * Generates an image using OpenAI's Images endpoint (default: gpt-image-1) when OpenAI is
 * the active provider (or when no Gemini key is configured).
 */
export async function generateOpenAiImage(opts: {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  prompt: string;
  signal?: AbortSignal;
}): Promise<NanoBananaResult> {
  const key = opts.apiKey.trim();
  if (!key) {
    throw new Error('OpenAI image generation requires an OpenAI API key in Settings -> OpenAI.');
  }
  const cleanPrompt = opts.prompt.trim();
  if (!cleanPrompt) {
    throw new Error('Image prompt cannot be empty.');
  }
  const base = (opts.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = (opts.model || 'gpt-image-1').trim();
  const resp = await fetch(`${base}/images/generations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    signal: opts.signal,
    body: JSON.stringify({
      model,
      prompt: cleanPrompt,
      size: '1024x1024',
    }),
  });
  if (!resp.ok) {
    let detail = '';
    try {
      const errJson = (await resp.json()) as { error?: { message?: string } };
      detail = errJson.error?.message ?? '';
    } catch {
      detail = await resp.text().catch(() => '');
    }
    throw new Error(
      `OpenAI image generation (${model}) error (${resp.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`
    );
  }
  const json = (await resp.json()) as {
    data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
  };
  const item = json.data?.[0];
  if (item?.b64_json) {
    return {
      dataUrl: `data:image/png;base64,${item.b64_json}`,
      mimeType: 'image/png',
      textNote: item.revised_prompt || undefined,
    };
  }
  if (item?.url) {
    const imgResp = await fetch(item.url, { signal: opts.signal });
    if (!imgResp.ok) {
      throw new Error(`Failed to fetch generated OpenAI image (${imgResp.status}).`);
    }
    const blob = await imgResp.blob();
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]!);
    const mimeType = blob.type || 'image/png';
    return {
      dataUrl: `data:${mimeType};base64,${btoa(bin)}`,
      mimeType,
      textNote: item.revised_prompt || undefined,
    };
  }
  throw new Error(`OpenAI image generation (${model}) returned no image data.`);
}
