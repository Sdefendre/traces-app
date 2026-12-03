'use client';

import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { useGraphStore } from '@/stores/graph-store';
import { useUIStore } from '@/stores/ui-store';
import {
  useSettingsStore,
  ALL_OPENAI_MODELS,
  ALL_ANTHROPIC_MODELS,
  ALL_XAI_MODELS,
  ALL_GOOGLE_MODELS,
  ALL_VOICE_OPTIONS,
  ALL_GROK_VOICE_OPTIONS,
} from '@/stores/settings-store';
import type { VoiceOption, GrokVoiceOption, VoiceProvider } from '@/stores/settings-store';
import {
  isByoAgentId,
  resolveDefaultModelForProvider,
  hasConfiguredApiKeys,
  CHATGPT_AUTH_CHANGED_EVENT,
  type Provider,
} from '@/stores/settings-store';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { X, Eye, EyeOff, Bot, Type, GitBranch, Cog, ExternalLink, Loader2, LogOut, UserPlus } from 'lucide-react';
import { electronAPI } from '@/lib/electron-api';
import { BYO_AGENTS, BYO_AGENT_IDS, type ByoAgentId, type ByoAgentStatus } from '../../../shared/byo-agents';
import {
  CHATGPT_USAGE_URL,
  EMPTY_CHATGPT_STATUS,
  type ChatGptAccountSummary,
  type ChatGptAuthStatus,
  type ChatGptModelInfo,
} from '../../../shared/chatgpt-auth';
import { useVaultStore } from '@/stores/vault-store';

function ChatGptLogo({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
    </svg>
  );
}

function formatChatGptAccountLabel(account: ChatGptAccountSummary): string {
  return account.email || account.name || account.clientId.slice(0, 12);
}

// ---------------------------------------------------------------------------
// Shared row components — accessible labels + focus-visible rings
// ---------------------------------------------------------------------------

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-between items-center">
        <label htmlFor={id} className="text-sm text-zinc-300">
          {label}
        </label>
        <span className="text-sm tabular-nums text-zinc-100 font-medium">
          {step >= 1 ? value.toFixed(0) : value.toFixed(step < 0.1 ? 2 : 1)}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full h-1.5 appearance-none rounded-full cursor-pointer accent-[#6366f1] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        style={{ background: 'rgba(255,255,255,0.1)' }}
      />
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex justify-between items-center py-2">
      <label htmlFor={id} className="text-sm text-zinc-300 cursor-pointer">
        {label}
      </label>
      <Switch id={id} aria-label={label} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-xs uppercase tracking-widest font-semibold text-zinc-500 mb-4 mt-1">
      {children}
    </h3>
  );
}

// ---------------------------------------------------------------------------
// Password input with show/hide
// ---------------------------------------------------------------------------

function ApiKeyInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  const id = useId();

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm text-zinc-400">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={`Enter ${label} API key`}
          className="flex-1 text-sm rounded-lg px-4 py-3 bg-white/[0.05] border border-white/[0.1] text-zinc-100 placeholder:text-zinc-600 focus-visible:outline-none focus-visible:border-[#6366f1]/60 focus-visible:ring-1 focus-visible:ring-ring transition-all"
        />
        <button
          type="button"
          onClick={() => setVisible(!visible)}
          aria-label={visible ? `Hide ${label} API key` : `Show ${label} API key`}
          aria-pressed={visible}
          title={visible ? 'Hide key' : 'Show key'}
          className="flex items-center justify-center size-9 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {visible ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Model labels
// ---------------------------------------------------------------------------

const MODEL_LABELS: Record<string, string> = {
  'claude-opus-4-6': 'Opus 4.6',
  'claude-sonnet-4-6': 'Sonnet 4.6',
  'claude-sonnet-4-20250514': 'Sonnet 4',
  'claude-haiku-4-5-20251001': 'Haiku 4.5',
  'gpt-5.2': 'GPT-5.2',
  'gpt-4o': 'GPT-4o',
  'gpt-4o-mini': 'GPT-4o Mini',
  'grok-3-fast': 'Grok 3 Fast',
  'grok-4-1-fast': 'Grok 4.1 Fast',
  'gemini-3-flash-preview': 'Gemini 3 Flash',
  'gemini-3.1-pro-preview': 'Gemini 3.1 Pro',
  'gemini-2.5-flash': 'Gemini 2.5 Flash',
  'gemini-2.5-pro': 'Gemini 2.5 Pro',
};

// ---------------------------------------------------------------------------
// Section navigation
// ---------------------------------------------------------------------------

type Section = 'ai' | 'editor' | 'graph' | 'general';

const SECTIONS: { id: Section; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'ai', label: 'AI & Models', icon: Bot },
  { id: 'editor', label: 'Editor', icon: Type },
  { id: 'graph', label: 'Graph', icon: GitBranch },
  { id: 'general', label: 'General', icon: Cog },
];

// ---------------------------------------------------------------------------
// Model checklist for a provider
// ---------------------------------------------------------------------------

