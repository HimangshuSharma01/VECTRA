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

export interface VoiceCallbacks {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onState: (active: boolean, speaking?: boolean, error?: string) => void;
}

export class ContentVoiceEngine {
  private recognition: SpeechRecognitionLike | null = null;
  private active = false;
  private callbacks: VoiceCallbacks;
  private lang = 'en-US';
  private ttsRate = 1.05;
  private ttsVoiceName = '';
  private bargeIn = true;
  private accumulated = '';
  private latestInterim = '';
  private lastFinalIdx = -1;
  private submitTimer: ReturnType<typeof setTimeout> | null = null;
  private cancelled = false;
  private readonly silenceMs = 2200;

  constructor(callbacks: VoiceCallbacks) {
    this.callbacks = callbacks;
  }

  configure(opts: { lang?: string; ttsRate?: number; ttsVoice?: string; bargeIn?: boolean }): void {
    if (opts.lang) this.lang = opts.lang;
    if (opts.ttsRate !== undefined) this.ttsRate = opts.ttsRate;
    if (opts.ttsVoice !== undefined) this.ttsVoiceName = opts.ttsVoice;
    if (opts.bargeIn !== undefined) this.bargeIn = opts.bargeIn;
  }

  isActive(): boolean {
    return this.active;
  }

  private clearTimer(): void {
    if (this.submitTimer) {
      clearTimeout(this.submitTimer);
      this.submitTimer = null;
    }
  }

  private flushBuffer(stopRec = true): void {
    this.clearTimer();
    const combined = `${this.accumulated} ${this.latestInterim}`.replace(/\s+/g, ' ').trim();
    this.accumulated = '';
    this.latestInterim = '';
    if (stopRec && this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore
      }
      this.recognition = null;
      this.active = false;
      this.callbacks.onState(false);
    }
    if (combined) {
      this.callbacks.onFinal(combined);
    }
  }

  private scheduleSubmit(): void {
    this.clearTimer();
    this.submitTimer = setTimeout(() => {
      if (!this.cancelled && (this.accumulated.trim() || this.latestInterim.trim())) {
        this.flushBuffer(true);
      }
    }, this.silenceMs);
  }

  start(): void {
    if (this.active) return;
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) {
      this.callbacks.onState(
        false,
        false,
        'Web Speech API unavailable in this browser. Switch STT to OpenAI Whisper or Gemini Live in Settings.'
      );
      return;
    }

    this.cancelled = false;
    this.accumulated = '';
    this.latestInterim = '';
    this.lastFinalIdx = -1;
    this.clearTimer();

    const rec = new Ctor();
    rec.lang = this.lang;
    // Keep listening across natural breathing pauses instead of cutting off after 0.5s
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => {
      this.active = true;
      this.callbacks.onState(true);
    };
    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = (res?.[0]?.transcript ?? '').trim();
        if (!txt) continue;
        if (res?.isFinal) {
          if (i > this.lastFinalIdx) {
            this.lastFinalIdx = i;
            this.accumulated = `${this.accumulated} ${txt}`.replace(/\s+/g, ' ').trim();
          }
        } else {
          interim = `${interim} ${txt}`.replace(/\s+/g, ' ').trim();
        }
      }
      this.latestInterim = interim;
      const fullPreview = `${this.accumulated} ${this.latestInterim}`.replace(/\s+/g, ' ').trim();

      if (this.bargeIn && fullPreview) {
        this.stopSpeaking();
      }
      if (fullPreview) {
        // Immediate voice kill-switch without waiting for the silence grace timer
        const lower = fullPreview.toLowerCase().replace(/[.!?,]/g, '').trim();
        if (lower === 'stop' || lower === 'cancel' || lower === 'vectra stop') {
          this.flushBuffer(true);
          return;
        }
        this.callbacks.onInterim(fullPreview);
        this.scheduleSubmit();
      }
    };
    rec.onerror = (ev) => {
      this.clearTimer();
      this.active = false;
      this.recognition = null;
      const errCode = ev.error ?? 'unknown';
      if (errCode === 'aborted' || errCode === 'no-speech') {
        if (!this.cancelled && (this.accumulated.trim() || this.latestInterim.trim())) {
          this.flushBuffer(false);
        }
        this.callbacks.onState(false);
        return;
      }
      const friendly =
        errCode === 'not-allowed'
          ? 'Microphone permission denied for this site. Allow mic access or switch to Whisper/Gemini Live.'
          : `Voice error: ${errCode}`;
      this.callbacks.onState(false, false, friendly);
    };
    rec.onend = () => {
      this.clearTimer();
      const shouldFlush = !this.cancelled && (this.accumulated.trim() || this.latestInterim.trim());
      this.active = false;
      this.recognition = null;
      this.callbacks.onState(false);
      if (shouldFlush) {
        this.flushBuffer(false);
      }
    };

    try {
      this.recognition = rec;
      rec.start();
    } catch (err) {
      this.active = false;
      this.recognition = null;
      this.callbacks.onState(false, false, `Could not start voice: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Stop listening and send any buffered speech immediately (tap mic again to finish speaking). */
  stop(): void {
    this.flushBuffer(true);
  }

  /** Hard-cancel listening and discard buffered speech (used by Esc×2). */
  cancel(): void {
    this.cancelled = true;
    this.clearTimer();
    this.accumulated = '';
    this.latestInterim = '';
    this.active = false;
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    this.callbacks.onState(false);
  }

  speak(text: string, interrupt = false): void {
    if (!('speechSynthesis' in window) || !text.trim()) return;
    if (interrupt) window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = this.ttsRate;
    utter.lang = this.lang;
    if (this.ttsVoiceName) {
      const match = window.speechSynthesis.getVoices().find((v) => v.name === this.ttsVoiceName);
      if (match) utter.voice = match;
    }
    utter.onstart = () => this.callbacks.onState(this.active, true);
    utter.onend = () => this.callbacks.onState(this.active, false);
    utter.onerror = () => this.callbacks.onState(this.active, false);
    window.speechSynthesis.speak(utter);
  }

  stopSpeaking(): void {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }
}
