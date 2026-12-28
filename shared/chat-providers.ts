/**
 * The one copy of the multi-provider chat loop (tool definitions plus the
 * Anthropic / OpenAI / xAI / Ollama / Gemini request + tool-call loops).
 *
 * Used by both the Electron IPC handler (main/ipc/chat-handler.ts) and the
 * Next dev API route (src/app/api/chat/route.ts). Each entry point injects
 * the shared tool executor with its own vault filesystem functions.
 * Do not copy these loops into an entry point; the `chat-providers/shared-loop`
 * ESLint rule checks common provider endpoint spellings and the names of
 * the shared tool builders outside this module.
 */
import { formatUpstreamError } from './api-errors';
import { normalizeOllamaEndpoint } from './ollama';
import type { StreamChatMessage, StreamChatResult, StreamChatToolCall } from './ai-chat';

export type ChatProvider =
  | 'ollama'
  | 'openai'
  | 'anthropic'
  | 'xai'
  | 'google'
  | 'codex'
  | 'grok-cli'
  | 'claude';

export type ChatMessage = StreamChatMessage;
export type ToolCallRecord = StreamChatToolCall;
export type ChatResult = StreamChatResult;
export type ToolArgs = Record<string, string>;
export type ExecuteTool = (toolName: string, args: ToolArgs) => Promise<string>;

export const DEFAULT_SYSTEM_PROMPT =
  'You are Traces, an AI assistant embedded in a knowledge management app called Traces. ' +
  "You can read, write, edit, search, and delete files in the user's vault. " +
  'Use tools to help the user manage their notes and knowledge base. ' +
  'Always be helpful and proactive.';

const MAX_ITERATIONS = 10;
export const MAX_ITERATIONS_MESSAGE =
  'Reached maximum tool call iterations. Please try again with a simpler request.';

/** Options every provider loop takes. */
export interface ChatLoopOptions {
  messages: ChatMessage[];
  model: string;
  systemPrompt: string;
  executeTool: ExecuteTool;
}

// Tool definitions — provider-specific formats

export function toolsForOpenAI() {
  return [
    {
      type: 'function' as const,
      function: {
        name: 'list_files',
        description: 'List all files in the current vault',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    {
      type: 'function' as const,
      function: {
        name: 'read_file',
        description: 'Read the contents of a file',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string', description: 'The file path relative to vault root' } },
          required: ['path'],
        },
      },
    },
    {
      type: 'function' as const,
      function: {
        name: 'write_file',
        description: 'Write or create a file with given content',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'The file path relative to vault root' },
            content: { type: 'string', description: 'The content to write' },
          },
          required: ['path', 'content'],
        },
      },
    },
    {
      type: 'function' as const,
      function: {
        name: 'edit_file',
        description: 'Edit a file by replacing old text with new text',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'The file path relative to vault root' },
            old_text: { type: 'string', description: 'The text to find and replace' },
            new_text: { type: 'string', description: 'The replacement text' },
          },
          required: ['path', 'old_text', 'new_text'],
        },
      },
    },
    {
      type: 'function' as const,
      function: {
        name: 'delete_file',
        description: 'Delete a file',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string', description: 'The file path relative to vault root' } },
          required: ['path'],
        },
      },
    },
    {
      type: 'function' as const,
      function: {
        name: 'search_files',
        description: 'Search for text across all files in the vault',
        parameters: {
          type: 'object',
          properties: { query: { type: 'string', description: 'The search query' } },
          required: ['query'],
        },
      },
    },
  ];
}

export function toolsForAnthropic() {
  return [
    {
      name: 'list_files',
      description: 'List all files in the current vault',
      input_schema: { type: 'object' as const, properties: {}, required: [] as string[] },
    },
    {
      name: 'read_file',
      description: 'Read the contents of a file',
      input_schema: {
        type: 'object' as const,
        properties: { path: { type: 'string', description: 'The file path relative to vault root' } },
        required: ['path'],
      },
    },
    {
      name: 'write_file',
      description: 'Write or create a file with given content',
      input_schema: {
        type: 'object' as const,
        properties: {
          path: { type: 'string', description: 'The file path relative to vault root' },
          content: { type: 'string', description: 'The content to write' },
        },
        required: ['path', 'content'],
      },
    },
    {
      name: 'edit_file',
      description: 'Edit a file by replacing old text with new text',
      input_schema: {
        type: 'object' as const,
        properties: {
          path: { type: 'string', description: 'The file path relative to vault root' },
          old_text: { type: 'string', description: 'The text to find and replace' },
          new_text: { type: 'string', description: 'The replacement text' },
        },
        required: ['path', 'old_text', 'new_text'],
      },
    },
    {
      name: 'delete_file',
      description: 'Delete a file',
      input_schema: {
        type: 'object' as const,
        properties: { path: { type: 'string', description: 'The file path relative to vault root' } },
        required: ['path'],
      },
    },
    {
      name: 'search_files',
      description: 'Search for text across all files in the vault',
      input_schema: {
        type: 'object' as const,
        properties: { query: { type: 'string', description: 'The search query' } },
        required: ['query'],
      },
    },
  ];
}

