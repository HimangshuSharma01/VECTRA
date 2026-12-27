import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildLlmRequest,
  extractTextFromFullResponse,
  extractTextFromSsePayload,
  parseDataUrl,
} from '../src/shared/llm';
import { createDefaultProviders } from '../src/shared/providers';

const SAMPLE_IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

test('parseDataUrl extracts mime type and base64', () => {
  assert.deepEqual(parseDataUrl(SAMPLE_IMG), {
    mimeType: 'image/jpeg',
    base64: '/9j/4AAQSkZJRg==',
  });
  assert.equal(parseDataUrl('not-a-data-url'), null);
});

test('buildLlmRequest builds OpenAI, Anthropic, and Gemini payloads accurately', () => {
  const providers = createDefaultProviders();
  providers.openai.apiKey = 'sk-test';
  providers.anthropic.apiKey = 'sk-ant-test';
  providers.gemini.apiKey = 'AIza-test';

  const messages = [
    { role: 'system' as const, text: 'SYS' },
    { role: 'user' as const, text: 'HELLO', imageDataUrl: SAMPLE_IMG },
  ];

  const openaiReq = buildLlmRequest({
    provider: 'openai',
    config: providers.openai,
    messages,
    stream: true,
    temperature: 0.2,
  });
  assert.equal(openaiReq.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(openaiReq.headers.Authorization, 'Bearer sk-test');
  assert.equal(openaiReq.body.stream, true);

  const anthropicReq = buildLlmRequest({
    provider: 'anthropic',
    config: providers.anthropic,
    messages,
    stream: true,
    temperature: 0.2,
  });
  assert.equal(anthropicReq.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(anthropicReq.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(anthropicReq.body.system, 'SYS');

  const geminiReq = buildLlmRequest({
    provider: 'gemini',
    config: providers.gemini,
    messages,
    stream: true,
    temperature: 0.2,
  });
  assert.ok(geminiReq.url.includes('streamGenerateContent?alt=sse&key=AIza-test'));
  assert.ok(geminiReq.body.system_instruction);

  const hydrogenReq = buildLlmRequest({
    provider: 'gemini',
    config: { ...providers.gemini, model: 'gemini-4-hydrogen' },
    messages,
    stream: true,
    temperature: 0.2,
  });
  assert.ok(hydrogenReq.url.includes('models/gemini-4-hydrogen:streamGenerateContent'));
  const genCfg = hydrogenReq.body.generationConfig as {
    thinkingConfig?: { thinkingLevel?: string; thinkingBudget?: number };
    maxOutputTokens?: number;
  };
  assert.equal(genCfg.thinkingConfig?.thinkingLevel, 'low');
  assert.equal(genCfg.thinkingConfig?.thinkingBudget, undefined);
  assert.equal(genCfg.maxOutputTokens, 2048);

  const complexHydrogenReq = buildLlmRequest({
    provider: 'gemini',
    config: { ...providers.gemini, model: 'gemini-4-hydrogen' },
    messages: [
      { role: 'system', text: 'System' },
      { role: 'user', text: 'USER REQUEST: Write Python code in the IDE and then compile it.' },
    ],
    stream: true,
    temperature: 0.2,
  });
  const complexCfg = complexHydrogenReq.body.generationConfig as {
    thinkingConfig?: { thinkingLevel?: string };
    maxOutputTokens?: number;
  };
  assert.equal(complexCfg.thinkingConfig?.thinkingLevel, 'medium');
  assert.ok((complexCfg.maxOutputTokens ?? 0) >= 4096);
});

test('SSE and full response extractors handle all three API styles', () => {
  assert.equal(
    extractTextFromSsePayload('openai', { choices: [{ delta: { content: 'hi' } }] }),
    'hi'
  );
  assert.equal(
    extractTextFromSsePayload('anthropic', {
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: 'yo' },
    }),
    'yo'
  );
  assert.equal(
    extractTextFromSsePayload('gemini', {
      candidates: [{ content: { parts: [{ text: 'hey' }] } }],
    }),
    'hey'
  );
  assert.equal(
    extractTextFromFullResponse('anthropic', { content: [{ type: 'text', text: 'OK' }] }),
    'OK'
  );
});
