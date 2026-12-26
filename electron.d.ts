export interface ElectronAPI {
  listFiles: () => Promise<string[]>;
  listFolders?: () => Promise<string[]>;
  listEntries?: () => Promise<{ files: string[]; folders: string[] }>;
  readFile: (filePath: string) => Promise<string>;
  writeFile: (filePath: string, content: string) => Promise<void>;
  createFile: (filePath: string, content?: string) => Promise<void>;
  createFolder: (folderPath: string) => Promise<void>;
  renameFile: (oldPath: string, newPath: string) => Promise<void>;
  deleteFile: (filePath: string) => Promise<void>;
  getGraphData: () => Promise<{
    nodes: GraphNode[];
    edges: GraphEdge[];
  }>;
  onFileChange: (callback: (event: string, filePath: string) => void) => () => void;
  onGraphUpdate: (callback: (data: { nodes: GraphNode[]; edges: GraphEdge[] }) => void) => () => void;
  getChatGptStatus?: () => Promise<unknown>;
  signInWithChatGpt?: (opts?: { clientId?: string }) => Promise<unknown>;
  signOutChatGpt?: (clientId?: string) => Promise<unknown>;
  switchChatGptAccount?: (clientId: string) => Promise<unknown>;
  listChatGptModels?: () => Promise<unknown>;
  openExternal?: (url: string) => Promise<void>;
}

interface GraphNode {
  id: string;
  label: string;
  category: string;
  path: string;
}

interface GraphEdge {
  source: string;
  target: string;
  type: 'wiki-link' | 'folder-sibling' | 'cross-folder';
  strength: number;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
