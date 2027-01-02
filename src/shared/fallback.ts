// Automatic rate-limit & transient error fallback chain (e.g. hydrogen -> flash -> local Ollama)
// so a live TPM/RPM spike or 503 during a demo never stops VECTRA mid-task.

import type { ProviderId, VectraSettings } from './types';

export interface FallbackCandidate {
  provider: ProviderId;
  model: string;
  label: string;
}

const RETRYABLE_ERROR_RE =
  /\b(429|500|502|503|504|rate[\s_-]?limit|quota|resource[\s_-]?exhausted|too many requests|tokens per minute|tpm|rpm|high demand|overloaded|temporarily unavailable|capacity|timed?\s*out|timeout|fetch failed|network error|econnreset)\b/i;

const MODEL_UNAVAILABLE_RE =
  /\b(404|model.{0,24}not found|is not found|not supported for generatecontent|deprecated)\b/i;

export function isRateLimitOrTransientError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error && err.name === 'AbortError') return false;
  const msg = err instanceof Error ? err.message : String(err);
  if (/\baborted\b/i.test(msg)) return false;
  return RETRYABLE_ERROR_RE.test(msg);
}

/** True for errors that warrant trying the next fallback model (429/503/timeout OR missing/404 model ID). */
export function isFallbackableModelError(err: unknown): boolean {
  if (isRateLimitOrTransientError(err)) return true;
  if (!err) return false;
  if (err instanceof Error && err.name === 'AbortError') return false;
  const msg = err instanceof Error ? err.message : String(err);
  return MODEL_UNAVAILABLE_RE.test(msg);
}

/**
 * Parses comma- or newline-separated fallback entries such as:
 *   "gemini:gemini-4-hydrogen, gemini:gemini-3.5-flash-lite, ollama:qwen2.5:7b"
 * Entries without a provider prefix inherit the active provider (or "ollama" if it looks like name:tag).
 */
export function parseFallbackEntries(
  rawList: string[],
  defaultProvider: ProviderId
): Array<{ provider: ProviderId; model: string }> {
  const out: Array<{ provider: ProviderId; model: string }> = [];
  const validProviders = new Set<ProviderId>(['gemini', 'openai', 'anthropic', 'ollama', 'lmstudio']);
  for (const item of rawList) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx > 0) {
      const maybeProv = trimmed.slice(0, colonIdx).trim().toLowerCase() as ProviderId;
      const rest = trimmed.slice(colonIdx + 1).trim();
      if (validProviders.has(maybeProv) && rest) {
        out.push({ provider: maybeProv, model: rest });
        continue;
      }
    }
    out.push({ provider: defaultProvider, model: trimmed });
  }
  return out;
}

export function isProviderConfigured(settings: VectraSettings, provider: ProviderId): boolean {
  const cfg = settings.providers[provider];
  if (!cfg || !cfg.model.trim()) return false;
  if (provider === 'ollama' || provider === 'lmstudio') return true;
  if (settings.proxyConfig?.enabled && settings.proxyConfig.endpointUrl.trim()) return true;
  return Boolean(cfg.apiKey.trim());
}

/**
 * Builds the deduplicated ordered fallback chain starting with the active provider/model.
 * Default chain when no custom entries are configured:
 *   active model -> gemini-4-hydrogen -> gemini-3.5-flash -> gemini-3.5-flash-lite -> configured OpenAI/Anthropic -> local Ollama.
 */
export function buildFallbackChain(
  settings: VectraSettings,
  preferredModelOverride?: string,
  opts?: { allowHydrogenWorker?: boolean }
): FallbackCandidate[] {
  const allowHydrogen = opts?.allowHydrogenWorker !== false;
  const seen = new Set<string>();
  const chain: FallbackCandidate[] = [];

  const push = (provider: ProviderId, model: string, requireConfigured = true) => {
    const cleanModel = model.trim();
    if (!cleanModel) return;
    if (!allowHydrogen && provider === 'gemini' && /^gemini-4-hydrogen$/i.test(cleanModel)) return;
    if (requireConfigured && !isProviderConfigured(settings, provider)) return;
    const key = `${provider}::${cleanModel.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    chain.push({
      provider,
      model: cleanModel,
      label: `${provider}/${cleanModel}`,
    });
  };

  // Start with the aggregator-selected model (when provided), otherwise the user's selected provider + model
  const activeProv = settings.activeProvider;
  push(activeProv, preferredModelOverride || settings.providers[activeProv].model, false);

  if (!settings.tuning.fallbackEnabled) return chain;

  // User-configured explicit chain takes priority
  const custom = settings.tuning.fallbackModels?.length
    ? parseFallbackEntries(settings.tuning.fallbackModels, activeProv)
    : [];
  for (const entry of custom) {
    push(entry.provider, entry.model, true);
  }

  // Sensible automatic defaults: stay within the user's configured cloud provider(s).
  // Never auto-switch from Gemini/OpenAI/Anthropic to local Ollama unless explicitly listed in fallbackModels!
  if (isProviderConfigured(settings, 'gemini')) {
    if (preferredModelOverride && /flash-lite/i.test(preferredModelOverride)) {
      push('gemini', 'gemini-3.5-flash', true);
      push('gemini', 'gemini-3.6-flash', true);
      push('gemini', 'gemini-helium', true);
      if (allowHydrogen) {
        push('gemini', 'gemini-4-hydrogen', true);
      }
    } else {
      if (allowHydrogen) {
        push('gemini', 'gemini-4-hydrogen', true);
      }
      push('gemini', 'gemini-3.6-flash', true);
      push('gemini', 'gemini-3.5-flash', true);
      push('gemini', 'gemini-helium', true);
      push('gemini', 'gemini-3.5-flash-lite', true);
    }
  }
  if (isProviderConfigured(settings, 'openai')) {
    push('openai', settings.providers.openai.model, true);
  }
  if (isProviderConfigured(settings, 'anthropic')) {
    push('anthropic', settings.providers.anthropic.model, true);
  }

  return chain;
}
