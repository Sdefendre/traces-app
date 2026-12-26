import { create } from 'zustand';
import { electronAPI } from '../lib/electron-api';
import { BYO_AGENT_IDS, BYO_DEFAULT_MODEL, isByoAgentId, type ByoAgentId } from '../../shared/byo-agents';

export type ApiProvider = 'ollama' | 'openai' | 'anthropic' | 'xai' | 'google';
export type Provider = ApiProvider | ByoAgentId | 'chatgpt';
export { BYO_DEFAULT_MODEL, isByoAgentId };
export type { ByoAgentId };

export const VALID_PROVIDERS: readonly Provider[] = [
  'chatgpt',
  'ollama',
  'openai',
  'anthropic',
  'xai',
  'google',
  ...BYO_AGENT_IDS,
];

export function isValidProvider(value: unknown): value is Provider {
  return typeof value === 'string' && (VALID_PROVIDERS as readonly string[]).includes(value);
}

export const CHATGPT_AUTH_CHANGED_EVENT = 'traces:chatgpt-auth-changed';

export function hasConfiguredApiKeys(settings: AppSettings): boolean {
  return Object.values(settings.apiKeys).some((key) => key.trim().length > 0);
}

export type VoiceOption = 'alloy' | 'ash' | 'ballad' | 'coral' | 'echo' | 'sage' | 'shimmer' | 'verse';

export const ALL_VOICE_OPTIONS: VoiceOption[] = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'];

export type GrokVoiceOption = 'Ara' | 'Rex' | 'Sal' | 'Eve' | 'Leo';

export const ALL_GROK_VOICE_OPTIONS: GrokVoiceOption[] = ['Ara', 'Rex', 'Sal', 'Eve', 'Leo'];

export type VoiceProvider = 'openai' | 'grok';

export interface VoiceSettings {
  voiceProvider: VoiceProvider;
  voice: VoiceOption;
  grokVoice: GrokVoiceOption;
  autoPlayResponses: boolean;
}

export interface AppSettings {
  // AI
  apiKeys: { openai: string; anthropic: string; xai: string; google: string };
  enabledModels: {
    openai: string[];
    anthropic: string[];
    xai: string[];
    google: string[];
  };
  defaultProvider: Provider;
  defaultModel: string;
  ollamaEndpoint: string;
  customSystemPrompt: string;
  chatgptPlanConfirmed: boolean;

  // Voice
  voice: VoiceSettings;

  // Editor
  editorFontSize: number;
  spellCheck: boolean;
  editorLightMode: boolean;

  // Graph (the on-screen sliders; terrain extras stay session-only)
  graphVisual: {
    nodeSize: number;
    showLabels: boolean;
    lineThickness: number;
    autoRotate: boolean;
    rotateSpeed: number;
    lineColor: string;
    lowPowerMode: boolean;
  };

  // General
  startupBehavior: 'graph' | 'lastNote' | 'empty';
  lastNotePath: string | null;
  clearChatOnClose: boolean;
}

const ALL_OPENAI_MODELS = ['gpt-5.2', 'gpt-4o', 'gpt-4o-mini'];
const ALL_ANTHROPIC_MODELS = [
  'claude-opus-4-6',
  'claude-sonnet-4-6',
  'claude-sonnet-4-20250514',
  'claude-haiku-4-5-20251001',
];
const ALL_XAI_MODELS = ['grok-3-fast', 'grok-4-1-fast'];
const ALL_GOOGLE_MODELS = ['gemini-3-flash-preview', 'gemini-3.1-pro-preview', 'gemini-2.5-flash', 'gemini-2.5-pro'];

