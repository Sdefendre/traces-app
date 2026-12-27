import type { GraphData } from '@/types';
import type { ByoAgentId, ByoAgentStatus } from '../../shared/byo-agents';
import {
  EMPTY_CHATGPT_STATUS,
  type ChatGptAuthStatus,
  type ChatGptModelInfo,
  type ChatGptSignInOptions,
  type ChatGptSignInResult,
  type ChatGptSignOutResult,
} from '../../shared/chatgpt-auth';
import { formatUpstreamError } from '../../shared/api-errors';

export interface RealtimeSessionResult {
  clientSecret: string;
  sessionId: string;
}

export interface GrokSessionResult {
  clientSecret: string;
}

export interface ChatRequest {
  messages: { role: string; content: string }[];
  provider: string;
  model: string;
  apiKey?: string;
  systemPrompt?: string;
  ollamaEndpoint?: string;
}

export interface ChatResult {
  message: string;
  toolCalls: { name: string; args: Record<string, string>; result: string }[];
}

export interface SaveSettingsResult {
  secretsPersisted: boolean;
  warning: string | null;
}

export interface ElectronAPI {
  getVaultPath: () => Promise<string>;
  listFiles: () => Promise<string[]>;
  listFolders: () => Promise<string[]>;
  listEntries?: () => Promise<{ files: string[]; folders: string[] }>;
  readFile: (filePath: string) => Promise<string>;
  writeFile: (filePath: string, content: string) => Promise<void>;
  createFile: (filePath: string, content?: string) => Promise<void>;
  createFolder: (folderPath: string) => Promise<void>;
  renameFile: (oldPath: string, newPath: string) => Promise<void>;
  deleteFile: (filePath: string) => Promise<void>;
  getGraphData: () => Promise<GraphData>;
  openFolder: () => Promise<string | null>;
  loadSettings: () => Promise<Record<string, unknown>>;
  saveSettings: (data: Record<string, unknown>) => Promise<SaveSettingsResult>;
  chat: (opts: ChatRequest) => Promise<ChatResult>;
  getByoAgentStatuses: () => Promise<ByoAgentStatus[]>;
  startByoAgentLogin: (id: ByoAgentId) => Promise<{ started: boolean; detail: string }>;
  getChatGptStatus: () => Promise<ChatGptAuthStatus>;
  signInWithChatGpt: (opts?: ChatGptSignInOptions) => Promise<ChatGptSignInResult>;
  signOutChatGpt: (clientId?: string) => Promise<ChatGptSignOutResult>;
  switchChatGptAccount: (clientId: string) => Promise<ChatGptAuthStatus>;
  listChatGptModels: () => Promise<ChatGptModelInfo[]>;
  openExternal: (url: string) => Promise<void>;
  createRealtimeSession: (opts: { apiKey: string; voice?: string; instructions?: string }) => Promise<RealtimeSessionResult>;
  createGrokSession: (opts: { apiKey: string }) => Promise<GrokSessionResult>;
  executeRealtimeTool: (opts: { toolName: string; args: Record<string, string> }) => Promise<string>;
  onFileChange: (callback: (event: string, filePath: string) => void) => () => void;
  onGraphUpdate: (callback: (data: GraphData) => void) => () => void;
  onBeforeQuit: (callback: () => void | boolean | Promise<void | boolean>) => () => void;
}

function getAPI(): ElectronAPI | null {
  if (typeof window !== 'undefined' && window.electronAPI) {
    return window.electronAPI as unknown as ElectronAPI;
  }
  return null;
}

