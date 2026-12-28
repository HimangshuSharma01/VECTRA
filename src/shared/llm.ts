import { PROVIDER_PRESETS } from './providers';
import type { AgentAction, LlmMessage, ProviderConfig, ProviderId, ProxyConfig } from './types';
import { StreamingActionParser } from './protocol';

export interface DataUrlParts {
  mimeType: string;
  base64: string;
}

export function parseDataUrl(dataUrl: string): DataUrlParts | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match || !match[1] || !match[2]) return null;
  return { mimeType: match[1], base64: match[2] };
}

export interface BuiltRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Uses fast "low" thinking for everyday clicks, typing, scrolling, video controls, and navigation,
 * escalating to "medium" only for complex code/IDE, diagram/SVG, notes, or multi-step turns.
 */
export function pickGemini4ThinkingLevel(messages: LlmMessage[]): 'low' | 'medium' | 'high' {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.text ?? '';
  const taskMatch = /^(?:USER REQUEST|GOAL):\s*(.+)$/im.exec(lastUser);
  const taskText = (taskMatch?.[1] ?? lastUser.slice(0, 260)).trim();
  const isHardCoding =
    /\b(leetcode|neetcode|hackerrank|codeforces|geeksforgeeks|codewars|atcoder|codechef|algorithm(?:ic)?|dynamic\s+programming|\bdp\b|medium\s+problem|hard\s+problem|time\s+limit\s+exceeded|wrong\s+answer|runtime\s+error|segment\s+tree|fenwick|dijkstra|bitmask)\b/i.test(
      taskText
    ) || /CODING PROBLEM:/i.test(lastUser);
  if (isHardCoding) return 'high';
  const isComplex =
    /\b(code|editor|ide|compile|debug|python|java|c\+\+|javascript|typescript|svg|diagram|flowchart|venn|architecture|mind\s*map|notes|summarize|compare|then)\b/i.test(
      taskText
    ) || taskText.split(/\s+/).length >= 26;
  return isComplex ? 'medium' : 'low';
}

