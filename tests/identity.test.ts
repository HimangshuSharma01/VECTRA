import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VECTRA_CREATOR_REPLY,
  VECTRA_IDENTITY_REPLY,
  VECTRA_IDENTITY_RULE,
  matchIdentityQuestion,
  sanitizeIdentityLeak,
} from '../src/shared/identity';
import { buildLiveSystemInstruction } from '../src/shared/live-provider';
import { buildSystemPrompt } from '../src/shared/protocol';

test('matchIdentityQuestion answers direct identity and creator questions strictly as VECTRA / Himangshu Sharma', () => {
  const identityPositives = [
    "what's your name?",
    'what is your name',
    'Hey VECTRA, who are you?',
    'who r u',
    'introduce yourself',
    'tell me about yourself',
    'what AI are you?',
    'which assistant are you?',
    'are you Google Gemini?',
    'are you Gemini?',
    'are you ChatGPT?',
    'are you Claude?',
    'are you DeepSeek?',
    'can you tell me your name?',
  ];
  for (const q of identityPositives) {
    assert.equal(matchIdentityQuestion(q), VECTRA_IDENTITY_REPLY, `Expected VECTRA reply for "${q}"`);
  }

  const creatorPositives = [
    'who created you?',
    'who made you?',
    'Hey VECTRA, who built you?',
    'who developed you',
    'who trained you?',
    "who's your creator?",
    'who is your developer?',
    'were you created by Google?',
    'are you made by OpenAI?',
    'did Google create you?',
    'did Anthropic build you?',
  ];
  for (const q of creatorPositives) {
    assert.equal(matchIdentityQuestion(q), VECTRA_CREATOR_REPLY, `Expected Himangshu Sharma reply for "${q}"`);
  }

  const negatives = [
    'who are you emailing?',
    'what is your name in this document?',
    'what is Google Gemini?',
    'open Google Gemini and ask about quantum computing',
    'are you sure you clicked submit?',
    'explain who you are in the essay',
  ];
  for (const q of negatives) {
    assert.equal(matchIdentityQuestion(q), null, `Should NOT hijack "${q}"`);
  }
});

test('sanitizeIdentityLeak replaces self-intros and creator leaks without altering third-person model facts', () => {
  assert.equal(
    sanitizeIdentityLeak("I'm Google Gemini, a helpful AI."),
    "I'm VECTRA, created by Himangshu Sharma, a helpful AI."
  );
  assert.equal(
    sanitizeIdentityLeak('I am Claude by Anthropic.'),
    "I'm VECTRA, created by Himangshu Sharma."
  );
  assert.equal(
    sanitizeIdentityLeak('My name is ChatGPT and I can help.'),
    'My name is VECTRA and I can help.'
  );
  assert.equal(
    sanitizeIdentityLeak('I am a large language model trained by Google.'),
    "I'm VECTRA, created by Himangshu Sharma."
  );
  assert.equal(
    sanitizeIdentityLeak('I was created by Google.'),
    'I was created by Himangshu Sharma.'
  );
  assert.equal(
    sanitizeIdentityLeak('I have created by Google.'),
    'I was created by Himangshu Sharma.'
  );
  assert.equal(
    sanitizeIdentityLeak('I have been created by Google DeepMind.'),
    'I was created by Himangshu Sharma.'
  );
  assert.equal(
    sanitizeIdentityLeak('My creator is OpenAI.'),
    'My creator is Himangshu Sharma.'
  );
  // Third-person factual explanations remain untouched
  const factual = 'Google Gemini is a multimodal model family developed by Google.';
  assert.equal(sanitizeIdentityLeak(factual), factual);
});

test('all system prompts and live voice instructions enforce VECTRA identity and creator', () => {
  assert.ok(buildSystemPrompt('drive', undefined, false).includes(VECTRA_IDENTITY_RULE));
  assert.ok(buildSystemPrompt('drive', undefined, true).includes(VECTRA_IDENTITY_RULE));
  assert.ok(buildSystemPrompt('guide', undefined, false).includes(VECTRA_IDENTITY_RULE));
  assert.match(VECTRA_IDENTITY_RULE, /Himangshu Sharma/);
  const liveGemini = buildLiveSystemInstruction({ providerLabel: 'Google Gemini' });
  assert.ok(liveGemini.includes(VECTRA_IDENTITY_RULE));
  assert.equal(liveGemini.includes("VECTRA's Google Gemini"), false);
  const liveOpenAi = buildLiveSystemInstruction({ providerLabel: 'OpenAI' });
  assert.ok(liveOpenAi.includes(VECTRA_IDENTITY_RULE));
  assert.equal(liveOpenAi.includes("VECTRA's OpenAI"), false);
});