export const electronAPI = {
  async getVaultPath(): Promise<string> {
    const api = getAPI();
    if (!api || typeof api.getVaultPath !== 'function') return '';
    return api.getVaultPath();
  },

  async listFiles(): Promise<string[]> {
    const api = getAPI();
    if (!api) return [];
    return api.listFiles();
  },

  async listFolders(): Promise<string[]> {
    const api = getAPI();
    if (!api || typeof api.listFolders !== 'function') return [];
    return api.listFolders();
  },

  async listEntries(): Promise<{ files: string[]; folders: string[] }> {
    const api = getAPI();
    if (!api) return { files: [], folders: [] };
    if (typeof api.listEntries === 'function') {
      return api.listEntries();
    }
    const [files, folders] = await Promise.all([
      api.listFiles(),
      typeof api.listFolders === 'function' ? api.listFolders() : Promise.resolve([]),
    ]);
    return { files, folders };
  },

  async readFile(filePath: string): Promise<string> {
    const api = getAPI();
    if (!api) return '';
    return api.readFile(filePath);
  },

  async writeFile(filePath: string, content: string): Promise<void> {
    const api = getAPI();
    if (!api) return;
    return api.writeFile(filePath, content);
  },

  async createFile(filePath: string, content?: string): Promise<void> {
    const api = getAPI();
    if (!api) return;
    return api.createFile(filePath, content);
  },

  async createFolder(folderPath: string): Promise<void> {
    const api = getAPI();
    if (!api || typeof api.createFolder !== 'function') return;
    return api.createFolder(folderPath);
  },

  async renameFile(oldPath: string, newPath: string): Promise<void> {
    const api = getAPI();
    if (!api) return;
    return api.renameFile(oldPath, newPath);
  },

  async deleteFile(filePath: string): Promise<void> {
    const api = getAPI();
    if (!api) return;
    return api.deleteFile(filePath);
  },

  async getGraphData(): Promise<GraphData> {
    const api = getAPI();
    if (!api) return { nodes: [], edges: [] };
    return api.getGraphData();
  },

  async openFolder(): Promise<string | null> {
    const api = getAPI();
    if (!api) return null;
    return api.openFolder();
  },

  async loadSettings(): Promise<Record<string, unknown>> {
    const api = getAPI();
    if (!api) return {};
    return api.loadSettings();
  },

  async saveSettings(data: Record<string, unknown>): Promise<SaveSettingsResult> {
    const api = getAPI();
    if (!api) return { secretsPersisted: false, warning: null };
    return api.saveSettings(data);
  },

  async chat(opts: ChatRequest): Promise<ChatResult> {
    // IPC-first (works in both dev and production)
    const api = getAPI();
    if (api && typeof api.chat === 'function') {
      return api.chat(opts);
    }
    // Fallback to API route (dev only)
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts),
    });
    if (!res.ok) {
      const data = await res.json();
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return res.json();
  },

  async getByoAgentStatuses(): Promise<ByoAgentStatus[]> {
    const api = getAPI();
    if (!api || typeof api.getByoAgentStatuses !== 'function') {
      throw new Error(
        'Bring-your-own agents run in the Traces desktop app, which can see your local CLI logins. This browser-only path cannot check Codex, Grok CLI, or Claude.',
      );
    }
    return api.getByoAgentStatuses();
  },

  async startByoAgentLogin(id: ByoAgentId): Promise<{ started: boolean; detail: string }> {
    const api = getAPI();
    if (!api || typeof api.startByoAgentLogin !== 'function') {
      throw new Error(
        'Sign-in has to run on your machine through the Traces desktop app. Open Settings > AI & Models there.',
      );
    }
    return api.startByoAgentLogin(id);
  },

  async getChatGptStatus(): Promise<ChatGptAuthStatus> {
    const api = getAPI();
    if (!api || typeof api.getChatGptStatus !== 'function') {
      return {
        ...EMPTY_CHATGPT_STATUS,
        detail: 'Sign in with ChatGPT is available in the Traces desktop app.',
      };
    }
    return api.getChatGptStatus();
  },

  async signInWithChatGpt(opts?: ChatGptSignInOptions): Promise<ChatGptSignInResult> {
    const api = getAPI();
    if (!api || typeof api.signInWithChatGpt !== 'function') {
      return {
        ok: false,
        status: EMPTY_CHATGPT_STATUS,
        error: 'Sign in with ChatGPT requires the Traces desktop app.',
      };
    }
    return api.signInWithChatGpt(opts);
  },

  async signOutChatGpt(clientId?: string): Promise<ChatGptSignOutResult> {
    const api = getAPI();
    if (!api || typeof api.signOutChatGpt !== 'function') {
      return {
        ok: false,
        revokedRemotely: false,
        status: EMPTY_CHATGPT_STATUS,
        detail: 'Sign in with ChatGPT requires the Traces desktop app.',
      };
    }
    return api.signOutChatGpt(clientId);
  },

  async switchChatGptAccount(clientId: string): Promise<ChatGptAuthStatus> {
    const api = getAPI();
    if (!api || typeof api.switchChatGptAccount !== 'function') {
      return EMPTY_CHATGPT_STATUS;
    }
    return api.switchChatGptAccount(clientId);
  },

  async listChatGptModels(): Promise<ChatGptModelInfo[]> {
    const api = getAPI();
    if (!api || typeof api.listChatGptModels !== 'function') {
      return [];
    }
    return api.listChatGptModels();
  },

  async openExternal(url: string): Promise<void> {
    const api = getAPI();
    if (api && typeof api.openExternal === 'function') {
      return api.openExternal(url);
    }
    if (typeof window !== 'undefined' && /^https?:\/\//i.test(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  },

  async createRealtimeSession(opts: { apiKey: string; voice?: string; instructions?: string }): Promise<RealtimeSessionResult> {
    // IPC-first (works in both dev and production)
    const api = getAPI();
    if (api) {
      return api.createRealtimeSession(opts);
    }
    // Fallback to API route (dev without Electron)
    const res = await fetch('/api/realtime/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(formatUpstreamError('OpenAI voice', res.status, text));
    }
    return await res.json();
  },

  async createGrokSession(opts: { apiKey: string }): Promise<GrokSessionResult> {
    const api = getAPI();
    if (api) {
      return api.createGrokSession(opts);
    }
    const res = await fetch('/api/realtime/grok-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(formatUpstreamError('Grok voice', res.status, text));
    }
    return await res.json();
  },

  async executeRealtimeTool(opts: { toolName: string; args: Record<string, string> }): Promise<string> {
    const api = getAPI();
    if (api) {
      return api.executeRealtimeTool(opts);
    }
    const res = await fetch('/api/realtime/tool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts),
    });
    if (!res.ok) {
      const data = await res.json();
      throw new Error(data.error || `Tool execution failed (${res.status})`);
    }
    const data = await res.json();
    return data.result;
  },

  onFileChange(callback: (event: string, filePath: string) => void): () => void {
    const api = getAPI();
    if (!api) return () => {};
    return api.onFileChange(callback);
  },

  onGraphUpdate(callback: (data: GraphData) => void): () => void {
    const api = getAPI();
    if (!api) return () => {};
    return api.onGraphUpdate(callback);
  },

  onBeforeQuit(callback: () => void | boolean | Promise<void | boolean>): () => void {
    // saveAllDirty flush before main process quits.
    const api = getAPI();
    if (!api || typeof api.onBeforeQuit !== 'function') return () => {};
    return api.onBeforeQuit(callback);
  },
};
