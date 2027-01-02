import { pickNaturalVoice } from '../content/voice';
import { resolveLiveCapabilities } from '../shared/live-provider';
import { createDefaultSettings, PROVIDER_ORDER, PROVIDER_PRESETS } from '../shared/providers';
import { exportSettingsJson, loadSettings, mergeSettings, saveSettings } from '../shared/storage';
import type { VectraSettings, ProviderId } from '../shared/types';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const saveBadge = $('saveBadge');
const providerGrid = $('providerGrid');
const providerNote = $('providerNote');
const keyHelpLink = $<HTMLAnchorElement>('keyHelpLink');
const apiKeyInput = $<HTMLInputElement>('apiKeyInput');
const toggleKeyBtn = $<HTMLButtonElement>('toggleKeyBtn');
const baseUrlInput = $<HTMLInputElement>('baseUrlInput');
const modelPresetSelect = $<HTMLSelectElement>('modelPresetSelect');
const modelIdInput = $<HTMLInputElement>('modelIdInput');
const supportsVisionInput = $<HTMLInputElement>('supportsVisionInput');
const geminiLivePanel = $('geminiLivePanel');
const geminiLiveDuplexInput = $<HTMLInputElement>('geminiLiveDuplexInput');
const geminiLiveDuplexModelInput = $<HTMLInputElement>('geminiLiveDuplexModelInput');
const geminiLiveIntervalInput = $<HTMLInputElement>('geminiLiveIntervalInput');
const geminiImageModelInput = $<HTMLInputElement>('geminiImageModelInput');
const providerLivePanel = $('providerLivePanel');
const providerLiveTitle = $('providerLiveTitle');
const providerLiveDesc = $('providerLiveDesc');
const openaiRealtimeControls = $('openaiRealtimeControls');
const openaiRealtimeEnabledInput = $<HTMLInputElement>('openaiRealtimeEnabledInput');
const openaiRealtimeModelInput = $<HTMLInputElement>('openaiRealtimeModelInput');
const testConnBtn = $<HTMLButtonElement>('testConnBtn');
const testResult = $('testResult');

const sttEngineSelect = $<HTMLSelectElement>('sttEngineSelect');
const ttsEngineSelect = $<HTMLSelectElement>('ttsEngineSelect');
const speechLangInput = $<HTMLInputElement>('speechLangInput');
const ttsRateInput = $<HTMLInputElement>('ttsRateInput');
const ttsRateVal = $('ttsRateVal');
const ttsVoiceSelect = $<HTMLSelectElement>('ttsVoiceSelect');
const previewVoiceBtn = $<HTMLButtonElement>('previewVoiceBtn');
const openaiTtsVoiceSelect = $<HTMLSelectElement>('openaiTtsVoiceSelect');
const geminiLiveModelInput = $<HTMLInputElement>('geminiLiveModelInput');
const wakeWordInput = $<HTMLInputElement>('wakeWordInput');
const bargeInInput = $<HTMLInputElement>('bargeInInput');
const grantMicBtn = $<HTMLButtonElement>('grantMicBtn');

const confPayment = $<HTMLInputElement>('confPayment');
const confDelete = $<HTMLInputElement>('confDelete');
const confSubmit = $<HTMLInputElement>('confSubmit');
const confAuth = $<HTMLInputElement>('confAuth');
const confFile = $<HTMLInputElement>('confFile');
const confExtNav = $<HTMLInputElement>('confExtNav');
const maskPasswordsInput = $<HTMLInputElement>('maskPasswordsInput');
const encryptSensitiveInput = $<HTMLInputElement>('encryptSensitiveInput');
const autoPauseLiveSensitiveInput = $<HTMLInputElement>('autoPauseLiveSensitiveInput');
const fallbackEnabledInput = $<HTMLInputElement>('fallbackEnabledInput');
const fallbackModelsInput = $<HTMLInputElement>('fallbackModelsInput');
const proxyEnabledInput = $<HTMLInputElement>('proxyEnabledInput');
const proxyUrlInput = $<HTMLInputElement>('proxyUrlInput');
const proxyTokenInput = $<HTMLInputElement>('proxyTokenInput');
const enterpriseEnabledInput = $<HTMLInputElement>('enterpriseEnabledInput');
const enterpriseConfirmWritesInput = $<HTMLInputElement>('enterpriseConfirmWritesInput');
const enterpriseDisableCloudAudioInput = $<HTMLInputElement>('enterpriseDisableCloudAudioInput');
const enterpriseAllowlistInput = $<HTMLTextAreaElement>('enterpriseAllowlistInput');
const domOnlyModeInput = $<HTMLInputElement>('domOnlyModeInput');
const pauseOverrideInput = $<HTMLInputElement>('pauseOverrideInput');
const doubleEscInput = $<HTMLInputElement>('doubleEscInput');
const blocklistInput = $<HTMLTextAreaElement>('blocklistInput');
const customSelectorsInput = $<HTMLTextAreaElement>('customSelectorsInput');

