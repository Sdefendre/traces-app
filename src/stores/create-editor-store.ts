// Harness-visible: traces-app/src/stores/create-editor-store.ts
import { create } from 'zustand';
import { planTabClose } from '../../shared/tab-close-policy';
import type { CloseTabOptions, EditorTab } from '../types';
import { extractTitle } from '../lib/note-title';
import { basenameWithoutExt, normalizeRelativePath } from '../lib/paths';

export interface EditorStoreDeps {
  readFile: (path: string) => Promise<string>;
  writeFile: (path: string, content: string) => Promise<void>;
}

interface EditorState {
  tabs: EditorTab[];
  activeTabId: string | null;

  openFile: (path: string) => Promise<void>;
  /** Returns true if tab was removed, false if kept open (save failed). */
  closeTab: (id: string, options?: CloseTabOptions) => Promise<boolean>;
  clearTabs: () => void;
  setTabContent: (id: string, content: string) => void;
  markClean: (id: string) => void;
  saveTab: (id: string) => Promise<void>;
  /** Returns false when any dirty note could not be written. */
  saveAllDirty: () => Promise<boolean>;
  getActiveTab: () => EditorTab | null;
  renameTab: (oldPath: string, newPath: string, appliedTitle?: string) => void;
  reloadTab: (path: string) => Promise<void>;
}

export function pathToId(p: string) {
  // Encoding keeps "a/b.md" and "a__b.md" from sharing one tab.
  return encodeURIComponent(normalizeRelativePath(p));
}

function createStableTabId(normalizedPath: string, tabs: EditorTab[]): string {
  const base = pathToId(normalizedPath);
  const used = new Set(tabs.map((t) => t.id));
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}#${suffix}`)) {
    suffix += 1;
  }
  return `${base}#${suffix}`;
}

function nameFromPath(p: string) {
  return basenameWithoutExt(p);
}

type EditorSet = (
  partial: Partial<EditorState> | ((state: EditorState) => Partial<EditorState>)
) => void;

/** Mark a tab clean only when the text we wrote is still the text on screen. */
function markCleanIfUnchanged(
  set: EditorSet,
  get: () => EditorState,
  id: string,
  savedPath: string,
  snapshot: string
) {
  const current = get().tabs.find((t) => t.id === id);
  if (!current || current.path !== savedPath || current.content !== snapshot) return;
  set((state) => ({
    tabs: state.tabs.map((t) =>
      t.id === id ? { ...t, isDirty: false, saveError: null } : t
    ),
  }));
}

function removeTab(state: { tabs: EditorTab[]; activeTabId: string | null }, id: string) {
  const tabs = state.tabs.filter((t) => t.id !== id);
  let activeTabId = state.activeTabId;
  if (activeTabId === id) {
    activeTabId = tabs.length > 0 ? tabs[tabs.length - 1].id : null;
  }
  return { tabs, activeTabId };
}