export function toolsForGemini() {
  return [
    {
      functionDeclarations: [
        {
          name: 'list_files',
          description: 'List all files in the current vault',
          parameters: { type: 'OBJECT', properties: {}, required: [] },
        },
        {
          name: 'read_file',
          description: 'Read the contents of a file',
          parameters: {
            type: 'OBJECT',
            properties: { path: { type: 'STRING', description: 'The file path relative to vault root' } },
            required: ['path'],
          },
        },
        {
          name: 'write_file',
          description: 'Write or create a file with given content',
          parameters: {
            type: 'OBJECT',
            properties: {
              path: { type: 'STRING', description: 'The file path relative to vault root' },
              content: { type: 'STRING', description: 'The content to write' },
            },
            required: ['path', 'content'],
          },
        },
        {
          name: 'edit_file',
          description: 'Edit a file by replacing old text with new text',
          parameters: {
            type: 'OBJECT',
            properties: {
              path: { type: 'STRING', description: 'The file path relative to vault root' },
              old_text: { type: 'STRING', description: 'The text to find and replace' },
              new_text: { type: 'STRING', description: 'The replacement text' },
            },
            required: ['path', 'old_text', 'new_text'],
          },
        },
        {
          name: 'delete_file',
          description: 'Delete a file',
          parameters: {
            type: 'OBJECT',
            properties: { path: { type: 'STRING', description: 'The file path relative to vault root' } },
            required: ['path'],
          },
        },
        {
          name: 'search_files',
          description: 'Search for text across all files in the vault',
          parameters: {
            type: 'OBJECT',
            properties: { query: { type: 'STRING', description: 'The search query' } },
            required: ['query'],
          },
        },
      ],
    },
  ];
}

// Provider response shapes (only the fields these loops read)

interface AnthropicContentBlock {
  type: string;
  text?: unknown;
  id: string;
  name: string;
  input?: ToolArgs;
}

interface AnthropicToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
}

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[] | AnthropicToolResultBlock[];
}

interface AnthropicResponse {
  stop_reason?: string;
  content: AnthropicContentBlock[];
}

interface OpenAIToolCall {
  id: string;
  function: { name: string; arguments: string };
}

interface OpenAIMessage {
  role: string;
  content?: string | null;
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
}

interface OpenAIResponse {
  choices?: Array<{ finish_reason?: string; message?: OpenAIMessage }>;
}

interface OllamaMessage {
  role: string;
  content?: string;
  tool_calls?: Array<{ function: { name: string; arguments?: ToolArgs } }>;
}

interface OllamaResponse {
  message?: OllamaMessage;
}

interface GeminiFunctionCall {
  name: string;
  args?: ToolArgs;
}

interface GeminiPart {
  text?: unknown;
  thought?: boolean;
  functionCall?: GeminiFunctionCall;
  functionResponse?: { name: string; response: { result: string } };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
}

function toolErrorMessage(err: unknown): string {
  return `Error: ${err instanceof Error ? err.message : String(err)}`;
}

async function runTool(executeTool: ExecuteTool, name: string, args: ToolArgs): Promise<string> {
  try {
    return await executeTool(name, args);
  } catch (err) {
    return toolErrorMessage(err);
  }
}

/** Say so when a reply ran out of tokens; tool calls in it are incomplete and were not run. */
function withCutOffNotice(text: string, skippedTools: string[]): string {
  const notice = skippedTools.length > 0
    ? `Reply cut off at the length limit, so ${skippedTools.join(', ')} did not run. Try asking for it in smaller parts.`
    : 'Reply cut off at the length limit.';
  return text ? `${text}\n\n[${notice}]` : `[${notice}]`;
}

// Anthropic Claude (agentic tool loop)