export const DEFAULT_SETTINGS: AppSettings = {
  apiKeys: { openai: '', anthropic: '', xai: '', google: '' },
  enabledModels: {
    openai: [...ALL_OPENAI_MODELS],
    anthropic: [...ALL_ANTHROPIC_MODELS],
    xai: [...ALL_XAI_MODELS],
    google: [...ALL_GOOGLE_MODELS],
  },
  defaultProvider: 'anthropic',
  defaultModel: 'claude-opus-4-6',
  ollamaEndpoint: 'http://localhost:11434',
  customSystemPrompt: '',
  chatgptPlanConfirmed: false,

  voice: { voiceProvider: 'openai', voice: 'verse', grokVoice: 'Ara', autoPlayResponses: true },

  editorFontSize: 14,
  spellCheck: false,
  editorLightMode: false,

  graphVisual: {
    nodeSize: 1.5,
    showLabels: true,
    lineThickness: 1,
    autoRotate: true,
    rotateSpeed: 0.15,
    lineColor: '#7b8cb3',
    lowPowerMode: false,
  },

  startupBehavior: 'graph',
  lastNotePath: null,
  clearChatOnClose: false,
};

export { ALL_OPENAI_MODELS, ALL_ANTHROPIC_MODELS, ALL_XAI_MODELS, ALL_GOOGLE_MODELS };

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  secretStorageWarning: string | null;
  loadSettings: () => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>, options?: { immediate?: boolean }) => void;
  setApiKey: (provider: keyof AppSettings['apiKeys'], key: string) => void;
  toggleModel: (provider: keyof AppSettings['enabledModels'], model: string) => void;
  setChatgptPlanConfirmed: (confirmed: boolean) => void;
}

const SAVE_DEBOUNCE_MS = 250;
const SECRET_STORAGE_META_KEY = 'secretStorage';
let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSavePayload: AppSettings | null = null;

function warningFromSaveResult(result: unknown): string | null | undefined {
  if (!result || typeof result !== 'object') return undefined;
  if (!('warning' in result)) return undefined;
  const warning = (result as { warning?: unknown }).warning;
  if (warning === null) return null;
  return typeof warning === 'string' ? warning : undefined;
}

function extractSecretStorageWarning(saved: Record<string, unknown>): {
  warning: string | null;
  settingsData: Record<string, unknown>;
} {
  const meta = saved[SECRET_STORAGE_META_KEY];
  const rest = { ...saved };
  delete rest[SECRET_STORAGE_META_KEY];
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return { warning: null, settingsData: rest };
  }
  const warning = (meta as { warning?: unknown }).warning;
  return {
    warning: typeof warning === 'string' ? warning : null,
    settingsData: rest,
  };
}

async function persistSettings(settings: AppSettings): Promise<void> {
  const result = await electronAPI.saveSettings(settings as unknown as Record<string, unknown>);
  const warning = warningFromSaveResult(result);
  if (warning !== undefined) {
    useSettingsStore.setState({ secretStorageWarning: warning });
  }
}

function logSaveFailure(err: unknown) {
  console.error('Failed to save settings:', err);
}

function scheduleSettingsSave(settings: AppSettings, immediate = false) {
  pendingSavePayload = settings;
  if (pendingSaveTimer !== null) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  if (immediate) {
    const payload = pendingSavePayload;
    pendingSavePayload = null;
    persistSettings(payload).catch(logSaveFailure);
    return;
  }
  pendingSaveTimer = setTimeout(() => {
    pendingSaveTimer = null;
    if (!pendingSavePayload) return;
    const payload = pendingSavePayload;
    pendingSavePayload = null;
    persistSettings(payload).catch(logSaveFailure);
  }, SAVE_DEBOUNCE_MS);
}