const maxStepsInput = $<HTMLInputElement>('maxStepsInput');
const stepDelayInput = $<HTMLInputElement>('stepDelayInput');
const screenshotModeSelect = $<HTMLSelectElement>('screenshotModeSelect');
const maxWidthInput = $<HTMLInputElement>('maxWidthInput');
const showSomInput = $<HTMLInputElement>('showSomInput');
const streamActionsInput = $<HTMLInputElement>('streamActionsInput');
const autoOpenOverlayInput = $<HTMLInputElement>('autoOpenOverlayInput');
const customPromptInput = $<HTMLTextAreaElement>('customPromptInput');

const exportNoKeysBtn = $<HTMLButtonElement>('exportNoKeysBtn');
const exportWithKeysBtn = $<HTMLButtonElement>('exportWithKeysBtn');
const importInput = $<HTMLInputElement>('importInput');
const resetBtn = $<HTMLButtonElement>('resetBtn');

let settings: VectraSettings = createDefaultSettings();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave(): void {
  saveBadge.className = 'save-badge saving';
  saveBadge.textContent = 'Saving...';
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    await saveSettings(settings);
    void chrome.runtime.sendMessage({ type: 'VECTRA_SETTINGS_UPDATED' });
    saveBadge.className = 'save-badge';
    saveBadge.textContent = 'All changes saved';
  }, 220);
}

function renderProviderGrid(): void {
  providerGrid.innerHTML = '';
  for (const id of PROVIDER_ORDER) {
    const preset = PROVIDER_PRESETS[id];
    const cfg = settings.providers[id];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `p-card${settings.activeProvider === id ? ' active' : ''}`;
    const hasKey = !preset.requiresKey || Boolean(cfg.apiKey.trim());
    card.innerHTML = `
      <div class="p-name">${preset.name}</div>
      <div class="p-sub">${preset.requiresKey ? (hasKey ? 'Key saved' : 'No key yet') : 'Local / no key'}</div>
    `;
    card.addEventListener('click', () => {
      settings.activeProvider = id;
      renderProviderGrid();
      renderProviderEditor();
      scheduleSave();
    });
    providerGrid.appendChild(card);
  }
}