function statusTone(
  status: ByoAgentStatus | undefined,
  busy: boolean,
): { label: string; className: string } {
  if (!status) return { label: busy ? 'Checking…' : 'Unavailable', className: busy ? 'text-zinc-500' : 'text-red-400' };
  if (status.signedIn) return { label: 'Signed in', className: 'text-emerald-400' };
  if (status.installed) return { label: 'Installed, not signed in', className: 'text-amber-400' };
  return { label: 'Not installed', className: 'text-red-400' };
}

function AgentSignInCard({
  id,
  status,
  busy,
  onRecheck,
  onSignIn,
}: {
  id: ByoAgentId;
  status: ByoAgentStatus | undefined;
  busy: boolean;
  onRecheck: () => void;
  onSignIn: () => void;
}) {
  const def = BYO_AGENTS[id];
  const tone = statusTone(status, busy);

  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="text-sm font-medium text-zinc-100">{def.label}</h4>
          {status && !status.installed && (
            <p className="text-xs text-zinc-500 mt-1">{def.installHint}</p>
          )}
        </div>
        <span className={`text-xs font-medium whitespace-nowrap ${tone.className}`}>{tone.label}</span>
      </div>
      {status?.detail && (
        <p className="text-xs text-zinc-500 font-mono break-words">{status.detail}</p>
      )}
      {!status?.signedIn && (
        <p className="text-xs text-zinc-500 font-mono">{def.loginCommand}</p>
      )}
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={busy || !status?.installed}
          onClick={onSignIn}
          className="text-sm px-3 py-1.5 rounded-lg border border-white/[0.1] hover:bg-white/[0.06]"
        >
          Sign in
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={onRecheck}
          className="text-sm px-3 py-1.5 rounded-lg border border-white/[0.1] hover:bg-white/[0.06]"
        >
          Recheck
        </Button>
      </div>
    </div>
  );
}

