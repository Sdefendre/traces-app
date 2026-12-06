import {
  listFiles,
  readFile,
  writeFile,
  deleteFile,
} from './file-system';
import { replaceAllLiteral } from '../../shared/replace-text';
import { isByoAgentId } from '../../shared/byo-agents';
import { handleByoChat } from './byo-agents';
import { streamChatWithModel } from '../../shared/ai-chat';
import { normalizeOllamaEndpoint } from '../../shared/ollama';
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
  type ExecuteTool,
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

const MAX_ITERATIONS_MESSAGE = 'Reached maximum tool call iterations.';

// ---------------------------------------------------------------------------
// Tool execution — uses file-system.ts functions
// ---------------------------------------------------------------------------

const executeTool: ExecuteTool = async (toolName, args) => {
  switch (toolName) {
    case 'list_files': {
      const files = await listFiles();
      return JSON.stringify(files);
    }
    case 'read_file': {
      return await readFile(args.path);
    }
    case 'write_file': {
      await writeFile(args.path, args.content);
      return `File written: ${args.path}`;
    }
    case 'edit_file': {
      if (!args.old_text) return 'Error: old_text is required';
      const content = await readFile(args.path);
      const updated = replaceAllLiteral(content, args.old_text, args.new_text ?? '');
      if (updated === null) {
        return `Error: Could not find the specified text in ${args.path}`;
      }
      await writeFile(args.path, updated);
      return `File edited: ${args.path}`;
    }
    case 'delete_file': {
      await deleteFile(args.path);
      return `File deleted: ${args.path}`;
    }
    case 'search_files': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) return 'Error: query is required';
      const needle = query.toLowerCase();
      const files = await listFiles();
      const results: string[] = [];
      for (const file of files) {
        try {
          const content = await readFile(file);
          if (content.toLowerCase().includes(needle)) {
            results.push(file);
          }
        } catch {
          // Skip unreadable or vanished files during search
        }
      }
      return JSON.stringify(results);
    }
    default:
      return `Unknown tool: ${toolName}`;
  }
};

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
    maxIterationsMessage: MAX_ITERATIONS_MESSAGE,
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
    return runOllamaChat({ ...loop, endpoint: normalizeOllamaEndpoint(ollamaEndpoint) });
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
