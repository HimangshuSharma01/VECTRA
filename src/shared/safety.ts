import type {
  ActionRiskCategory,
  AgentAction,
  DomElementInfo,
  RiskAssessment,
  SafetySettings,
} from './types';

const SECRET_VALUE_PATTERNS: RegExp[] = [
  /\bsk-[a-zA-Z0-9_-]{16,}\b/g,
  /\bsk-ant-[a-zA-Z0-9_-]{16,}\b/g,
  /\bsk-or-v1-[a-zA-Z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g, // credit card-like 16 digits
  /\b\d{3}-\d{2}-\d{4}\b/g, // SSN
];

const SENSITIVE_FIELD_RE =
  /(password|passwd|passcode|pin|cvv|cvc|cc-|credit.?card|card.?number|expir|ssn|social.?security|iban|routing|secret|api.?key|access.?token|private.?key|otp|2fa|mfa|verification.?code)/i;

const PAYMENT_RE =
  /\b(buy now|pay now|pay \$|place order|complete order|complete purchase|checkout|proceed to pay|subscribe|confirm payment|purchase|make payment|donate|authorize payment|charge card|order now)\b/i;

const DELETE_RE =
  /\b(delete|remove permanently|permanently delete|erase|destroy|deactivate account|close account|cancel subscription|wipe|empty trash|drop table|revoke permanently|uninstall|purge)\b/i;

const SUBMIT_MSG_RE =
  /\b(send message|send email|send reply|send now|\bsend\b|post comment|post now|publish|submit application|submit form|tweet|repost|share publicly|broadcast|invite|type a message|write a message|reply to|message input)\b/i;

const MESSAGING_HOST_RE =
  /(^|\.)(web\.whatsapp\.com|web\.telegram\.org|discord\.com|app\.slack\.com|messenger\.com|messages\.google\.com|mail\.google\.com|outlook\.live\.com)$/i;

const AUTH_SENSITIVE_RE =
  /\b(change password|reset password|update password|sign out|log out|logout|revoke key|regenerate key|delete key|enable 2fa|disable 2fa|two-factor|grant access|authorize app)\b/i;

const FILE_TRANSFER_RE =
  /\b(upload|attach file|choose file|download invoice|export all|download backup)\b/i;

export function redactSecrets(text: string): string {
  if (!text) return '';
  let out = text;
  for (const re of SECRET_VALUE_PATTERNS) {
    out = out.replace(re, '[REDACTED]');
  }
  return out;
}

export function isSensitiveFieldHint(hints: {
  type?: string;
  name?: string;
  id?: string;
  autocomplete?: string;
  ariaLabel?: string;
  placeholder?: string;
}): boolean {
  const t = (hints.type ?? '').toLowerCase();
  if (t === 'password') return true;
  const ac = (hints.autocomplete ?? '').toLowerCase();
  if (ac.includes('password') || ac.startsWith('cc-') || ac.includes('one-time-code')) {
    return true;
  }
  const combined = `${hints.name ?? ''} ${hints.id ?? ''} ${hints.ariaLabel ?? ''} ${hints.placeholder ?? ''}`;
  return SENSITIVE_FIELD_RE.test(combined);
}

export function matchesDomainPattern(hostname: string, pattern: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  const pat = pattern.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0] ?? '';
  if (!host || !pat) return false;
  if (pat === host) return true;
  if (pat.startsWith('*.')) {
    const suffix = pat.slice(2);
    return host === suffix || host.endsWith(`.${suffix}`);
  }
  return false;
}

