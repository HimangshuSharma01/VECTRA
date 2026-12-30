export interface CooldownEntry {
  untilMs: number;
  hits: number;
  loggedForWindow: boolean;
  reason: string;
}

const BASE_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 300_000;
const TIMEOUT_COOLDOWN_MS = 45_000;

/**
 * Extracts an explicit retry delay (in ms) from provider rate-limit error messages
 * such as "Please retry in 34.5s" or "retry-after: 45".
 */
export function parseRetryDelayMs(errMessage?: string): number | null {
  if (!errMessage) return null;
  const secMatch = errMessage.match(
    /(?:retry(?:\s+in|-after)?[:\s]+)(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds|ms)?\b/i
  );
  if (!secMatch?.[1]) return null;
  const val = Number(secMatch[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = (secMatch[2] ?? 's').toLowerCase();
  const ms = unit === 'ms' ? val : val * 1000;
  return Math.max(5_000, Math.min(MAX_COOLDOWN_MS, Math.round(ms)));
}

/**
 * Tracks temporary per-model cooldowns after 429 / quota / rate-limit errors so
 * VECTRA stops spamming doomed HTTP requests and repeated "Brain skipped" bubbles.
 */
export class ModelCooldownTracker {
  private entries = new Map<string, CooldownEntry>();

  isCoolingDown(modelKey: string, now = Date.now()): boolean {
    const entry = this.entries.get(modelKey);
    if (!entry) return false;
    if (now >= entry.untilMs) {
      this.entries.delete(modelKey);
      return false;
    }
    return true;
  }

  remainingSec(modelKey: string, now = Date.now()): number {
    const entry = this.entries.get(modelKey);
    if (!entry || now >= entry.untilMs) return 0;
    return Math.max(1, Math.ceil((entry.untilMs - now) / 1000));
  }

  markRateLimited(modelKey: string, reason?: string, now = Date.now()): CooldownEntry {
    const prev = this.entries.get(modelKey);
    const hits = prev ? prev.hits + 1 : 1;
    const explicitMs = parseRetryDelayMs(reason);
    const backoffMs = Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * Math.pow(2, Math.min(hits - 1, 3)));
    const durationMs = explicitMs ?? backoffMs;
    const entry: CooldownEntry = {
      untilMs: now + durationMs,
      hits,
      loggedForWindow: false,
      reason: (reason ?? 'rate limit (429)').slice(0, 90),
    };
    this.entries.set(modelKey, entry);
    return entry;
  }

  markTimedOut(modelKey: string, durationMs = TIMEOUT_COOLDOWN_MS, now = Date.now()): CooldownEntry {
    const prev = this.entries.get(modelKey);
    const hits = prev ? prev.hits + 1 : 1;
    const entry: CooldownEntry = {
      untilMs: now + Math.max(10_000, Math.min(MAX_COOLDOWN_MS, durationMs)),
      hits,
      loggedForWindow: false,
      reason: 'timed out',
    };
    this.entries.set(modelKey, entry);
    return entry;
  }

  /** Returns true only once per cooldown window so chat logs stay clean. */
  consumeLogOnce(modelKey: string, now = Date.now()): boolean {
    const entry = this.entries.get(modelKey);
    if (!entry || now >= entry.untilMs || entry.loggedForWindow) return false;
    entry.loggedForWindow = true;
    return true;
  }

  clear(modelKey: string): void {
    this.entries.delete(modelKey);
  }
}
