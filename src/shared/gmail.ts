export interface GmailComposeIntent {
  to: string;
  subject?: string;
  body?: string;
  shouldSend: boolean;
}

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;

export function isGmailUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    return new URL(url).hostname.toLowerCase() === 'mail.google.com';
  } catch {
    return false;
  }
}

export function isGmailSendIntent(prompt: string): boolean {
  const clean = prompt.trim();
  return /^(?:(?:please|can\s+you|could\s+you|just|now|ok|okay|vectra)\s+)*(?:(?:click|hit|press|tap)\s+)?send(?:\s+(?:(?:it|this|the|that)(?:\s+(?:e?mail|message|mail|draft))?|(?:e?mail|message|mail|draft)))?[.!?]*$/i.test(
    clean
  );
}

/**
 * Parses explicit email compose/send prompts containing an email address so VECTRA can fill
 * To / Subject / Body deterministically in ~1s with 0 LLM round-trips on ANY fresh computer.
 * Returns null if the recipient is only a contact name (e.g. "my manager") so the smart LLM/workflow path runs.
 */
export function parseGmailComposeIntent(prompt: string): GmailComposeIntent | null {
  const text = prompt.trim();
  if (!text) return null;
  if (!/\b(compose|draft|write|send|e-?mail|mail|gmail)\b/i.test(text)) return null;
  const emailMatch = EMAIL_RE.exec(text);
  if (!emailMatch) return null;
  const to = emailMatch[0]!;

  // Avoid stealing unrelated prompts like "search emails from bob@x.com" or "open bob@x.com"
  if (/\b(search|find|filter|read|open|reply\s+to\s+thread|delete|archive|block)\b/i.test(text) && !/\b(compose|draft|write|send)\b/i.test(text)) {
    return null;
  }

  const shouldSend =
    /\b(send|shoot|fire)\b/i.test(text) &&
    !/\b(don'?t\s+send|do\s+not\s+send|draft\s+only|just\s+draft|only\s+compose|without\s+sending)\b/i.test(
      text
    );

  // Extract explicit Subject: ... and Body: ... clauses when present
  let subject: string | undefined;
  let body: string | undefined;

  const subjMatch =
    /\b(?:with\s+)?subject(?:\s+line)?\s*(?:is|as|:|=)?\s*["']?([^"'\n]+?)["']?(?=\s+(?:and\s+)?(?:body|message|content|text|saying|with\s+body)\b|\s*$|[.;]\s+body)/i.exec(
      text
    );
  if (subjMatch?.[1]) {
    subject = subjMatch[1].replace(/[.,;:\s]+$/, '').trim();
  }

  const bodyMatch =
    /\b(?:body|message|content|text)\s*(?:is|as|:|=)?\s*["']?([\s\S]+?)["']?(?:\s+and\s+(?:click\s+)?send(?:\s+it)?[.!]*)?$/i.exec(
      text
    );
  if (bodyMatch?.[1]) {
    body = bodyMatch[1].trim().replace(/^["']|["']$/g, '').trim();
  }

  // Fallback: "email bob@x.com saying <message>" / "send mail to bob@x.com: <message>"
  if (!body) {
    const sayMatch =
      /\b(?:saying|telling\s+(?:him|her|them)|that\s+says?)\s*[:,-]?\s*["']?([\s\S]+?)["']?(?:\s+and\s+(?:click\s+)?send(?:\s+it)?[.!]*)?$/i.exec(
        text
      );
    if (sayMatch?.[1]) {
      body = sayMatch[1].trim().replace(/^["']|["']$/g, '').trim();
    }
  }
  if (!body) {
    const afterEmailColon = new RegExp(
      `${to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:\\-]\\s*([\\s\\S]+)$`,
      'i'
    ).exec(text);
    if (afterEmailColon?.[1]) {
      body = afterEmailColon[1].trim().replace(/^["']|["']$/g, '').trim();
    }
  }
  if (!subject) {
    const aboutMatch = /\babout\s+["']?([^"':,\n]{2,80})["']?(?:\s*[:,-]\s*([\s\S]+)|\s+saying\b|\s+body\b|\s*$)/i.exec(
      text
    );
    if (aboutMatch?.[1]) {
      subject = aboutMatch[1].trim();
      if (!body && aboutMatch[2]) {
        body = aboutMatch[2].trim().replace(/^["']|["']$/g, '').trim();
      }
    }
  }

  // Require at least subject or body (or explicit compose/draft intent) so we fill cleanly
  if (!subject && !body && !/\b(compose|draft)\b/i.test(text)) {
    return null;
  }

  // Strip trailing "and send it" / "then send" artifacts from body
  if (body) {
    body = body.replace(/\s*(?:,|and|then)\s+(?:please\s+)?(?:click\s+)?send(?:\s+(?:it|the\s+email|this))?[.!]*$/i, '').trim();
  }

  return {
    to,
    ...(subject ? { subject } : {}),
    ...(body ? { body } : {}),
    shouldSend,
  };
}

export function buildGmailComposeUrl(intent: {
  to?: string;
  subject?: string;
  body?: string;
}): string {
  const params = new URLSearchParams({ view: 'cm', fs: '1' });
  if (intent.to) params.set('to', intent.to);
  if (intent.subject) params.set('su', intent.subject);
  if (intent.body) params.set('body', intent.body);
  return `https://mail.google.com/mail/?${params.toString()}`;
}
