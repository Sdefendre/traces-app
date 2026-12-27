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
  graphLoading: boolean;
  vaultName: string;

  loadVault: () => Promise<void>;
  setActiveFile: (path: string | null) => void;
  setGraphData: (data: GraphData) => void;
  refreshFiles: () => Promise<void>;
  openFolder: () => Promise<void>;
}

let vaultLoadSeq = 0;

export const useVaultStore = create<VaultState>((set, get) => ({
  files: [],
  folders: [],
  graphData: { nodes: [], edges: [] },
  activeFile: null,
  loading: true,
  graphLoading: true,
  vaultName: 'Traces Vault',

  loadVault: async () => {
    const seq = ++vaultLoadSeq;
    set({ loading: true, graphLoading: true });
    // Kick off graph indexing immediately, but unblock the workspace as soon as
    // the fast directory listing returns instead of stalling behind full parsing.
    const graphPromise = electronAPI.getGraphData();
    try {
      const [entries, vaultPath] = await Promise.all([
        electronAPI.listEntries(),
        electronAPI.getVaultPath(),
      ]);
      if (seq !== vaultLoadSeq) return;
      const vaultName = vaultPath ? folderName(vaultPath) : 'Traces Vault';
      set({
        files: entries.files.map(normalizeRelativePath),
        folders: entries.folders.map(normalizeRelativePath),
        vaultName,
        loading: false,
      });
    } catch (err) {
      console.error('Failed to load vault:', err);
      if (seq === vaultLoadSeq) set({ loading: false });
    }

    try {
      const graphData = await graphPromise;
      if (seq === vaultLoadSeq) {
        set({ graphData, graphLoading: false });
      }
    } catch (err) {
      console.error('Failed to load graph data:', err);
      if (seq === vaultLoadSeq) set({ graphLoading: false });
    }
  },

  setActiveFile: (path) => {
    set({ activeFile: path });
    if (path) {
      useSettingsStore.getState().updateSettings({ lastNotePath: path });
    }
  },

  setGraphData: (data) => set({ graphData: data, graphLoading: false }),

  refreshFiles: async () => {
    try {
      const entries = await electronAPI.listEntries();
      set({
        files: entries.files.map((f) => normalizeRelativePath(f)),
        folders: entries.folders.map((f) => normalizeRelativePath(f)),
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
      set({
        vaultName: folderName(selectedPath),
        activeFile: null,
        graphData: { nodes: [], edges: [] },
      });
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
