import {
  listFiles,
  searchFiles,
  readFile,
  writeFile,
  deleteFile,
} from './file-system';
import { createVaultToolExecutor } from '../../shared/chat-vault-tools';
import { isByoAgentId } from '../../shared/byo-agents';
import { handleByoChat } from './byo-agents';
import { streamChatWithModel } from '../../shared/ai-chat';
import {
  DEFAULT_SYSTEM_PROMPT,
  runAnthropicChat,
  runGoogleChat,
  runOllamaChat,
  runOpenAIChat,
  runXAIChat,
  type ChatLoopOptions,
  type ChatMessage,
  type ChatProvider,
  type ChatResult,
} from '../../shared/chat-providers';
import type { LanguageModel } from 'ai';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ChatRequest {
  messages: ChatMessage[];
  provider: ChatProvider;
  model: string;
  apiKey?: string;
  systemPrompt?: string;
  ollamaEndpoint?: string;
  // Injected by tests. Production chat still uses the provider HTTP loops.
  languageModel?: LanguageModel;
}

// ---------------------------------------------------------------------------
// Tool execution — uses file-system.ts functions
// ---------------------------------------------------------------------------

const executeTool = createVaultToolExecutor({ searchFiles, listFiles, readFile, writeFile, deleteFile });

// ---------------------------------------------------------------------------
// Main handler — exported for IPC registration
// ---------------------------------------------------------------------------

export async function handleChat(opts: ChatRequest): Promise<ChatResult> {
  const {
    messages,
    provider,
    model,
    apiKey,
    systemPrompt: customSystemPrompt,
    ollamaEndpoint,
    languageModel,
  } = opts;

  if (!messages || !provider || !model) {
    throw new Error('Missing required fields: messages, provider, model');
  }

  const sysPrompt = customSystemPrompt || DEFAULT_SYSTEM_PROMPT;
  const loop: ChatLoopOptions = {
    messages,
    model,
    systemPrompt: sysPrompt,
    executeTool,
  };

  if (languageModel) {
    return streamChatWithModel({
      model: languageModel,
      messages,
      system: sysPrompt,
    });
  }

  if (isByoAgentId(provider)) {
    return handleByoChat({
      messages,
      provider,
      systemPrompt: sysPrompt,
    });
  }

  if (provider === 'ollama') {
    return runOllamaChat({ ...loop, endpoint: ollamaEndpoint });
  }

  if (provider === 'openai') {
    if (!apiKey) throw new Error('OpenAI API key is required. Add it in Settings > AI & Models.');
    return runOpenAIChat({ ...loop, apiKey });
  }

  if (provider === 'anthropic') {
    if (!apiKey) throw new Error('Anthropic API key is required. Add it in Settings > AI & Models.');
    return runAnthropicChat({ ...loop, apiKey });
  }

  if (provider === 'google') {
    if (!apiKey) throw new Error('Google API key is required. Add it in Settings > AI & Models.');
    return runGoogleChat({ ...loop, apiKey });
  }

  if (provider === 'xai') {
    if (!apiKey) throw new Error('xAI API key is required. Add it in Settings > AI & Models.');
    return runXAIChat({ ...loop, apiKey });
  }

  throw new Error(`Unknown provider: ${provider}`);
}
