import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFallbackChain,
  isRateLimitOrTransientError,
  parseFallbackEntries,
} from '../src/shared/fallback';
import { createDefaultSettings } from '../src/shared/providers';

test('isRateLimitOrTransientError detects 429/quota/TPM/503 and ignores aborts', () => {
  assert.equal(isRateLimitOrTransientError(new Error('HTTP 429 RESOURCE_EXHAUSTED')), true);
  assert.equal(isRateLimitOrTransientError(new Error('Tokens per minute limit exceeded')), true);
  assert.equal(isRateLimitOrTransientError(new Error('HTTP 503 Service unavailable')), true);
  assert.equal(isRateLimitOrTransientError(new Error('fetch failed')), true);
  const abortErr = new Error('Aborted');
  abortErr.name = 'AbortError';
  assert.equal(isRateLimitOrTransientError(abortErr), false);
  assert.equal(isRateLimitOrTransientError(new Error('Invalid API key format')), false);
});

test('buildFallbackChain orders hydrogen -> flash -> flash-lite without auto-switching to Ollama', () => {
  const settings = createDefaultSettings();
  settings.activeProvider = 'gemini';
  settings.providers.gemini.apiKey = 'dummy-key';
  settings.providers.gemini.model = 'gemini-4-hydrogen';
  settings.providers.ollama.model = 'qwen2.5:7b';
  settings.tuning.fallbackEnabled = true;

  const chain = buildFallbackChain(settings);
  assert.equal(chain[0]?.label, 'gemini/gemini-4-hydrogen');
  assert.ok(chain.some((c) => c.label === 'gemini/gemini-3.5-flash'));
  assert.ok(chain.some((c) => c.label === 'gemini/gemini-3.5-flash-lite'));
  assert.equal(chain.some((c) => c.provider === 'ollama'), false);
  assert.ok(
    chain.findIndex((c) => c.model === 'gemini-4-hydrogen') <
      chain.findIndex((c) => c.model === 'gemini-3.5-flash')
  );

  // Explicitly configured Ollama fallback still works when opted in
  settings.tuning.fallbackModels = ['ollama:qwen2.5:7b'];
  const optInChain = buildFallbackChain(settings);
  assert.ok(optInChain.some((c) => c.label === 'ollama/qwen2.5:7b'));
});

test('parseFallbackEntries handles provider:model prefixes and proxy-mode config', () => {
  const parsed = parseFallbackEntries(['gemini:gemini-3.5-flash', 'ollama:qwen2.5:7b', 'custom-model'], 'openai');
  assert.deepEqual(parsed, [
    { provider: 'gemini', model: 'gemini-3.5-flash' },
    { provider: 'ollama', model: 'qwen2.5:7b' },
    { provider: 'openai', model: 'custom-model' },
  ]);

  const settings = createDefaultSettings();
  settings.activeProvider = 'gemini';
  settings.providers.gemini.apiKey = '';
  settings.proxyConfig = { enabled: true, endpointUrl: 'https://proxy.example.com', zeroDataRetention: true };
  const chain = buildFallbackChain(settings);
  assert.ok(chain.length >= 2);
});