export function buildLlmRequest(opts: {
  provider: ProviderId;
  config: ProviderConfig;
  messages: LlmMessage[];
  stream: boolean;
  temperature: number;
  maxTokens?: number;
  thinkingLevelOverride?: 'minimal' | 'low' | 'medium' | 'high';
  googleSearch?: boolean;
}): BuiltRequest {
  const preset = PROVIDER_PRESETS[opts.provider];
  const base = normalizeBaseUrl(opts.config.baseUrl || preset.baseUrl);
  const maxTokens = opts.maxTokens ?? 900;

  if (preset.apiStyle === 'anthropic') {
    const systemText = opts.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.text)
      .join('\n\n');
    const anthropicMsgs = opts.messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        if (m.imageDataUrl && opts.config.supportsVision) {
          const img = parseDataUrl(m.imageDataUrl);
          if (img) {
            return {
              role: m.role,
              content: [
                {
                  type: 'image',
                  source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
                },
                { type: 'text', text: m.text },
              ],
            };
          }
        }
        return { role: m.role, content: m.text };
      });

    return {
      url: `${base}/messages`,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': opts.config.apiKey.trim(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: {
        model: opts.config.model,
        max_tokens: maxTokens,
        temperature: opts.temperature,
        stream: opts.stream,
        ...(systemText ? { system: systemText } : {}),
        messages: anthropicMsgs,
      },
    };
  }

  if (preset.apiStyle === 'gemini') {
    const systemText = opts.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.text)
      .join('\n\n');
    const contents = opts.messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        const parts: Array<Record<string, unknown>> = [];
        if (m.imageDataUrl && (opts.config.supportsVision || /^data:application\/pdf;/i.test(m.imageDataUrl))) {
          const img = parseDataUrl(m.imageDataUrl);
          if (img) {
            parts.push({ inline_data: { mime_type: img.mimeType, data: img.base64 } });
          }
        }
        if (m.extraMediaDataUrls?.length) {
          for (const url of m.extraMediaDataUrls.slice(0, 6)) {
            const media = parseDataUrl(url);
            if (media) {
              parts.push({ inline_data: { mime_type: media.mimeType, data: media.base64 } });
            }
          }
        }
        parts.push({ text: m.text });
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts,
        };
      });

    const endpoint = opts.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const keyParam = opts.config.apiKey.trim();
    const url = `${base}/models/${encodeURIComponent(opts.config.model)}:${endpoint}${
      endpoint.includes('?') ? '&' : '?'
    }key=${encodeURIComponent(keyParam)}`;

    const isFlash25 = /^gemini-2\.5-flash(-|$)/i.test(opts.config.model);
    const isGemini4 = /^gemini-4-/i.test(opts.config.model);
    const thinkingLevel = isGemini4
      ? (opts.thinkingLevelOverride ?? pickGemini4ThinkingLevel(opts.messages))
      : null;
    const outTokens = opts.maxTokens
      ? opts.maxTokens
      : isGemini4 && thinkingLevel === 'high'
        ? 8192
        : isGemini4 && thinkingLevel === 'medium'
          ? 4096
          : 2048;
    return {
      url,
      headers: { 'Content-Type': 'application/json' },
      body: {
        ...(systemText ? { system_instruction: { parts: [{ text: systemText }] } } : {}),
        contents,
        ...(opts.googleSearch ? { tools: [{ google_search: {} }] } : {}),
        generationConfig: {
          temperature: opts.temperature,
          maxOutputTokens: outTokens,
          ...(isFlash25
            ? { thinkingConfig: { thinkingBudget: 0 } }
            : isGemini4 && thinkingLevel
              ? { thinkingConfig: { thinkingLevel } }
              : {}),
        },
      },
    };
  }

  // OpenAI-compatible (OpenAI, OpenRouter, DeepSeek, Ollama, LM Studio, Custom)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const apiKey = opts.config.apiKey.trim();
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (opts.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/HimangshuSharma01/VECTRA';
    headers['X-Title'] = 'VECTRA Browser Agent';
  }

  const openaiMsgs = opts.messages.map((m) => {
    if (m.imageDataUrl && m.role === 'user' && opts.config.supportsVision) {
      return {
        role: m.role,
        content: [
          { type: 'text', text: m.text },
          { type: 'image_url', image_url: { url: m.imageDataUrl, detail: 'auto' } },
        ],
      };
    }
    return { role: m.role, content: m.text };
  });

  const isReasoningModel = /^o[134](-|$)/i.test(opts.config.model);

  return {
    url: `${base}/chat/completions`,
    headers,
    body: {
      model: opts.config.model,
      messages: openaiMsgs,
      stream: opts.stream,
      ...(isReasoningModel
        ? { max_completion_tokens: Math.max(1200, maxTokens) }
        : { temperature: opts.temperature, max_tokens: maxTokens }),
    },
  };
}

export function extractTextFromSsePayload(apiStyle: 'openai' | 'anthropic' | 'gemini', json: unknown): string {
  if (!json || typeof json !== 'object') return '';
  const obj = json as Record<string, unknown>;

  if (apiStyle === 'anthropic') {
    if (obj.type === 'content_block_delta') {
      const delta = obj.delta as Record<string, unknown> | undefined;
      if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
        return delta.text;
      }
    }
    return '';
  }

  if (apiStyle === 'gemini') {
    const candidates = obj.candidates as Array<Record<string, unknown>> | undefined;
    const parts = (candidates?.[0]?.content as Record<string, unknown> | undefined)?.parts as
      | Array<Record<string, unknown>>
      | undefined;
    if (Array.isArray(parts)) {
      return parts
        .filter((p) => p.thought !== true)
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .join('');
    }
    return '';
  }

  // OpenAI-compatible
  const choices = obj.choices as Array<Record<string, unknown>> | undefined;
  const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
  if (typeof delta?.content === 'string') return delta.content;
  const msg = choices?.[0]?.message as Record<string, unknown> | undefined;
  if (typeof msg?.content === 'string') return msg.content;
  return '';
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export function extractGroundingSourcesFromResponse(json: unknown): GroundingSource[] {
  if (!json || typeof json !== 'object') return [];
  const candidates = (json as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || !candidates[0] || typeof candidates[0] !== 'object') return [];
  const meta = (candidates[0] as { groundingMetadata?: unknown }).groundingMetadata;
  if (!meta || typeof meta !== 'object') return [];
  const chunks = (meta as { groundingChunks?: unknown }).groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const out: GroundingSource[] = [];
  for (const ch of chunks) {
    if (!ch || typeof ch !== 'object') continue;
    const web = (ch as { web?: { uri?: unknown; title?: unknown } }).web;
    const uri = typeof web?.uri === 'string' ? web.uri.trim() : '';
    if (!uri || !/^https?:\/\//i.test(uri) || seen.has(uri)) continue;
    seen.add(uri);
    const title = (typeof web?.title === 'string' ? web.title.trim() : '') || uri;
    out.push({ title: title.slice(0, 80), uri });
    if (out.length >= 6) break;
  }
  return out;
}

export function extractTextFromFullResponse(
  apiStyle: 'openai' | 'anthropic' | 'gemini',
  json: unknown
): string {
  if (!json || typeof json !== 'object') return '';
  const obj = json as Record<string, unknown>;

  if (apiStyle === 'anthropic') {
    const content = obj.content as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(content)) {
      return content
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text as string)
        .join('');
    }
    return '';
  }

  if (apiStyle === 'gemini') {
    return extractTextFromSsePayload('gemini', json);
  }

  const choices = obj.choices as Array<Record<string, unknown>> | undefined;
  const msg = choices?.[0]?.message as Record<string, unknown> | undefined;
  if (typeof msg?.content === 'string') return msg.content;
  if (Array.isArray(msg?.content)) {
    return (msg.content as Array<Record<string, unknown>>)
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('');
  }
  return '';
}

