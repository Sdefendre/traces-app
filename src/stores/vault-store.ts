import { create } from 'zustand';
import type { GraphData } from '@/types';
import { electronAPI } from '@/lib/electron-api';
import { normalizeRelativePath } from '@/lib/paths';
import { useEditorStore } from '@/stores/editor-store';
import { useGraphStore } from '@/stores/graph-store';
import { useSettingsStore } from '@/stores/settings-store';
import { useUIStore } from '@/stores/ui-store';

interface VaultState {
  files: string[];
  folders: string[];
  graphData: GraphData;
  activeFile: string | null;
  loading: boolean;
  vaultName: string;

  loadVault: () => Promise<void>;
  setActiveFile: (path: string | null) => void;
  setGraphData: (data: GraphData) => void;
  refreshFiles: () => Promise<void>;
  openFolder: () => Promise<void>;
}

export const useVaultStore = create<VaultState>((set, get) => ({
  files: [],
  folders: [],
  graphData: { nodes: [], edges: [] },
  activeFile: null,
  loading: true,
  vaultName: 'Traces Vault',

  loadVault: async () => {
    set({ loading: true });
    try {
      const [files, folders, graphData, vaultPath] = await Promise.all([
        electronAPI.listFiles(),
        electronAPI.listFolders(),
        electronAPI.getGraphData(), // watcher also pushes vault:graphUpdate after bootstrap
        electronAPI.getVaultPath(),
      ]);
      const vaultName = vaultPath ? folderName(vaultPath) : 'Traces Vault';
      set({
        files: files.map(normalizeRelativePath),
        folders: folders.map(normalizeRelativePath),
        graphData,
        vaultName,
        loading: false,
      });
    } catch (err) {
      console.error('Failed to load vault:', err);
      set({ loading: false });
    }
  },

  setActiveFile: (path) => {
    set({ activeFile: path });
    if (path) {
      useSettingsStore.getState().updateSettings({ lastNotePath: path });
    }
  },

  setGraphData: (data) => set({ graphData: data }),

  refreshFiles: async () => {
    try {
      const [files, folders] = await Promise.all([
        electronAPI.listFiles(),
        electronAPI.listFolders(),
      ]);
      set({
        files: files.map((f) => normalizeRelativePath(f)),
        folders: folders.map((f) => normalizeRelativePath(f)),
      });
    } catch (err) {
      console.error('Failed to refresh files:', err);
    }
  },

  openFolder: async () => {
    const saved = await useEditorStore.getState().saveAllDirty();
    if (!saved) {
      window.alert('Could not save your open notes, so the folder was not changed.');
      return;
    }
    const selectedPath = await electronAPI.openFolder();
    if (selectedPath) {
      // Notes were saved above, while the previous folder was still active.
      useEditorStore.getState().clearTabs();
      useGraphStore.setState({ selectedNode: null, hoveredNode: null, cameraTarget: null });
      useUIStore.getState().setSidebarSearch('');
      set({ vaultName: folderName(selectedPath), activeFile: null });
      await get().loadVault();
      const { lastNotePath } = useSettingsStore.getState().settings;
      if (lastNotePath && !get().files.includes(normalizeRelativePath(lastNotePath))) {
        useSettingsStore.getState().updateSettings({ lastNotePath: null });
      }
    }
  },
}));

function folderName(fullPath: string): string {
  const parts = fullPath.split(/[/\\]/).filter((part) => part.length > 0);
  return parts[parts.length - 1] || 'Traces Vault';
}
