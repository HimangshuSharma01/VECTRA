// Ephemeral on-device AES-256-GCM vault for phone numbers, OTPs/PINs, and email addresses.
// - Encrypts detected secrets in RAM with a non-extractable Web Crypto key (never stored on disk or sent to APIs).
// - Replaces raw secrets with opaque placeholders ({{VECTRA_PHONE_1}}, {{VECTRA_OTP_1}}, {{VECTRA_EMAIL_1}})
//   before text reaches any LLM, transcript, conversation history, or session storage.
// - Decrypts transiently only when executing local "type" into the active tab, then burns (deletes) the token.
// - Fully wipes all ciphertexts and drops the key when the task ends, chat clears, or the panel closes.

export type VaultSecretKind = 'OTP' | 'PHONE' | 'EMAIL';

interface EncryptedEntry {
  kind: VaultSecretKind;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
  maskedDisplay: string;
  // Raw digits/text held ONLY transiently for scrubbing accidental echo in action status strings
  // (never persisted, wiped together with ciphertext on consume/wipe).
  length: number;
}

export interface ProtectResult {
  /** Safe string sent to LLMs (uses opaque placeholders so model can copy them into "type"). */
  llmText: string;
  /** Safe string shown in UI transcript / stored in session (never exposes raw secrets). */
  displayText: string;
  /** Tokens created in this call. */
  tokens: Array<{ token: string; kind: VaultSecretKind; maskedDisplay: string }>;
}

const TOKEN_RE = /\{\{VECTRA_(OTP|PHONE|EMAIL)_(\d+)\}\}/g;

const EMAIL_RE = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g;

// Context-anchored OTP / verification code / PIN (either "OTP is 482910" or "482910 is my OTP")
const OTP_AFTER_RE =
  /\b(otp|one[- ]time(?: password| passcode| code)?|verification code|security code|passcode|pin|2fa(?: code)?|mfa(?: code)?)\b(\s*(?:is|:|=|-|number)?\s*)(\d(?:[\s-]?\d){3,7})\b/gi;
const OTP_BEFORE_RE =
  /\b(\d(?:[\s-]?\d){3,7})(\s+(?:is\s+)?(?:my|the)\s+(?:otp|verification code|security code|passcode|pin|2fa code|mfa code))\b/gi;

// Phone numbers: 10-15 digits (handles "+91 98765 43210", "(555) 123-4567", "9876543210", "9 8 7 6 5 4 3 2 1 0")
const PHONE_CANDIDATE_RE =
  /(?<![\w{])(?:\+?\d[\d\s().-]{8,22}\d)(?![\w}])/g;

function maskValue(kind: VaultSecretKind, raw: string): string {
  const cleaned = raw.trim();
  if (kind === 'EMAIL') {
    const at = cleaned.indexOf('@');
    if (at > 0) {
      const domain = cleaned.slice(at + 1);
      const tldIdx = domain.lastIndexOf('.');
      const tld = tldIdx >= 0 ? domain.slice(tldIdx) : '';
      return `[ENCRYPTED EMAIL •••@•••${tld}]`;
    }
    return '[ENCRYPTED EMAIL]';
  }
  if (kind === 'OTP') {
    return '[ENCRYPTED OTP]';
  }
  const digits = cleaned.replace(/\D/g, '');
  const tail = digits.length >= 4 ? digits.slice(-2) : '';
  return tail ? `[ENCRYPTED PHONE ••••${tail}]` : '[ENCRYPTED PHONE]';
}

function getSubtleCrypto(): SubtleCrypto | null {
  const c = globalThis.crypto;
  return c?.subtle ?? null;
}

export class SensitiveVault {
  private key: CryptoKey | null = null;
  private entries = new Map<string, EncryptedEntry>();
  private seq = 0;

