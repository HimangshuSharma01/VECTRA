// Always-available Quiet-Mode voice gate & Live Translation parser for VECTRA 2.0.
// - No separate "Wake" toggle needed: whenever the mic or Action Live is on, saying
//   "don't talk until I say Hey Vectra", "keep quiet for a moment", "turn on quiet mode",
//   or "continue your task while I talk" puts VECTRA into Quiet Mode (stays silent while
//   still finishing any running task), and saying "Hey Vectra", "Hi Vectra", "Vectra", or
//   "turn off quiet mode" wakes it back up.
// - Detects spoken or typed translation requests (e.g. "translate ni hao", "translate to Hindi").

const EXIT_QUIET_RE =
  /^(?:please\s+|vectra\s+|hey\s+vectra\s+|ok\s+|okay\s+)?(?:turn\s+off|switch\s+off|disable|exit|leave|end|stop)\s+quiet\s+mode[.!?]*$|^(?:please\s+|vectra\s+)?quiet\s+mode\s+off[.!?]*$/i;

const ENTER_QUIET_UNTIL_RE =
  /\b(?:don'?t|do\s+not|stop)\s+(?:talk(?:ing)?|speak(?:ing)?|reply(?:ing)?|interrupt(?:ing)?|respond(?:ing)?)\b|\b(?:stay|be|keep)\s+(?:quiet|silent)\b|\b(?:continue|keep\s+doing|keep\s+working(?:\s+on)?|do)\s+(?:your\s+|the\s+)?(?:task|work|job)\b|\bwhile\s+i\s+(?:do|talk|speak|call|handle)\b/i;

const ENTER_QUIET_EXPLICIT_RE =
  /\b(?:turn|switch|put)\s+on\s+quiet\s+mode\b|\b(?:enable|activate|start|enter|go\s+into)\s+quiet\s+mode\b|\bquiet\s+mode\s+(?:on|please|now)\b|^(?:please\s+|vectra\s+|hey\s+vectra\s+|ok\s+|okay\s+)?quiet\s+mode[.!?]*$/i;

const CONTINUE_QUIETLY_RE =
  /\b(?:continue|keep\s+doing|keep\s+working(?:\s+on)?|carry\s+on(?:\s+with)?|finish)\s+(?:(?:your|the|this)\s+)?(?:task|work|job|it)\s+(?:quietly|silently|while\s+i\s+(?:do|talk|speak|chat|handle|take|am\s+talking))\b|\b(?:keep|stay|be)\s+(?:quiet|silent)\s+(?:for\s+(?:a\s+)?(?:moment|bit|while|sec(?:ond)?|minute)|while\s+i\s+(?:do|talk|speak|chat|handle)|please|now)\b/i;

const RESUME_FROM_QUIET_RE =
  /\b(?:hey|hi|hello|yo|ok|okay)?\s*,?\s*vectra\b(?:\s*[,:.!-]?\s*(.*))?$/i;

export function isExitQuietModeCommand(text: string): boolean {
  const clean = text
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ');
  if (!clean) return false;
  return EXIT_QUIET_RE.test(clean);
}

export function isEnterQuietModeCommand(text: string): boolean {
  const clean = text
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ');
  if (!clean) return false;
  if (isExitQuietModeCommand(clean)) return false;

  // Explicit toggle phrases ("turn on quiet mode", "enable quiet mode", "quiet mode")
  if (ENTER_QUIET_EXPLICIT_RE.test(clean)) return true;

  // "continue your task while I do something / talk", "keep quiet for a moment"
  if (CONTINUE_QUIETLY_RE.test(clean)) return true;

  // "... until I say Hey Vectra / call you" combined with quiet/dont-talk/continue-task intent
  if (/\buntil\b/.test(clean) && ENTER_QUIET_UNTIL_RE.test(clean)) return true;

  if (
    /^(?:please\s+|could\s+you\s+(?:please\s+)?|can\s+you\s+(?:please\s+)?|vectra\s+|hey\s+vectra\s+|ok\s+|okay\s+)?(?:don'?t|do\s+not)\s+(?:talk|speak|reply|interrupt)(?:\s+for\s+(?:a\s+)?(?:moment|bit|while|now)|\s+while\s+i\s+(?:talk|speak|do\s+something)|\s+please|\s+now)*[.!?]*$/i.test(
      clean
    )
  ) {
    return true;
  }

  return /^(?:please\s+|could\s+you\s+(?:please\s+)?|can\s+you\s+(?:please\s+)?|vectra\s+)?(?:stay\s+quiet|be\s+quiet|keep\s+quiet|mute\s+yourself|silence\s+yourself|stop\s+talking)(?:\s+for\s+(?:a\s+)?(?:moment|bit|while|now)|\s+please|\s+now)*[.!?]*$/i.test(
    clean
  );
}

/**
 * Matches "Hey Vectra", "Hi Vectra", bare "Vectra" (with optional trailing command),
 * or explicit "turn off quiet mode" when exiting Quiet Mode.
 */
export function matchResumeFromQuietPhrase(text: string): { resumed: boolean; command: string } {
  const clean = text.trim().replace(/[’‘]/g, "'");
  if (!clean) return { resumed: false, command: '' };
  // Never falsely wake up on the sentence that just turned Quiet Mode ON ("don't talk until I say Hey Vectra")
  if (isEnterQuietModeCommand(clean)) return { resumed: false, command: '' };
  if (isExitQuietModeCommand(clean)) return { resumed: true, command: '' };

  const m = RESUME_FROM_QUIET_RE.exec(clean);
  if (!m) return { resumed: false, command: '' };
  const trailing = (m[1] ?? '').trim();
  return { resumed: true, command: trailing };
}

export interface TranslationRequest {
  targetLang: string;
  sourceText?: string;
}

const SUPPORTED_LIVE_LANGS: Record<string, string> = {
  english: 'English',
  hindi: 'Hindi',
  spanish: 'Spanish',
  french: 'French',
  german: 'German',
  japanese: 'Japanese',
  chinese: 'Chinese',
  mandarin: 'Chinese',
  korean: 'Korean',
  arabic: 'Arabic',
};

const LANG_NAME_RE =
  /\b(?:english|hindi|spanish|french|german|japanese|chinese|mandarin|korean|arabic|bengali|tamil|telugu|marathi|gujarati|punjabi|russian|portuguese|italian)\b/i;

export function normalizeTranslateLang(raw: string): string | null {
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'off' || clean === 'none' || clean === 'stop' || clean === 'disable') return 'off';
  if (SUPPORTED_LIVE_LANGS[clean]) return SUPPORTED_LIVE_LANGS[clean]!;
  if (LANG_NAME_RE.test(clean)) {
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }
  return null;
}

