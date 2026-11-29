import {
  CHATGPT_API_RESOURCE,
  ResponsesStreamAccumulator,
  extractChatGptErrorBody,
  formatChatGptError,
  type ResponsesStreamResult,
} from '../../shared/chatgpt-auth';
import { replaceAllLiteral } from '../../shared/replace-text';
import { getChatGptAuthStatus, getValidAccessToken } from './chatgpt-auth';
import { deleteFile, listFiles, readFile, writeFile } from './file-system';

export interface ChatGptChatMessage {
  role: string;
  content: string;
}

export interface ChatGptChatRequest {
  messages: ChatGptChatMessage[];
  provider: string;
  model: string;
  systemPrompt?: string;
}

export interface ChatGptToolCallRecord {
  name: string;
  args: Record<string, string>;
  result: string;
}

export interface ChatGptChatResult {
  message: string;
  toolCalls: ChatGptToolCallRecord[];
}

const DEFAULT_SYSTEM_PROMPT =
  'You are Traces, an AI assistant embedded in a knowledge management app called Traces. ' +
  "You can read, write, edit, search, and delete files in the user's vault. " +
  'Use tools to help the user manage their notes and knowledge base. ' +
  'Always be helpful and proactive.';

const MAX_TOOL_ROUNDS = 5;

function responsesVaultTools() {
  return [
    {
      type: 'function' as const,
      name: 'list_files',
      description: 'List all files in the current vault',
      parameters: { type: 'object', properties: {}, required: [] },
    },
    {
      type: 'function' as const,
      name: 'read_file',
      description: 'Read the contents of a file',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'The file path relative to vault root' },
        },
        required: ['path'],
      },
    },
    {
      type: 'function' as const,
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
    {
      type: 'function' as const,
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
    {
      type: 'function' as const,
      name: 'delete_file',
      description: 'Delete a file',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'The file path relative to vault root' },
        },
        required: ['path'],
      },
    },
    {
      type: 'function' as const,
      name: 'search_files',
      description: 'Search for text across all files in the vault',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The search query' },
        },
        required: ['query'],
      },
    },
  ];
}

async function executeVaultTool(
  toolName: string,
  args: Record<string, string>,
): Promise<string> {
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
}

function isToolsUnsupportedCapability(detail: {
  code?: string;
  message?: string;
  param?: string;
}): boolean {
  if (detail.code !== 'subscription_sharing_unsupported_capability') return false;
  return /\btools?\b/i.test(`${detail.param ?? ''} ${detail.message ?? ''}`);
}

async function consumeResponsesStream(res: Response): Promise<ResponsesStreamResult> {
  const accumulator = new ResponsesStreamAccumulator();
  if (!res.body) {
    const text = await res.text();
    accumulator.push(text);
    accumulator.flush();
    return accumulator.getResult();
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        accumulator.push(decoder.decode(value, { stream: true }));
      }
    }
    const trailing = decoder.decode();
    if (trailing) {
      accumulator.push(trailing);
    }
    accumulator.flush();
  } finally {
    reader.releaseLock();
  }

  return accumulator.getResult();
}

type ResponsesInputItem =
  | { type: 'message'; role: 'user' | 'assistant'; content: string }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string };