  private async ensureKey(): Promise<CryptoKey | null> {
    if (this.key) return this.key;
    const subtle = getSubtleCrypto();
    if (!subtle) return null;
    this.key = await subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable: key bytes can never be read or exported
      ['encrypt', 'decrypt']
    );
    return this.key;
  }

  private async storeSecret(kind: VaultSecretKind, rawValue: string): Promise<{ token: string; maskedDisplay: string }> {
    const key = await this.ensureKey();
    if (!key) {
      throw new Error('Web Crypto AES-GCM unavailable — refusing to expose sensitive input.');
    }
    const subtle = getSubtleCrypto()!;
    const iv = new Uint8Array(12);
    globalThis.crypto.getRandomValues(iv);
    const encoded = new TextEncoder().encode(rawValue);
    const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

    this.seq += 1;
    const token = `{{VECTRA_${kind}_${this.seq}}}`;
    const maskedDisplay = maskValue(kind, rawValue);
    this.entries.set(token, {
      kind,
      iv,
      ciphertext,
      maskedDisplay,
      length: rawValue.length,
    });
    return { token, maskedDisplay };
  }

  async protectText(input: string): Promise<ProtectResult> {
    if (!input) return { llmText: input, displayText: input, tokens: [] };

    const tokens: ProtectResult['tokens'] = [];
    let llmText = input;
    let displayText = input;

    // 1. Emails
    const emailMatches = Array.from(llmText.matchAll(EMAIL_RE));
    for (const m of emailMatches) {
      const raw = m[0];
      const { token, maskedDisplay } = await this.storeSecret('EMAIL', raw);
      llmText = llmText.replace(raw, token);
      displayText = displayText.replace(raw, maskedDisplay);
      tokens.push({ token, kind: 'EMAIL', maskedDisplay });
    }

    // 2. Context-anchored OTPs / PINs / verification codes ("OTP is 482910" or "482910 is my OTP")
    const otpAfterMatches = Array.from(llmText.matchAll(OTP_AFTER_RE));
    for (const m of otpAfterMatches) {
      const full = m[0];
      const label = m[1] ?? '';
      const sep = m[2] ?? ' ';
      const rawDigits = (m[3] ?? '').replace(/[\s-]+/g, '');
      if (rawDigits.length < 4 || rawDigits.length > 8) continue;
      const { token, maskedDisplay } = await this.storeSecret('OTP', rawDigits);
      llmText = llmText.replace(full, `${label}${sep}${token}`);
      displayText = displayText.replace(full, `${label}${sep}${maskedDisplay}`);
      tokens.push({ token, kind: 'OTP', maskedDisplay });
    }

    const otpBeforeMatches = Array.from(llmText.matchAll(OTP_BEFORE_RE));
    for (const m of otpBeforeMatches) {
      const full = m[0];
      const rawDigits = (m[1] ?? '').replace(/[\s-]+/g, '');
      const suffix = m[2] ?? '';
      if (rawDigits.length < 4 || rawDigits.length > 8) continue;
      const { token, maskedDisplay } = await this.storeSecret('OTP', rawDigits);
      llmText = llmText.replace(full, `${token}${suffix}`);
      displayText = displayText.replace(full, `${maskedDisplay}${suffix}`);
      tokens.push({ token, kind: 'OTP', maskedDisplay });
    }

    // 3. Phone numbers (10-15 digits, including spoken space-separated digits)
    //    MUST run before the loose 4-8 digit OTP-context sweep so phone halves are never split!
    const phoneMatches = Array.from(llmText.matchAll(PHONE_CANDIDATE_RE));
    for (const m of phoneMatches) {
      const raw = m[0].trim();
      const digitsOnly = raw.replace(/\D/g, '');
      if (digitsOnly.length < 10 || digitsOnly.length > 15) continue;
      // Preserve leading "+" if present, strip spaces/dashes so inputs accept it cleanly
      const normalized = raw.startsWith('+') ? `+${digitsOnly}` : digitsOnly;
      const { token, maskedDisplay } = await this.storeSecret('PHONE', normalized);
      llmText = llmText.replace(raw, token);
      displayText = displayText.replace(raw, maskedDisplay);
      tokens.push({ token, kind: 'PHONE', maskedDisplay });
    }

    // 4. General OTP-context sweep: if the message mentions OTP/verification code/PIN/2FA/MFA anywhere
    //    (e.g. "Enter 123456 into the OTP verification input field"), encrypt any remaining 4-8 digit group
    //    so OTPs can NEVER slip through regardless of word order!
    if (/\b(otp|one[- ]time|verification code|security code|passcode|pin|2fa|mfa)\b/i.test(input)) {
      const looseDigits = Array.from(llmText.matchAll(/(?<![\w{])\d(?:[\s-]?\d){3,7}(?![\w}])/g));
      for (const m of looseDigits) {
        const raw = m[0];
        const digitsOnly = raw.replace(/[\s-]+/g, '');
        if (digitsOnly.length < 4 || digitsOnly.length > 8) continue;
        // Skip obvious 4-digit calendar years (still encrypts 6-digit OTPs starting with "20")
        if (/^(19\d\d|20\d\d)$/.test(digitsOnly)) continue;
        const { token, maskedDisplay } = await this.storeSecret('OTP', digitsOnly);
        llmText = llmText.replace(raw, token);
        displayText = displayText.replace(raw, maskedDisplay);
        tokens.push({ token, kind: 'OTP', maskedDisplay });
      }
    }

    return { llmText, displayText, tokens };
  }

  hasToken(text: string): boolean {
    TOKEN_RE.lastIndex = 0;
    return TOKEN_RE.test(text);
  }

  /**
   * Replaces opaque vault tokens with user-friendly masked labels (e.g. [ENCRYPTED EMAIL •••@•••.com])
   * for display in Task Plan cards, captions, and overlays.
   */
  maskTokensForDisplay(text: string): string {
    return text.replace(TOKEN_RE, (token, kind: VaultSecretKind) => {
      const entry = this.entries.get(token);
      if (entry) return entry.maskedDisplay;
      return `[ENCRYPTED ${kind}]`;
    });
  }

  /**
   * Returns a map of active EMAIL tokens -> plaintext email address for local workflow saving.
   * Strictly excludes OTP and PHONE entries so ephemeral auth secrets are never persisted.
   */
  async peekEmailMap(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const subtle = getSubtleCrypto();
    if (!this.key || !subtle) return out;
    for (const [token, entry] of this.entries.entries()) {
      if (entry.kind !== 'EMAIL') continue;
      try {
        const plainBuf = await subtle.decrypt(
          { name: 'AES-GCM', iv: entry.iv },
          this.key,
          entry.ciphertext
        );
        const plain = new TextDecoder().decode(plainBuf).trim();
        if (plain) out[token] = plain;
      } catch {
        // skip unreadable entry
      }
    }
    return out;
  }

  /**
   * Decrypts placeholders transiently in RAM WITHOUT burning them yet, so a failed DOM type
   * (e.g., clicking a non-editable wrapper or pausing mid-step) can safely retry on the right input
   * without ever falling back to typing literal {{VECTRA_...}} text.
   * Call burnTokens(tokensFound) immediately after the local type reports ok: true.
   */
  async decryptTransient(text: string): Promise<{
    text: string;
    hadSecrets: boolean;
    tokensFound: string[];
    unresolvedTokens: string[];
    consumedLabels: string[];
    rawSecretsForScrub: string[];
  }> {
    TOKEN_RE.lastIndex = 0;
    const matches = Array.from(text.matchAll(TOKEN_RE));
    if (matches.length === 0) {
      return {
        text,
        hadSecrets: false,
        tokensFound: [],
        unresolvedTokens: [],
        consumedLabels: [],
        rawSecretsForScrub: [],
      };
    }
    const subtle = getSubtleCrypto();
    let out = text;
    const tokensFound: string[] = [];
    const unresolvedTokens: string[] = [];
    const consumedLabels: string[] = [];
    const rawSecretsForScrub: string[] = [];

    for (const m of matches) {
      const token = m[0];
      const entry = this.entries.get(token);
      if (!entry || !this.key || !subtle) {
        unresolvedTokens.push(token);
        continue;
      }
      const plainBuf = await subtle.decrypt(
        { name: 'AES-GCM', iv: entry.iv },
        this.key,
        entry.ciphertext
      );
      const plain = new TextDecoder().decode(plainBuf);
      out = out.replace(token, plain);
      tokensFound.push(token);
      rawSecretsForScrub.push(plain);
      consumedLabels.push(entry.maskedDisplay);
    }

    return {
      text: out,
      hadSecrets: tokensFound.length > 0,
      tokensFound,
      unresolvedTokens,
      consumedLabels,
      rawSecretsForScrub,
    };
  }

  /** Burns (zeros IV & deletes ciphertext for) specific tokens after a successful local type. */
  burnTokens(tokens: string[]): void {
    for (const token of tokens) {
      const entry = this.entries.get(token);
      if (!entry) continue;
      entry.iv.fill(0);
      this.entries.delete(token);
    }
  }

  /**
   * Decrypts placeholders transiently for local typing into the active tab, then immediately
   * deletes (burns) each consumed entry from RAM so it cannot be reused or remembered.
   */
  async decryptAndConsume(text: string): Promise<{
    text: string;
    hadSecrets: boolean;
    consumedLabels: string[];
    rawSecretsForScrub: string[];
  }> {
    TOKEN_RE.lastIndex = 0;
    const matches = Array.from(text.matchAll(TOKEN_RE));
    if (matches.length === 0) {
      return { text, hadSecrets: false, consumedLabels: [], rawSecretsForScrub: [] };
    }
    const subtle = getSubtleCrypto();
    let out = text;
    const consumedLabels: string[] = [];
    const rawSecretsForScrub: string[] = [];

    for (const m of matches) {
      const token = m[0];
      const entry = this.entries.get(token);
      if (!entry || !this.key || !subtle) continue;
      try {
        const plainBuf = await subtle.decrypt(
          { name: 'AES-GCM', iv: entry.iv },
          this.key,
          entry.ciphertext
        );
        const plain = new TextDecoder().decode(plainBuf);
        out = out.replace(token, plain);
        rawSecretsForScrub.push(plain);
        consumedLabels.push(entry.maskedDisplay);
      } finally {
        // Burn-after-use: zero IV & drop ciphertext immediately
        entry.iv.fill(0);
        this.entries.delete(token);
      }
    }

    return {
      text: out,
      hadSecrets: consumedLabels.length > 0,
      consumedLabels,
      rawSecretsForScrub,
    };
  }

  scrubMessage(message: string, rawSecrets: string[], labelHint?: string): string {
    let out = message;
    for (const secret of rawSecrets) {
      if (!secret) continue;
      out = out.split(secret).join(labelHint || '[ENCRYPTED]');
    }
    return out;
  }

  get activeCount(): number {
    return this.entries.size;
  }

  /** Destroys all encrypted entries, zeros IV buffers, and drops the non-extractable AES key. */
  wipe(): void {
    for (const entry of this.entries.values()) {
      entry.iv.fill(0);
    }
    this.entries.clear();
    this.key = null;
    this.seq = 0;
  }
}