export function createEditorStore(deps: EditorStoreDeps) {
  return create<EditorState>((set, get) => ({
    tabs: [],
    activeTabId: null,

    openFile: async (path) => {
      const normalizedPath = normalizeRelativePath(path);
      const existing = get().tabs.find((t) => t.path === normalizedPath);
      if (existing) {
        set({ activeTabId: existing.id });
        return;
      }

      try {
        const content = await deps.readFile(normalizedPath);
        // A second open can finish while this read is still in flight.
        const concurrent = get().tabs.find((t) => t.path === normalizedPath);
        if (concurrent) {
          set({ activeTabId: concurrent.id });
          return;
        }
        const id = createStableTabId(normalizedPath, get().tabs);
        const tab: EditorTab = {
          id,
          path: normalizedPath,
          name: nameFromPath(normalizedPath),
          content,
          syncedTitle: extractTitle(content),
          isDirty: false,
          saveError: null,
        };

        set((state) => ({
          tabs: [...state.tabs, tab],
          activeTabId: id,
        }));
      } catch (err) {
        console.error('Failed to open file:', normalizedPath, err);
      }
    },

    closeTab: async (id, options) => {
      const tab = get().tabs.find((t) => t.id === id);
      if (!tab) return true;

      const action = planTabClose(
        { isDirty: tab.isDirty, saveError: tab.saveError },
        options
      );

      if (action === 'keep-open') {
        return false;
      }

      if (action === 'save-and-close') {
        const snapshot = tab.content;
        const savedPath = tab.path;
        try {
          await deps.writeFile(savedPath, snapshot);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.error('Failed to save tab on close:', savedPath, err);
          set((state) => ({
            tabs: state.tabs.map((t) =>
              t.id === id ? { ...t, saveError: message } : t
            ),
            activeTabId: state.activeTabId ?? id,
          }));
          return false;
        }
        const current = get().tabs.find((t) => t.id === id);
        // Typing or rename landed while the save was in flight. Keep the tab open with the newer state.
        if (current && (current.content !== snapshot || current.path !== savedPath)) {
          return false;
        }
      }

      set((state) => removeTab(state, id));
      return true;
    },

    clearTabs: () => {
      set({ tabs: [], activeTabId: null });
    },

    setTabContent: (id, content) => {
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.id === id ? { ...t, content, isDirty: true, saveError: null } : t
        ),
      }));
    },

    markClean: (id) => {
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.id === id ? { ...t, isDirty: false, saveError: null } : t
        ),
      }));
    },

    saveTab: async (id) => {
      const tab = get().tabs.find((t) => t.id === id);
      if (!tab || !tab.isDirty) return;
      const snapshot = tab.content;
      const savedPath = tab.path;
      try {
        await deps.writeFile(savedPath, snapshot);
        markCleanIfUnchanged(set, get, id, savedPath, snapshot);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('Failed to save tab:', savedPath, err);
        set((state) => ({
          tabs: state.tabs.map((t) =>
            t.id === id ? { ...t, saveError: message } : t
          ),
        }));
        throw err;
      }
    },

    saveAllDirty: async () => {
      const dirtyTabs = get().tabs.filter((t) => t.isDirty);
      let ok = true;
      for (const tab of dirtyTabs) {
        const snapshot = tab.content;
        const savedPath = tab.path;
        try {
          await deps.writeFile(savedPath, snapshot);
          markCleanIfUnchanged(set, get, tab.id, savedPath, snapshot);
        } catch (err) {
          ok = false;
          const message = err instanceof Error ? err.message : String(err);
          console.error('Failed to save tab:', savedPath, err);
          set((state) => ({
            tabs: state.tabs.map((t) =>
              t.id === tab.id ? { ...t, saveError: message } : t
            ),
          }));
        }
      }
      return ok;
    },

    getActiveTab: () => {
      const { tabs, activeTabId } = get();
      return tabs.find((t) => t.id === activeTabId) || null;
    },

    renameTab: (oldPath, newPath, appliedTitle) => {
      const normalizedOld = normalizeRelativePath(oldPath);
      const normalizedNew = normalizeRelativePath(newPath);
      // Keep tab.id immutable across renames so CodeMirror does not remount
      // and drop cursor position / undo history.
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.path === normalizedOld
            ? {
                ...t,
                path: normalizedNew,
                name: nameFromPath(normalizedNew),
                // A heading rename acknowledges only the edit that started it.
                // A sidebar rename supersedes the current heading.
                syncedTitle: appliedTitle ?? extractTitle(t.content),
                saveError: null,
              }
            : t
        ),
      }));
    },

    reloadTab: async (path) => {
      const normalizedPath = normalizeRelativePath(path);
      const existing = get().tabs.find((t) => t.path === normalizedPath);
      if (!existing || existing.isDirty) return;
      const targetId = existing.id;
      const baseline = existing.content;
      try {
        const content = await deps.readFile(normalizedPath);
        // The watcher also reports our own autosaves, before the rename timer runs.
        if (content === baseline) return;
        const current = get().tabs.find((t) => t.id === targetId);
        // The user typed or renamed the note while the disk read was in flight. Keep their state.
        if (!current || current.path !== normalizedPath || current.isDirty || current.content !== baseline) {
          return;
        }
        set((state) => ({
          tabs: state.tabs.map((t) =>
            t.id === targetId
              ? { ...t, content, syncedTitle: extractTitle(content), isDirty: false, saveError: null }
              : t
          ),
        }));
      } catch {
        // File may have been deleted
      }
    },
  }));
}