function renderProviderEditor(): void {
  const id: ProviderId = settings.activeProvider;
  const preset = PROVIDER_PRESETS[id];
  const cfg = settings.providers[id];

  providerNote.textContent = preset.note ?? `${preset.name} direct browser integration.`;
  if (preset.keyHelpUrl) {
    keyHelpLink.href = preset.keyHelpUrl;
    keyHelpLink.style.display = 'inline';
  } else {
    keyHelpLink.style.display = 'none';
  }
  apiKeyInput.placeholder = preset.keyPlaceholder;
  apiKeyInput.value = cfg.apiKey;
  baseUrlInput.value = cfg.baseUrl;
  modelIdInput.value = cfg.model;
  supportsVisionInput.checked = cfg.supportsVision;

  modelPresetSelect.innerHTML = '';
  for (const m of preset.models) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    modelPresetSelect.appendChild(opt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = '__custom__';
  customOpt.textContent = 'Custom model ID...';
  modelPresetSelect.appendChild(customOpt);

  modelPresetSelect.value = preset.models.some((m) => m.id === cfg.model) ? cfg.model : '__custom__';
  geminiLivePanel.classList.toggle('hidden', id !== 'gemini');
  geminiLiveDuplexInput.checked = settings.voice.geminiLiveDuplexEnabled;
  geminiLiveDuplexModelInput.value = settings.voice.geminiLiveModel;
  geminiLiveIntervalInput.value = String(settings.voice.geminiLiveFrameIntervalMs);
  geminiImageModelInput.value = settings.tuning.imageModel || 'gemini-nano-banana-3';

  const caps = resolveLiveCapabilities(settings);
  providerLivePanel.classList.toggle('hidden', id === 'gemini');
  providerLiveTitle.textContent = caps.badgeLabel;
  providerLiveDesc.textContent = caps.description;
  openaiRealtimeControls.classList.toggle('hidden', id !== 'openai');
  openaiRealtimeEnabledInput.checked = settings.voice.openaiRealtimeEnabled;
  openaiRealtimeModelInput.value = settings.voice.openaiRealtimeModel || 'gpt-4o-realtime-preview';

  testResult.className = 'test-result';
  testResult.textContent = '';
}

function populateBrowserVoices(): void {
  if (!('speechSynthesis' in window)) return;
  const voices = window.speechSynthesis.getVoices();
  const prev = settings.voice.ttsVoice;
  ttsVoiceSelect.innerHTML = '';

  const autoOpt = document.createElement('option');
  autoOpt.value = '';
  const autoPick = pickNaturalVoice(voices, settings.voice.speechLang);
  autoOpt.textContent = autoPick ? `Auto (${autoPick.name} — ${autoPick.lang})` : 'Auto (best natural voice)';
  ttsVoiceSelect.appendChild(autoOpt);

  const sorted = [...voices].sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
  for (const v of sorted) {
    const opt = document.createElement('option');
    opt.value = v.name;
    opt.textContent = `${v.name} (${v.lang})${v.localService ? '' : ' · Neural/Cloud'}`;
    ttsVoiceSelect.appendChild(opt);
  }
  ttsVoiceSelect.value = prev;
}

function renderAll(): void {
  renderProviderGrid();
  renderProviderEditor();

  sttEngineSelect.value = settings.voice.sttEngine;
  ttsEngineSelect.value = settings.voice.ttsEngine;
  speechLangInput.value = settings.voice.speechLang;
  ttsRateInput.value = String(settings.voice.ttsRate);
  ttsRateVal.textContent = settings.voice.ttsRate.toFixed(2);
  populateBrowserVoices();
  openaiTtsVoiceSelect.value = settings.voice.openaiTtsVoice;
  geminiLiveModelInput.value = settings.voice.geminiLiveModel;
  wakeWordInput.checked = settings.voice.wakeWordEnabled;
  bargeInInput.checked = settings.voice.bargeInEnabled;

  confPayment.checked = settings.safety.confirmCategories.payment;
  confDelete.checked = settings.safety.confirmCategories.delete;
  confSubmit.checked = settings.safety.confirmCategories.submit_message;
  confAuth.checked = settings.safety.confirmCategories.auth_sensitive;
  confFile.checked = settings.safety.confirmCategories.file_transfer;
  confExtNav.checked = settings.safety.confirmCategories.external_nav;
  maskPasswordsInput.checked = settings.safety.maskPasswords;
  encryptSensitiveInput.checked = settings.safety.encryptSensitiveInputs;
  autoPauseLiveSensitiveInput.checked = settings.safety.autoPauseLiveOnSensitive;
  fallbackEnabledInput.checked = settings.tuning.fallbackEnabled;
  fallbackModelsInput.value = settings.tuning.fallbackModels.join(', ');
  proxyEnabledInput.checked = Boolean(settings.proxyConfig?.enabled);
  proxyUrlInput.value = settings.proxyConfig?.endpointUrl ?? '';
  proxyTokenInput.value = settings.proxyConfig?.authToken ?? '';
  enterpriseEnabledInput.checked = Boolean(settings.enterprisePolicy?.enabled);
  enterpriseConfirmWritesInput.checked = Boolean(settings.enterprisePolicy?.requireConfirmAllWrites);
  enterpriseDisableCloudAudioInput.checked = Boolean(settings.enterprisePolicy?.disableCloudAudio);
  enterpriseAllowlistInput.value = (settings.enterprisePolicy?.allowedDomains ?? []).join('\n');
  domOnlyModeInput.checked = settings.safety.domOnlyMode;
  pauseOverrideInput.checked = settings.safety.pauseOnUserOverride;
  doubleEscInput.checked = settings.safety.doubleEscKillSwitch;
  blocklistInput.value = settings.safety.domainBlocklist.join('\n');
  customSelectorsInput.value = settings.safety.maskCustomSelectors.join('\n');

  maxStepsInput.value = String(settings.tuning.maxSteps);
  stepDelayInput.value = String(settings.tuning.stepDelayMs);
  screenshotModeSelect.value = settings.tuning.screenshotMode;
  maxWidthInput.value = String(settings.tuning.screenshotMaxWidth);
  showSomInput.checked = settings.tuning.showSetOfMarks;
  streamActionsInput.checked = settings.tuning.streamActions;
  autoOpenOverlayInput.checked = settings.tuning.autoOpenOverlay;
  customPromptInput.value = settings.customSystemPrompt;
}

function bindEvents(): void {
  toggleKeyBtn.addEventListener('click', () => {
    const isPw = apiKeyInput.type === 'password';
    apiKeyInput.type = isPw ? 'text' : 'password';
    toggleKeyBtn.textContent = isPw ? 'Hide' : 'Show';
  });
  apiKeyInput.addEventListener('input', () => {
    settings.providers[settings.activeProvider].apiKey = apiKeyInput.value.trim();
    renderProviderGrid();
    scheduleSave();
  });
  baseUrlInput.addEventListener('input', () => {
    settings.providers[settings.activeProvider].baseUrl = baseUrlInput.value.trim();
    scheduleSave();
  });
  modelPresetSelect.addEventListener('change', () => {
    if (modelPresetSelect.value === '__custom__') return;
    const preset = PROVIDER_PRESETS[settings.activeProvider];
    const entry = preset.models.find((m) => m.id === modelPresetSelect.value);
    settings.providers[settings.activeProvider].model = modelPresetSelect.value;
    modelIdInput.value = modelPresetSelect.value;
    if (entry) {
      settings.providers[settings.activeProvider].supportsVision = entry.vision;
      supportsVisionInput.checked = entry.vision;
    }
    scheduleSave();
  });
  modelIdInput.addEventListener('input', () => {
    settings.providers[settings.activeProvider].model = modelIdInput.value.trim();
    scheduleSave();
  });
  supportsVisionInput.addEventListener('change', () => {
    settings.providers[settings.activeProvider].supportsVision = supportsVisionInput.checked;
    scheduleSave();
  });
  geminiLiveDuplexInput.addEventListener('change', () => {
    settings.voice.geminiLiveDuplexEnabled = geminiLiveDuplexInput.checked;
    if (geminiLiveDuplexInput.checked) {
      settings.voice.sttEngine = 'gemini-live';
      sttEngineSelect.value = 'gemini-live';
    } else if (settings.voice.sttEngine === 'gemini-live') {
      settings.voice.sttEngine = 'webspeech';
      sttEngineSelect.value = 'webspeech';
    }
    scheduleSave();
  });
  geminiLiveDuplexModelInput.addEventListener('input', () => {
    const val = geminiLiveDuplexModelInput.value.trim() || 'gemini-live-1';
    settings.voice.geminiLiveModel = val;
    geminiLiveModelInput.value = val;
    scheduleSave();
  });
  geminiLiveIntervalInput.addEventListener('input', () => {
    const parsed = parseInt(geminiLiveIntervalInput.value, 10);
    settings.voice.geminiLiveFrameIntervalMs = Number.isFinite(parsed)
      ? Math.max(1000, Math.min(8000, parsed))
      : 2200;
    scheduleSave();
  });
  geminiImageModelInput.addEventListener('input', () => {
    settings.tuning.imageModel = geminiImageModelInput.value.trim() || 'gemini-nano-banana-3';
    scheduleSave();
  });
  openaiRealtimeEnabledInput.addEventListener('change', () => {
    settings.voice.openaiRealtimeEnabled = openaiRealtimeEnabledInput.checked;
    if (settings.activeProvider === 'openai') {
      if (openaiRealtimeEnabledInput.checked) {
        settings.voice.sttEngine = 'openai-realtime';
        sttEngineSelect.value = 'openai-realtime';
      } else if (settings.voice.sttEngine === 'openai-realtime') {
        settings.voice.sttEngine = 'webspeech';
        sttEngineSelect.value = 'webspeech';
      }
    }
    const caps = resolveLiveCapabilities(settings);
    providerLiveTitle.textContent = caps.badgeLabel;
    providerLiveDesc.textContent = caps.description;
    scheduleSave();
  });
  openaiRealtimeModelInput.addEventListener('input', () => {
    settings.voice.openaiRealtimeModel = openaiRealtimeModelInput.value.trim() || 'gpt-4o-realtime-preview';
    scheduleSave();
  });

  testConnBtn.addEventListener('click', async () => {
    testConnBtn.disabled = true;
    testResult.className = 'test-result';
    testResult.textContent = 'Testing connection...';
    const res = (await chrome.runtime.sendMessage({
      type: 'VECTRA_TEST_CONNECTION',
      provider: settings.activeProvider,
      config: settings.providers[settings.activeProvider],
    })) as { ok: boolean; message: string } | undefined;
    testConnBtn.disabled = false;
    testResult.className = `test-result ${res?.ok ? 'ok' : 'err'}`;
    testResult.textContent = res?.message ?? 'No response from background worker';
  });

  // Voice
  sttEngineSelect.addEventListener('change', () => {
    settings.voice.sttEngine = sttEngineSelect.value as VectraSettings['voice']['sttEngine'];
    scheduleSave();
  });
  ttsEngineSelect.addEventListener('change', () => {
    settings.voice.ttsEngine = ttsEngineSelect.value as VectraSettings['voice']['ttsEngine'];
    scheduleSave();
  });
  speechLangInput.addEventListener('input', () => {
    settings.voice.speechLang = speechLangInput.value.trim() || 'en-US';
    scheduleSave();
  });
  ttsRateInput.addEventListener('input', () => {
    const val = parseFloat(ttsRateInput.value);
    settings.voice.ttsRate = val;
    ttsRateVal.textContent = val.toFixed(2);
    scheduleSave();
  });
  ttsVoiceSelect.addEventListener('change', () => {
    settings.voice.ttsVoice = ttsVoiceSelect.value;
    scheduleSave();
  });
  previewVoiceBtn.addEventListener('click', () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance('Hello, I am VECTRA. Ready whenever you are.');
    utter.rate = settings.voice.ttsRate;
    utter.lang = settings.voice.speechLang;
    const voices = window.speechSynthesis.getVoices();
    const pick = settings.voice.ttsVoice
      ? voices.find((v) => v.name === settings.voice.ttsVoice)
      : pickNaturalVoice(voices, settings.voice.speechLang);
    if (pick) utter.voice = pick;
    window.speechSynthesis.speak(utter);
  });
  openaiTtsVoiceSelect.addEventListener('change', () => {
    settings.voice.openaiTtsVoice =
      openaiTtsVoiceSelect.value as VectraSettings['voice']['openaiTtsVoice'];
    scheduleSave();
  });
  geminiLiveModelInput.addEventListener('input', () => {
    const val = geminiLiveModelInput.value.trim();
    settings.voice.geminiLiveModel = val;
    geminiLiveDuplexModelInput.value = val;
    scheduleSave();
  });
  wakeWordInput.addEventListener('change', () => {
    settings.voice.wakeWordEnabled = wakeWordInput.checked;
    scheduleSave();
  });
  bargeInInput.addEventListener('change', () => {
    settings.voice.bargeInEnabled = bargeInInput.checked;
    scheduleSave();
  });
  grantMicBtn.addEventListener('click', () => {
    void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_MIC_PERMISSION' });
  });

  // Safety
  confPayment.addEventListener('change', () => {
    settings.safety.confirmCategories.payment = confPayment.checked;
    scheduleSave();
  });
  confDelete.addEventListener('change', () => {
    settings.safety.confirmCategories.delete = confDelete.checked;
    scheduleSave();
  });
  confSubmit.addEventListener('change', () => {
    settings.safety.confirmCategories.submit_message = confSubmit.checked;
    scheduleSave();
  });
  confAuth.addEventListener('change', () => {
    settings.safety.confirmCategories.auth_sensitive = confAuth.checked;
    scheduleSave();
  });
  confFile.addEventListener('change', () => {
    settings.safety.confirmCategories.file_transfer = confFile.checked;
    scheduleSave();
  });
  confExtNav.addEventListener('change', () => {
    settings.safety.confirmCategories.external_nav = confExtNav.checked;
    scheduleSave();
  });
  maskPasswordsInput.addEventListener('change', () => {
    settings.safety.maskPasswords = maskPasswordsInput.checked;
    scheduleSave();
  });
  encryptSensitiveInput.addEventListener('change', () => {
    settings.safety.encryptSensitiveInputs = encryptSensitiveInput.checked;
    scheduleSave();
  });
  autoPauseLiveSensitiveInput.addEventListener('change', () => {
    settings.safety.autoPauseLiveOnSensitive = autoPauseLiveSensitiveInput.checked;
    scheduleSave();
  });
  fallbackEnabledInput.addEventListener('change', () => {
    settings.tuning.fallbackEnabled = fallbackEnabledInput.checked;
    scheduleSave();
  });
  fallbackModelsInput.addEventListener('input', () => {
    settings.tuning.fallbackModels = fallbackModelsInput.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    scheduleSave();
  });
  proxyEnabledInput.addEventListener('change', () => {
    settings.proxyConfig = {
      enabled: proxyEnabledInput.checked,
      endpointUrl: proxyUrlInput.value.trim(),
      authToken: proxyTokenInput.value.trim(),
      zeroDataRetention: true,
    };
    scheduleSave();
  });
  proxyUrlInput.addEventListener('input', () => {
    settings.proxyConfig = {
      enabled: proxyEnabledInput.checked,
      endpointUrl: proxyUrlInput.value.trim(),
      authToken: proxyTokenInput.value.trim(),
      zeroDataRetention: true,
    };
    scheduleSave();
  });
  proxyTokenInput.addEventListener('input', () => {
    settings.proxyConfig = {
      enabled: proxyEnabledInput.checked,
      endpointUrl: proxyUrlInput.value.trim(),
      authToken: proxyTokenInput.value.trim(),
      zeroDataRetention: true,
    };
    scheduleSave();
  });
  const syncEnterprise = () => {
    settings.enterprisePolicy = {
      enabled: enterpriseEnabledInput.checked,
      orgName: settings.enterprisePolicy?.orgName ?? '',
      allowedDomains: enterpriseAllowlistInput.value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      blockedDomains: settings.enterprisePolicy?.blockedDomains ?? [],
      requireConfirmAllWrites: enterpriseConfirmWritesInput.checked,
      disableCloudAudio: enterpriseDisableCloudAudioInput.checked,
      enforceZeroKnowledgeVault: true,
    };
    scheduleSave();
  };
  enterpriseEnabledInput.addEventListener('change', syncEnterprise);
  enterpriseConfirmWritesInput.addEventListener('change', syncEnterprise);
  enterpriseDisableCloudAudioInput.addEventListener('change', syncEnterprise);
  enterpriseAllowlistInput.addEventListener('input', syncEnterprise);
  domOnlyModeInput.addEventListener('change', () => {
    settings.safety.domOnlyMode = domOnlyModeInput.checked;
    scheduleSave();
  });
  pauseOverrideInput.addEventListener('change', () => {
    settings.safety.pauseOnUserOverride = pauseOverrideInput.checked;
    scheduleSave();
  });
  doubleEscInput.addEventListener('change', () => {
    settings.safety.doubleEscKillSwitch = doubleEscInput.checked;
    scheduleSave();
  });
  blocklistInput.addEventListener('input', () => {
    settings.safety.domainBlocklist = blocklistInput.value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    scheduleSave();
  });
  customSelectorsInput.addEventListener('input', () => {
    settings.safety.maskCustomSelectors = customSelectorsInput.value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    scheduleSave();
  });

  // Tuning
  maxStepsInput.addEventListener('input', () => {
    const parsed = parseInt(maxStepsInput.value, 10);
    settings.tuning.maxSteps = Number.isFinite(parsed) ? Math.max(0, Math.min(200, parsed)) : 0;
    scheduleSave();
  });
  stepDelayInput.addEventListener('input', () => {
    settings.tuning.stepDelayMs = Math.max(100, Math.min(4000, parseInt(stepDelayInput.value, 10) || 420));
    scheduleSave();
  });
  screenshotModeSelect.addEventListener('change', () => {
    settings.tuning.screenshotMode =
      screenshotModeSelect.value as VectraSettings['tuning']['screenshotMode'];
    scheduleSave();
  });
  maxWidthInput.addEventListener('input', () => {
    settings.tuning.screenshotMaxWidth = Math.max(
      640,
      Math.min(1920, parseInt(maxWidthInput.value, 10) || 1280)
    );
    scheduleSave();
  });
  showSomInput.addEventListener('change', () => {
    settings.tuning.showSetOfMarks = showSomInput.checked;
    scheduleSave();
  });
  streamActionsInput.addEventListener('change', () => {
    settings.tuning.streamActions = streamActionsInput.checked;
    scheduleSave();
  });
  autoOpenOverlayInput.addEventListener('change', () => {
    settings.tuning.autoOpenOverlay = autoOpenOverlayInput.checked;
    scheduleSave();
  });
  customPromptInput.addEventListener('input', () => {
    settings.customSystemPrompt = customPromptInput.value;
    scheduleSave();
  });

  // Export/Import/Reset
  const downloadJson = (content: string, filename: string) => {
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };
  exportNoKeysBtn.addEventListener('click', () => {
    downloadJson(exportSettingsJson(settings, false), 'vectra-settings.json');
  });
  document.getElementById('manageWorkflowsHeroBtn')?.addEventListener('click', () => {
    void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_WORKFLOWS' });
  });
  document.getElementById('manageWorkflowsBtn')?.addEventListener('click', () => {
    void chrome.runtime.sendMessage({ type: 'VECTRA_OPEN_WORKFLOWS' });
  });
  exportWithKeysBtn.addEventListener('click', () => {
    if (confirm('This file will include your API keys in plaintext. Keep it private. Continue?')) {
      downloadJson(exportSettingsJson(settings, true), 'vectra-settings-with-keys.json');
    }
  });
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      settings = mergeSettings(parsed);
      await saveSettings(settings);
      void chrome.runtime.sendMessage({ type: 'VECTRA_SETTINGS_UPDATED' });
      renderAll();
      saveBadge.textContent = 'Settings imported';
    } catch {
      alert('Invalid JSON settings file.');
    } finally {
      importInput.value = '';
    }
  });
  resetBtn.addEventListener('click', async () => {
    if (!confirm('Reset all VECTRA settings (including saved API keys) to defaults?')) return;
    settings = createDefaultSettings();
    await saveSettings(settings);
    void chrome.runtime.sendMessage({ type: 'VECTRA_SETTINGS_UPDATED' });
    renderAll();
  });
}

void (async () => {
  settings = await loadSettings();
  renderAll();
  bindEvents();
  if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = () => populateBrowserVoices();
  }
})();