export async function runAnthropicChat(
  opts: ChatLoopOptions & { apiKey: string },
): Promise<ChatResult> {
  const { messages, model, apiKey, executeTool } = opts;
  // Anthropic only accepts user / assistant roles; fold system messages in.
  let systemPrompt = opts.systemPrompt;
  const anthropicMessages: AnthropicMessage[] = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      systemPrompt = msg.content + '\n\n' + systemPrompt;
    } else {
      anthropicMessages.push({ role: msg.role, content: msg.content });
    }
  }

  const tools = toolsForAnthropic();
  const toolCalls: ToolCallRecord[] = [];

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        system: systemPrompt,
        messages: anthropicMessages,
        tools,
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(formatUpstreamError('Anthropic', res.status, text));
    }

    const data = (await res.json()) as AnthropicResponse;

    if (data.stop_reason === 'tool_use') {
      // Append the full assistant response (text + tool_use blocks).
      anthropicMessages.push({ role: 'assistant', content: data.content });

      const toolUseBlocks = data.content.filter((b) => b.type === 'tool_use');
      const toolResults: AnthropicToolResultBlock[] = [];

      for (const block of toolUseBlocks) {
        const result = await runTool(executeTool, block.name, block.input ?? {});
        toolCalls.push({ name: block.name, args: block.input ?? {}, result });
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: result });
      }

      anthropicMessages.push({ role: 'user', content: toolResults });
      continue;
    }

    const blocks: Array<{ type?: string; text?: unknown; name?: string }> = Array.isArray(data.content)
      ? data.content
      : [];
    const text = blocks
      .filter((b): b is { type: string; text: string } => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('');
    if (data.stop_reason === 'max_tokens' || data.stop_reason === 'model_context_window_exceeded') {
      const skipped = blocks.flatMap((b) => (b.type === 'tool_use' && b.name ? [b.name] : []));
      return { message: withCutOffNotice(text, skipped), toolCalls };
    }
    return { message: text || 'No response from Claude', toolCalls };
  }

  return { message: MAX_ITERATIONS_MESSAGE, toolCalls };
}

// OpenAI and xAI Grok (OpenAI-compatible chat completions, agentic tool loop)

async function runOpenAICompatibleChat(
  opts: ChatLoopOptions & { apiKey: string },
  url: string,
  label: string,
  emptyReplyName: string,
): Promise<ChatResult> {
  const { messages, model, apiKey, systemPrompt, executeTool } = opts;
  const tools = toolsForOpenAI();
  const toolCalls: ToolCallRecord[] = [];

  const chatMessages: OpenAIMessage[] = [{ role: 'system', content: systemPrompt }];

  for (const msg of messages) {
    if (msg.role === 'system') {
      // Merge a caller-provided system message into the first system message.
      chatMessages[0].content = msg.content + '\n\n' + systemPrompt;
    } else {
      chatMessages.push({ role: msg.role, content: msg.content });
    }
  }

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: chatMessages, tools }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(formatUpstreamError(label, res.status, text));
    }

    const data = (await res.json()) as OpenAIResponse;
    const choice = data.choices?.[0];
    if (!choice) throw new Error(`No choices returned from ${label}`);

    if (choice.finish_reason === 'tool_calls' && choice.message?.tool_calls) {
      chatMessages.push(choice.message);

      for (const tc of choice.message.tool_calls) {
        let args: ToolArgs = {};
        try {
          args = JSON.parse(tc.function.arguments);
        } catch {
          // If parsing fails, use empty args
        }

        const result = await runTool(executeTool, tc.function.name, args);
        toolCalls.push({ name: tc.function.name, args, result });
        chatMessages.push({ role: 'tool', tool_call_id: tc.id, content: result });
      }
      continue;
    }

    if (choice.finish_reason === 'length') {
      const skipped = (choice.message?.tool_calls ?? []).map((tc) => tc.function.name);
      return { message: withCutOffNotice(choice.message?.content ?? '', skipped), toolCalls };
    }
    return { message: choice.message?.content ?? `No response from ${emptyReplyName}`, toolCalls };
  }

  return { message: MAX_ITERATIONS_MESSAGE, toolCalls };
}

export function runOpenAIChat(opts: ChatLoopOptions & { apiKey: string }): Promise<ChatResult> {
  return runOpenAICompatibleChat(opts, 'https://api.openai.com/v1/chat/completions', 'OpenAI', 'OpenAI');
}

export function runXAIChat(opts: ChatLoopOptions & { apiKey: string }): Promise<ChatResult> {
  return runOpenAICompatibleChat(opts, 'https://api.x.ai/v1/chat/completions', 'xAI', 'Grok');
}

