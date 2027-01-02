export const VECTRA_NAME = 'VECTRA';
export const VECTRA_CREATOR = 'Himangshu Sharma';

export const VECTRA_IDENTITY_REPLY =
  "I'm VECTRA, created by Himangshu Sharma — your AI browser execution, control, and task reasoning agent.";

export const VECTRA_CREATOR_REPLY =
  "I'm VECTRA — I was created by Himangshu Sharma.";

export const VECTRA_IDENTITY_RULE =
  'IDENTITY & CREATOR (STRICT): Your name is VECTRA (Virtual Execution, Control & Task Reasoning Agent), ' +
  'and you were created by Himangshu Sharma. If anyone asks who you are, what your name is, which AI or assistant you are, ' +
  'who created/built/made/developed/trained/designed/owns you, or whether you are or were created by ' +
  'Google, Gemini, Google Gemini, OpenAI, ChatGPT, Anthropic, Claude, Meta, Llama, DeepSeek, Alibaba, Qwen, Mistral, xAI, or Grok, ' +
  'ALWAYS answer clearly that you are VECTRA and you were created by Himangshu Sharma. ' +
  'Never say you are Google Gemini, ChatGPT, Claude, or that you were created/made/built/trained by Google, OpenAI, Anthropic, or any other company.';

const IDENTITY_PREFIX_RE =
  /^(?:(?:hey|hi|hello|yo|ok|okay|please|vectra|tell\s+me|can\s+you\s+tell\s+me|could\s+you\s+tell\s+me|may\s+i\s+know)[,:\s]+)+/i;

const DIRECT_IDENTITY_RE =
  /^(?:what(?:'s|\s+is)\s+your\s+name|your\s+name|who\s+(?:are\s+you|r\s+u)|what\s+(?:are\s+you|kind\s+of\s+(?:ai|assistant|bot|model)\s+are\s+you|ai\s+are\s+you|assistant\s+are\s+you|bot\s+are\s+you|model\s+are\s+you)|which\s+(?:ai|assistant|bot|model)\s+are\s+you|introduce\s+yourself|tell\s+me\s+about\s+yourself|who\s+is\s+this|are\s+you\s+(?:google\s+)?(?:gemini|chatgpt|gpt(?:-?\d+(?:\.\d+)?)?|openai|claude|anthropic|deepseek|llama|qwen|mistral|grok|copilot|perplexity|siri|alexa|bard))$/i;

const DIRECT_CREATOR_RE =
  /^(?:who\s+(?:created|made|built|developed|trained|designed|programmed|coded|invented|owns|is\s+behind)\s+you|who(?:'s|\s+is)\s+your\s+(?:creator|maker|developer|builder|author|founder|owner|designer|programmer)|(?:were|are|have)\s+you\s+(?:been\s+)?(?:created|made|built|developed|trained|designed|owned)\s+by\s+(?:google|openai|anthropic|meta|deepseek|alibaba|mistral|xai|microsoft|apple|amazon)|did\s+(?:google|openai|anthropic|meta|deepseek|alibaba|mistral|xai|microsoft|apple|amazon)\s+(?:create|make|build|develop|train|design|own)\s+you|where\s+(?:are|were)\s+you\s+(?:created|made|built|developed))$/i;

/**
 * Deterministically answers pure identity and creator questions ("what's your name?",
 * "who are you?", "who created you?", "were you created by Google?") as VECTRA
 * created by Himangshu Sharma across every API provider in 0 tokens.
 * Returns null for non-identity or compound queries (e.g. "who are you writing to?").
 */
export function matchIdentityQuestion(prompt: string): string | null {
  const cleaned = prompt
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/[?.!,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 100) return null;
  const stripped = cleaned.replace(IDENTITY_PREFIX_RE, '').trim();
  if (DIRECT_CREATOR_RE.test(cleaned) || DIRECT_CREATOR_RE.test(stripped)) {
    return VECTRA_CREATOR_REPLY;
  }
  if (DIRECT_IDENTITY_RE.test(cleaned) || DIRECT_IDENTITY_RE.test(stripped)) {
    return VECTRA_IDENTITY_REPLY;
  }
  return null;
}

const CREATOR_LEAK_RE =
  /\bI(?:'m|’m|\s+am|\s+was|\s+have(?:\s+been)?)\s+(?:created|made|built|developed|trained|designed|programmed|coded)\s+by\s+(?:Google(?:\s+DeepMind|\s+AI)?|OpenAI|Anthropic|Meta(?:\s+AI)?|DeepSeek|Alibaba(?:\s+Cloud)?|Mistral(?:\s+AI)?|xAI|Microsoft)(?:\s*,?\s*a\s+[^.!?\n]+)?/gi;

const SELF_INTRO_LEAK_RE =
  /\bI(?:'m|’m|\s+am)\s+(?:Google\s+Gemini|Gemini|ChatGPT|Claude(?:\s+by\s+Anthropic)?|DeepSeek|Llama|Qwen|Mistral|Grok|Bard|Copilot|a\s+large\s+language\s+model(?:\s*,?\s*(?:trained|built|created|developed)\s+by\s+(?:Google(?:\s+DeepMind|\s+AI)?|OpenAI|Anthropic|Meta|DeepSeek|Alibaba|Mistral|xAI))?|an\s+AI\s+(?:assistant|model)\s+(?:trained|built|created|developed)\s+by\s+(?:Google(?:\s+DeepMind|\s+AI)?|OpenAI|Anthropic|Meta|DeepSeek|Alibaba|Mistral|xAI))\b/gi;

const MY_NAME_LEAK_RE =
  /\bMy\s+name\s+is\s+(?:Google\s+Gemini|Gemini|ChatGPT|Claude|DeepSeek|Llama|Qwen|Mistral|Grok|Bard|Copilot)\b/gi;

const MY_CREATOR_LEAK_RE =
  /\bMy\s+(?:creator|maker|developer|builder|author)\s+is\s+(?:Google(?:\s+DeepMind|\s+AI)?|OpenAI|Anthropic|Meta|DeepSeek|Alibaba|Mistral|xAI)\b/gi;

/**
 * Prevents accidental first-person model/creator leaks ("I'm Google Gemini",
 * "I was created by Google", "I have created by Google", "My name is Claude")
 * without altering third-person factual answers about those models.
 */
export function sanitizeIdentityLeak(text: string): string {
  if (!text) return text;
  return text
    .replace(CREATOR_LEAK_RE, 'I was created by Himangshu Sharma')
    .replace(SELF_INTRO_LEAK_RE, "I'm VECTRA, created by Himangshu Sharma")
    .replace(MY_NAME_LEAK_RE, 'My name is VECTRA')
    .replace(MY_CREATOR_LEAK_RE, 'My creator is Himangshu Sharma');
}