function formatHttpError(status: number, bodyText: string, provider: ProviderId): string {
  let msg = bodyText.slice(0, 260);
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed.error === 'string') msg = parsed.error;
    else if (parsed.error?.message) msg = parsed.error.message;
    else if (parsed.message) msg = parsed.message;
  } catch {
    // keep raw snippet
  }
  if (status === 401 || status === 403) {
    if ((provider === 'ollama' || provider === 'lmstudio') && status === 403) {
      return `${PROVIDER_PRESETS[provider].name} rejected the extension origin (403). Quit the menu-bar app and start with: OLLAMA_ORIGINS="chrome-extension://*" ollama serve`;
    }
    return `${PROVIDER_PRESETS[provider].name} authentication failed (${status}): ${msg}. Check your API key in Settings.`;
  }
  if (status === 404) {
    return `${PROVIDER_PRESETS[provider].name} endpoint/model not found (404): ${msg}`;
  }
  if (status === 429) {
    return `${PROVIDER_PRESETS[provider].name} rate limit reached (429): ${msg}`;
  }
  return `${PROVIDER_PRESETS[provider].name} error (${status}): ${msg}`;
}

export async function runLlmTurn(opts: {
  provider: ProviderId;
  config: ProviderConfig;
  messages: LlmMessage[];
  stream: boolean;
  temperature: number;
  maxTokens?: number;
  thinkingLevelOverride?: 'minimal' | 'low' | 'medium' | 'high';
  googleSearch?: boolean;
  proxyConfig?: ProxyConfig;
  signal: AbortSignal;
  onAction: (action: AgentAction) => Promise<void> | void;
  onToken?: (text: string) => void;
}): Promise<{ rawText: string; actions: AgentAction[]; groundingSources?: GroundingSource[] }> {
  const preset = PROVIDER_PRESETS[opts.provider];
  const useProxy =
    Boolean(opts.proxyConfig?.enabled && opts.proxyConfig.endpointUrl.trim()) &&
    (opts.provider === 'gemini' || opts.provider === 'openai' || opts.provider === 'anthropic');

  if (preset.requiresKey && !useProxy && !opts.config.apiKey.trim()) {
    throw new Error(
      `No API key configured for ${preset.name}. Open VECTRA Settings to add your key (or switch to Ollama for local free mode).`
    );
  }

  const req = buildLlmRequest({
    provider: opts.provider,
    config: opts.config,
    messages: opts.messages,
    stream: opts.stream,
    temperature: opts.temperature,
    maxTokens: opts.maxTokens,
    thinkingLevelOverride: opts.thinkingLevelOverride,
    googleSearch: opts.googleSearch,
  });

  let fetchUrl = req.url;
  const fetchHeaders: Record<string, string> = { ...req.headers };
  if (useProxy && opts.proxyConfig) {
    const parsedTarget = new URL(req.url);
    parsedTarget.searchParams.delete('key');
    const proxyBase = normalizeBaseUrl(opts.proxyConfig.endpointUrl);
    fetchUrl = `${proxyBase}/v1/proxy/${opts.provider}`;
    fetchHeaders['x-vectra-target-path'] = `${parsedTarget.pathname}${parsedTarget.search}`;
    delete fetchHeaders['x-api-key'];
    delete fetchHeaders.Authorization;
    if (opts.proxyConfig.authToken?.trim()) {
      fetchHeaders.Authorization = `Bearer ${opts.proxyConfig.authToken.trim()}`;
    }
  }

  let resp: Response;
  try {
    resp = await fetch(fetchUrl, {
      method: 'POST',
      headers: fetchHeaders,
      body: JSON.stringify(req.body),
      signal: opts.signal,
    });
  } catch (err) {
    if (opts.signal.aborted) throw err;
    const isLocal = opts.provider === 'ollama' || opts.provider === 'lmstudio' || opts.provider === 'custom';
    const hint = isLocal
      ? ' Make sure your local server is running and CORS allows chrome-extension://* origins.'
      : ' Check your internet connection and Base URL.';
    throw new Error(`Could not reach ${preset.name}.${hint} (${err instanceof Error ? err.message : String(err)})`);
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(formatHttpError(resp.status, errText, opts.provider));
  }

  const contentType = resp.headers.get('content-type') ?? '';
  const allActions: AgentAction[] = [];

  if (opts.stream && resp.body && contentType.includes('event-stream')) {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    const parser = new StreamingActionParser();
    let sseBuffer = '';
    let fullText = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const events = sseBuffer.split(/\r?\n\r?\n/);
        sseBuffer = events.pop() ?? '';

        for (const evt of events) {
          for (const line of evt.split(/\r?\n/)) {
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const json = JSON.parse(payload);
              const chunk = extractTextFromSsePayload(preset.apiStyle, json);
              if (chunk) {
                fullText += chunk;
                opts.onToken?.(chunk);
                const newlyParsed = parser.push(chunk);
                for (const action of newlyParsed) {
                  allActions.push(action);
                  await opts.onAction(action);
                }
              }
            } catch {
              // ignore partial/comment SSE data
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    const tailActions = parser.flush(fullText);
    for (const action of tailActions) {
      allActions.push(action);
      await opts.onAction(action);
    }
    return { rawText: fullText, actions: allActions };
  }

  // Non-streaming JSON response
  const json = await resp.json();
  const fullText = extractTextFromFullResponse(preset.apiStyle, json);
  const groundingSources =
    preset.apiStyle === 'gemini' ? extractGroundingSourcesFromResponse(json) : [];
  const parser = new StreamingActionParser();
  const actions = parser.flush(fullText);
  for (const action of actions) {
    allActions.push(action);
    await opts.onAction(action);
  }
  return {
    rawText: fullText,
    actions: allActions,
    ...(groundingSources.length > 0 ? { groundingSources } : {}),
  };
}

export async function testProviderConnection(
  provider: ProviderId,
  config: ProviderConfig
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const req = buildLlmRequest({
      provider,
      config,
      messages: [
        { role: 'system', text: 'Reply with exactly: OK' },
        { role: 'user', text: 'ping' },
      ],
      stream: false,
      temperature: 0,
      maxTokens: 128,
    });
    const resp = await fetch(req.url, {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - start);
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      return { ok: false, latencyMs, message: formatHttpError(resp.status, body, provider) };
    }
    const json = await resp.json();
    const reply = extractTextFromFullResponse(PROVIDER_PRESETS[provider].apiStyle, json).trim();
    return {
      ok: true,
      latencyMs,
      message: `Connected (${latencyMs}ms) — "${reply.slice(0, 40) || 'OK'}"`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: false,
      latencyMs,
      message:
        err instanceof Error && err.name === 'AbortError'
          ? 'Timed out after 15s'
          : err instanceof Error
            ? err.message
            : String(err),
    };
  } finally {
    clearTimeout(timeout);
  }
}
