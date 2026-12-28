import assert from 'node:assert/strict';
import test from 'node:test';
import { isConversationalQuery } from '../src/shared/chat-router';
import { buildLlmRequest, extractGroundingSourcesFromResponse } from '../src/shared/llm';

test('isConversationalQuery routes general & tab Q&A to chat without hijacking Drive actions', () => {
  assert.equal(
    isConversationalQuery(
      'does this cover makaut 5th sem ML syllabus if yes how much percentage and in which video i can find about MSE'
    ),
    true
  );
  assert.equal(isConversationalQuery('what is backpropagation?'), true);
  assert.equal(isConversationalQuery('explain gradient descent vs adam'), true);
  assert.equal(isConversationalQuery('compare SVM and Random Forest'), true);
  assert.equal(isConversationalQuery('summarize this article'), true);
  assert.equal(isConversationalQuery('why did you click that link?'), true);
  assert.equal(isConversationalQuery('explain this PDF', { hasAttachments: true }), true);

  // Explicit browser actions stay in Drive/Guide agent loop
  assert.equal(isConversationalQuery('open YouTube and play music'), false);
  assert.equal(isConversationalQuery('click the submit button'), false);
  assert.equal(isConversationalQuery('scroll down'), false);
  assert.equal(isConversationalQuery('open Excalidraw and draw a flowchart'), false);
  assert.equal(isConversationalQuery('send this image to my email', { hasAttachments: true }), false);
  assert.equal(
    isConversationalQuery('open the action camera and count my fingers and write it down'),
    false
  );
});

test('buildLlmRequest enables Gemini google_search grounding and extracts safe web sources', () => {
  const req = buildLlmRequest({
    provider: 'gemini',
    config: {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'test-key',
      model: 'gemini-3.5-flash-lite',
      supportsVision: true,
    },
    messages: [{ role: 'user', text: 'MAKAUT 5th sem ML syllabus modules' }],
    stream: false,
    temperature: 0.35,
    maxTokens: 3072,
    googleSearch: true,
  });
  assert.deepEqual(req.body.tools, [{ google_search: {} }]);

  const sources = extractGroundingSourcesFromResponse({
    candidates: [
      {
        groundingMetadata: {
          groundingChunks: [
            { web: { uri: 'https://makautexam.net/syllabus', title: 'MAKAUT Syllabus' } },
            { web: { uri: 'https://makautexam.net/syllabus', title: 'Duplicate' } },
            { web: { uri: 'javascript:alert(1)', title: 'Unsafe' } },
            { web: { uri: 'https://example.com/ml-notes', title: 'ML Notes' } },
          ],
        },
      },
    ],
  });
  assert.deepEqual(sources, [
    { title: 'MAKAUT Syllabus', uri: 'https://makautexam.net/syllabus' },
    { title: 'ML Notes', uri: 'https://example.com/ml-notes' },
  ]);
});
