interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

// Matches "hey vectra", "hi vectra", "ok vectra", "okay vectra", "hello vectra", "yo vectra"
// (plus common Web Speech phonetic spellings like "vecter", "vecra", "vectora").
// Intentionally excludes bare "vector" to avoid false triggers during normal speech.
const WAKE_RE =
  /(?:^|[\s,.!?])(?:hey|hi|ok|okay|hello|yo)[\s,]+(?:vectra|vectora|vecter|vecra|vektra)\b[\s,.:!?-]*(.*)$/i;

export interface WakeMatch {
  matched: boolean;
  command: string;
}

export function matchWakePhrase(transcript: string): WakeMatch {
  const clean = transcript.replace(/\s+/g, ' ').trim();
  if (!clean) return { matched: false, command: '' };
  const m = WAKE_RE.exec(clean);
  if (!m) return { matched: false, command: '' };
  return {
    matched: true,
    command: (m[1] ?? '').trim(),
  };
}

export function playWakeChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const tone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.075, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };

    tone(523.25, now, 0.11); // C5
    tone(783.99, now + 0.09, 0.16); // G5
    setTimeout(() => void ctx.close().catch(() => {}), 400);
  } catch {
    // Audio chime optional
  }
}

export interface WakeWordCallbacks {
  onWake: (trailingCommand: string) => void;
  onStatus: (listening: boolean, error?: string) => void;
  onTranscript?: (text: string, isFinal: boolean) => void;
}

/**
 * Lightweight passive wake-word detector running inside the Side Panel's
 * chrome-extension:// origin (one-time mic permission for every site).
 */
export class WakeWordEngine {
  private recognition: SpeechRecognitionLike | null = null;
  private enabled = false;
  private paused = false;
  private running = false;
  private lang = 'en-US';
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private lastWakeAt = 0;
  private lastHandledResultIdx = -1;
  private callbacks: WakeWordCallbacks;

  constructor(callbacks: WakeWordCallbacks) {
    this.callbacks = callbacks;
  }

  configure(opts: { lang?: string }): void {
    if (opts.lang) this.lang = opts.lang;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  isRunning(): boolean {
    return this.running;
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled && !this.paused) {
      this.startLoop();
    } else {
      this.stopLoop();
    }
  }

  pause(): void {
    this.paused = true;
    this.stopLoop();
  }

  resume(): void {
    this.paused = false;
    if (this.enabled) {
      this.scheduleRestart(260);
    }
  }

  private clearRestart(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private scheduleRestart(ms: number): void {
    this.clearRestart();
    this.restartTimer = setTimeout(() => {
      if (this.enabled && !this.paused && !this.running) {
        this.startLoop();
      }
    }, ms);
  }

  private startLoop(): void {
    if (this.running || !this.enabled || this.paused) return;
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) {
      this.enabled = false;
      this.callbacks.onStatus(false, 'Web Speech API unavailable in this browser.');
      return;
    }

    this.clearRestart();
    this.lastHandledResultIdx = -1;
    const rec = new Ctor();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => {
      this.running = true;
      this.callbacks.onStatus(true);
    };

    rec.onresult = (ev) => {
      if (!this.enabled || this.paused) return;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = (res?.[0]?.transcript ?? '').trim();
        if (!txt) continue;

        if (this.callbacks.onTranscript) {
          this.callbacks.onTranscript(txt, Boolean(res?.isFinal));
        }

        const match = matchWakePhrase(txt);
        if (!match.matched) continue;

        const now = Date.now();
        // Debounce repeated interim triggers for the same utterance
        if (i === this.lastHandledResultIdx || now - this.lastWakeAt < 1800) {
          continue;
        }
        // If there is a trailing command in the same utterance, wait for it to finalize
        // so we don't chop off "Hey Vectra open YouTube and play..." halfway through.
        if (match.command && !res?.isFinal) {
          continue;
        }

        this.lastHandledResultIdx = i;
        this.lastWakeAt = now;
        playWakeChime();
        this.pause();
        this.callbacks.onWake(match.command);
        return;
      }
    };

    rec.onerror = (ev) => {
      const code = ev.error ?? 'unknown';
      this.running = false;
      this.recognition = null;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        this.enabled = false;
        this.callbacks.onStatus(false, 'not-allowed');
        return;
      }
      if (code === 'aborted' || code === 'no-speech') {
        return;
      }
      this.callbacks.onStatus(false, `Wake word error: ${code}`);
    };

    rec.onend = () => {
      this.running = false;
      this.recognition = null;
      if (this.enabled && !this.paused) {
        this.scheduleRestart(280);
      } else {
        this.callbacks.onStatus(false);
      }
    };

    try {
      this.recognition = rec;
      rec.start();
    } catch {
      this.running = false;
      this.recognition = null;
      this.scheduleRestart(600);
    }
  }

  private stopLoop(): void {
    this.clearRestart();
    this.running = false;
    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    this.callbacks.onStatus(false);
  }
}