/** Flush any debounced settings write to disk immediately (e.g. before quit or reload). */
export async function flushPendingSettingsSave(): Promise<void> {
  if (pendingSaveTimer !== null) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  if (!pendingSavePayload) return;
  const payload = pendingSavePayload;
  pendingSavePayload = null;
  await persistSettings(payload);
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: { ...DEFAULT_SETTINGS },
  loaded: false,
  secretStorageWarning: null,

  loadSettings: async () => {
    await flushPendingSettingsSave();
    const saved = await electronAPI.loadSettings();
    const { warning, settingsData } = extractSecretStorageWarning(saved ?? {});
    if (settingsData && Object.keys(settingsData).length > 0) {
      const merged = { ...DEFAULT_SETTINGS, ...settingsData } as AppSettings;
      // Deep merge nested objects
      if (settingsData.apiKeys) {
        merged.apiKeys = { ...DEFAULT_SETTINGS.apiKeys, ...settingsData.apiKeys as Record<string, string> };
      }
      if (settingsData.enabledModels) {
        merged.enabledModels = { ...DEFAULT_SETTINGS.enabledModels, ...settingsData.enabledModels as Record<string, string[]> };
      }
      if (settingsData.voice) {
        merged.voice = { ...DEFAULT_SETTINGS.voice, ...settingsData.voice as VoiceSettings };
      }
      if (settingsData.graphVisual) {
        merged.graphVisual = {
          ...DEFAULT_SETTINGS.graphVisual,
          ...settingsData.graphVisual as AppSettings['graphVisual'],
        };
      }
      if (!isValidProvider(merged.defaultProvider)) {
        merged.defaultProvider = DEFAULT_SETTINGS.defaultProvider;
        merged.defaultModel = DEFAULT_SETTINGS.defaultModel;
      }
      merged.chatgptPlanConfirmed = Boolean(merged.chatgptPlanConfirmed);
      set({ settings: merged, loaded: true, secretStorageWarning: warning });
    } else {
      set({ loaded: true, secretStorageWarning: warning });
    }
  },

  updateSettings: (partial, options) => {
    const current = get().settings;
    const updated = { ...current, ...partial };
    set({ settings: updated });
    scheduleSettingsSave(updated, options?.immediate);
  },

  setApiKey: (provider, key) => {
    const current = get().settings;
    const updated = {
      ...current,
      apiKeys: { ...current.apiKeys, [provider]: key },
    };
    set({ settings: updated });
    scheduleSettingsSave(updated);
  },

  toggleModel: (provider, model) => {
    const current = get().settings;
    const models = current.enabledModels[provider];
    const updated = models.includes(model)
      ? models.filter((m) => m !== model)
      : [...models, model];
    const newSettings: AppSettings = {
      ...current,
      enabledModels: { ...current.enabledModels, [provider]: updated },
    };
    // Disabling the model that is currently the default would leave <select>s pointing
    // at a value with no option, so fall back to the first model still enabled.
    if (current.defaultProvider === provider && !updated.includes(current.defaultModel)) {
      newSettings.defaultModel = updated[0] ?? '';
    }
    set({ settings: newSettings });
    scheduleSettingsSave(newSettings);
  },

  setChatgptPlanConfirmed: (confirmed) => {
    const current = get().settings;
    const updated: AppSettings = { ...current, chatgptPlanConfirmed: confirmed };
    set({ settings: updated });
    scheduleSettingsSave(updated, true);
  },
}));

/** Enabled models for a provider; ChatGPT, BYO agents, and Ollama are not gated by the enabled list. */
export function getEnabledModelsFor(settings: AppSettings, provider: Provider): string[] | null {
  switch (provider) {
    case 'openai':
    case 'anthropic':
    case 'xai':
    case 'google':
      return settings.enabledModels[provider];
    case 'ollama':
    case 'chatgpt':
      return null;
    default:
      if (isByoAgentId(provider)) return null;
      return assertNever(provider);
  }
}

/** Pick a valid default model when switching the default provider in Settings. */
export function resolveDefaultModelForProvider(
  settings: AppSettings,
  nextProvider: Provider,
  chatgptModels?: readonly { slug: string }[],
): string {
  if (isByoAgentId(nextProvider)) return BYO_DEFAULT_MODEL;
  if (nextProvider === 'chatgpt') {
    if (chatgptModels && chatgptModels.length > 0) {
      return chatgptModels.some((m) => m.slug === settings.defaultModel)
        ? settings.defaultModel
        : chatgptModels[0].slug;
    }
    return '';
  }
  const enabled = getEnabledModelsFor(settings, nextProvider);
  if (enabled === null) return '';
  return enabled.includes(settings.defaultModel) ? settings.defaultModel : (enabled[0] ?? '');
}

function assertNever(value: never): never {
  throw new Error(`Unhandled provider: ${String(value)}`);
}
