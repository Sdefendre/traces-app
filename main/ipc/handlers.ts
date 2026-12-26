import { ensureIndex } from './vault-file-cache';
import { ipcMain, app, safeStorage, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import {
  SECRET_STORAGE_META_KEY,
  decodeApiKeysFromDisk,
  encodeApiKeysForDisk,
  getSecretStorageStatus,
  stripSecretStorageMeta,
} from './secret-storage';
import {
  setVaultRoot,
  getVaultRoot,
  listFiles,
  listVaultEntries,
  searchFiles,
  listFolders,
  readFile,
  writeFile,
  createFile,
  createFolder,
  renameFile,
  deleteFile,
} from './file-system';
import type { ByoAgentId } from '../../shared/byo-agents';
import type { ChatGptSignInOptions } from '../../shared/chatgpt-auth';

const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'];
const GROK_VOICES = ['Ara', 'Rex', 'Sal', 'Eve', 'Leo'];

// API keys typed this session when the OS keyring cannot encrypt them.
let sessionApiKeys: Record<string, string> | null = null;

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

function readRawSettings(): Record<string, unknown> {
  try {
    const data = fs.readFileSync(getSettingsPath(), 'utf-8');
    const parsed = JSON.parse(data);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function writeSettingsAtomic(data: Record<string, unknown>): void {
  const settingsPath = getSettingsPath();
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  const stripped = stripSecretStorageMeta(data);
  const incomingKeys = asKeyMap(stripped.apiKeys);
  const payload = incomingKeys
    ? {
        ...stripped,
        apiKeys: encodeApiKeysForDisk(incomingKeys, incomingKeys, safeStorage).apiKeys,
      }
    : stripped;
  const tmpPath = `${settingsPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, settingsPath);
}

function asKeyMap(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

export interface SaveSettingsResult {
  secretsPersisted: boolean;
  warning: string | null;
}

export function readSavedVaultPath(): string {
  const raw = readRawSettings();
  return typeof raw.vaultPath === 'string' ? raw.vaultPath.trim() : '';
}

export function loadSettings(): Record<string, unknown> {
  const raw = readRawSettings();
  const decoded = decodeApiKeysFromDisk(asKeyMap(raw.apiKeys), safeStorage);
  if (decoded.shouldRewrite) {
    // Upgrade path: legacy plaintext must keep working this session even when we
    // cannot re-encrypt. Scrub the file, but seed session memory first.
    if (!safeStorage.isEncryptionAvailable()) {
      const nextSession: Record<string, string> = { ...(sessionApiKeys ?? {}) };
      for (const [provider, value] of Object.entries(decoded.apiKeys)) {
        if (typeof value === 'string' && value.length > 0) {
          nextSession[provider] = value;
        }
      }
      sessionApiKeys = Object.keys(nextSession).length > 0 ? nextSession : null;
    }
    const encoded = encodeApiKeysForDisk(decoded.apiKeys, asKeyMap(raw.apiKeys), safeStorage);
    writeSettingsAtomic({ ...raw, apiKeys: encoded.apiKeys });
  }
  const apiKeys = {
    ...decoded.apiKeys,
    ...(sessionApiKeys ?? {}),
  };
  return {
    ...raw,
    apiKeys,
    [SECRET_STORAGE_META_KEY]: getSecretStorageStatus(safeStorage),
  };
}

export function saveSettings(data: Record<string, unknown>): SaveSettingsResult {
  const existing = readRawSettings();
  const merged: Record<string, unknown> = stripSecretStorageMeta({ ...data });
  // vaultPath is main-process-owned (updated via persistVaultPath / vault:openFolder).
  // Never let a stale renderer snapshot overwrite the active persisted vault path.
  delete merged.vaultPath;
  if (typeof existing.vaultPath === 'string' && existing.vaultPath.trim()) {
    merged.vaultPath = existing.vaultPath;
  }

  const incomingKeys = asKeyMap(merged.apiKeys) ?? {};
  const encoded = encodeApiKeysForDisk(incomingKeys, asKeyMap(existing.apiKeys), safeStorage);
  if (!encoded.secretsPersisted) {
    const nextSession: Record<string, string> = {};
    for (const [provider, value] of Object.entries(incomingKeys)) {
      if (typeof value === 'string') nextSession[provider] = value;
    }
    sessionApiKeys = nextSession;
  } else {
    sessionApiKeys = null;
  }

  writeSettingsAtomic({ ...merged, apiKeys: encoded.apiKeys });
  return {
    secretsPersisted: encoded.secretsPersisted,
    warning: encoded.warning,
  };
}

export function persistVaultPath(selectedPath: string): void {
  const existing = readRawSettings();
  writeSettingsAtomic({ ...existing, vaultPath: selectedPath });
}

export function registerIpcHandlers(vaultRoot: string) {
  setVaultRoot(vaultRoot);

  ipcMain.handle('vault:getVaultPath', async () => getVaultRoot());

  ipcMain.handle('vault:listFiles', async () => {
    return listFiles();
  });

  ipcMain.handle('vault:listFolders', async () => {
    return listFolders();
  });

  ipcMain.handle('vault:listEntries', async () => {
    return listVaultEntries();
  });

  ipcMain.handle('vault:readFile', async (_event, filePath: string) => {
    return readFile(filePath);
  });

  ipcMain.handle('vault:writeFile', async (_event, filePath: string, content: string) => {
    return writeFile(filePath, content);
  });

  ipcMain.handle('vault:createFile', async (_event, filePath: string, content?: string) => {
    return createFile(filePath, content);
  });

  ipcMain.handle('vault:createFolder', async (_event, folderPath: string) => {
    return createFolder(folderPath);
  });

  ipcMain.handle('vault:renameFile', async (_event, oldPath: string, newPath: string) => {
    return renameFile(oldPath, newPath);
  });

  ipcMain.handle('vault:deleteFile', async (_event, filePath: string) => {
    return deleteFile(filePath);
  });

  ipcMain.handle('vault:getGraphData', async () => {
    const root = getVaultRoot();
    const index = ensureIndex(root);
    await index.graph();
    // A watcher rescan may have replaced the in-flight first build.
    return index.graph();
  });

  ipcMain.handle('settings:load', async () => {
    return loadSettings();
  });

  ipcMain.handle('settings:save', async (_event, data: Record<string, unknown>) => {
    return saveSettings(data);
  });

  ipcMain.handle(
    'realtime:createSession',
    async (
      _event,
      opts: { apiKey: string; voice?: string; instructions?: string }
    ) => {
      const key = opts.apiKey && opts.apiKey.trim();
      if (!key) throw new Error('OpenAI API key is required for voice mode. Add it in Settings > AI & Models.');
      const { REALTIME_TOOLS } = await import('./realtime-tools');
      const sessionConfig = {
        session: {
          type: 'realtime',
          model: 'gpt-realtime',
          audio: {
            output: { voice: opts.voice || 'verse' },
            input: {
              transcription: { model: 'gpt-4o-mini-transcribe' },
            },
          },
          tools: REALTIME_TOOLS,
          ...(opts.instructions ? { instructions: opts.instructions } : {}),
        },
      };
      const res = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(sessionConfig),
      });
      if (!res.ok) {
        const text = await res.text();
        const { formatUpstreamError } = await import('../../shared/api-errors');
        throw new Error(formatUpstreamError('OpenAI voice', res.status, text));
      }
      const data = (await res.json()) as { value: string; session?: { id?: string } };
      return {
        clientSecret: data.value,
        sessionId: data.session?.id ?? '',
      };
    }
  );

  ipcMain.handle(
    'realtime:createGrokSession',
    async (_event, opts: { apiKey: string }) => {
      const key = opts.apiKey && opts.apiKey.trim();
      if (!key) throw new Error('xAI API key is required for Grok voice mode. Add it in Settings > AI & Models.');
      const res = await fetch('https://api.x.ai/v1/realtime/client_secrets', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expires_after: { seconds: 300 } }),
      });
      if (!res.ok) {
        const text = await res.text();
        const { formatUpstreamError } = await import('../../shared/api-errors');
        throw new Error(formatUpstreamError('Grok voice', res.status, text));
      }
      const data = (await res.json()) as { value?: string; client_secret?: string };
      const clientSecret = data.value ?? data.client_secret ?? '';
      if (!clientSecret) throw new Error('Grok voice did not return a session secret.');
      return { clientSecret };
    }
  );

  ipcMain.handle(
    'realtime:executeTool',
    async (
      _event,
      opts: { toolName: string; args: Record<string, string> }
    ) => {
      const { toolName, args } = opts;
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
          const { replaceAllLiteral } = await import('../../shared/replace-text');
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
          return JSON.stringify(await searchFiles(query));
        }
        case 'list_voices': {
          const settings = readRawSettings();
          const voiceSettings = (settings.voice as Record<string, unknown>) ?? {};
          const provider = (voiceSettings.voiceProvider as string) ?? 'openai';
          const voices = provider === 'grok' ? GROK_VOICES : OPENAI_VOICES;
          const current = provider === 'grok'
            ? (voiceSettings.grokVoice as string) ?? 'Ara'
            : (voiceSettings.voice as string) ?? 'verse';
          return JSON.stringify({ provider, voices, current });
        }
        case 'change_voice': {
          const settings = readRawSettings();
          const voiceSettings = (settings.voice as Record<string, unknown>) ?? {};
          const provider = (voiceSettings.voiceProvider as string) ?? 'openai';
          const voices = provider === 'grok' ? GROK_VOICES : OPENAI_VOICES;
          const requested = args.voice?.trim();
          if (!requested) return 'Error: voice is required';
          if (!voices.includes(requested)) {
            return `Error: Invalid voice "${requested}". Available: ${voices.join(', ')}`;
          }
          const updated = {
            ...settings,
            voice: {
              ...voiceSettings,
              ...(provider === 'grok' ? { grokVoice: requested } : { voice: requested }),
            },
          };
          writeSettingsAtomic(updated);
          return `Voice changed to ${requested}. The new voice will apply to your next response.`;
        }
        default:
          return `Unknown tool: ${toolName}`;
      }
    }
  );

  ipcMain.handle('chat:send', async (_event, opts) => {
    if (opts && opts.provider === 'chatgpt') {
      const { handleChatGptChat } = await import('./chatgpt-chat');
      return handleChatGptChat(opts);
    }
    const { handleChat } = await import('./chat-handler');
    return handleChat(opts);
  });

  ipcMain.handle('agents:status', async () => {
    const { getByoAgentStatuses } = await import('./byo-agents');
    return getByoAgentStatuses();
  });

  ipcMain.handle('agents:login', async (_event, id: ByoAgentId) => {
    const { startByoAgentLogin } = await import('./byo-agents');
    return startByoAgentLogin(id);
  });

  ipcMain.handle('chatgpt:getStatus', async () => {
    const { getChatGptAuthStatus } = await import('./chatgpt-auth');
    return getChatGptAuthStatus();
  });

  ipcMain.handle('chatgpt:signIn', async (_event, opts?: ChatGptSignInOptions) => {
    const { signInWithChatGpt } = await import('./chatgpt-auth');
    return signInWithChatGpt(opts);
  });

  ipcMain.handle('chatgpt:signOut', async (_event, clientId?: string) => {
    const { signOutChatGpt } = await import('./chatgpt-auth');
    return signOutChatGpt(clientId);
  });

  ipcMain.handle('chatgpt:switchAccount', async (_event, clientId: string) => {
    const { switchChatGptAccount } = await import('./chatgpt-auth');
    return switchChatGptAccount(clientId);
  });

  ipcMain.handle('chatgpt:listModels', async () => {
    const { listChatGptModels } = await import('./chatgpt-auth');
    return listChatGptModels();
  });

  ipcMain.handle('app:openExternal', async (_event, url: string) => {
    if (typeof url !== 'string' || !url.trim()) {
      throw new Error('A valid HTTPS URL is required.');
    }
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      throw new Error('Invalid URL.');
    }
    if (parsed.protocol !== 'https:') {
      throw new Error('Only https:// URLs can be opened externally.');
    }
    await shell.openExternal(parsed.toString());
  });
}
