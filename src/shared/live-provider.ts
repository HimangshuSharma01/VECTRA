import { PROVIDER_PRESETS } from './providers';
import type { ProviderId, VectraSettings } from './types';

export type LiveEngineKind = 'gemini-live' | 'openai-realtime' | 'whisper' | 'webspeech';
export type TtsRouteKind = 'native-socket' | 'openai' | 'browser' | 'off';
export type ImageGenProvider = 'gemini' | 'openai' | 'none';
export type LensMode = 'stream' | 'snapshot' | 'unavailable';

export interface LiveCapabilityProfile {
  activeProvider: ProviderId;
  providerName: string;
  liveEngine: LiveEngineKind;
  ttsRoute: TtsRouteKind;
  imageGenProvider: ImageGenProvider;
  supportsFullDuplex: boolean;
  supportsLiveTranslation: boolean;
  supportsCameraLens: boolean;
  lensMode: LensMode;
  badgeLabel: string;
  description: string;
}

/**
 * Gemini Live stays the exact default full-duplex experience whenever Gemini is selected
 * (or when Gemini key is saved and user explicitly picks Gemini Live STT).
 */
export function shouldUseGeminiLiveForSettings(
  settings: VectraSettings,
  preferLive = false
): boolean {
  if (settings.enterprisePolicy?.disableCloudAudio) return false;
  if (!settings.providers.gemini.apiKey.trim()) return false;
  // Respect non-Gemini active providers: never hijack OpenAI / Claude / Ollama into Gemini Live!
  if (settings.activeProvider !== 'gemini') {
    return !preferLive && settings.voice.sttEngine === 'gemini-live';
  }
  if (settings.voice.sttEngine === 'whisper' && !preferLive && !settings.voice.geminiLiveDuplexEnabled) {
    return false;
  }
  return (
    settings.voice.sttEngine === 'gemini-live' ||
    settings.voice.geminiLiveDuplexEnabled ||
    preferLive ||
    settings.voice.sttEngine !== 'whisper'
  );
}

/**
 * OpenAI Realtime duplex voice activates whenever OpenAI is the selected provider
 * with a saved OpenAI API key (and Realtime isn't disabled by policy or user toggle).
 */
export function shouldUseOpenAiRealtimeForSettings(
  settings: VectraSettings,
  preferLive = false
): boolean {
  if (settings.enterprisePolicy?.disableCloudAudio) return false;
  if (!settings.providers.openai.apiKey.trim()) return false;
  if (settings.activeProvider !== 'openai') {
    return !preferLive && settings.voice.sttEngine === 'openai-realtime';
  }
  if (!settings.voice.openaiRealtimeEnabled && !preferLive && settings.voice.sttEngine !== 'openai-realtime') {
    return false;
  }
  if (settings.voice.sttEngine === 'whisper' && !preferLive && !settings.voice.openaiRealtimeEnabled) {
    return false;
  }
  return settings.voice.openaiRealtimeEnabled || settings.voice.sttEngine === 'openai-realtime' || preferLive;
}

/**
 * Computes the adaptive Live, Voice, Translation, Lens, and Image Generation stack
 * for whichever provider is currently selected in VECTRA Settings.
 */
export function resolveLiveCapabilities(
  settings: VectraSettings,
  preferLive = false
): LiveCapabilityProfile {
  const activeProvider = settings.activeProvider;
  const preset = PROVIDER_PRESETS[activeProvider];
  const cfg = settings.providers[activeProvider];
  const hasGeminiKey = Boolean(settings.providers.gemini.apiKey.trim());
  const hasOpenAiKey = Boolean(settings.providers.openai.apiKey.trim());
  const cloudAudioBlocked = Boolean(settings.enterprisePolicy?.disableCloudAudio);

  const imageGenProvider: ImageGenProvider =
    activeProvider === 'gemini' && hasGeminiKey
      ? 'gemini'
      : activeProvider === 'openai' && hasOpenAiKey
        ? 'openai'
        : hasGeminiKey
          ? 'gemini'
          : hasOpenAiKey
            ? 'openai'
            : 'none';

  if (shouldUseGeminiLiveForSettings(settings, preferLive)) {
    return {
      activeProvider,
      providerName: preset.name,
      liveEngine: 'gemini-live',
      ttsRoute: 'native-socket',
      imageGenProvider,
      supportsFullDuplex: true,
      supportsLiveTranslation: true,
      supportsCameraLens: true,
      lensMode: 'stream',
      badgeLabel: 'Gemini Live Duplex',
      description:
        'Uses your existing Gemini Live full-duplex voice, streaming camera Lens, live translated captions, Hydrogen supervisor, Google Search grounding, and Nano Banana images.',
    };
  }

  if (shouldUseOpenAiRealtimeForSettings(settings, preferLive)) {
    return {
      activeProvider,
      providerName: preset.name,
      liveEngine: 'openai-realtime',
      ttsRoute: 'native-socket',
      imageGenProvider,
      supportsFullDuplex: true,
      supportsLiveTranslation: true,
      supportsCameraLens: cfg.supportsVision,
      lensMode: cfg.supportsVision ? 'snapshot' : 'unavailable',
      badgeLabel: 'OpenAI Realtime Live',
      description:
        'Uses OpenAI Realtime full-duplex voice with barge-in and live tool calling, OpenAI-powered live translated captions, OpenAI Vision camera Lens snapshots, and OpenAI image generation.',
    };
  }

  // Turn-based adaptive stack for Anthropic Claude, OpenRouter, DeepSeek, Ollama, LM Studio, Custom
  // (and OpenAI/Gemini when their key is missing or Realtime/Duplex is turned off).
  const useWhisper =
    !cloudAudioBlocked &&
    hasOpenAiKey &&
    settings.voice.sttEngine === 'whisper';
  const liveEngine: LiveEngineKind = useWhisper ? 'whisper' : 'webspeech';

  const ttsRoute: TtsRouteKind =
    settings.voice.ttsEngine === 'off'
      ? 'off'
      : !cloudAudioBlocked && hasOpenAiKey && settings.voice.ttsEngine === 'openai'
        ? 'openai'
        : 'browser';

  const lensMode: LensMode = cfg.supportsVision ? 'snapshot' : 'unavailable';
  const isLocal = activeProvider === 'ollama' || activeProvider === 'lmstudio';
  const lensText = cfg.supportsVision ? 'Vision Lens snapshots' : 'DOM-only (pick a vision model for Lens)';
  const voiceText = useWhisper ? 'OpenAI Whisper STT' : 'Browser Web Speech';
  const ttsText =
    ttsRoute === 'openai' ? 'OpenAI TTS' : ttsRoute === 'browser' ? 'Browser TTS' : 'captions only';

  return {
    activeProvider,
    providerName: preset.name,
    liveEngine,
    ttsRoute,
    imageGenProvider,
    supportsFullDuplex: false,
    supportsLiveTranslation: true,
    supportsCameraLens: cfg.supportsVision,
    lensMode,
    badgeLabel: `${preset.name}${isLocal ? ' · Local' : ''} (${cfg.supportsVision ? 'Voice + Vision' : 'Voice + DOM'})`,
    description: `${voiceText} + ${ttsText}, live translated captions via ${preset.name}, ${lensText}, plus local MediaPipe Gesture Control and 0-token workflows.`,
  };
}

