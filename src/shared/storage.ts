import { createDefaultSettings, PROVIDER_ORDER } from './providers';
import type { VectraSettings, ProviderId } from './types';

const SETTINGS_KEY = 'vectra_settings_v1';
const HISTORY_KEY = 'vectra_history_v1';
const TTS_DEFAULT_OFF_MIGRATION_KEY = 'vectra_tts_default_off_v2';
const UNLIMITED_STEPS_MIGRATION_KEY = 'vectra_unlimited_steps_v3';
const HYDROGEN_MODEL_MIGRATION_KEY = 'vectra_hydrogen_test_v4';
const LIVE1_FIX_MIGRATION_KEY = 'vectra_live1_fix_v5';
const HYDROGEN_DEFAULT_V6_KEY = 'vectra_hydrogen_default_v6';
const AGGREGATOR_DEFAULT_V7_KEY = 'vectra_aggregator_default_v7';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function mergeSettings(raw: unknown): VectraSettings {
  const defaults = createDefaultSettings();
  if (!isRecord(raw)) return defaults;

  const activeProvider = PROVIDER_ORDER.includes(raw.activeProvider as ProviderId)
    ? (raw.activeProvider as ProviderId)
    : defaults.activeProvider;

  const providers = { ...defaults.providers };
  if (isRecord(raw.providers)) {
    for (const id of PROVIDER_ORDER) {
      const p = raw.providers[id];
      if (isRecord(p)) {
        providers[id] = {
          apiKey: typeof p.apiKey === 'string' ? p.apiKey : providers[id].apiKey,
          baseUrl: typeof p.baseUrl === 'string' && p.baseUrl.trim() ? p.baseUrl.trim() : providers[id].baseUrl,
          model: typeof p.model === 'string' && p.model.trim() ? p.model.trim() : providers[id].model,
          supportsVision:
            typeof p.supportsVision === 'boolean' ? p.supportsVision : providers[id].supportsVision,
        };
      }
    }
  }

  const mode = raw.mode === 'guide' ? 'guide' : 'drive';

  const voice = { ...defaults.voice };
  if (isRecord(raw.voice)) {
    if (
      raw.voice.sttEngine === 'webspeech' ||
      raw.voice.sttEngine === 'whisper' ||
      raw.voice.sttEngine === 'gemini-live' ||
      raw.voice.sttEngine === 'openai-realtime'
    ) {
      voice.sttEngine = raw.voice.sttEngine;
    }
    if (
      raw.voice.ttsEngine === 'browser' ||
      raw.voice.ttsEngine === 'openai' ||
      raw.voice.ttsEngine === 'off'
    ) {
      voice.ttsEngine = raw.voice.ttsEngine;
    }
    if (typeof raw.voice.ttsVoice === 'string') voice.ttsVoice = raw.voice.ttsVoice;
    if (typeof raw.voice.ttsRate === 'number' && Number.isFinite(raw.voice.ttsRate)) {
      voice.ttsRate = Math.max(0.5, Math.min(2.0, raw.voice.ttsRate));
    }
    if (typeof raw.voice.openaiTtsVoice === 'string') {
      voice.openaiTtsVoice = raw.voice.openaiTtsVoice as typeof voice.openaiTtsVoice;
    }
    if (typeof raw.voice.openaiTtsModel === 'string' && raw.voice.openaiTtsModel.trim()) {
      voice.openaiTtsModel = raw.voice.openaiTtsModel.trim();
    }
    if (typeof raw.voice.openaiRealtimeModel === 'string' && raw.voice.openaiRealtimeModel.trim()) {
      voice.openaiRealtimeModel = raw.voice.openaiRealtimeModel.trim();
    }
    if (typeof raw.voice.openaiRealtimeEnabled === 'boolean') {
      voice.openaiRealtimeEnabled = raw.voice.openaiRealtimeEnabled;
    }
    if (typeof raw.voice.whisperModel === 'string' && raw.voice.whisperModel.trim()) {
      voice.whisperModel = raw.voice.whisperModel.trim();
    }
    if (typeof raw.voice.geminiLiveModel === 'string' && raw.voice.geminiLiveModel.trim()) {
      voice.geminiLiveModel = raw.voice.geminiLiveModel.trim();
    }
    if (typeof raw.voice.geminiLiveVoice === 'string' && raw.voice.geminiLiveVoice.trim()) {
      voice.geminiLiveVoice = raw.voice.geminiLiveVoice.trim();
    }
    if (typeof raw.voice.geminiLiveDuplexEnabled === 'boolean') {
      voice.geminiLiveDuplexEnabled = raw.voice.geminiLiveDuplexEnabled;
    }
    if (
      typeof raw.voice.geminiLiveFrameIntervalMs === 'number' &&
      Number.isFinite(raw.voice.geminiLiveFrameIntervalMs)
    ) {
      voice.geminiLiveFrameIntervalMs = Math.max(
        1000,
        Math.min(8000, Math.round(raw.voice.geminiLiveFrameIntervalMs))
      );
    }
    if (typeof raw.voice.autoListenAfterReply === 'boolean') {
      voice.autoListenAfterReply = raw.voice.autoListenAfterReply;
    }
    if (typeof raw.voice.wakeWordEnabled === 'boolean') {
      voice.wakeWordEnabled = raw.voice.wakeWordEnabled;
    }
    if (typeof raw.voice.bargeInEnabled === 'boolean') {
      voice.bargeInEnabled = raw.voice.bargeInEnabled;
    }
    if (typeof raw.voice.speechLang === 'string' && raw.voice.speechLang.trim()) {
      voice.speechLang = raw.voice.speechLang.trim();
    }
  }

  const safety = {
    ...defaults.safety,
    confirmCategories: { ...defaults.safety.confirmCategories },
    maskCustomSelectors: [...defaults.safety.maskCustomSelectors],
    domainBlocklist: [...defaults.safety.domainBlocklist],
  };
  if (isRecord(raw.safety)) {
    if (isRecord(raw.safety.confirmCategories)) {
      for (const k of Object.keys(safety.confirmCategories) as Array<keyof typeof safety.confirmCategories>) {
        if (typeof raw.safety.confirmCategories[k] === 'boolean') {
          safety.confirmCategories[k] = raw.safety.confirmCategories[k] as boolean;
        }
      }
    }
    if (typeof raw.safety.maskPasswords === 'boolean') safety.maskPasswords = raw.safety.maskPasswords;
    if (typeof raw.safety.encryptSensitiveInputs === 'boolean') {
      safety.encryptSensitiveInputs = raw.safety.encryptSensitiveInputs;
    }
    if (typeof raw.safety.autoPauseLiveOnSensitive === 'boolean') {
      safety.autoPauseLiveOnSensitive = raw.safety.autoPauseLiveOnSensitive;
    }
    if (Array.isArray(raw.safety.maskCustomSelectors)) {
      safety.maskCustomSelectors = raw.safety.maskCustomSelectors
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (Array.isArray(raw.safety.domainBlocklist)) {
      safety.domainBlocklist = raw.safety.domainBlocklist
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (typeof raw.safety.pauseOnUserOverride === 'boolean') {
      safety.pauseOnUserOverride = raw.safety.pauseOnUserOverride;
    }
    if (typeof raw.safety.domOnlyMode === 'boolean') safety.domOnlyMode = raw.safety.domOnlyMode;
    if (typeof raw.safety.doubleEscKillSwitch === 'boolean') {
      safety.doubleEscKillSwitch = raw.safety.doubleEscKillSwitch;
    }
  }

  const tuning = { ...defaults.tuning };
  if (isRecord(raw.tuning)) {
    if (typeof raw.tuning.maxSteps === 'number' && Number.isFinite(raw.tuning.maxSteps)) {
      tuning.maxSteps = Math.max(0, Math.min(200, Math.round(raw.tuning.maxSteps)));
    }
    if (typeof raw.tuning.stepDelayMs === 'number' && Number.isFinite(raw.tuning.stepDelayMs)) {
      tuning.stepDelayMs = Math.max(100, Math.min(4000, Math.round(raw.tuning.stepDelayMs)));
    }
    if (
      raw.tuning.screenshotMode === 'auto' ||
      raw.tuning.screenshotMode === 'always' ||
      raw.tuning.screenshotMode === 'never'
    ) {
      tuning.screenshotMode = raw.tuning.screenshotMode;
    }
    if (
      typeof raw.tuning.screenshotMaxWidth === 'number' &&
      Number.isFinite(raw.tuning.screenshotMaxWidth)
    ) {
      tuning.screenshotMaxWidth = Math.max(640, Math.min(1920, Math.round(raw.tuning.screenshotMaxWidth)));
    }
    if (typeof raw.tuning.screenshotQuality === 'number' && Number.isFinite(raw.tuning.screenshotQuality)) {
      tuning.screenshotQuality = Math.max(0.35, Math.min(0.95, raw.tuning.screenshotQuality));
    }
    if (typeof raw.tuning.showSetOfMarks === 'boolean') tuning.showSetOfMarks = raw.tuning.showSetOfMarks;
    if (typeof raw.tuning.streamActions === 'boolean') tuning.streamActions = raw.tuning.streamActions;
    if (typeof raw.tuning.autoOpenOverlay === 'boolean') tuning.autoOpenOverlay = raw.tuning.autoOpenOverlay;
    if (typeof raw.tuning.temperature === 'number' && Number.isFinite(raw.tuning.temperature)) {
      tuning.temperature = Math.max(0, Math.min(1.2, raw.tuning.temperature));
    }
    if (typeof raw.tuning.imageModel === 'string' && raw.tuning.imageModel.trim()) {
      tuning.imageModel = raw.tuning.imageModel.trim();
    }
    if (typeof raw.tuning.fallbackEnabled === 'boolean') {
      tuning.fallbackEnabled = raw.tuning.fallbackEnabled;
    }
    if (Array.isArray(raw.tuning.fallbackModels)) {
      tuning.fallbackModels = raw.tuning.fallbackModels
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  const proxyConfig = defaults.proxyConfig
    ? { ...defaults.proxyConfig }
    : { enabled: false, endpointUrl: '', authToken: '', zeroDataRetention: true };
  if (isRecord(raw.proxyConfig)) {
    if (typeof raw.proxyConfig.enabled === 'boolean') proxyConfig.enabled = raw.proxyConfig.enabled;
    if (typeof raw.proxyConfig.endpointUrl === 'string') proxyConfig.endpointUrl = raw.proxyConfig.endpointUrl.trim();
    if (typeof raw.proxyConfig.authToken === 'string') proxyConfig.authToken = raw.proxyConfig.authToken.trim();
    if (typeof raw.proxyConfig.zeroDataRetention === 'boolean') {
      proxyConfig.zeroDataRetention = raw.proxyConfig.zeroDataRetention;
    }
  }

  const enterprisePolicy = defaults.enterprisePolicy
    ? {
        ...defaults.enterprisePolicy,
        allowedDomains: [...defaults.enterprisePolicy.allowedDomains],
        blockedDomains: [...defaults.enterprisePolicy.blockedDomains],
      }
    : {
        enabled: false,
        orgName: '',
        allowedDomains: [] as string[],
        blockedDomains: [] as string[],
        requireConfirmAllWrites: false,
        disableCloudAudio: false,
        enforceZeroKnowledgeVault: true,
      };
  if (isRecord(raw.enterprisePolicy)) {
    if (typeof raw.enterprisePolicy.enabled === 'boolean') enterprisePolicy.enabled = raw.enterprisePolicy.enabled;
    if (typeof raw.enterprisePolicy.orgName === 'string') enterprisePolicy.orgName = raw.enterprisePolicy.orgName.trim();
    if (Array.isArray(raw.enterprisePolicy.allowedDomains)) {
      enterprisePolicy.allowedDomains = raw.enterprisePolicy.allowedDomains
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (Array.isArray(raw.enterprisePolicy.blockedDomains)) {
      enterprisePolicy.blockedDomains = raw.enterprisePolicy.blockedDomains
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (typeof raw.enterprisePolicy.requireConfirmAllWrites === 'boolean') {
      enterprisePolicy.requireConfirmAllWrites = raw.enterprisePolicy.requireConfirmAllWrites;
    }
    if (typeof raw.enterprisePolicy.disableCloudAudio === 'boolean') {
      enterprisePolicy.disableCloudAudio = raw.enterprisePolicy.disableCloudAudio;
    }
    if (typeof raw.enterprisePolicy.enforceZeroKnowledgeVault === 'boolean') {
      enterprisePolicy.enforceZeroKnowledgeVault = raw.enterprisePolicy.enforceZeroKnowledgeVault;
    }
    if (typeof raw.enterprisePolicy.maxStepsCap === 'number' && Number.isFinite(raw.enterprisePolicy.maxStepsCap)) {
      enterprisePolicy.maxStepsCap = Math.max(1, Math.min(200, Math.round(raw.enterprisePolicy.maxStepsCap)));
    }
  }

  const customSystemPrompt = typeof raw.customSystemPrompt === 'string' ? raw.customSystemPrompt : '';

  return {
    activeProvider,
    providers,
    mode,
    voice,
    safety,
    tuning,
    proxyConfig,
    enterprisePolicy,
    customSystemPrompt,
  };
}

export async function loadSettings(): Promise<VectraSettings> {
  const LEGACY_SETTINGS_KEY = 'opendive_settings_v1';
  const result = await chrome.storage.local.get([
    SETTINGS_KEY,
    LEGACY_SETTINGS_KEY,
    TTS_DEFAULT_OFF_MIGRATION_KEY,
    UNLIMITED_STEPS_MIGRATION_KEY,
    HYDROGEN_MODEL_MIGRATION_KEY,
    LIVE1_FIX_MIGRATION_KEY,
    HYDROGEN_DEFAULT_V6_KEY,
    AGGREGATOR_DEFAULT_V7_KEY,
  ]);
  const raw = result[SETTINGS_KEY] ?? result[LEGACY_SETTINGS_KEY];
  const merged = mergeSettings(raw);
  let dirty = false;
  if (!result[SETTINGS_KEY] && result[LEGACY_SETTINGS_KEY]) {
    dirty = true;
  }
  const extraFlags: Record<string, unknown> = {};
  if (!result[TTS_DEFAULT_OFF_MIGRATION_KEY]) {
    merged.voice.ttsEngine = 'off';
    extraFlags[TTS_DEFAULT_OFF_MIGRATION_KEY] = true;
    dirty = true;
  }
  if (!result[UNLIMITED_STEPS_MIGRATION_KEY]) {
    merged.tuning.maxSteps = 0;
    extraFlags[UNLIMITED_STEPS_MIGRATION_KEY] = true;
    dirty = true;
  }
  if (!result[HYDROGEN_MODEL_MIGRATION_KEY]) {
    merged.providers.gemini.model = 'gemini-4-hydrogen';
    merged.providers.gemini.supportsVision = true;
    extraFlags[HYDROGEN_MODEL_MIGRATION_KEY] = true;
    dirty = true;
  }
  if (!result[LIVE1_FIX_MIGRATION_KEY]) {
    // gemini-live-duplex-1 requires the Interactions API; gemini-live-1 works directly on BidiGenerateContent
    if (merged.voice.geminiLiveModel === 'gemini-live-duplex-1') {
      merged.voice.geminiLiveModel = 'gemini-live-1';
    }
    if (/^gemini-live-/i.test(merged.providers.gemini.model)) {
      merged.providers.gemini.model = 'gemini-4-hydrogen';
    }
    extraFlags[LIVE1_FIX_MIGRATION_KEY] = true;
    dirty = true;
  }
  if (!result[HYDROGEN_DEFAULT_V6_KEY]) {
    // Ensure Gemini starts on gemini-4-hydrogen so the fallback chain runs hydrogen -> flash -> flash-lite -> Ollama
    if (/^gemini-(?:3(?:\.5)?-flash-lite|live-)/i.test(merged.providers.gemini.model)) {
      merged.providers.gemini.model = 'gemini-4-hydrogen';
      merged.providers.gemini.supportsVision = true;
    }
    extraFlags[HYDROGEN_DEFAULT_V6_KEY] = true;
    dirty = true;
  }
  if (!result[AGGREGATOR_DEFAULT_V7_KEY]) {
    // Enable fast-first Flash-Lite <-> Hydrogen aggregator (everyday turns fast, complex/failed turns escalate to Hydrogen)
    merged.tuning.fallbackEnabled = true;
    if (/^gemini-4-hydrogen$/i.test(merged.providers.gemini.model)) {
      merged.providers.gemini.model = 'gemini-3.5-flash-lite';
      merged.providers.gemini.supportsVision = true;
    }
    extraFlags[AGGREGATOR_DEFAULT_V7_KEY] = true;
    dirty = true;
  }
  if (dirty) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: merged, ...extraFlags });
  }
  return merged;
}

export async function saveSettings(settings: VectraSettings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

export async function updateSettings(
  updater: (current: VectraSettings) => VectraSettings
): Promise<VectraSettings> {
  const current = await loadSettings();
  const next = updater(current);
  await saveSettings(next);
  return next;
}

export function exportSettingsJson(settings: VectraSettings, includeKeys: boolean): string {
  const clone: VectraSettings = JSON.parse(JSON.stringify(settings));
  if (!includeKeys) {
    for (const id of PROVIDER_ORDER) {
      clone.providers[id].apiKey = '';
    }
  }
  return JSON.stringify(clone, null, 2);
}

export async function clearStoredHistory(): Promise<void> {
  await chrome.storage.local.remove(HISTORY_KEY);
}

export { SETTINGS_KEY, HISTORY_KEY };
