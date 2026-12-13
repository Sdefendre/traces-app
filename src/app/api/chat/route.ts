import { NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import type { LanguageModel } from 'ai';
import { isByoAgentId } from '../../../../shared/byo-agents';
import { createVaultToolExecutor } from '../../../../shared/chat-vault-tools';
import { isMarkdownFile } from '../../../../shared/paths';
import { realpathInsideRoot } from '../../../../shared/vault-guard';
import { streamChatWithModel } from '../../../../shared/ai-chat';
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
} from '../../../../shared/chat-providers';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ChatRequest {
  messages: ChatMessage[];
  provider: ChatProvider;
  model: string;
  apiKey?: string;
  vaultPath?: string;
  systemPrompt?: string;
  ollamaEndpoint?: string;
}

// ---------------------------------------------------------------------------
// File system helpers
// ---------------------------------------------------------------------------

const IGNORE_DIRS = ['Google-Drive', 'node_modules'];

async function listFilesRecursive(dir: string, base?: string): Promise<string[]> {
  const root = base ?? dir;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.') || IGNORE_DIRS.includes(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await listFilesRecursive(fullPath, root);
      files.push(...sub);
    } else if (entry.isFile() && isMarkdownFile(entry.name)) {
      files.push(path.relative(root, fullPath));
    }
  }

  return files;
}

function createRouteToolExecutor(vaultRoot: string) {
  return createVaultToolExecutor({
    listFiles: () => listFilesRecursive(vaultRoot),
    async readFile(filePath) {
      const fullPath = await realpathInsideRoot(vaultRoot, filePath);
      return fs.readFile(fullPath, 'utf-8');
    },
    async writeFile(filePath, content) {
      const fullPath = await realpathInsideRoot(vaultRoot, filePath);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, content, 'utf-8');
    },
    async deleteFile(filePath) {
      const fullPath = await realpathInsideRoot(vaultRoot, filePath);
      await fs.unlink(fullPath);
    },
  });
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(req: Request) {
  return handleChatRoute((await req.json()) as ChatRequest);
}

async function handleChatRoute(
  body: ChatRequest,
  options?: { languageModel?: LanguageModel },
) {
  try {
    const {
      messages,
      provider,
      model,
      apiKey,
      systemPrompt: customSystemPrompt,
      ollamaEndpoint,
    } = body;

    if (!messages || !provider || !model) {
      return NextResponse.json(
        { error: 'Missing required fields: messages, provider, model' },
        { status: 400 },
      );
    }

    if (options?.languageModel) {
      const result = await streamChatWithModel({
        model: options.languageModel,
        messages,
        system: customSystemPrompt || DEFAULT_SYSTEM_PROMPT,
      });
      return NextResponse.json(result);
    }

    // The folder is chosen by the desktop app, not by the request. A caller
    // must not be able to point these tools at an arbitrary directory.
    const vaultRoot =
      process.env.TRACES_VAULT_DIR ||
      process.env.VAULT_PATH ||
      path.join(process.env.HOME || process.env.USERPROFILE || '', 'Desktop', 'Traces Notes');

    // Use custom system prompt if provided, otherwise default
    const sysPrompt = customSystemPrompt || DEFAULT_SYSTEM_PROMPT;
    const loop: ChatLoopOptions = {
      messages,
      model,
      systemPrompt: sysPrompt,
      executeTool: createRouteToolExecutor(vaultRoot),
    };

    if (isByoAgentId(provider)) {
      return NextResponse.json(
        {
          error:
            'Bring-your-own agents run through the Traces desktop app, which can see your local Codex, Grok CLI, or Claude login. This browser-only path cannot sign in or call those CLIs, and it will not fall back to an API key.',
        },
        { status: 503 },
      );
    }

    // ----- Ollama (no key needed) -----
    if (provider === 'ollama') {
      const result = await runOllamaChat({ ...loop, endpoint: ollamaEndpoint });
      return NextResponse.json(result);
    }

    // ----- OpenAI -----
    if (provider === 'openai') {
      const key = apiKey || process.env.OPENAI_API_KEY;
      if (!key) {
        return NextResponse.json(
          { error: 'OpenAI API key not configured. Set OPENAI_API_KEY in .env.local or pass apiKey.' },
          { status: 503 },
        );
      }
      const result = await runOpenAIChat({ ...loop, apiKey: key });
      return NextResponse.json(result);
    }

    // ----- Anthropic -----
    if (provider === 'anthropic') {
      const key = apiKey || process.env.ANTHROPIC_API_KEY;
      if (!key) {
        return NextResponse.json(
          { error: 'Anthropic API key not configured. Set ANTHROPIC_API_KEY in .env.local or pass apiKey.' },
          { status: 503 },
        );
      }
      const result = await runAnthropicChat({ ...loop, apiKey: key });
      return NextResponse.json(result);
    }

    // ----- Google Gemini -----
    if (provider === 'google') {
      const key = apiKey || process.env.GOOGLE_API_KEY;
      if (!key) {
        return NextResponse.json(
          { error: 'Google API key not configured. Set GOOGLE_API_KEY in .env.local or pass apiKey.' },
          { status: 503 },
        );
      }
      const result = await runGoogleChat({ ...loop, apiKey: key });
      return NextResponse.json(result);
    }

    // ----- xAI Grok -----
    if (provider === 'xai') {
      const key = apiKey || process.env.XAI_API_KEY;
      if (!key) {
        return NextResponse.json(
          { error: 'xAI API key not configured. Set XAI_API_KEY in .env.local or pass apiKey.' },
          { status: 503 },
        );
      }
      const result = await runXAIChat({ ...loop, apiKey: key });
      return NextResponse.json(result);
    }

    return NextResponse.json(
      { error: `Unknown provider: ${provider}` },
      { status: 400 },
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Failed to process request';
    console.error('[chat route]', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
