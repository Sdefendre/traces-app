'use client';

import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useUIStore } from '@/stores/ui-store';
import { useVaultStore } from '@/stores/vault-store';
import { useEditorStore } from '@/stores/editor-store';
import { useChatStore, type ChatMessage, type ChatToolCall } from '@/stores/chat-store';
import {
  useSettingsStore,
  ALL_VOICE_OPTIONS,
  ALL_GROK_VOICE_OPTIONS,
  BYO_DEFAULT_MODEL,
  isByoAgentId,
  getEnabledModelsFor,
  hasConfiguredApiKeys,
  CHATGPT_AUTH_CHANGED_EVENT,
  type Provider,
  type VoiceOption,
  type GrokVoiceOption,
} from '@/stores/settings-store';
import { BYO_AGENTS, BYO_AGENT_IDS } from '../../../shared/byo-agents';
import {
  CHATGPT_USAGE_URL,
  EMPTY_CHATGPT_STATUS,
  isChatGptUsageLimitMessage,
  type ChatGptAuthStatus,
  type ChatGptModelInfo,
} from '../../../shared/chatgpt-auth';
import { DEFAULT_OLLAMA_ENDPOINT } from '../../../shared/ollama';
import { electronAPI } from '@/lib/electron-api';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible';
import { Send, ChevronLeft, ChevronRight, Eraser, Mic, PhoneOff, X, ExternalLink, Loader2 } from 'lucide-react';
import { useRealtimeVoice, type TranscriptEvent, type VoiceToolCallEvent } from '@/hooks/useRealtimeVoice';
import { useGrokVoice } from '@/hooks/useGrokVoice';
import { VoiceWaveform } from './VoiceWaveform';

function ChatGptLogo({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
    </svg>
  );
}

interface OllamaModel {
  name: string;
  model: string;
}

/** Order to try when the current provider has no enabled models left. */
const API_PROVIDER_ORDER = ['anthropic', 'openai', 'google', 'xai'] as const;

// Friendly display names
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

function buildCurrentNoteContext(activeTab: { path: string; name: string; content: string } | null): string {
  if (!activeTab) return '';
  const maxLen = 4000;
  const content = activeTab.content.length > maxLen
    ? activeTab.content.slice(0, maxLen) + '\n\n[... content truncated ...]'
    : activeTab.content;
  return `\n\nThe user is currently viewing this note:\n- Path: ${activeTab.path}\n- Title: ${activeTab.name}\n\nContent:\n${content}`;
}

function buildVoiceNotePreview(activeTab: { path: string; name: string; content: string } | null): string {
  if (!activeTab) return '';
  return `\n\nThe user is currently viewing this note: "${activeTab.name}" (path: ${activeTab.path}). Content preview:\n${activeTab.content.slice(0, 2500)}${activeTab.content.length > 2500 ? '\n[... truncated ...]' : ''}`;
}

function buildSystemPrompt(
  provider: string,
  model: string,
  customPrompt: string,
  currentNoteContext?: string,
  modelDisplayName?: string
): string {
  const displayName = isByoAgentId(provider)
    ? BYO_AGENTS[provider].label
    : modelDisplayName || MODEL_LABELS[model] || model;
  const source = isByoAgentId(provider)
    ? `${displayName} CLI sign-in`
    : provider === 'chatgpt'
      ? 'ChatGPT'
      : provider;
  const base = `You are TracesAI, an AI assistant embedded in a knowledge management app called Traces. You are currently running as ${displayName} (model ID: ${model}) from ${source}. If the user asks what model you are, tell them you are ${displayName}. You can read, write, edit, search, and delete files in the user's vault. Use tools to help the user manage their notes and knowledge base. Always be helpful and proactive.`;
  const withCustom = customPrompt ? `${customPrompt}\n\n${base}` : base;
  return currentNoteContext ? `${withCustom}${currentNoteContext}` : withCustom;
}

// File-modifying tools that should trigger a refresh
const FILE_MODIFYING_TOOLS = new Set(['write_file', 'edit_file', 'delete_file']);

// ---------------------------------------------------------------------------
// Tool color mapping
// ---------------------------------------------------------------------------
const TOOL_COLORS: Record<string, string> = {
  read_file: '#3b82f6',
  write_file: '#22c55e',
  edit_file: '#f97316',
  delete_file: '#ef4444',
  search_files: '#a855f7',
  list_files: '#6b7280',
  list_voices: '#ec4899',
  change_voice: '#ec4899',
};

function getToolColor(name: string): string {
  return TOOL_COLORS[name] ?? '#6b7280';
}