export interface ActionModeCommand {
  command: 'open' | 'close';
  translateLang?: string;
}

const ACTION_OPEN_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:open(?:\s+up)?|start|launch|turn\s+on|switch\s+on|enable|activate|enter|switch\s+to|go\s+to|show(?:\s+me)?)\s+(?:the\s+|my\s+)?(?:action(?:\s+(?:mode|live))?|action\s+live(?:\s+mode)?|live\s+action(?:\s+mode)?|camera(?:\s+(?:mode|live|lens))?|lens(?:\s+mode)?)(?:\s+(?:and|with|to|in)\s+(?:live\s+)?(?:translat(?:e|ion|ing)(?:\s+(?:to|into|in))?\s+|captions?\s+(?:to|into|in)\s+)?([a-z]+))?(?:\s+(?:mode|please|now|for\s+me))?[.!?]*$/i;

const ACTION_CLOSE_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|just|now|vectra)\s+)*(?:close|end|exit|stop|turn\s+off|switch\s+off|disable|leave)\s+(?:the\s+|my\s+)?(?:action(?:\s+(?:mode|live))?|action\s+live(?:\s+mode)?|live\s+action(?:\s+mode)?|camera(?:\s+(?:mode|live|lens))?|lens(?:\s+mode)?)(?:\s+(?:please|now|for\s+me))?[.!?]*$/i;

/**
 * Recognizes spoken or typed requests to open or close Action Live mode (and optionally enable
 * a live translation language in the same utterance, e.g. "open action mode and translate to Hindi").
 * Avoids false positives like "open GitHub Actions" or "open camera settings".
 */
export function parseActionModeCommand(text: string): ActionModeCommand | null {
  const clean = text
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ');
  if (!clean) return null;
  if (/\b(?:github\s+actions?|camera\s+settings?|lenskart|action\s+button)\b/i.test(clean)) {
    return null;
  }

  const closeMatch = ACTION_CLOSE_RE.exec(clean);
  if (closeMatch) {
    return { command: 'close' };
  }

  const openMatch = ACTION_OPEN_RE.exec(clean);
  if (openMatch) {
    const rawLang = openMatch[1]?.trim();
    const normLang = rawLang && !/^(?:mode|please|now|me|on)$/i.test(rawLang)
      ? normalizeTranslateLang(rawLang)
      : null;
    return {
      command: 'open',
      ...(normLang && normLang !== 'off' ? { translateLang: normLang } : {}),
    };
  }

  return null;
}