export function isUrlBlocked(urlStr: string, blocklist: string[]): string | null {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return `Unsupported browser page (${u.protocol})`;
    }
    const host = u.hostname;
    for (const pat of blocklist) {
      if (matchesDomainPattern(host, pat)) {
        return `Blocked by domain safety list (${pat})`;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function isBlankOrNewTabUrl(urlStr?: string): boolean {
  if (!urlStr) return true;
  const lower = urlStr.toLowerCase();
  return (
    lower === 'about:blank' ||
    lower.startsWith('chrome://newtab') ||
    lower.startsWith('chrome://new-tab-page') ||
    lower.startsWith('chrome-search://') ||
    lower.startsWith('edge://newtab') ||
    lower.startsWith('brave://newtab')
  );
}

const EMAIL_WEBMAIL_HOST_RE =
  /(?:^|\.)(mail\.google\.com|outlook\.live\.com|outlook\.office\.com|outlook\.office365\.com|mail\.yahoo\.com|mail\.proton\.me|mail\.zoho\.[a-z.]+)$/i;

/**
 * Identifies To/Cc/Bcc recipient inputs on webmail compose dialogs so VECTRA pauses
 * right after entering a recipient and asks "Did it go well?" before proceeding.
 */
export function isEmailRecipientField(urlStr?: string, target?: DomElementInfo): boolean {
  if (!urlStr || !target) return false;
  let host = '';
  try {
    host = new URL(urlStr).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!EMAIL_WEBMAIL_HOST_RE.test(host)) return false;
  const combined = `${target.ariaLabel || ''} ${target.placeholder || ''} ${target.name || ''} ${target.text || ''}`
    .trim()
    .toLowerCase();
  if (!combined) return false;
  if (/\b(subject|search mail|message body|compose body|filter)\b/.test(combined)) return false;
  return (
    /\b(to\s*recipients?|cc\s*recipients?|bcc\s*recipients?|recipients?|add\s*recipient|enter\s*email)\b/.test(
      combined
    ) || /^(to|cc|bcc)$/.test(combined)
  );
}

export function isRestrictedBrowserUrl(urlStr?: string): boolean {
  if (!urlStr) return true;
  const lower = urlStr.toLowerCase();
  return (
    lower.startsWith('chrome://') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('chrome-search://') ||
    lower.startsWith('edge://') ||
    lower.startsWith('brave://') ||
    lower.startsWith('about:') ||
    lower.startsWith('devtools://') ||
    lower.startsWith('https://chrome.google.com/webstore') ||
    lower.startsWith('https://chromewebstore.google.com')
  );
}

export function classifyActionRisk(
  action: AgentAction,
  safety: SafetySettings,
  context: {
    currentUrl: string;
    targetElement?: DomElementInfo;
  }
): RiskAssessment {
  // Guide / read-only / communication actions never mutate the page
  if (
    action.type === 'say' ||
    action.type === 'highlight' ||
    action.type === 'arrow' ||
    action.type === 'annotate' ||
    action.type === 'find_text' ||
    action.type === 'draw_path' ||
    action.type === 'solve_maze' ||
    action.type === 'clear_annotations' ||
    action.type === 'clear_canvas' ||
    action.type === 'scroll' ||
    action.type === 'zoom' ||
    action.type === 'hover' ||
    action.type === 'wait' ||
    action.type === 'save_notes' ||
    action.type === 'drag' ||
    action.type === 'draw_stroke' ||
    action.type === 'draw_shapes' ||
    action.type === 'generate_image' ||
    action.type === 'draw_diagram' ||
    action.type === 'copy_image' ||
    action.type === 'paste_image' ||
    action.type === 'resize_image' ||
    action.type === 'attach_file' ||
    action.type === 'plan' ||
    action.type === 'complete_step' ||
    action.type === 'ask_user' ||
    action.type === 'done'
  ) {
    return { requiresConfirm: false };
  }

  const checkCategory = (
    category: ActionRiskCategory,
    reason: string,
    targetSummary: string
  ): RiskAssessment => {
    if (!safety.confirmCategories[category]) return { requiresConfirm: false };
    return { requiresConfirm: true, category, reason, targetSummary };
  };

  if (action.type === 'navigate' || action.type === 'new_tab') {
    if (action.url) {
      const blocked = isUrlBlocked(action.url, safety.domainBlocklist);
      if (blocked) {
        return {
          requiresConfirm: true,
          category: 'external_nav',
          reason: blocked,
          targetSummary: action.url,
        };
      }
      try {
        const curOrigin = new URL(context.currentUrl).origin;
        const targetOrigin = new URL(action.url, context.currentUrl).origin;
        if (curOrigin !== targetOrigin) {
          return checkCategory(
            'external_nav',
            `Navigate to external site (${targetOrigin})`,
            action.url
          );
        }
      } catch {
        // ignore invalid relative urls
      }
    }
    return { requiresConfirm: false };
  }

  const el = context.targetElement;
  const actionLabel = 'label' in action && typeof action.label === 'string' ? action.label : undefined;
  const label = [el?.text, el?.ariaLabel, el?.placeholder, el?.name, actionLabel, action.reason]
    .filter(Boolean)
    .join(' ')
    .trim();
  const shortTarget = (
    el?.ariaLabel ||
    el?.placeholder ||
    el?.text ||
    actionLabel ||
    (action.type === 'type' ? `${action.reason || 'input'} ("${action.text.slice(0, 32)}")` : '') ||
    action.reason ||
    action.type
  ).slice(0, 100);

  // Check typing into password / sensitive inputs
  if (action.type === 'type') {
    if (el?.sensitive) {
      return checkCategory(
        'auth_sensitive',
        'Typing into a password or sensitive credential field',
        shortTarget
      );
    }
    if (action.pressEnter) {
      let onMessagingHost = false;
      try {
        onMessagingHost = MESSAGING_HOST_RE.test(new URL(context.currentUrl).hostname);
      } catch {
        // ignore invalid url
      }
      const isSearchBox = /\b(search|query|filter|find)\b/i.test(label);
      if (SUBMIT_MSG_RE.test(label) || (onMessagingHost && !isSearchBox)) {
        return checkCategory(
          'submit_message',
          'Pressing Enter will send a message or submit a form',
          shortTarget
        );
      }
    }
    return { requiresConfirm: false };
  }

  if (action.type === 'press') {
    if (action.key.toLowerCase() === 'enter' && action.modifiers?.some((m) => m === 'ctrl' || m === 'meta')) {
      return checkCategory(
        'submit_message',
        'Shortcut Ctrl/Cmd+Enter often sends messages or submits forms',
        `${action.modifiers.join('+')}+${action.key}`
      );
    }
    return { requiresConfirm: false };
  }

  if (action.type === 'click' || action.type === 'double_click') {
    if (el?.type === 'file') {
      return checkCategory('file_transfer', 'Opening a file upload picker', shortTarget);
    }
    if (PAYMENT_RE.test(label)) {
      return checkCategory('payment', 'This action looks like a payment, purchase, or checkout step', shortTarget);
    }
    if (DELETE_RE.test(label)) {
      return checkCategory('delete', 'This action may permanently delete or remove data', shortTarget);
    }
    if (AUTH_SENSITIVE_RE.test(label)) {
      return checkCategory(
        'auth_sensitive',
        'This action affects account security, login, or API access',
        shortTarget
      );
    }
    if (FILE_TRANSFER_RE.test(label)) {
      return checkCategory('file_transfer', 'This action uploads, downloads, or exports a file', shortTarget);
    }
    if (SUBMIT_MSG_RE.test(label)) {
      return checkCategory(
        'submit_message',
        'This action sends, posts, publishes, or submits external content',
        shortTarget
      );
    }
  }

  return { requiresConfirm: false };
}

const VOICE_STOP_CORE_RE =
  /^(?:(?:hey|hi|ok|okay|yo|yeah|yes|alright|vectra|please)\s+)*(?:stop|stop\s+it|stop\s+now|stop\s+right\s+there|stop\s+dragging|stop\s+scrolling|stop\s+moving|stop\s+here|wait\s+stop|cancel|halt|abort|pause|hold\s+on|hold\s+it|freeze|enough|thats\s+enough|that's\s+enough|done|done\s+now|all\s+done|all\s+set|its\s+done|it's\s+done|thats\s+done|that's\s+done|were\s+done|we're\s+done|im\s+done|i'm\s+done|its\s+fine|it's\s+fine|its\s+fine\s+there|it's\s+fine\s+there|fine\s+there|fine\s+here|fine\s+right\s+there|thats\s+fine|that's\s+fine|thats\s+fine\s+there|that's\s+fine\s+there|its\s+good|it's\s+good|its\s+good\s+there|it's\s+good\s+there|good\s+there|good\s+enough|thats\s+good|that's\s+good|thats\s+good\s+(?:right\s+)?there|that's\s+good\s+(?:right\s+)?there|all\s+good|looks\s+good|looks\s+good\s+there|right\s+there|stay\s+there|leave\s+it|leave\s+it\s+there|leave\s+it\s+here|keep\s+it\s+there|keep\s+it\s+right\s+there|perfect|perfect\s+there|that\s+works|thatll\s+do|that'll\s+do|no\s+more|nothing\s+else)(?:\s+(?:please|now|right\s+there|here|thanks|thank\s+you|vectra))*$/i;

export function isVoiceStopCommand(text: string): boolean {
  const clean = text
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[.!?,;:"()]/g, '')
    .replace(/\s+/g, ' ');
  if (!clean) return false;
  return VOICE_STOP_CORE_RE.test(clean);
}

/**
 * Recognizes spoken responses while a VECTRA confirmation gate (Allow once / Deny & skip / Stop task)
 * is open so hands-free users can confirm or decline by voice.
 */
export function matchVoiceConfirmDecision(text: string): 'allow' | 'deny' | 'stop' | null {
  const clean = text
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[.!?,;:'"]/g, '')
    .replace(/\s+/g, ' ');
  if (!clean) return null;

  // Check STOP / "don't allow" FIRST so "don't allow" / "don't hello" never matches "allow".
  if (
    /\b(stop task|stop it|stop now|cancel task|cancel|abort|halt|dont allow|do not allow|dont alow|do not alow|dont a low|dont hello|do not hello|dont halo|dont aloe|not allow|not allowed|no allow|dont approve|do not approve|dont confirm|do not confirm|dont proceed|do not proceed)\b/.test(
      clean
    ) ||
    clean === 'stop'
  ) {
    return 'stop';
  }
  if (
    /\b(deny|deny this|deny it|skip|skip it|do not send|dont send|reject|no skip|no deny|never mind|nevermind)\b/.test(
      clean
    ) ||
    clean === 'no' ||
    clean === 'nope'
  ) {
    return 'deny';
  }
  if (
    /\b(allow this|allow once|allow it|yes allow|allow|alow|a low|allowed|alaw|alau|elau|elao|approve|confirm|go ahead|proceed|send it|yes send|yes please|yes go ahead|okay allow|ok allow|do it|looks good|all good|it went well|went well|thats right|that's right|correct|yes continue|continue)\b/.test(
      clean
    ) ||
    clean === 'yes' ||
    clean === 'yeah' ||
    clean === 'yep' ||
    clean === 'ok' ||
    clean === 'okay' ||
    clean === 'sure' ||
    clean === 'good' ||
    clean === 'fine' ||
    clean === 'send'
  ) {
    return 'allow';
  }
  // Common STT phonetic mishearings of "allow" (e.g. "hello", "allo", "aloe", "a loud", "all out")
  // — matched when spoken briefly as a confirmation reply so casual sentences never false-trigger.
  const wordCount = clean.split(' ').length;
  if (
    wordCount <= 4 &&
    /\b(hello|helo|hallo|hullo|halo|allo|alloo|aloe|hollow|jello|yellow|a loud|all out|a lot|low)\b/.test(
      clean
    )
  ) {
    return 'allow';
  }
  if (
    /\b(hello|helo|hallo|allo|aloe|halo)\s+(this|once|it|please|now)\b/.test(clean)
  ) {
    return 'allow';
  }
  return null;
}