export async function handleChatGptChat(
  opts: ChatGptChatRequest,
): Promise<ChatGptChatResult> {
  const { messages, model, systemPrompt: customSystemPrompt } = opts;

  if (!messages || !model) {
    throw new Error('Missing required fields: messages, model');
  }

  // Fail closed: require an active ChatGPT sign-in with plan usage scope.
  // NEVER fall back to an OpenAI API key.
  const status = getChatGptAuthStatus();
  if (!status.signedIn || !status.activeClientId) {
    throw new Error('Sign in with ChatGPT in Settings > AI & Models to use ChatGPT models.');
  }
  if (!status.planUsageEnabled) {
    throw new Error(formatChatGptError('chatpass_v2_scope_not_authorized'));
  }

  const clientId = status.activeClientId;
  let instructions = customSystemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT;
  const input: ResponsesInputItem[] = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content.trim()) {
        instructions = `${msg.content.trim()}\n\n${instructions}`;
      }
      continue;
    }
    const role: 'user' | 'assistant' = msg.role === 'assistant' ? 'assistant' : 'user';
    input.push({
      type: 'message',
      role,
      content: msg.content,
    });
  }

  const tools = responsesVaultTools();
  const toolCalls: ChatGptToolCallRecord[] = [];
  let toolsEnabled = true;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    let accessToken = await getValidAccessToken(clientId);
    let refreshedAfter401 = false;
    let retriedWithoutTools = false;
    let streamResult: ResponsesStreamResult | null = null;

    while (true) {
      const includeTools = toolsEnabled && round < MAX_TOOL_ROUNDS;
      // Strictly obey SIWC preview limitations:
      // store: false, stream: true, instructions top-level, no previous_response_id,
      // no max_output_tokens, no temperature, no top_p, no metadata.
      const body: Record<string, unknown> = {
        model,
        store: false,
        stream: true,
        instructions,
        input,
      };
      if (includeTools) {
        body.tools = tools;
      }

      const res = await fetch(`${CHATGPT_API_RESOURCE}/responses`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(body),
      });

      if (res.status === 401 && !refreshedAfter401) {
        refreshedAfter401 = true;
        accessToken = await getValidAccessToken(clientId, { forceRefresh: true });
        continue;
      }

      if (!res.ok) {
        const errDetail = extractChatGptErrorBody(await res.text());
        if (
          res.status === 400 &&
          includeTools &&
          !retriedWithoutTools &&
          isToolsUnsupportedCapability(errDetail)
        ) {
          toolsEnabled = false;
          retriedWithoutTools = true;
          continue;
        }
        throw new Error(formatChatGptError(errDetail.code, errDetail.message, res.status));
      }

      const parsed = await consumeResponsesStream(res);

      if (parsed.failedError) {
        if (
          includeTools &&
          !retriedWithoutTools &&
          isToolsUnsupportedCapability(parsed.failedError)
        ) {
          toolsEnabled = false;
          retriedWithoutTools = true;
          continue;
        }
        throw new Error(
          formatChatGptError(parsed.failedError.code, parsed.failedError.message),
        );
      }

      if (parsed.incomplete) {
        throw new Error(
          `ChatGPT response ended incomplete (${parsed.incompleteReason || 'unknown reason'}). Please try again.`,
        );
      }

      if (!parsed.completed) {
        throw new Error('ChatGPT response stream ended before completion. Please try again.');
      }

      streamResult = parsed;
      break;
    }

    if (!streamResult) {
      throw new Error('ChatGPT did not return a response.');
    }

    if (streamResult.functionCalls.length > 0 && round < MAX_TOOL_ROUNDS) {
      for (const fc of streamResult.functionCalls) {
        let parsedArgs: Record<string, string> = {};
        try {
          const raw: unknown = JSON.parse(fc.arguments);
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            parsedArgs = Object.fromEntries(
              Object.entries(raw as Record<string, unknown>).map(([k, v]) => [
                k,
                typeof v === 'string' ? v : String(v ?? ''),
              ]),
            );
          }
        } catch {
          // Malformed tool arguments fall through with empty object
        }

        let output: string;
        try {
          output = await executeVaultTool(fc.name, parsedArgs);
        } catch (err) {
          output = `Error: ${err instanceof Error ? err.message : String(err)}`;
        }

        toolCalls.push({ name: fc.name, args: parsedArgs, result: output });
        input.push({
          type: 'function_call',
          call_id: fc.callId,
          name: fc.name,
          arguments: fc.arguments,
        });
        input.push({
          type: 'function_call_output',
          call_id: fc.callId,
          output,
        });
      }
      continue;
    }

    return {
      message: streamResult.text || 'No response from ChatGPT',
      toolCalls,
    };
  }

  return { message: 'Reached maximum tool call iterations.', toolCalls };
}