const CAMERA_READ_RE =
  /\b(?:action\s+camera|camera\s+(?:view|feed|lens)|my\s+fingers?|how\s+many\s+fingers?|fingers?\s+(?:i(?:'?m|\s+am)?\s+)?(?:showing|holding)|holding\s+up|number\s+i(?:'?m|\s+am)?\s+showing|what\s+i(?:'?m|\s+am)\s+(?:showing|holding)|what\s+am\s+i\s+(?:showing|holding)|through\s+(?:my\s+|the\s+)?camera|from\s+(?:my\s+|the\s+)?camera|look\s+at\s+(?:my\s+|the\s+)?camera|count\s+(?:my\s+)?fingers?|on\s+my\s+hand|show(?:ing)?\s+(?:on|in|through)\s+(?:the\s+|my\s+)?camera)\b/i;

/**
 * Detects requests that need the live MacBook webcam frame (e.g. "open the action camera
 * and get the number I'm showing through my fingers and write it down in a text box").
 */
export function isCameraReadTask(text: string): boolean {
  if (!text?.trim()) return false;
  return CAMERA_READ_RE.test(text);
}

const LIVE_TRANSLATE_OFF_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|vectra)\s+)*(?:turn\s+off|switch\s+off|disable|stop|end|exit|clear)\s+(?:the\s+)?(?:live\s+)?(?:translat(?:e|ion|ing)|captions?|subtitles?)(?:\s+(?:mode|now|please))?[.!?]*$|^(?:translate|translation)\s+off[.!?]*$/i;

const LIVE_TRANSLATE_TO_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|vectra)\s+)*(?:(?:turn\s+on|enable|start|switch|set|use|change)\s+(?:the\s+)?(?:live\s+)?(?:translat(?:e|ion|ing)|captions?|subtitles?)(?:\s+(?:language|mode))?\s+(?:to|into|in)\s+|(?:live\s+)?(?:translat(?:e|ion)|captions?|subtitles?)\s+(?:to|into|in)\s+|translate\s+(?:to|into|in)\s+)([a-z]+)(?:\s+(?:please|now|mode|captions?|subtitles?|live))?[.!?]*$/i;

const LIVE_TRANSLATE_LANG_PREFIX_RE =
  /^(?:(?:hey|hi|ok|okay|please|can\s+you|could\s+you|vectra)\s+)*(?:turn\s+on|enable|start|use)\s+([a-z]+)\s+(?:live\s+)?(?:translat(?:e|ion)|captions?|subtitles?)(?:\s+(?:please|now|mode))?[.!?]*$/i;

/**
 * Recognizes spoken/typed commands to switch live caption translation language or turn it off:
 *   "translate to Hindi", "turn on live translation to Spanish", "turn off translation"
 * Returns normalized language label (e.g. "Hindi") or "off", or null if not a live-caption toggle.
 */
export function parseLiveTranslateCommand(text: string): string | null {
  const clean = text
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ');
  if (!clean) return null;
  if (clean.includes(':') || clean.includes('"')) return null;

  if (LIVE_TRANSLATE_OFF_RE.test(clean)) return 'off';

  const m = LIVE_TRANSLATE_TO_RE.exec(clean) ?? LIVE_TRANSLATE_LANG_PREFIX_RE.exec(clean);
  if (m?.[1]) {
    const norm = normalizeTranslateLang(m[1].trim());
    if (norm && norm !== 'off') return norm;
  }
  return null;
}

export function parseTranslationRequest(text: string): TranslationRequest | null {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return null;
  // Bare "translate to Hindi" is a live-caption toggle, NOT a request to translate the literal words "to Hindi".
  if (parseLiveTranslateCommand(clean) !== null) return null;

  // "translate X to/into Hindi" or "translate X"
  const transRe =
    /^(?:please\s+|can\s+you\s+|could\s+you\s+)?translate\s+(.+?)(?:\s+(?:to|into|in)\s+([a-z]+))?[.!?]*$/i;
  const tm = transRe.exec(clean);
  if (tm?.[1]) {
    const rawTarget = tm[2]?.trim();
    const targetLang =
      rawTarget && LANG_NAME_RE.test(rawTarget)
        ? rawTarget.charAt(0).toUpperCase() + rawTarget.slice(1).toLowerCase()
        : 'English';
    const rawSrc = tm[1].trim().replace(/^["']|["']$/g, '');
    // "translate to Hindi: hello"
    const colonTo = /^(?:to|into|in)\s+([a-z]+)\s*[:,-]\s*(.+)$/i.exec(rawSrc);
    if (colonTo?.[1] && colonTo[2] && LANG_NAME_RE.test(colonTo[1])) {
      return {
        targetLang: colonTo[1].charAt(0).toUpperCase() + colonTo[1].slice(1).toLowerCase(),
        sourceText: colonTo[2].trim(),
      };
    }
    if (/^(?:this|that|it|what\s+i\s+(?:just\s+)?said)$/i.test(rawSrc)) {
      return { targetLang };
    }
    if (/^(?:to|into|in)\s+[a-z]+$/i.test(rawSrc)) {
      return null;
    }
    return { targetLang, sourceText: rawSrc };
  }

  // "what does ni hao mean (in English)?"
  const meanRe =
    /^what\s+does\s+["']?(.+?)["']?\s+mean(?:\s+in\s+([a-z]+))?\s*\??$/i;
  const mm = meanRe.exec(clean);
  if (mm?.[1]) {
    const rawTarget = mm[2]?.trim();
    const targetLang =
      rawTarget && LANG_NAME_RE.test(rawTarget)
        ? rawTarget.charAt(0).toUpperCase() + rawTarget.slice(1).toLowerCase()
        : 'English';
    return { targetLang, sourceText: mm[1].trim() };
  }

  return null;
}