// Ollama (OpenAI-compatible tool format, with graceful fallback)

export async function runOllamaChat(
  opts: ChatLoopOptions & { endpoint?: string },
): Promise<ChatResult> {
  const { messages, model, systemPrompt, executeTool } = opts;
  const endpoint = normalizeOllamaEndpoint(opts.endpoint?.trim() || process.env.OLLAMA_ENDPOINT);
  const tools = toolsForOpenAI();
  const toolCalls: ToolCallRecord[] = [];

  const ollamaMessages: OllamaMessage[] = [{ role: 'system', content: systemPrompt }];

  for (const msg of messages) {
    if (msg.role === 'system') {
      ollamaMessages[0].content = msg.content + '\n\n' + systemPrompt;
    } else {
      ollamaMessages.push({ role: msg.role, content: msg.content });
    }
  }

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    let res: Response;
    try {
      res = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: ollamaMessages, tools, stream: false }),
      });
    } catch (err) {
      throw new Error(`Ollama connection error: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (!res.ok) {
      // If tools caused an error on the first attempt, retry without tools.
      if (i === 0) {
        const fallbackRes = await fetch(`${endpoint}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages: ollamaMessages, stream: false }),
        });
        if (!fallbackRes.ok) {
          const text = await fallbackRes.text();
          throw new Error(formatUpstreamError('Ollama', fallbackRes.status, text));
        }
        const fallbackData = (await fallbackRes.json()) as OllamaResponse;
        return { message: fallbackData.message?.content ?? 'No response from Ollama', toolCalls: [] };
      }
      const text = await res.text();
      throw new Error(formatUpstreamError('Ollama', res.status, text));
    }

    const data = (await res.json()) as OllamaResponse;

    if (data.message?.tool_calls && data.message.tool_calls.length > 0) {
      ollamaMessages.push(data.message);

      for (const tc of data.message.tool_calls) {
        const funcName = tc.function?.name;
        const funcArgs = tc.function?.arguments ?? {};

        const result = await runTool(executeTool, funcName, funcArgs);
        toolCalls.push({ name: funcName, args: funcArgs, result });
        ollamaMessages.push({ role: 'tool', content: result });
      }
      continue;
    }

    return { message: data.message?.content ?? 'No response from Ollama', toolCalls };
  }

  return { message: MAX_ITERATIONS_MESSAGE, toolCalls };
}

// Google Gemini (agentic tool loop)

export async function runGoogleChat(
  opts: ChatLoopOptions & { apiKey: string },
): Promise<ChatResult> {
  const { messages, model, apiKey, executeTool } = opts;
  const tools = toolsForGemini();
  const toolCalls: ToolCallRecord[] = [];

  let effectiveSystem = opts.systemPrompt;
  const contents: GeminiContent[] = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      effectiveSystem = msg.content + '\n\n' + effectiveSystem;
      continue;
    }
    contents.push({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }],
    });
  }

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: effectiveSystem }] },
          contents,
          tools,
        }),
      },
    );

    if (!res.ok) {
      const text = await res.text();
      throw new Error(formatUpstreamError('Gemini', res.status, text));
    }

    const data = (await res.json()) as GeminiResponse;
    const candidate = data.candidates?.[0];
    if (!candidate) throw new Error('No candidates returned from Gemini');

    const parts = candidate.content?.parts ?? [];
    const functionCalls = parts.filter(
      (p): p is GeminiPart & { functionCall: GeminiFunctionCall } => Boolean(p.functionCall),
    );

    if (functionCalls.length > 0) {
      contents.push({ role: 'model', parts });

      const functionResponses: GeminiPart[] = [];
      for (const fc of functionCalls) {
        const name = fc.functionCall.name;
        const args = fc.functionCall.args ?? {};

        const result = await runTool(executeTool, name, args);
        toolCalls.push({ name, args, result });
        functionResponses.push({ functionResponse: { name, response: { result } } });
      }

      contents.push({ role: 'user', parts: functionResponses });
      continue;
    }

    // Extract text response (ignoring thought parts).
    const typedParts: Array<{ thought?: boolean; text?: unknown }> = Array.isArray(parts)
      ? parts
      : [];
    const text = typedParts
      .filter((p): p is { thought?: boolean; text: string } => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
    return { message: text || 'No response from Gemini', toolCalls };
  }

  return { message: MAX_ITERATIONS_MESSAGE, toolCalls };
}