function ModelChecklist({
  allModels,
  enabledModels,
  onToggle,
}: {
  allModels: string[];
  enabledModels: string[];
  onToggle: (model: string) => void;
}) {
  return (
    <div className="space-y-2.5 pl-1">
      {allModels.map((m) => (
        <label key={m} className="flex items-center gap-3 cursor-pointer group">
          <input
            type="checkbox"
            checked={enabledModels.includes(m)}
            onChange={() => onToggle(m)}
            className="rounded border-white/20 bg-white/[0.04] accent-[#6366f1] size-4 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
          <span className="text-sm text-zinc-300 group-hover:text-zinc-100 transition-colors">
            {MODEL_LABELS[m] || m}
          </span>
          <span className="text-xs text-zinc-600 font-mono ml-auto">{m}</span>
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Styled input wrapper
// ---------------------------------------------------------------------------
const inputClass =
  'w-full text-sm rounded-lg px-4 py-3 bg-white/[0.05] border border-white/[0.1] text-zinc-100 placeholder:text-zinc-600 focus-visible:outline-none focus-visible:border-[#6366f1]/60 focus-visible:ring-1 focus-visible:ring-ring transition-all';

const selectClass =
  'w-full text-sm rounded-lg px-4 py-3 bg-white/[0.05] border border-white/[0.1] text-zinc-100 focus-visible:outline-none focus-visible:border-[#6366f1]/60 focus-visible:ring-1 focus-visible:ring-ring cursor-pointer appearance-none';

// ---------------------------------------------------------------------------
// SettingsPanel (full-screen overlay)
// ---------------------------------------------------------------------------

export function SettingsPanel() {
  // Granular selectors so unrelated store updates (e.g. graph zoom) never re-render Settings
  const graphSettings = useGraphStore((s) => s.settings);
  const updateGraphSettings = useGraphStore((s) => s.updateSettings);
  const toggleSettings = useUIStore((s) => s.toggleSettings);
  const editorLightMode = useUIStore((s) => s.editorLightMode);
  const toggleEditorTheme = useUIStore((s) => s.toggleEditorTheme);
  const settings = useSettingsStore((s) => s.settings);
  const secretStorageWarning = useSettingsStore((s) => s.secretStorageWarning);
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const setApiKey = useSettingsStore((s) => s.setApiKey);
  const toggleModel = useSettingsStore((s) => s.toggleModel);
  const vaultName = useVaultStore((s) => s.vaultName);

  const [activeSection, setActiveSection] = useState<Section>('ai');
  const [vaultPath, setVaultPath] = useState<string>('');
  const [apiKeysSavedAt, setApiKeysSavedAt] = useState<number | null>(null);
  const [byoStatuses, setByoStatuses] = useState<Partial<Record<ByoAgentId, ByoAgentStatus>>>({});
  const [byoBusy, setByoBusy] = useState(false);
  const [byoMessage, setByoMessage] = useState<string | null>(null);
  const [chatgptStatus, setChatgptStatus] = useState<ChatGptAuthStatus>(EMPTY_CHATGPT_STATUS);
  const [chatgptModels, setChatgptModels] = useState<ChatGptModelInfo[]>([]);
  const [chatgptSigningIn, setChatgptSigningIn] = useState(false);
  const [chatgptBusy, setChatgptBusy] = useState(false);
  const [chatgptNotice, setChatgptNotice] = useState<{
    tone: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const chatgptAccountSelectId = useId();
  const ollamaEndpointId = useId();
  const defaultProviderId = useId();
  const defaultModelId = useId();
  const systemPromptId = useId();
  const voiceProviderId = useId();
  const voiceSelectId = useId();
  const lineColorId = useId();
  const startupBehaviorId = useId();

  // Focus dialog controls on open and restore previous focus on close
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    return () => {
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const refreshByoStatuses = useCallback(async () => {
    setByoBusy(true);
    try {
      const list = await electronAPI.getByoAgentStatuses();
      const next: Partial<Record<ByoAgentId, ByoAgentStatus>> = {};
      for (const status of list) next[status.id] = status;
      setByoStatuses(next);
    } catch (error) {
      setByoMessage(error instanceof Error ? error.message : 'Could not check agent sign-in.');
    } finally {
      setByoBusy(false);
    }
  }, []);

  const refreshChatGptStatus = useCallback(async () => {
    try {
      const status = await electronAPI.getChatGptStatus();
      setChatgptStatus(status);
      if (status.signedIn && status.planUsageEnabled) {
        const models = await electronAPI.listChatGptModels();
        setChatgptModels(models);
      } else {
        setChatgptModels([]);
      }
    } catch (error) {
      setChatgptNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Could not check ChatGPT sign-in.',
      });
    }
  }, []);

  useEffect(() => {
    if (activeSection !== 'ai') return;
    void refreshByoStatuses();
    void refreshChatGptStatus();
  }, [activeSection, refreshByoStatuses, refreshChatGptStatus]);

  useEffect(() => {
    const handleAuthChanged = () => {
      void refreshChatGptStatus();
    };
    window.addEventListener(CHATGPT_AUTH_CHANGED_EVENT, handleAuthChanged);
    return () => window.removeEventListener(CHATGPT_AUTH_CHANGED_EVENT, handleAuthChanged);
  }, [refreshChatGptStatus]);

  const handleChatGptSignIn = async (clientId?: string) => {
    setChatgptSigningIn(true);
    setChatgptNotice(null);
    try {
      const res = await electronAPI.signInWithChatGpt(clientId ? { clientId } : undefined);
      setChatgptStatus(res.status);
      if (res.ok) {
        const models =
          res.models && res.models.length > 0
            ? res.models
            : res.status.planUsageEnabled
              ? await electronAPI.listChatGptModels()
              : [];
        setChatgptModels(models);
        if (res.status.planUsageEnabled) {
          const currentSettings = useSettingsStore.getState().settings;
          let successText = 'Signed in with ChatGPT.';
          if (!hasConfiguredApiKeys(currentSettings)) {
            updateSettings({
              defaultProvider: 'chatgpt',
              defaultModel: models[0]?.slug ?? '',
            });
            successText = 'Signed in. Default provider set to ChatGPT.';
          }
          setChatgptNotice(
            res.warning
              ? { tone: 'warning', text: `${successText} ${res.warning}` }
              : { tone: 'success', text: successText },
          );
        } else {
          setChatgptNotice({
            tone: 'error',
            text: res.status.detail || 'Signed in, but ChatGPT plan usage is not enabled on this account.',
          });
        }
        window.dispatchEvent(new CustomEvent(CHATGPT_AUTH_CHANGED_EVENT));
      } else {
        setChatgptNotice({ tone: 'error', text: res.error || 'ChatGPT sign-in failed.' });
      }
    } catch (error) {
      setChatgptNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : 'ChatGPT sign-in failed.',
      });
    } finally {
      setChatgptSigningIn(false);
    }
  };

  const handleChatGptSignOut = async (clientId?: string) => {
    setChatgptBusy(true);
    setChatgptNotice(null);
    try {
      const res = await electronAPI.signOutChatGpt(clientId);
      setChatgptStatus(res.status);
      if (res.status.signedIn && res.status.planUsageEnabled) {
        const models = await electronAPI.listChatGptModels();
        setChatgptModels(models);
      } else {
        setChatgptModels([]);
        const currentSettings = useSettingsStore.getState().settings;
        if (currentSettings.defaultProvider === 'chatgpt') {
          updateSettings({
            defaultProvider: 'anthropic',
            defaultModel: resolveDefaultModelForProvider(currentSettings, 'anthropic'),
          });
        }
      }
      if (!res.ok && res.detail) {
        setChatgptNotice({ tone: 'error', text: res.detail });
      }
      window.dispatchEvent(new CustomEvent(CHATGPT_AUTH_CHANGED_EVENT));
    } catch (error) {
      setChatgptNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Sign-out failed.',
      });
    } finally {
      setChatgptBusy(false);
    }
  };

  const handleChatGptSwitchAccount = async (clientId: string) => {
    setChatgptBusy(true);
    setChatgptNotice(null);
    try {
      const next = await electronAPI.switchChatGptAccount(clientId);
      setChatgptStatus(next);
      if (next.signedIn && next.planUsageEnabled) {
        const models = await electronAPI.listChatGptModels();
        setChatgptModels(models);
        const currentSettings = useSettingsStore.getState().settings;
        if (
          currentSettings.defaultProvider === 'chatgpt' &&
          models.length > 0 &&
          !models.some((m) => m.slug === currentSettings.defaultModel)
        ) {
          updateSettings({ defaultModel: models[0].slug });
        }
      } else {
        setChatgptModels([]);
      }
      window.dispatchEvent(new CustomEvent(CHATGPT_AUTH_CHANGED_EVENT));
    } catch (error) {
      setChatgptNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Could not switch ChatGPT account.',
      });
    } finally {
      setChatgptBusy(false);
    }
  };

  const handleByoSignIn = async (id: ByoAgentId) => {
    setByoBusy(true);
    setByoMessage(null);
    try {
      const result = await electronAPI.startByoAgentLogin(id);
      setByoMessage(result.detail);
    } catch (error) {
      setByoMessage(error instanceof Error ? error.message : 'Sign-in failed.');
    } finally {
      setByoBusy(false);
    }
  };

  // Clear "Saved" indicator after 2 seconds
  useEffect(() => {
    if (apiKeysSavedAt == null) return;
    const t = setTimeout(() => setApiKeysSavedAt(null), 2000);
    return () => clearTimeout(t);
  }, [apiKeysSavedAt]);

  const handleSetApiKey = (provider: keyof typeof settings.apiKeys, key: string) => {
    setApiKey(provider, key);
    setApiKeysSavedAt(Date.now());
  };

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        toggleSettings();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSettings]);

  useEffect(() => {
    let cancelled = false;
    electronAPI.getVaultPath().then((p) => {
      if (!cancelled && p) setVaultPath(p);
    });
    return () => {
      cancelled = true;
    };
  }, [vaultName]);

  const handleChangeVault = async () => {
    // Use the vault store so the file tree, graph, and open tabs refresh too.
    await useVaultStore.getState().openFolder();
    const p = await electronAPI.getVaultPath();
    if (p) setVaultPath(p);
  };

  const persistGraph = (partial: Parameters<typeof updateGraphSettings>[0]) => {
    updateGraphSettings(partial);
    const next = useGraphStore.getState().settings;
    updateSettings({
      graphVisual: {
        nodeSize: next.nodeSize,
        showLabels: next.showLabels,
        lineThickness: next.lineThickness,
        autoRotate: next.autoRotate,
        rotateSpeed: next.rotateSpeed,
        lineColor: next.lineColor,
        lowPowerMode: next.lowPowerMode,
      },
    });
  };

  const showChatGptProvider =
    (chatgptStatus.signedIn && chatgptStatus.planUsageEnabled) || settings.defaultProvider === 'chatgpt';

  const providerOptions: { value: Provider; label: string }[] = [
    ...(showChatGptProvider ? [{ value: 'chatgpt' as const, label: 'ChatGPT' }] : []),
    { value: 'codex', label: 'Codex (signed-in CLI)' },
    { value: 'grok-cli', label: 'Grok CLI (signed-in CLI)' },
    { value: 'claude', label: 'Claude (signed-in CLI)' },
    { value: 'ollama', label: 'Ollama (Local)' },
    { value: 'anthropic', label: 'Anthropic' },
    { value: 'openai', label: 'OpenAI' },
    { value: 'google', label: 'Google' },
    { value: 'xai', label: 'xAI' },
  ];

  const defaultProviderModels: { value: string; label: string }[] =
    settings.defaultProvider === 'chatgpt'
      ? chatgptModels.map((m) => ({ value: m.slug, label: m.displayName }))
      : settings.defaultProvider === 'ollama' || isByoAgentId(settings.defaultProvider)
        ? []
        : (settings.enabledModels[settings.defaultProvider] || []).map((m) => ({
            value: m,
            label: MODEL_LABELS[m] || m,
          }));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-dialog-title"
      className="fixed inset-0 z-[200] flex"
      style={{ backgroundColor: '#08080c' }}
    >
      {/* Titlebar drag area */}
      <div className="fixed top-0 left-0 right-0 h-8 titlebar-drag z-[210]" />

      {/* ---- Sidebar nav ---- */}
      <div
        className="flex flex-col w-[260px] flex-shrink-0 pb-6"
        style={{ borderRight: '1px solid rgba(255,255,255,0.06)', paddingLeft: 'var(--titlebar-safe-left)' }}
      >
        {/* Title — well below macOS traffic lights */}
        <div className="pr-4 mb-8" style={{ marginTop: 52 }}>
          <h1 id="settings-dialog-title" className="text-lg font-semibold text-zinc-100 tracking-tight">
            Settings
          </h1>
        </div>

        <nav aria-label="Settings sections" className="flex-1 pr-3 space-y-1">
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            const active = activeSection === s.id;
            return (
              <button
                key={s.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveSection(s.id)}
                className={`flex items-center gap-3 w-full px-4 py-2.5 rounded-xl text-[13px] font-medium transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                  active
                    ? 'bg-white/[0.1] text-zinc-100 shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="size-4" />
                {s.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* ---- Content area ---- */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header bar */}
        <div
          className="flex items-center justify-between pl-[var(--titlebar-safe-left)] pr-6 pb-5"
          style={{ paddingTop: 52, borderBottom: '1px solid rgba(255,255,255,0.06)' }}
        >
          <h2 className="text-xl font-semibold text-zinc-100 tracking-tight">
            {SECTIONS.find((s) => s.id === activeSection)?.label}
          </h2>
          <Button
            ref={closeButtonRef}
            variant="ghost"
            size="icon-xs"
            onClick={toggleSettings}
            title="Close settings (Esc)"
            aria-label="Close settings"
            className="titlebar-no-drag text-zinc-500 hover:text-zinc-100 size-8"
          >
            <X className="size-5" aria-hidden="true" />
          </Button>
        </div>

        {/* Scrollable content — centered with max-w */}
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-2xl px-12 py-10 space-y-10">
            {/* ============ AI & Models ============ */}
            {activeSection === 'ai' && (
              <>
                {secretStorageWarning && (
                  <p
                    role="alert"
                    className="text-sm text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-xl px-4 py-3"
                  >
                    {secretStorageWarning}
                  </p>
                )}

                {/* ChatGPT (Sign in with ChatGPT) */}
                <div>
                  <SectionHeader>ChatGPT</SectionHeader>
                  <div className="rounded-xl border border-white/[0.1] bg-white/[0.03] px-5 py-4 space-y-4">
                    {chatgptStatus.signedIn ? (
                      <>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="inline-block size-2 rounded-full bg-emerald-400 shrink-0"
                              aria-hidden="true"
                            />
                            <ChatGptLogo className="size-4 text-zinc-100 shrink-0" />
                            <span className="text-sm font-medium text-zinc-100 truncate">
                              {chatgptStatus.activeAccount
                                ? formatChatGptAccountLabel(chatgptStatus.activeAccount)
                                : 'ChatGPT account'}
                            </span>
                          </div>
                          {chatgptStatus.planUsageEnabled ? (
                            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 whitespace-nowrap shrink-0">
                              ChatGPT plan active
                            </span>
                          ) : (
                            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/25 whitespace-nowrap shrink-0">
                              Identity only
                            </span>
                          )}
                        </div>

                        {!chatgptStatus.planUsageEnabled && (
                          <p role="alert" className="text-xs text-amber-300/90">
                            {chatgptStatus.detail ||
                              'This account is signed in without ChatGPT plan usage access. Sign in again to grant plan access.'}
                          </p>
                        )}

                        {chatgptStatus.accounts.length > 1 && (
                          <div className="flex flex-col gap-1.5">
                            <label htmlFor={chatgptAccountSelectId} className="text-xs text-zinc-400">
                              Active account
                            </label>
                            <select
                              id={chatgptAccountSelectId}
                              value={chatgptStatus.activeClientId ?? ''}
                              disabled={chatgptBusy || chatgptSigningIn}
                              onChange={(e) => void handleChatGptSwitchAccount(e.target.value)}
                              className="w-full text-xs rounded-lg px-3 py-2 bg-white/[0.05] border border-white/[0.1] text-zinc-100 focus-visible:outline-none focus-visible:border-[#6366f1]/60 focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                            >
                              {chatgptStatus.accounts.map((acc) => (
                                <option key={acc.clientId} value={acc.clientId}>
                                  {formatChatGptAccountLabel(acc)}
                                  {acc.signedIn ? '' : ' (signed out)'}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={chatgptBusy || chatgptSigningIn}
                            onClick={() => void electronAPI.openExternal(CHATGPT_USAGE_URL)}
                            className="text-xs px-3 py-1.5 rounded-lg border border-white/[0.1] text-zinc-200 hover:bg-white/[0.06]"
                          >
                            Manage usage
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={chatgptBusy || chatgptSigningIn}
                            onClick={() => void handleChatGptSignIn()}
                            className="text-xs px-3 py-1.5 rounded-lg border border-white/[0.1] text-zinc-200 hover:bg-white/[0.06]"
                          >
                            {chatgptSigningIn ? (
                              <>
                                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                                Waiting for browser…
                              </>
                            ) : (
                              <>
                                <UserPlus className="size-3" aria-hidden="true" />
                                Add account
                              </>
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={chatgptBusy || chatgptSigningIn}
                            onClick={() => void handleChatGptSignOut(chatgptStatus.activeClientId ?? undefined)}
                            className="text-xs px-3 py-1.5 rounded-lg border border-white/[0.1] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
                          >
                            <LogOut className="size-3" aria-hidden="true" />
                            Sign out
                          </Button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            disabled={chatgptSigningIn || chatgptBusy}
                            onClick={() =>
                              void handleChatGptSignIn(
                                chatgptStatus.accounts.length > 0
                                  ? (chatgptStatus.activeClientId ?? chatgptStatus.accounts[0].clientId)
                                  : undefined,
                              )
                            }
                            className="inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg text-sm font-medium bg-white text-zinc-950 hover:bg-zinc-200 active:bg-zinc-300 disabled:opacity-60 disabled:pointer-events-none transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {chatgptSigningIn ? (
                              <>
                                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                                Waiting for browser…
                              </>
                            ) : (
                              <>
                                <ChatGptLogo className="size-4" />
                                Continue with ChatGPT
                              </>
                            )}
                          </button>

                          {chatgptStatus.accounts.length > 0 && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={chatgptSigningIn || chatgptBusy}
                              onClick={() => void handleChatGptSignIn()}
                              className="text-xs px-3 py-2 rounded-lg border border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                            >
                              Use another account
                            </Button>
                          )}
                        </div>

                        {chatgptStatus.accounts.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {chatgptStatus.accounts.map((acc) => (
                              <button
                                key={acc.clientId}
                                type="button"
                                disabled={chatgptSigningIn || chatgptBusy}
                                onClick={() => void handleChatGptSignIn(acc.clientId)}
                                aria-label={`Sign in again as ${formatChatGptAccountLabel(acc)}`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs text-zinc-300 bg-white/[0.05] border border-white/[0.1] hover:bg-white/[0.1] hover:text-zinc-100 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                              >
                                <ChatGptLogo className="size-3 text-zinc-400" />
                                <span className="max-w-[200px] truncate">{formatChatGptAccountLabel(acc)}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}

                    {chatgptNotice && (
                      <p
                        role={chatgptNotice.tone === 'error' || chatgptNotice.tone === 'warning' ? 'alert' : 'status'}
                        className={`text-xs ${
                          chatgptNotice.tone === 'error'
                            ? 'text-red-400'
                            : chatgptNotice.tone === 'warning'
                              ? 'text-amber-300'
                              : 'text-emerald-400'
                        }`}
                      >
                        {chatgptNotice.text}
                      </p>
                    )}
                  </div>
                </div>

                <div className="border-t border-white/[0.04]" />

                {/* Bring-your-own agents */}
                <div>
                  <SectionHeader>Bring your own agent</SectionHeader>
                  <div className="space-y-3">
                    {BYO_AGENT_IDS.map((id) => (
                      <AgentSignInCard
                        key={id}
                        id={id}
                        status={byoStatuses[id]}
                        busy={byoBusy}
                        onRecheck={() => void refreshByoStatuses()}
                        onSignIn={() => void handleByoSignIn(id)}
                      />
                    ))}
                  </div>
                  {byoMessage && (
                    <p role="status" className="text-xs text-zinc-400 mt-3">{byoMessage}</p>
                  )}
                </div>

                <div className="border-t border-white/[0.04]" />

                {/* API Keys */}
                <div>
                  <div className="flex items-center gap-3 mb-4">
                    <SectionHeader>API Keys</SectionHeader>
                    {apiKeysSavedAt != null && !secretStorageWarning && (
                      <span role="status" className="text-xs text-emerald-400 font-medium">Saved</span>
                    )}
                  </div>
                  <div className="space-y-4">
                    <ApiKeyInput
                      label="Anthropic"
                      value={settings.apiKeys.anthropic}
                      onChange={(v) => handleSetApiKey('anthropic', v)}
                    />
                    <ApiKeyInput
                      label="OpenAI"
                      value={settings.apiKeys.openai}
                      onChange={(v) => handleSetApiKey('openai', v)}
                    />
                    <ApiKeyInput
                      label="Google"
                      value={settings.apiKeys.google}
                      onChange={(v) => handleSetApiKey('google', v)}
                    />
                    <ApiKeyInput
                      label="xAI"
                      value={settings.apiKeys.xai}
                      onChange={(v) => handleSetApiKey('xai', v)}
                    />
                  </div>
                </div>

                {/* Divider */}
                <div className="border-t border-white/[0.04]" />

                {/* Ollama endpoint */}
                <div>
                  <SectionHeader>Ollama</SectionHeader>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={ollamaEndpointId} className="text-sm text-zinc-400">
                      Endpoint URL
                    </label>
                    <input
                      id={ollamaEndpointId}
                      type="text"
                      value={settings.ollamaEndpoint}
                      onChange={(e) => updateSettings({ ollamaEndpoint: e.target.value })}
                      placeholder="http://localhost:11434"
                      className={inputClass}
                    />
                  </div>
                </div>

                {/* Divider */}
                <div className="border-t border-white/[0.04]" />

                {/* Enabled models per provider */}
                <div>
                  <SectionHeader>Enabled Models</SectionHeader>
                  <div className="space-y-6">
                    <div>
                      <h4 className="text-sm font-medium text-zinc-200 mb-3">Anthropic</h4>
                      <ModelChecklist
                        allModels={ALL_ANTHROPIC_MODELS}
                        enabledModels={settings.enabledModels.anthropic}
                        onToggle={(m) => toggleModel('anthropic', m)}
                      />
                    </div>
                    <div>
                      <h4 className="text-sm font-medium text-zinc-200 mb-3">OpenAI</h4>
                      <ModelChecklist
                        allModels={ALL_OPENAI_MODELS}
                        enabledModels={settings.enabledModels.openai}
                        onToggle={(m) => toggleModel('openai', m)}
                      />
                    </div>
                    <div>
                      <h4 className="text-sm font-medium text-zinc-200 mb-3">Google</h4>
                      <ModelChecklist
                        allModels={ALL_GOOGLE_MODELS}
                        enabledModels={settings.enabledModels.google}
                        onToggle={(m) => toggleModel('google', m)}
                      />
                    </div>
                    <div>
                      <h4 className="text-sm font-medium text-zinc-200 mb-3">xAI</h4>
                      <ModelChecklist
                        allModels={ALL_XAI_MODELS}
                        enabledModels={settings.enabledModels.xai}
                        onToggle={(m) => toggleModel('xai', m)}
                      />
                    </div>
                  </div>
                </div>

                {/* Divider */}
                <div className="border-t border-white/[0.04]" />

                {/* Default provider & model */}
                <div>
                  <SectionHeader>Defaults</SectionHeader>
                  <div className="space-y-4">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={defaultProviderId} className="text-sm text-zinc-400">
                        Default Provider
                      </label>
                      <select
                        id={defaultProviderId}
                        value={settings.defaultProvider}
                        onChange={(e) => {
                          const next = e.target.value as Provider;
                          updateSettings({
                            defaultProvider: next,
                            defaultModel: resolveDefaultModelForProvider(settings, next, chatgptModels),
                          });
                        }}
                        className={selectClass}
                      >
                        {providerOptions.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {settings.defaultProvider !== 'ollama' && defaultProviderModels.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor={defaultModelId} className="text-sm text-zinc-400">
                          Default Model
                        </label>
                        <select
                          id={defaultModelId}
                          value={settings.defaultModel}
                          onChange={(e) => updateSettings({ defaultModel: e.target.value })}
                          className={selectClass}
                        >
                          {defaultProviderModels.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {settings.defaultProvider !== 'ollama' &&
                      settings.defaultProvider !== 'chatgpt' &&
                      !isByoAgentId(settings.defaultProvider) &&
                      defaultProviderModels.length === 0 && (
                        <p role="alert" className="text-sm text-amber-300/90">
                          No models are enabled for this provider. Enable one under Enabled Models above, or pick a
                          different default provider — chat will fall back to another provider until you do.
                        </p>
                      )}
                  </div>
                </div>

                {/* Divider */}
                <div className="border-t border-white/[0.04]" />

                {/* Custom system prompt */}
                <div>
                  <SectionHeader>System Prompt</SectionHeader>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={systemPromptId} className="sr-only">
                      System Prompt
                    </label>
                    <textarea
                      id={systemPromptId}
                      value={settings.customSystemPrompt}
                      onChange={(e) => updateSettings({ customSystemPrompt: e.target.value })}
                      placeholder="e.g. Always respond in French..."
                      rows={4}
                      className="w-full text-sm rounded-lg px-4 py-3 bg-white/[0.05] border border-white/[0.1] text-zinc-100 placeholder:text-zinc-600 focus-visible:outline-none focus-visible:border-[#6366f1]/60 focus-visible:ring-1 focus-visible:ring-ring transition-all resize-y leading-relaxed"
                    />
                  </div>
                </div>

                {/* Divider */}
                <div className="border-t border-white/[0.04]" />

                {/* Voice settings */}
                <div>
                  <SectionHeader>Voice</SectionHeader>
                  <div className="space-y-5">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={voiceProviderId} className="text-sm text-zinc-400">
                        Provider
                      </label>
                      <select
                        id={voiceProviderId}
                        value={settings.voice.voiceProvider}
                        onChange={(e) =>
                          updateSettings({
                            voice: { ...settings.voice, voiceProvider: e.target.value as VoiceProvider },
                          })
                        }
                        className={selectClass}
                      >
                        <option value="openai">OpenAI</option>
                        <option value="grok">Grok (xAI)</option>
                      </select>
                    </div>

                    {settings.voice.voiceProvider === 'openai' ? (
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor={voiceSelectId} className="text-sm text-zinc-400">
                          Voice
                        </label>
                        <select
                          id={voiceSelectId}
                          value={settings.voice.voice}
                          onChange={(e) =>
                            updateSettings({
                              voice: { ...settings.voice, voice: e.target.value as VoiceOption },
                            })
                          }
                          className={selectClass}
                        >
                          {ALL_VOICE_OPTIONS.map((v) => (
                            <option key={v} value={v}>
                              {v.charAt(0).toUpperCase() + v.slice(1)}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor={voiceSelectId} className="text-sm text-zinc-400">
                          Voice
                        </label>
                        <select
                          id={voiceSelectId}
                          value={settings.voice.grokVoice}
                          onChange={(e) =>
                            updateSettings({
                              voice: { ...settings.voice, grokVoice: e.target.value as GrokVoiceOption },
                            })
                          }
                          className={selectClass}
                        >
                          {ALL_GROK_VOICE_OPTIONS.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <ToggleRow
                      label="Auto-play audio responses"
                      checked={settings.voice.autoPlayResponses}
                      onChange={(v) =>
                        updateSettings({
                          voice: { ...settings.voice, autoPlayResponses: v },
                        })
                      }
                    />
                  </div>
                </div>
              </>
            )}

            {/* ============ Editor ============ */}
            {activeSection === 'editor' && (
              <>
                <div>
                  <SectionHeader>Appearance</SectionHeader>
                  <div className="space-y-5">
                    <SliderRow
                      label="Font Size"
                      value={settings.editorFontSize}
                      min={12}
                      max={24}
                      step={1}
                      onChange={(v) => updateSettings({ editorFontSize: v })}
                    />
                    <ToggleRow
                      label="Light Mode"
                      checked={editorLightMode}
                      onChange={() => toggleEditorTheme()}
                    />
                  </div>
                </div>

                <div className="border-t border-white/[0.04]" />

                <div>
                  <SectionHeader>Behavior</SectionHeader>
                  <div className="space-y-5">
                    <ToggleRow
                      label="Spell Check"
                      checked={settings.spellCheck}
                      onChange={(v) => updateSettings({ spellCheck: v })}
                    />
                  </div>
                </div>
              </>
            )}

            {/* ============ Graph ============ */}
            {activeSection === 'graph' && (
              <div>
                <SectionHeader>Visualization</SectionHeader>
                <div className="space-y-5">
                  <SliderRow
                    label="Node Size"
                    value={graphSettings.nodeSize}
                    min={0.5}
                    max={4.0}
                    step={0.1}
                    onChange={(v) => persistGraph({ nodeSize: v })}
                  />
                  <ToggleRow
                    label="Show Labels"
                    checked={graphSettings.showLabels}
                    onChange={(v) => persistGraph({ showLabels: v })}
                  />
                  <SliderRow
                    label="Line Thickness"
                    value={graphSettings.lineThickness}
                    min={0.5}
                    max={3.0}
                    step={0.1}
                    onChange={(v) => persistGraph({ lineThickness: v })}
                  />
                  <ToggleRow
                    label="Auto Rotate"
                    checked={graphSettings.autoRotate}
                    onChange={(v) => persistGraph({ autoRotate: v })}
                  />
                  <SliderRow
                    label="Rotate Speed"
                    value={graphSettings.rotateSpeed}
                    min={0}
                    max={1.0}
                    step={0.05}
                    onChange={(v) => persistGraph({ rotateSpeed: v })}
                  />
                  <div className="flex justify-between items-center py-2">
                    <label htmlFor={lineColorId} className="text-sm text-zinc-300">
                      Line Color
                    </label>
                    <input
                      id={lineColorId}
                      type="color"
                      value={graphSettings.lineColor || '#7b8cb3'}
                      onInput={(e) =>
                        persistGraph({ lineColor: (e.target as HTMLInputElement).value })
                      }
                      onChange={(e) => persistGraph({ lineColor: e.target.value })}
                      className="w-8 h-6 border border-white/10 rounded-md cursor-pointer p-0 bg-transparent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    />
                  </div>
                  <ToggleRow
                    label="Low Power Mode"
                    checked={graphSettings.lowPowerMode}
                    onChange={(v) => persistGraph({ lowPowerMode: v })}
                  />
                </div>
              </div>
            )}

            {/* ============ General ============ */}
            {activeSection === 'general' && (
              <>
                <div>
                  <SectionHeader>Vault</SectionHeader>
                  <div className="space-y-3">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-sm text-zinc-400">Vault Path</span>
                      <div className="flex items-center gap-3">
                        <span className="flex-1 text-sm text-zinc-300 font-mono bg-white/[0.05] border border-white/[0.1] rounded-lg px-4 py-3 truncate">
                          {vaultPath}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={handleChangeVault}
                          className="text-sm flex-shrink-0 px-4 py-2 rounded-lg border border-white/[0.1] hover:bg-white/[0.06]"
                        >
                          Change
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="border-t border-white/[0.04]" />

                <div>
                  <SectionHeader>Startup</SectionHeader>
                  <div className="space-y-4">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor={startupBehaviorId} className="text-sm text-zinc-400">
                        On Launch
                      </label>
                      <select
                        id={startupBehaviorId}
                        value={settings.startupBehavior}
                        onChange={(e) =>
                          updateSettings({
                            startupBehavior: e.target.value as 'graph' | 'lastNote' | 'empty',
                          })
                        }
                        className={selectClass}
                      >
                        <option value="graph">Show Graph</option>
                        <option value="lastNote">Open Last Note</option>
                        <option value="empty">Empty</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="border-t border-white/[0.04]" />

                <div>
                  <SectionHeader>Chat</SectionHeader>
                  <div className="space-y-5">
                    <ToggleRow
                      label="Clear chat history on close"
                      checked={settings.clearChatOnClose}
                      onChange={(v) => updateSettings({ clearChatOnClose: v })}
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
