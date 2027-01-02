import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLiveSystemInstruction,
  mapGeminiToolsToOpenAiRealtime,
  resolveLiveCapabilities,
  shouldUseGeminiLiveForSettings,
  shouldUseOpenAiRealtimeForSettings,
} from '../src/shared/live-provider';
import { createDefaultSettings } from '../src/shared/providers';

test('Gemini active with key keeps existing Gemini Live Duplex, stream Lens, and Nano Banana stack', () => {
  const s = createDefaultSettings();
  s.activeProvider = 'gemini';
  s.providers.gemini.apiKey = 'test-gemini-key';
  s.providers.openai.apiKey = 'test-openai-key';

  const caps = resolveLiveCapabilities(s);
  assert.equal(caps.liveEngine, 'gemini-live');
  assert.equal(caps.ttsRoute, 'native-socket');
  assert.equal(caps.imageGenProvider, 'gemini');
  assert.equal(caps.supportsFullDuplex, true);
  assert.equal(caps.supportsLiveTranslation, true);
  assert.equal(caps.lensMode, 'stream');
  assert.equal(shouldUseGeminiLiveForSettings(s, true), true);
  assert.equal(shouldUseOpenAiRealtimeForSettings(s, true), false);
});

test('OpenAI active with key routes to OpenAI Realtime Live even when a Gemini key is also saved', () => {
  const s = createDefaultSettings();
  s.activeProvider = 'openai';
  s.providers.openai.apiKey = 'test-openai-key';
  s.providers.gemini.apiKey = 'test-gemini-key';
  s.voice.geminiLiveDuplexEnabled = true;

  const caps = resolveLiveCapabilities(s, true);
  assert.equal(caps.liveEngine, 'openai-realtime');
  assert.equal(caps.ttsRoute, 'native-socket');
  assert.equal(caps.imageGenProvider, 'openai');
  assert.equal(caps.supportsFullDuplex, true);
  assert.equal(caps.supportsLiveTranslation, true);
  assert.equal(caps.lensMode, 'snapshot');
  assert.equal(shouldUseGeminiLiveForSettings(s, true), false);
  assert.equal(shouldUseOpenAiRealtimeForSettings(s, true), true);
});

test('Claude, DeepSeek, and Ollama route to their own voice + live translation + vision/DOM stacks', () => {
  const claude = createDefaultSettings();
  claude.activeProvider = 'anthropic';
  claude.providers.anthropic.apiKey = 'test-claude-key';
  claude.providers.gemini.apiKey = 'test-gemini-key';
  const cCaps = resolveLiveCapabilities(claude, true);
  assert.equal(cCaps.liveEngine, 'webspeech');
  assert.equal(cCaps.supportsFullDuplex, false);
  assert.equal(cCaps.supportsLiveTranslation, true);
  assert.equal(cCaps.lensMode, 'snapshot');

  const deepseek = createDefaultSettings();
  deepseek.activeProvider = 'deepseek';
  deepseek.providers.deepseek.apiKey = 'test-ds-key';
  const dCaps = resolveLiveCapabilities(deepseek, true);
  assert.equal(dCaps.liveEngine, 'webspeech');
  assert.equal(dCaps.supportsCameraLens, false);
  assert.equal(dCaps.lensMode, 'unavailable');

  const ollamaVision = createDefaultSettings();
  ollamaVision.activeProvider = 'ollama';
  ollamaVision.providers.ollama.model = 'qwen2.5vl:7b';
  ollamaVision.providers.ollama.supportsVision = true;
  const oCaps = resolveLiveCapabilities(ollamaVision, true);
  assert.equal(oCaps.liveEngine, 'webspeech');
  assert.equal(oCaps.supportsCameraLens, true);
  assert.equal(oCaps.lensMode, 'snapshot');
  assert.equal(oCaps.imageGenProvider, 'none');
  assert.match(oCaps.badgeLabel, /Local/);
});

test('Enterprise disableCloudAudio blocks Gemini Live, OpenAI Realtime, and Whisper cleanly', () => {
  const s = createDefaultSettings();
  s.activeProvider = 'openai';
  s.providers.openai.apiKey = 'test-openai-key';
  s.voice.sttEngine = 'whisper';
  s.voice.ttsEngine = 'openai';
  s.enterprisePolicy!.disableCloudAudio = true;

  const caps = resolveLiveCapabilities(s, true);
  assert.equal(caps.liveEngine, 'webspeech');
  assert.equal(caps.ttsRoute, 'browser');
  assert.equal(caps.supportsFullDuplex, false);
  assert.equal(shouldUseGeminiLiveForSettings(s, true), false);
  assert.equal(shouldUseOpenAiRealtimeForSettings(s, true), false);
});

test('mapGeminiToolsToOpenAiRealtime converts types recursively and preserves required fields', () => {
  const mapped = mapGeminiToolsToOpenAiRealtime([
    {
      name: 'navigate_url',
      description: 'Open URL',
      parameters: {
        type: 'OBJECT',
        properties: {
          url: { type: 'STRING', description: 'Target' },
          newTab: { type: 'BOOLEAN' },
        },
        required: ['url'],
      },
    },
  ]);
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0]!.type, 'function');
  assert.equal(mapped[0]!.name, 'navigate_url');
  assert.deepEqual(mapped[0]!.parameters, {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Target' },
      newTab: { type: 'boolean' },
    },
    required: ['url'],
  });
});

test('buildLiveSystemInstruction keeps Excalidraw navigate_url, VECTRA identity, and Live Translation rules', () => {
  const prompt = buildLiveSystemInstruction({ translateLang: 'Hindi', providerLabel: 'OpenAI Realtime' });
  assert.match(prompt, /You are VECTRA/);
  assert.match(prompt, /IDENTITY & CREATOR \(STRICT\)/);
  assert.match(prompt, /Himangshu Sharma/);
  assert.doesNotMatch(prompt, /VECTRA's OpenAI Realtime/);
  assert.match(prompt, /Live Translation into Hindi/);
  assert.match(prompt, /excalidraw\.com/i);
  assert.match(prompt, /NEVER say you cannot open or launch a site/i);
});
