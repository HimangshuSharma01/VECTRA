import type { VectraSettings, ProviderConfig, ProviderId, ProviderPreset } from './types';

export const PROVIDER_PRESETS: Record<ProviderId, ProviderPreset> = {
  openai: {
    id: 'openai',
    name: 'OpenAI',
    apiStyle: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    requiresKey: true,
    defaultModel: 'gpt-4o-mini',
    models: [
      { id: 'gpt-4.1', label: 'GPT-4.1 (Vision, Accurate)', vision: true },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini (Fast, Vision)', vision: true },
      { id: 'gpt-4o', label: 'GPT-4o (Vision)', vision: true },
      { id: 'gpt-4o-mini', label: 'GPT-4o mini (Fast, Low Cost)', vision: true },
      { id: 'o4-mini', label: 'o4-mini (Reasoning, Vision)', vision: true },
    ],
    keyPlaceholder: 'sk-...',
    keyHelpUrl: 'https://platform.openai.com/api-keys',
    note: 'Also unlocks OpenAI Whisper STT and natural OpenAI TTS voices.',
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude',
    apiStyle: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    requiresKey: true,
    defaultModel: 'claude-sonnet-4-20250514',
    models: [
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4 (Vision)', vision: true },
      { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet (Vision)', vision: true },
      { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet (Vision)', vision: true },
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku (Fast)', vision: false },
    ],
    keyPlaceholder: 'sk-ant-...',
    keyHelpUrl: 'https://console.anthropic.com/settings/keys',
    note: 'Uses direct browser access header (anthropic-dangerous-direct-browser-access). Key stays only in your browser.',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    apiStyle: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresKey: true,
    defaultModel: 'gemini-3.5-flash-lite',
    models: [
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (15 RPM, Fast)', vision: true },
      { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (Vision)', vision: true },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Strongest, Vision)', vision: true },
      { id: 'gemini-helium', label: 'Gemini Helium (Balanced, Vision)', vision: true },
      { id: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro (Legacy Deep)', vision: true },
    ],
    keyPlaceholder: 'AIza...',
    keyHelpUrl: 'https://aistudio.google.com/apikey',
    note: 'Also unlocks opt-in Gemini Live Full-Duplex voice mode (talk over the agent and say "stop" anytime).',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    apiStyle: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    requiresKey: true,
    defaultModel: 'google/gemini-2.5-flash',
    models: [
      { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash (via OpenRouter)', vision: true },
      { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4 (via OpenRouter)', vision: true },
      { id: 'openai/gpt-4.1-mini', label: 'GPT-4.1 mini (via OpenRouter)', vision: true },
      { id: 'qwen/qwen2.5-vl-72b-instruct', label: 'Qwen 2.5 VL 72B (Vision)', vision: true },
      { id: 'deepseek/deepseek-chat', label: 'DeepSeek V3 (DOM-only)', vision: false },
    ],
    keyPlaceholder: 'sk-or-v1-...',
    keyHelpUrl: 'https://openrouter.ai/keys',
    note: 'One key for hundreds of cloud and open-weight vision/text models.',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    apiStyle: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    requiresKey: true,
    defaultModel: 'deepseek-chat',
    models: [
      { id: 'deepseek-chat', label: 'DeepSeek Chat (DOM-only)', vision: false },
      { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner (DOM-only)', vision: false },
    ],
    keyPlaceholder: 'sk-...',
    keyHelpUrl: 'https://platform.deepseek.com/api_keys',
    note: 'DeepSeek text models automatically operate in fast DOM Set-of-Marks mode (no screenshot tokens needed).',
  },
  ollama: {
    id: 'ollama',
    name: 'Ollama (Local)',
    apiStyle: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    requiresKey: false,
    defaultModel: 'qwen2.5:3b',
    models: [
      { id: 'qwen2.5:3b', label: 'Qwen 2.5 3B (Fast, Local DOM-only)', vision: false },
      { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B (Local DOM-only)', vision: false },
      { id: 'llava-phi3', label: 'LLaVA-Phi3 (Light Local Vision)', vision: true },
      { id: 'gemma3:4b', label: 'Gemma 3 4B (Local Vision, Ollama 0.6+)', vision: true },
      { id: 'qwen2.5vl:7b', label: 'Qwen 2.5 VL 7B (Local Vision, 8GB+ VRAM)', vision: true },
      { id: 'llama3.2-vision:11b', label: 'Llama 3.2 Vision 11B (Local)', vision: true },
    ],
    keyPlaceholder: '(optional — not needed for local Ollama)',
    note: '100% local & free. Start Ollama with: OLLAMA_ORIGINS="chrome-extension://*" ollama serve',
  },
  lmstudio: {
    id: 'lmstudio',
    name: 'LM Studio (Local)',
    apiStyle: 'openai',
    baseUrl: 'http://localhost:1234/v1',
    requiresKey: false,
    defaultModel: 'local-model',
    models: [
      { id: 'local-model', label: 'Loaded Local Model', vision: true },
    ],
    keyPlaceholder: '(optional)',
    note: 'Start the local server inside LM Studio and enable CORS so Chrome extension requests are permitted.',
  },
  custom: {
    id: 'custom',
    name: 'Custom (OpenAI-compatible)',
    apiStyle: 'openai',
    baseUrl: 'http://localhost:8000/v1',
    requiresKey: false,
    defaultModel: 'default',
    models: [{ id: 'default', label: 'Custom Model ID', vision: true }],
    keyPlaceholder: '(optional API key)',
    note: 'Works with vLLM, Groq, Together, Fireworks, LiteLLM, Azure-compatible gateways, or any /chat/completions endpoint.',
  },
};

export const PROVIDER_ORDER: ProviderId[] = [
  'openai',
  'anthropic',
  'gemini',
  'openrouter',
  'deepseek',
  'ollama',
  'lmstudio',
  'custom',
];

export function createDefaultProviders(): Record<ProviderId, ProviderConfig> {
  const out = {} as Record<ProviderId, ProviderConfig>;
  for (const id of PROVIDER_ORDER) {
    const preset = PROVIDER_PRESETS[id];
    const defaultEntry = preset.models.find((m) => m.id === preset.defaultModel);
    out[id] = {
      apiKey: '',
      baseUrl: preset.baseUrl,
      model: preset.defaultModel,
      supportsVision: defaultEntry?.vision ?? true,
    };
  }
  return out;
}

export const DEFAULT_DOMAIN_BLOCKLIST = [
  '*.bankofamerica.com',
  '*.chase.com',
  '*.wellsfargo.com',
  '*.citibank.com',
  '*.paypal.com',
  'passwords.google.com',
  '*.1password.com',
  '*.bitwarden.com',
  '*.lastpass.com',
];

export function createDefaultSettings(): VectraSettings {
  return {
    activeProvider: 'openai',
    providers: createDefaultProviders(),
    mode: 'drive',
    voice: {
      sttEngine: 'webspeech',
      ttsEngine: 'off',
      ttsVoice: '',
      ttsRate: 1.05,
      openaiTtsVoice: 'coral',
      openaiTtsModel: 'gpt-4o-mini-tts',
      whisperModel: 'whisper-1',
      geminiLiveModel: 'gemini-live-1',
      geminiLiveVoice: 'Puck',
      geminiLiveDuplexEnabled: false,
      geminiLiveFrameIntervalMs: 2200,
      autoListenAfterReply: false,
      wakeWordEnabled: false,
      bargeInEnabled: true,
      speechLang: 'en-US',
    },
    safety: {
      confirmCategories: {
        payment: true,
        delete: true,
        submit_message: true,
        auth_sensitive: true,
        file_transfer: true,
        external_nav: false,
      },
      maskPasswords: true,
      encryptSensitiveInputs: true,
      autoPauseLiveOnSensitive: true,
      maskCustomSelectors: [],
      domainBlocklist: [...DEFAULT_DOMAIN_BLOCKLIST],
      pauseOnUserOverride: true,
      domOnlyMode: false,
      doubleEscKillSwitch: true,
    },
    tuning: {
      maxSteps: 0, // 0 = unlimited (run until completion)
      stepDelayMs: 420,
      screenshotMode: 'auto',
      screenshotMaxWidth: 1280,
      screenshotQuality: 0.72,
      showSetOfMarks: false,
      streamActions: true,
      autoOpenOverlay: false,
      temperature: 0.2,
      imageModel: 'gemini-nano-banana-3',
      fallbackEnabled: true,
      fallbackModels: [],
    },
    proxyConfig: {
      enabled: false,
      endpointUrl: '',
      authToken: '',
      zeroDataRetention: true,
    },
    enterprisePolicy: {
      enabled: false,
      orgName: '',
      allowedDomains: [],
      blockedDomains: [],
      requireConfirmAllWrites: false,
      disableCloudAudio: false,
      enforceZeroKnowledgeVault: true,
    },
    customSystemPrompt: '',
  };
}