export interface GeminiToolSchema {
  type: string;
  description?: string;
  properties?: Record<string, GeminiToolSchema>;
  items?: GeminiToolSchema;
  required?: string[];
}

export interface GeminiToolDecl {
  name: string;
  description: string;
  parameters: GeminiToolSchema;
}

export interface OpenAiRealtimeTool {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

function convertSchema(schema: GeminiToolSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {
    type: schema.type.toLowerCase(),
  };
  if (schema.description) out.description = schema.description;
  if (schema.properties) {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      props[k] = convertSchema(v);
    }
    out.properties = props;
  }
  if (schema.items) out.items = convertSchema(schema.items);
  if (schema.required?.length) out.required = [...schema.required];
  return out;
}

/** Converts VECTRA's Gemini-style function declarations to OpenAI Realtime session tool format. */
export function mapGeminiToolsToOpenAiRealtime(tools: GeminiToolDecl[]): OpenAiRealtimeTool[] {
  return tools.map((t) => ({
    type: 'function',
    name: t.name,
    description: t.description,
    parameters: convertSchema(t.parameters),
  }));
}

import { VECTRA_IDENTITY_RULE } from './identity';

export function buildLiveSystemInstruction(opts: {
  translateLang?: string;
  providerLabel?: string;
}): string {
  const lang = opts.translateLang?.trim();
  const hasTrans = Boolean(lang && lang !== 'off');
  const translationRule = hasTrans
    ? `The user enabled Live Translation into ${lang}. Whenever someone speaks another language (e.g. Chinese "ni hao"), immediately output the clear ${lang} translation concisely.`
    : 'Whenever the user asks to translate what they or someone else said (e.g. "ni hao" -> English), immediately translate it concisely.';
  const roleHeader = opts.providerLabel
    ? `You are VECTRA, a live voice and browser assistant.`
    : `You are VECTRA, a live voice, camera Lens, and browser assistant. You see either the user's live camera feed (for real-time product/object recognition like Google Lens — e.g. if the user holds up an iPhone, immediately name it and answer questions about it) OR the active browser tab (with sensitive fields masked).`;
  return `${roleHeader} ${VECTRA_IDENTITY_RULE} LIVE TRANSLATION: ${translationRule} Handle ONLY easy, unambiguous tasks directly: navigate_url (ALWAYS call navigate_url immediately when asked to open/launch any website or web app such as Excalidraw https://excalidraw.com, Google Docs, YouTube, Gmail, GitHub, LeetCode, Figma, Canva, etc. — NEVER say you cannot open or launch a site!), scroll_page, zoom_page, press_key, split_screen, clear_canvas (when user says "delete it", "clear it", "clear canvas", "erase everything" on Excalidraw/whiteboards!), clear_annotations (ONLY for VECTRA Guide highlights/arrows — NEVER for Excalidraw drawings!), set_action_mode (when user asks to open/close action mode, camera, or lens), set_translate_language (when user asks to turn live translation captions on/off or change target language), set_control_mode, bind_gesture, and direct concise answers. For clicking, typing, forms, notes, locating/pointing out text, drawing shapes/diagrams, or multi-step tasks, call delegate_task with the user's exact spoken request (VECTRA switches Drive/Guide automatically in the background). Keep replies short and crisp.`;
}