// ---------------------------------------------------------------------------
// ToolCallCard
// ---------------------------------------------------------------------------
function ToolCallCard({ toolCall }: { toolCall: ChatToolCall }) {
  const [expanded, setExpanded] = useState(false);
  const borderColor = getToolColor(toolCall.name);

  return (
    <Collapsible open={expanded} onOpenChange={setExpanded}>
      <div
        className="rounded-lg text-xs overflow-hidden"
        style={{
          backgroundColor: 'rgba(255,255,255,0.03)',
          border: '1px solid rgba(255,255,255,0.06)',
          borderLeftWidth: 3,
          borderLeftColor: borderColor,
        }}
      >
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex items-center justify-between w-full px-2.5 py-1.5 text-left cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-ring"
            style={{ color: 'var(--text)' }}
          >
            <span className="flex items-center gap-1.5">
              <span
                className="inline-block w-1.5 h-1.5 rounded-full flex-shrink-0"
                style={{ backgroundColor: borderColor }}
              />
              <span className="font-medium font-mono text-[11px]">
                {toolCall.name}
              </span>
              {toolCall.args.path && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {toolCall.args.path}
                </span>
              )}
            </span>
            <ChevronRight
              className="size-2.5 text-muted-foreground transition-transform duration-150"
              style={{ transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)' }}
              aria-hidden="true"
            />
          </button>
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div
            className="px-2.5 pb-2 space-y-1.5"
            style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}
          >
            {Object.keys(toolCall.args).length > 0 && (
              <div className="pt-1.5">
                <div className="text-[10px] uppercase tracking-wider mb-0.5 font-semibold text-muted-foreground">
                  Arguments
                </div>
                <pre
                  className="whitespace-pre-wrap text-[11px] leading-relaxed p-1.5 rounded font-mono m-0"
                  style={{ backgroundColor: 'rgba(255,255,255,0.02)', color: 'var(--text)' }}
                >
                  {JSON.stringify(toolCall.args, null, 2)}
                </pre>
              </div>
            )}

            {toolCall.result && (
              <div>
                <div className="text-[10px] uppercase tracking-wider mb-0.5 font-semibold text-muted-foreground">
                  Result
                </div>
                <pre
                  className="whitespace-pre-wrap text-[11px] leading-relaxed p-1.5 rounded font-mono m-0 max-h-[200px] overflow-y-auto"
                  style={{ backgroundColor: 'rgba(255,255,255,0.02)', color: 'var(--text)' }}
                >
                  {toolCall.result}
                </pre>
              </div>
            )}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

// ---------------------------------------------------------------------------
// ChatPanel
// ---------------------------------------------------------------------------
export function ChatPanel() {
  const toggleChat = useUIStore((s) => s.toggleChat);
  const refreshFiles = useVaultStore((s) => s.refreshFiles);
  const vaultName = useVaultStore((s) => s.vaultName);
  const fileCount = useVaultStore((s) => s.files.length);
  const reloadTab = useEditorStore((s) => s.reloadTab);
  const activeTabPath = useEditorStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.path ?? null);
  const appSettings = useSettingsStore((s) => s.settings);
  const settingsLoaded = useSettingsStore((s) => s.loaded);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const setChatgptPlanConfirmed = useSettingsStore((s) => s.setChatgptPlanConfirmed);

  // Persistent chat state (survives panel collapse when clearChatOnClose is false)
  const messages = useChatStore((s) => s.messages);
  const error = useChatStore((s) => s.error);
  const loading = useChatStore((s) => s.loading);
  const setMessages = useChatStore((s) => s.setMessages);
  const setError = useChatStore((s) => s.setError);
  const clearChat = useChatStore((s) => s.clearChat);

  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const assistantStreamIdRef = useRef<string | null>(null);

  const pickFallbackModel = useCallback((): { provider: Provider; model: string } => {
    const apiFallback = API_PROVIDER_ORDER.find((p) => appSettings.enabledModels[p].length > 0);
    if (apiFallback) {
      return { provider: apiFallback, model: appSettings.enabledModels[apiFallback][0] };
    }
    return { provider: BYO_AGENT_IDS[0], model: BYO_DEFAULT_MODEL };
  }, [appSettings.enabledModels]);

  // Model state — initialize from settings defaults (never start on unmatched 'ollama::')
  const [provider, setProvider] = useState<Provider>(() => {
    if (appSettings.defaultProvider === 'ollama' && !appSettings.defaultModel) {
      const apiFallback = API_PROVIDER_ORDER.find((p) => appSettings.enabledModels[p].length > 0);
      return apiFallback ?? BYO_AGENT_IDS[0];
    }
    return appSettings.defaultProvider;
  });
  const [model, setModel] = useState<string>(() => {
    if (appSettings.defaultProvider === 'ollama' && !appSettings.defaultModel) {
      const apiFallback = API_PROVIDER_ORDER.find((p) => appSettings.enabledModels[p].length > 0);
      return apiFallback ? appSettings.enabledModels[apiFallback][0] : BYO_DEFAULT_MODEL;
    }
    return appSettings.defaultModel;
  });

  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaRunning, setOllamaRunning] = useState(false);
  const [chatgptStatus, setChatgptStatus] = useState<ChatGptAuthStatus>(EMPTY_CHATGPT_STATUS);
  const [chatgptModels, setChatgptModels] = useState<ChatGptModelInfo[]>([]);
  const [chatgptLoaded, setChatgptLoaded] = useState(false);
  const [chatgptSigningIn, setChatgptSigningIn] = useState(false);
  const initializedRef = useRef(false);
  const userPickedModelRef = useRef(false);

  // Voice mode state
  const [voiceMode, setVoiceMode] = useState(false);
  const streamingTranscriptRef = useRef('');
  const [voiceNotePreview, setVoiceNotePreview] = useState('');
  const [voiceSessionTimestamp, setVoiceSessionTimestamp] = useState('');

  const handleTranscript = useCallback((event: TranscriptEvent) => {
    if (event.role === 'user' && event.final) {
      setMessages((prev) => [
        ...prev,
        { role: 'user', content: event.content, source: 'voice' },
      ]);
      streamingTranscriptRef.current = '';
    } else if (event.role === 'assistant') {
      if (!event.final) streamingTranscriptRef.current += event.content;
      const content = event.final ? event.content : streamingTranscriptRef.current;
      const streamId = assistantStreamIdRef.current ?? `voice-${Date.now()}`;
      assistantStreamIdRef.current = streamId;
      setMessages((prev) => {
        const index = prev.findIndex((message) => message.id === streamId);
        if (index >= 0) {
          const next = prev.slice();
          next[index] = { ...prev[index], content };
          return next;
        }
        return [...prev, { id: streamId, role: 'assistant', content, source: 'voice' as const }];
      });
      if (event.final) {
        streamingTranscriptRef.current = '';
        assistantStreamIdRef.current = null;
      }
    }
  }, [setMessages]);

  const handleVoiceError = useCallback((errorMsg: string) => {
    setError(errorMsg);
    setVoiceMode(false);
  }, [setError]);

  const handleVoiceToolCall = useCallback((event: VoiceToolCallEvent) => {
    setMessages((prev) => {
      const toolCall: ChatToolCall = { name: event.name, args: event.args, result: event.result };
      const streamId = assistantStreamIdRef.current;
      const streamIndex = streamId ? prev.findIndex((message) => message.id === streamId) : -1;
      const last = streamIndex >= 0 ? prev[streamIndex] : prev[prev.length - 1];
      const lastIsVoice = last?.role === 'assistant' && last.source === 'voice';
      if (lastIsVoice) {
        const index = streamIndex >= 0 ? streamIndex : prev.length - 1;
        const updated = { ...prev[index], toolCalls: [...(prev[index].toolCalls || []), toolCall] };
        const next = prev.slice();
        next[index] = updated;
        return next;
      }
      return [...prev, { role: 'assistant', content: '', toolCalls: [toolCall], source: 'voice' as const }];
    });

    if (FILE_MODIFYING_TOOLS.has(event.name)) {
      refreshFiles();
      if (event.args.path) {
        reloadTab(event.args.path);
      }
    }
  }, [refreshFiles, reloadTab, setMessages]);

  // Voice provider — local state so user can switch without going to settings
  const [voiceProvider, setVoiceProvider] = useState<'openai' | 'grok'>(appSettings.voice.voiceProvider ?? 'openai');

  useEffect(() => {
    setVoiceProvider(appSettings.voice.voiceProvider ?? 'openai');
  }, [appSettings.voice.voiceProvider]);

  const formatVoiceTimestamp = useCallback(
    () =>
      new Date().toLocaleString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      }),
    [],
  );

  // Only watch editor content changes while voice mode is active, debounced so typing doesn't spam session.update.
  useEffect(() => {
    if (!voiceMode) return;

    setVoiceNotePreview(buildVoiceNotePreview(useEditorStore.getState().getActiveTab()));

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useEditorStore.subscribe(() => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        setVoiceNotePreview(buildVoiceNotePreview(useEditorStore.getState().getActiveTab()));
      }, 1500);
    });

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubscribe();
    };
  }, [voiceMode, activeTabPath]);

  const composeVoiceInstructions = useCallback(
    (timestamp: string, notePreview: string) => {
      const modelName = voiceProvider === 'grok' ? 'Grok realtime' : 'gpt-realtime';
      const providerName = voiceProvider === 'grok' ? 'xAI' : 'OpenAI';
      const dateLine = timestamp ? `\n\nThe current date and time is ${timestamp}.` : '';
      const base = `You are TracesAI, a voice AI assistant embedded in a knowledge management app called Traces. You are running on the ${modelName} model from ${providerName}. Be conversational, helpful, and concise in your spoken responses. If the user asks what you are, tell them you are TracesAI. You have tools to manage the user's vault: list_files, read_file, write_file, edit_file, delete_file, and search_files. Use these tools when the user asks about their notes, wants to create or edit files, or search their vault.

You also have voice tools: list_voices (to show available voices) and change_voice (to switch your voice). Use list_voices when the user asks what voices you have or what options are available. Use change_voice when the user asks you to change your voice, sound different, or switch to another voice.

The user's current vault is called "${vaultName}" and contains ${fileCount} note${fileCount === 1 ? '' : 's'}.${dateLine}`;
      const custom = appSettings.customSystemPrompt?.trim();
      return (custom ? `${custom}\n\n${base}` : base) + notePreview;
    },
    [voiceProvider, vaultName, fileCount, appSettings.customSystemPrompt],
  );

  const voiceInstructions = useMemo(
    () => composeVoiceInstructions(voiceSessionTimestamp, voiceNotePreview),
    [composeVoiceInstructions, voiceSessionTimestamp, voiceNotePreview],
  );

  // Custom tool executor: handle voice tools in renderer (for correct provider + settings sync), delegate rest to main process
  const executeVoiceTool = useCallback(
    async (toolName: string, args: Record<string, string>): Promise<string> => {
      if (toolName === 'list_voices') {
        const voices = voiceProvider === 'grok' ? ALL_GROK_VOICE_OPTIONS : ALL_VOICE_OPTIONS;
        const current =
          voiceProvider === 'grok'
            ? appSettings.voice.grokVoice ?? 'Ara'
            : appSettings.voice.voice;
        return JSON.stringify({
          provider: voiceProvider === 'grok' ? 'Grok' : 'OpenAI',
          voices,
          current,
        });
      }
      if (toolName === 'change_voice') {
        const requested = args.voice?.trim();
        if (!requested) return 'Error: voice is required';
        const voices = voiceProvider === 'grok' ? ALL_GROK_VOICE_OPTIONS : ALL_VOICE_OPTIONS;
        if (!(voices as readonly string[]).includes(requested)) {
          return `Error: Invalid voice "${requested}". Available: ${voices.join(', ')}`;
        }
        updateSettings({
          voice: {
            ...appSettings.voice,
            ...(voiceProvider === 'grok'
              ? { grokVoice: requested as GrokVoiceOption }
              : { voice: requested as VoiceOption }),
          },
        });
        return `Voice changed to ${requested}. The new voice will apply to your next response.`;
      }
      return electronAPI.executeRealtimeTool({ toolName, args });
    },
    [
      voiceProvider,
      appSettings.voice,
      updateSettings,
    ]
  );

  // Both hooks are always called (React rules of hooks), but only the active one connects
  const openaiVoice = useRealtimeVoice({
    apiKey: appSettings.apiKeys.openai,
    voice: appSettings.voice.voice,
    instructions: voiceInstructions,
    autoPlayResponses: appSettings.voice.autoPlayResponses,
    onTranscript: handleTranscript,
    onToolCall: handleVoiceToolCall,
    onError: handleVoiceError,
    executeTool: executeVoiceTool,
  });

  const grokVoice = useGrokVoice({
    apiKey: appSettings.apiKeys.xai,
    voice: appSettings.voice.grokVoice ?? 'Ara',
    instructions: voiceInstructions,
    autoPlayResponses: appSettings.voice.autoPlayResponses,
    onTranscript: handleTranscript,
    onToolCall: handleVoiceToolCall,
    onError: handleVoiceError,
    executeTool: executeVoiceTool,
  });

  const activeVoice = voiceProvider === 'grok' ? grokVoice : openaiVoice;
  const { state: voiceState, connect: voiceConnect, disconnect: voiceDisconnect, audioLevel } = activeVoice;

  const toggleVoice = useCallback(() => {
    if (voiceMode) {
      voiceDisconnect();
      setVoiceMode(false);
      return;
    }

    // Pre-flight: never start a session (or flip the UI) without a key for the chosen voice provider.
    const voiceKey = voiceProvider === 'grok' ? appSettings.apiKeys.xai : appSettings.apiKeys.openai;
    if (!voiceKey.trim()) {
      const providerLabel = voiceProvider === 'grok' ? 'an xAI' : 'an OpenAI';
      setError(`Voice needs ${providerLabel} API key. Add it in Settings > AI & Models.`);
      return;
    }

    // Populate note context and timestamp before connecting so the initial session includes the open note.
    const freshTimestamp = formatVoiceTimestamp();
    const freshNotePreview = buildVoiceNotePreview(useEditorStore.getState().getActiveTab());
    setVoiceSessionTimestamp(freshTimestamp);
    setVoiceNotePreview(freshNotePreview);
    const freshInstructions = composeVoiceInstructions(freshTimestamp, freshNotePreview);

    setVoiceMode(true);
    setError(null);
    voiceConnect(freshInstructions).catch((err) => {
      const msg = err instanceof Error ? err.message : 'Voice connection failed';
      setError(msg);
      setVoiceMode(false);
    });
  }, [
    voiceMode,
    voiceConnect,
    voiceDisconnect,
    voiceProvider,
    appSettings.apiKeys,
    setError,
    formatVoiceTimestamp,
    composeVoiceInstructions,
  ]);

  // Get enabled models from settings
  const enabledAnthropicModels = appSettings.enabledModels.anthropic;
  const enabledOpenaiModels = appSettings.enabledModels.openai;
  const enabledGoogleModels = appSettings.enabledModels.google;
  const enabledXaiModels = appSettings.enabledModels.xai;

  const refreshChatGpt = useCallback(async () => {
    try {
      const status = await electronAPI.getChatGptStatus();
      setChatgptStatus(status);
      if (status.signedIn && status.planUsageEnabled) {
        const models = await electronAPI.listChatGptModels();
        setChatgptModels(models);
      } else {
        setChatgptModels([]);
      }
    } catch {
      setChatgptStatus(EMPTY_CHATGPT_STATUS);
      setChatgptModels([]);
    } finally {
      setChatgptLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshChatGpt();
    const handleAuthChanged = () => {
      void refreshChatGpt();
    };
    window.addEventListener(CHATGPT_AUTH_CHANGED_EVENT, handleAuthChanged);
    return () => window.removeEventListener(CHATGPT_AUTH_CHANGED_EVENT, handleAuthChanged);
  }, [refreshChatGpt]);

  const handleQuickChatGptSignIn = useCallback(async () => {
    setChatgptSigningIn(true);
    setError(null);
    try {
      const res = await electronAPI.signInWithChatGpt();
      setChatgptStatus(res.status);
      setChatgptLoaded(true);
      if (res.ok) {
        const models =
          res.models && res.models.length > 0
            ? res.models
            : res.status.planUsageEnabled
              ? await electronAPI.listChatGptModels()
              : [];
        setChatgptModels(models);
        if (res.status.planUsageEnabled && models.length > 0) {
          userPickedModelRef.current = false;
          setProvider('chatgpt');
          setModel(models[0].slug);
          updateSettings({
            defaultProvider: 'chatgpt',
            defaultModel: models[0].slug,
          });
        } else if (!res.status.planUsageEnabled) {
          setError(res.status.detail || 'Signed in, but ChatGPT plan usage is not enabled on this account.');
        }
        window.dispatchEvent(new CustomEvent(CHATGPT_AUTH_CHANGED_EVENT));
      } else if (res.error) {
        setError(res.error);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ChatGPT sign-in failed.');
    } finally {
      setChatgptSigningIn(false);
    }
  }, [setError, updateSettings]);

  // Keep selected provider/model pointing at a valid option in the picker (including ChatGPT and Ollama)
  useEffect(() => {
    if (provider === 'chatgpt') {
      if (!chatgptLoaded) return;
      if (chatgptStatus.signedIn && chatgptStatus.planUsageEnabled && chatgptModels.length > 0) {
        if (!chatgptModels.some((m) => m.slug === model)) {
          setModel(chatgptModels[0].slug);
        }
        return;
      }
      const fallback = pickFallbackModel();
      setProvider(fallback.provider);
      setModel(fallback.model);
      return;
    }

    if (
      settingsLoaded &&
      chatgptLoaded &&
      chatgptStatus.signedIn &&
      chatgptStatus.planUsageEnabled &&
      chatgptModels.length > 0 &&
      !userPickedModelRef.current &&
      (appSettings.defaultProvider === 'chatgpt' ||
        (!hasConfiguredApiKeys(appSettings) &&
          appSettings.defaultProvider !== 'ollama' &&
          !isByoAgentId(appSettings.defaultProvider)))
    ) {
      const preferredModel = chatgptModels.some((m) => m.slug === appSettings.defaultModel)
        ? appSettings.defaultModel
        : chatgptModels[0].slug;
      setProvider('chatgpt');
      setModel(preferredModel);
      return;
    }

    if (provider === 'ollama') {
      if (ollamaModels.length > 0) {
        if (!ollamaModels.includes(model)) {
          setModel(ollamaModels[0]);
        }
        return;
      }
      const fallback = pickFallbackModel();
      setProvider(fallback.provider);
      setModel(fallback.model);
      return;
    }

    const enabledForProvider = getEnabledModelsFor(appSettings, provider);
    if (enabledForProvider === null || enabledForProvider.includes(model)) return;

    if (enabledForProvider.length > 0) {
      setModel(enabledForProvider[0]);
      return;
    }
    const fallback = pickFallbackModel();
    setProvider(fallback.provider);
    setModel(fallback.model);
  }, [
    appSettings,
    settingsLoaded,
    provider,
    model,
    ollamaModels,
    chatgptLoaded,
    chatgptStatus.signedIn,
    chatgptStatus.planUsageEnabled,
    chatgptModels,
    pickFallbackModel,
  ]);

  // Get API key for current provider from settings
  const getApiKey = useCallback(
    (prov: Provider): string | undefined => {
      const keyMap: Record<string, string> = {
        openai: appSettings.apiKeys.openai,
        anthropic: appSettings.apiKeys.anthropic,
        xai: appSettings.apiKeys.xai,
        google: appSettings.apiKeys.google,
      };
      return keyMap[prov] || undefined;
    },
    [appSettings.apiKeys],
  );

  // Probe Ollama only when configured (defaultProvider === 'ollama' or custom endpoint), debounced, never double-firing.
  const normalizedOllamaEndpoint = (appSettings.ollamaEndpoint || DEFAULT_OLLAMA_ENDPOINT)
    .trim()
    .replace(/\/+$/, '');
  const shouldProbeOllama =
    appSettings.defaultProvider === 'ollama' ||
    normalizedOllamaEndpoint !== DEFAULT_OLLAMA_ENDPOINT;

  useEffect(() => {
    if (!shouldProbeOllama) {
      setOllamaRunning(false);
      setOllamaModels([]);
      if (!initializedRef.current) {
        setProvider(appSettings.defaultProvider);
        setModel(appSettings.defaultModel);
        initializedRef.current = true;
      }
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(`${normalizedOllamaEndpoint}/api/tags`);
          if (!res.ok) throw new Error('not ok');
          const data = await res.json();
          const models: string[] = (data.models ?? []).map((m: OllamaModel) => m.name);
          if (cancelled) return;
          setOllamaRunning(true);
          setOllamaModels(models);
          if (!initializedRef.current) {
            if (appSettings.defaultProvider === 'ollama' && models.length > 0) {
              setProvider('ollama');
              setModel(models[0]);
            } else if (appSettings.defaultProvider === 'ollama') {
              const fallback = pickFallbackModel();
              setProvider(fallback.provider);
              setModel(fallback.model);
            } else {
              setProvider(appSettings.defaultProvider);
              setModel(appSettings.defaultModel);
            }
            initializedRef.current = true;
          }
        } catch {
          if (cancelled) return;
          setOllamaRunning(false);
          setOllamaModels([]);
          if (!initializedRef.current) {
            if (appSettings.defaultProvider === 'ollama') {
              const fallback = pickFallbackModel();
              setProvider(fallback.provider);
              setModel(fallback.model);
            } else {
              setProvider(appSettings.defaultProvider);
              setModel(appSettings.defaultModel);
            }
            initializedRef.current = true;
          }
        }
      })();
    }, initializedRef.current ? 400 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    shouldProbeOllama,
    normalizedOllamaEndpoint,
    appSettings.defaultProvider,
    appSettings.defaultModel,
    pickFallbackModel,
  ]);

  // Scroll to bottom on new messages
  useEffect(() => {
    scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight);
  }, [messages]);

  const handleModelChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value;
      const [prov, mod] = value.split('::') as [Provider, string];
      userPickedModelRef.current = true;
      setProvider(prov);
      setModel(mod);
    },
    [],
  );

  // Refresh files and editor after AI modifies files
  const handleFileRefresh = useCallback(
    (toolCalls: ChatToolCall[]) => {
      const hasFileChange = toolCalls.some((tc) => FILE_MODIFYING_TOOLS.has(tc.name));
      if (hasFileChange) {
        refreshFiles();
        const modifiedPaths = toolCalls
          .filter((tc) => FILE_MODIFYING_TOOLS.has(tc.name) && tc.args.path)
          .map((tc) => tc.args.path);
        for (const p of modifiedPaths) {
          reloadTab(p);
        }
      }
    },
    [refreshFiles, reloadTab],
  );

  // Send message
  const handleSubmit = async () => {
    if (!input.trim() || useChatStore.getState().loading) return;

    const apiKey = getApiKey(provider);

    if (!isByoAgentId(provider) && provider !== 'ollama' && provider !== 'chatgpt' && !apiKey) {
      setError('Add an API key for this provider in Settings > AI & Models.');
      return;
    }
    if (provider === 'chatgpt' && (!chatgptStatus.signedIn || !chatgptStatus.planUsageEnabled)) {
      setError('Sign in with ChatGPT in Settings > AI & Models to use ChatGPT models.');
      return;
    }

    const requestConversationId = useChatStore.getState().beginRequest();
    if (requestConversationId === null) return;

    const messageId = `user-${Date.now()}`;
    const userMessage: ChatMessage = { id: messageId, role: 'user', content: input };
    const historyBeforeSend = useChatStore.getState().messages;

    const activeTab = useEditorStore.getState().getActiveTab();
    const currentNoteContext = activeTab ? buildCurrentNoteContext(activeTab) : '';
    const chatgptDisplayName =
      provider === 'chatgpt' ? chatgptModels.find((m) => m.slug === model)?.displayName : undefined;
    const systemPrompt = buildSystemPrompt(
      provider,
      model,
      appSettings.customSystemPrompt ?? '',
      currentNoteContext,
      chatgptDisplayName,
    );

    useChatStore.getState().applyForConversation(requestConversationId, () => ({
      messages: [...historyBeforeSend, userMessage],
    }));
    setInput('');

    try {
      const data = await electronAPI.chat({
        messages: [...historyBeforeSend, userMessage].map(({ role, content }) => ({ role, content })),
        provider,
        model: isByoAgentId(provider) ? BYO_DEFAULT_MODEL : model,
        systemPrompt,
        ...(apiKey ? { apiKey } : {}),
        ...(provider === 'ollama' ? { ollamaEndpoint: appSettings.ollamaEndpoint } : {}),
      });

      const toolCalls = data.toolCalls || [];
      useChatStore.getState().applyForConversation(requestConversationId, (state) => ({
        messages: [
          ...state.messages,
          {
            role: 'assistant',
            content: data.message || 'No response',
            toolCalls,
          },
        ],
      }));

      if (isByoAgentId(provider)) {
        refreshFiles();
      } else {
        handleFileRefresh(toolCalls);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to AI service';
      // Drop the failed user turn only if this conversation is still active.
      const stillActive = useChatStore.getState().applyForConversation(requestConversationId, (state) => ({
        messages: state.messages.filter((m) => m.id !== messageId),
        error: msg,
      }));
      if (stillActive) {
        setInput((current) => (current.trim() ? current : userMessage.content));
      }
    } finally {
      useChatStore.getState().finishRequest(requestConversationId);
    }
  };

  const selectValue = `${provider}::${model}`;

  return (
    <div className="flex flex-col h-full" style={{ color: 'var(--text)' }}>
      {/* Header — aligned to exact 92px bottom border matching Files & Notes */}
      <div
        className="h-[92px] pt-12 px-3 flex items-center justify-end relative z-[60] titlebar-drag"
        style={{ borderBottom: '1px solid var(--border)' }}
      >
        <div className="flex items-center justify-end w-full relative">
          <span className="text-sm text-muted-foreground absolute left-1/2 -translate-x-1/2 font-medium">Chat</span>
          <div className="flex items-center gap-0.5 rounded-xl px-1.5 py-1 glass titlebar-no-drag">
            {messages.length > 0 && (
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={clearChat}
                  title="Clear chat"
                  aria-label="Clear chat"
                  className="text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Eraser className="size-3.5" aria-hidden="true" />
                </Button>
                <div className="w-px h-4 bg-white/10 mx-0.5" />
              </>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={toggleChat}
              title="Collapse chat"
              aria-label="Collapse chat"
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
        {messages.length === 0 && (
          <div className="text-center mt-12 flex flex-col items-center gap-4">
            <div
              className="text-xl font-bold tracking-tight"
              style={{
                background: 'linear-gradient(135deg, #6366f1, #2383e2, #a855f7, #ec4899)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                filter: 'drop-shadow(0 0 12px rgba(99,102,241,0.4))',
              }}
            >
              TracesAI
            </div>
            {settingsLoaded && chatgptLoaded && !chatgptStatus.signedIn && !hasConfiguredApiKeys(appSettings) && (
              <button
                type="button"
                disabled={chatgptSigningIn}
                onClick={() => void handleQuickChatGptSignIn()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full text-xs font-medium bg-white/[0.06] text-zinc-100 border border-white/[0.12] hover:bg-white/[0.11] hover:border-white/[0.2] disabled:opacity-60 disabled:pointer-events-none transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {chatgptSigningIn ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    Waiting for browser…
                  </>
                ) : (
                  <>
                    <ChatGptLogo className="size-3.5" />
                    Continue with ChatGPT
                  </>
                )}
              </button>
            )}
          </div>
        )}

        {messages.map((msg, i) => (
          <div key={msg.id ?? i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className="text-sm leading-relaxed max-w-[80%]"
              style={
                msg.role === 'user'
                  ? {
                      color: '#fff',
                      background: '#2383e2',
                      padding: '10px 16px',
                      borderRadius: '20px 20px 4px 20px',
                    }
                  : {
                      color: 'var(--text)',
                      backgroundColor: 'rgba(255,255,255,0.08)',
                      padding: '10px 16px',
                      borderRadius: '20px 20px 20px 4px',
                    }
              }
            >
              {/* Tool calls rendered before text content */}
              {msg.toolCalls && msg.toolCalls.length > 0 && (
                <div className="space-y-1 mb-2">
                  {msg.toolCalls.map((tc, j) => (
                    <ToolCallCard key={j} toolCall={tc} />
                  ))}
                </div>
              )}

              <pre
                className="whitespace-pre-wrap font-sans text-sm leading-relaxed"
                style={{ margin: 0 }}
              >
                {msg.source === 'voice' && (
                  <Mic className="inline size-3 mr-1 opacity-50 align-text-bottom" aria-hidden="true" />
                )}
                {msg.content}
              </pre>
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex justify-start" role="status" aria-label="TracesAI is responding">
            <div className="flex items-center gap-1 py-2 px-3 rounded-2xl" style={{ backgroundColor: 'rgba(255,255,255,0.04)' }}>
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="typing-dot inline-block size-1.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--text-dim)',
                    animationDelay: `${i * 0.2}s`,
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex flex-col gap-2 text-xs p-3 rounded-lg"
            style={{
              color: '#ef4444',
              backgroundColor: 'rgba(239,68,68,0.08)',
              border: '1px solid rgba(239,68,68,0.2)',
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 break-words">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                title="Dismiss error"
                aria-label="Dismiss error"
                className="shrink-0 flex items-center justify-center size-5 rounded hover:bg-red-500/15 transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
            {isChatGptUsageLimitMessage(error) && (
              <div>
                <button
                  type="button"
                  onClick={() => void electronAPI.openExternal(CHATGPT_USAGE_URL)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-red-500/15 text-red-200 border border-red-400/30 hover:bg-red-500/25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  Manage usage
                  <ExternalLink className="size-3" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Input area */}
      <div className="px-6 pb-8 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
        {!voiceMode &&
          settingsLoaded &&
          chatgptStatus.signedIn &&
          chatgptStatus.planUsageEnabled &&
          !appSettings.chatgptPlanConfirmed && (
            <div
              role="status"
              className="mb-2.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2.5 space-y-2"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
                <ChatGptLogo className="size-3.5 shrink-0 text-zinc-100" />
                <span>You&apos;re using your ChatGPT plan</span>
              </div>
              <p className="text-[11px] leading-relaxed text-zinc-400">
                Eligible AI requests in Traces use your ChatGPT plan. Manage limits anytime in ChatGPT settings.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void electronAPI.openExternal(CHATGPT_USAGE_URL)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 underline underline-offset-2 cursor-pointer rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  Manage usage
                  <ExternalLink className="size-2.5" aria-hidden="true" />
                </button>
                <div className="flex-1" />
                <button
                  type="button"
                  onClick={() => setChatgptPlanConfirmed(true)}
                  className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white text-zinc-950 hover:bg-zinc-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  Got it
                </button>
              </div>
            </div>
          )}
        {voiceMode ? (
          /* ── Voice call UI ── */
          <div
            className="flex items-center gap-4 rounded-2xl px-5 py-4 shadow-lg"
            style={{
              backgroundColor: 'rgba(35,131,226,0.08)',
              border: '1px solid rgba(35,131,226,0.2)',
            }}
          >
            {/* Waveform + status */}
            <div className="flex items-center gap-4 flex-1 min-w-0">
              <VoiceWaveform audioLevel={audioLevel} />
              <div className="flex flex-col min-w-0">
                <span className="text-sm font-semibold" style={{ color: voiceState === 'connected' ? '#2383e2' : 'var(--text-secondary)' }}>
                  {voiceState === 'connecting' ? 'Connecting...' : voiceState === 'connected' ? 'Listening...' : 'Voice mode'}
                </span>
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider">{voiceProvider === 'grok' ? 'grok' : 'gpt-realtime'}</span>
              </div>
            </div>

            {/* End call button */}
            <button
              type="button"
              onClick={toggleVoice}
              title="End call"
              aria-label="End voice session"
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white transition-all hover:scale-[1.02] active:scale-[0.98] hover:brightness-110 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                boxShadow: '0 4px 12px rgba(239,68,68,0.3)',
              }}
            >
              <PhoneOff className="size-3.5" aria-hidden="true" />
              End Session
            </button>
          </div>
        ) : (
          /* ── Text input UI ── */
          <div
            className="flex flex-col gap-2 rounded-2xl px-3 py-3 transition-all duration-200 focus-within:ring-2 focus-within:ring-[rgba(35,131,226,0.2)] focus-within:border-white/20"
            style={{
              backgroundColor: 'rgba(255,255,255,0.05)',
              border: '1px solid var(--border)',
            }}
          >
            {/* Text input row */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
                placeholder="Message your Traces..."
                aria-label="Chat message"
                className="flex-1 min-w-0 bg-transparent text-[14px] placeholder:text-muted-foreground/60 rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring px-1"
                style={{ color: 'var(--text)' }}
              />
              <Button
                variant="gradient"
                size="icon-sm"
                onClick={handleSubmit}
                disabled={loading || !input.trim()}
                title="Send message"
                aria-label="Send message"
                className="flex-shrink-0 rounded-lg"
              >
                <Send className="size-3.5" aria-hidden="true" />
              </Button>
            </div>

            {/* Bottom bar: model picker + voice controls */}
            <div className="flex items-center gap-2">
              {/* Model picker */}
              <div className="flex items-center gap-1.5 flex-shrink-0">
                {ollamaRunning && (
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-green-500 flex-shrink-0" title="Ollama is active" />
                )}
                <select
                  value={selectValue}
                  onChange={handleModelChange}
                  aria-label="AI model"
                  className="text-[11px] font-medium rounded-md px-2 py-1 appearance-none cursor-pointer bg-white/[0.06] border border-white/[0.08] text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring hover:bg-white/[0.1] hover:text-foreground transition-colors"
                  style={{
                    backgroundImage:
                      'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'10\' height=\'10\' viewBox=\'0 0 12 12\'%3E%3Cpath fill=\'%23a1a1aa\' d=\'M6 8L1 3h10z\'/%3E%3C/svg%3E")',
                    backgroundRepeat: 'no-repeat',
                    backgroundPosition: 'right 6px center',
                    paddingRight: 20,
                  }}
                >
                  {chatgptStatus.signedIn && chatgptStatus.planUsageEnabled && chatgptModels.length > 0 && (
                    <optgroup label="ChatGPT">
                      {chatgptModels.map((m) => (
                        <option key={`chatgpt::${m.slug}`} value={`chatgpt::${m.slug}`}>
                          {m.displayName}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Bring your own agent">
                    {BYO_AGENT_IDS.map((id) => (
                      <option key={`${id}::${BYO_DEFAULT_MODEL}`} value={`${id}::${BYO_DEFAULT_MODEL}`}>
                        {BYO_AGENTS[id].label}
                      </option>
                    ))}
                  </optgroup>
                  {ollamaModels.length > 0 && (
                    <optgroup label="Ollama (local)">
                      {ollamaModels.map((m) => (
                        <option key={`ollama::${m}`} value={`ollama::${m}`}>{m}</option>
                      ))}
                    </optgroup>
                  )}
                  {enabledAnthropicModels.length > 0 && (
                    <optgroup label="Claude">
                      {enabledAnthropicModels.map((m) => (
                        <option key={`anthropic::${m}`} value={`anthropic::${m}`}>{MODEL_LABELS[m] || m}</option>
                      ))}
                    </optgroup>
                  )}
                  {enabledOpenaiModels.length > 0 && (
                    <optgroup label="OpenAI">
                      {enabledOpenaiModels.map((m) => (
                        <option key={`openai::${m}`} value={`openai::${m}`}>{MODEL_LABELS[m] || m}</option>
                      ))}
                    </optgroup>
                  )}
                  {enabledGoogleModels.length > 0 && (
                    <optgroup label="Google Gemini">
                      {enabledGoogleModels.map((m) => (
                        <option key={`google::${m}`} value={`google::${m}`}>{MODEL_LABELS[m] || m}</option>
                      ))}
                    </optgroup>
                  )}
                  {enabledXaiModels.length > 0 && (
                    <optgroup label="xAI Grok">
                      {enabledXaiModels.map((m) => (
                        <option key={`xai::${m}`} value={`xai::${m}`}>{MODEL_LABELS[m] || m}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div className="flex-1" />

              {/* Voice provider toggle + mic */}
              <div className="flex items-center gap-0.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const next = voiceProvider === 'openai' ? 'grok' : 'openai';
                    setVoiceProvider(next);
                    updateSettings({
                      voice: { ...appSettings.voice, voiceProvider: next },
                    });
                  }}
                  title={`Voice: ${voiceProvider === 'openai' ? 'OpenAI' : 'Grok'} (click to switch)`}
                  aria-label={`Switch voice provider (currently ${voiceProvider === 'openai' ? 'OpenAI' : 'Grok'})`}
                  className="flex items-center justify-center h-6 px-1.5 rounded-md text-[10px] font-medium transition-colors hover:bg-white/[0.1] outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {voiceProvider === 'openai' ? 'GPT' : 'Grok'}
                </button>
                <button
                  type="button"
                  onClick={toggleVoice}
                  title="Start voice conversation"
                  aria-label="Start voice conversation"
                  className="flex items-center justify-center size-6 rounded-md transition-colors hover:bg-white/[0.1] outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <Mic className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </button>
              </div>
            </div>

            {provider === 'chatgpt' && chatgptStatus.signedIn && (
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06] text-[11px] text-zinc-400">
                <span
                  className="inline-flex items-center gap-1.5 min-w-0 truncate"
                  title={
                    chatgptStatus.activeAccount?.email
                      ? `Signed in as ${chatgptStatus.activeAccount.email}`
                      : 'Using your ChatGPT plan'
                  }
                >
                  <ChatGptLogo className="size-3 shrink-0 text-zinc-300" />
                  <span className="truncate">Using ChatGPT plan</span>
                </span>
                <button
                  type="button"
                  onClick={() => void electronAPI.openExternal(CHATGPT_USAGE_URL)}
                  className="inline-flex items-center gap-1 shrink-0 text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  Manage usage
                  <ExternalLink className="size-2.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
