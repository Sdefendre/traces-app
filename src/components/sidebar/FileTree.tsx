'use client';

import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useVaultStore } from '@/stores/vault-store';
import { useEditorStore } from '@/stores/editor-store';
import { useUIStore } from '@/stores/ui-store';
import { FileTreeItem, type TreeNode } from './FileTreeItem';
import { buildTree } from '@/lib/build-tree';
import { electronAPI } from '@/lib/electron-api';
import {
  basenameWithoutExt,
  buildNewNotePath,
  dirnameRelative,
  normalizeRelativePath,
  noteTitleFromName,
} from '@/lib/paths';
import { clearPendingRename, markPendingRename } from '@/lib/pending-renames';
import { Button } from '@/components/ui/button';
import { ChevronLeft, FolderOpen, FolderPlus, Plus, SearchX } from 'lucide-react';

function sanitizeFolderPath(raw: string): string {
  return raw
    .split(/[/\\]+/)
    .map((segment) => segment.replace(/[<>:"|?*]/g, '').trim())
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    .join('/');
}

function mergeEmptyFolders(nodes: TreeNode[], folders: string[]): TreeNode[] {
  if (folders.length === 0) return nodes;
  const cloneNodes = (list: TreeNode[]): TreeNode[] =>
    list.map((n) => (n.children ? { ...n, children: cloneNodes(n.children) } : { ...n }));
  const root = cloneNodes(nodes);

  const insertSorted = (list: TreeNode[], node: TreeNode) => {
    list.push(node);
    list.sort((a, b) => {
      if (a.isFile !== b.isFile) return a.isFile ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
  };

  for (const folder of folders) {
    const parts = normalizeRelativePath(folder).split('/').filter(Boolean);
    let current = root;
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i];
      const nodePath = parts.slice(0, i + 1).join('/');
      let existing = current.find((n) => !n.isFile && n.name === name);
      if (!existing) {
        existing = { name, path: nodePath, isFile: false, children: [] };
        insertSorted(current, existing);
      }
      current = existing.children ?? (existing.children = []);
    }
  }
  return root;
}

export function FileTree() {
  const { files, activeFile, setActiveFile, refreshFiles, openFolder, vaultName } = useVaultStore();
  const { openFile, closeTab } = useEditorStore();
  const {
    toggleSidebar,
    sidebarSearch: search,
    setSidebarSearch: setSearch,
    creatingNote: creating,
    setCreatingNote: setCreating,
    pendingSearchFocus,
    clearFocusSearch,
  } = useUIStore();
  const [newFileName, setNewFileName] = useState('');
  const [creatingInFolder, setCreatingInFolder] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [createdFolders, setCreatedFolders] = useState<string[]>([]);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Reset transient folder placeholders when switching vaults.
  useEffect(() => {
    setCreatedFolders([]);
    setCreatingInFolder(null);
    setCreatingFolder(false);
    setNewFolderName('');
    setRenamingPath(null);
  }, [vaultName]);

  // Focus the search box when triggered via shortcut, ambiguous wiki-link, or WebMCP (including after expanding from collapsed).
  useEffect(() => {
    if (!pendingSearchFocus) return;
    searchInputRef.current?.focus();
    clearFocusSearch();
  }, [pendingSearchFocus, clearFocusSearch]);

  const trimmedSearch = search.trim();
  const filteredFiles = useMemo(() => {
    if (!trimmedSearch) return files;
    const q = trimmedSearch.toLowerCase();
    return files.filter((f) => f.toLowerCase().includes(q));
  }, [files, trimmedSearch]);

  const visibleEmptyFolders = useMemo(() => {
    if (!trimmedSearch) return createdFolders;
    const q = trimmedSearch.toLowerCase();
    return createdFolders.filter((f) => f.toLowerCase().includes(q));
  }, [createdFolders, trimmedSearch]);

  const tree = useMemo(
    () => mergeEmptyFolders(buildTree(filteredFiles), visibleEmptyFolders),
    [filteredFiles, visibleEmptyFolders]
  );

  const handleSelect = useCallback(
    (path: string) => {
      setActiveFile(path);
      openFile(path);
      // Auto-expand editor if it's collapsed
      const { editorCollapsed, setEditorCollapsed } = useUIStore.getState();
      if (editorCollapsed) setEditorCollapsed(false);
    },
    [setActiveFile, openFile]
  );

  const cancelCreateNote = useCallback(() => {
    setCreating(false);
    setNewFileName('');
    setCreatingInFolder(null);
  }, [setCreating]);

  const cancelCreateFolder = useCallback(() => {
    setCreatingFolder(false);
    setNewFolderName('');
  }, []);

  const handleCreate = useCallback(async () => {
    if (!newFileName.trim()) {
      cancelCreateNote();
      return;
    }
    const title = noteTitleFromName(newFileName).replace(/[<>:"/\\|?*]/g, '').trim();
    if (!title) {
      cancelCreateNote();
      return;
    }
    const filePath = creatingInFolder
      ? `${normalizeRelativePath(creatingInFolder)}/${title}.md`
      : buildNewNotePath(title, activeFile);
    try {
      await electronAPI.createFile(filePath, `# ${title}\n\n`);
      await refreshFiles();
      handleSelect(filePath);
      cancelCreateNote();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create the note.';
      window.alert(message);
    }
  }, [newFileName, creatingInFolder, activeFile, refreshFiles, handleSelect, cancelCreateNote]);

  const handleCreateFolder = useCallback(async () => {
    if (!newFolderName.trim()) {
      cancelCreateFolder();
      return;
    }
    const sanitized = sanitizeFolderPath(newFolderName);
    if (!sanitized) {
      cancelCreateFolder();
      return;
    }
    try {
      await electronAPI.createFolder(sanitized);
      setCreatedFolders((prev) => (prev.includes(sanitized) ? prev : [...prev, sanitized]));
      await refreshFiles();
      cancelCreateFolder();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create the folder.';
      window.alert(message);
    }
  }, [newFolderName, refreshFiles, cancelCreateFolder]);

  const handleCreateNoteInFolder = useCallback(
    (folderPath: string) => {
      setCreatingFolder(false);
      setNewFolderName('');
      setCreatingInFolder(folderPath);
      setNewFileName('');
      setCreating(true);
    },
    [setCreating]
  );

  const handleCommitRename = useCallback(
    async (oldPath: string, rawNewName: string) => {
      const sanitized = noteTitleFromName(rawNewName).replace(/[<>:"/\\|?*]/g, '').trim();
      const normalizedOld = normalizeRelativePath(oldPath);
      const currentName = basenameWithoutExt(normalizedOld);
      if (!sanitized || sanitized === currentName) {
        setRenamingPath(null);
        return;
      }

      const dir = dirnameRelative(normalizedOld);
      const newPath = dir ? `${dir}/${sanitized}.md` : `${sanitized}.md`;
      const newKey = newPath.toLowerCase();
      const taken = files.some((file) => {
        const normalized = normalizeRelativePath(file);
        return normalized.toLowerCase() === newKey && normalized !== normalizedOld;
      });
      if (taken) {
        window.alert(`A note named "${sanitized}" already exists in this folder.`);
        setRenamingPath(null);
        return;
      }

      markPendingRename(normalizedOld);
      try {
        const openTab = useEditorStore.getState().tabs.find((t) => t.path === normalizedOld);
        if (openTab?.isDirty) {
          await useEditorStore.getState().saveTab(openTab.id);
        }
        await electronAPI.renameFile(normalizedOld, newPath);
        useEditorStore.getState().renameTab(normalizedOld, newPath);
        await refreshFiles();
        if (useVaultStore.getState().activeFile === normalizedOld) {
          setActiveFile(newPath);
        }
      } catch (err) {
        clearPendingRename(normalizedOld);
        const message = err instanceof Error ? err.message : 'Could not rename the note.';
        window.alert(message);
      } finally {
        setRenamingPath(null);
      }
    },
    [files, refreshFiles, setActiveFile]
  );

  const handleDelete = useCallback(
    async (path: string) => {
      const name = basenameWithoutExt(path) || path;
      if (!window.confirm(`Delete “${name}”? This cannot be undone.`)) return;
      try {
        await electronAPI.deleteFile(path);
        await refreshFiles();
        const { tabs } = useEditorStore.getState();
        const tab = tabs.find((t) => t.path === path);
        if (tab) {
          const removed = await closeTab(tab.id, { discard: true });
          if (!removed) {
            console.warn('Expected discard close to remove tab:', path);
          }
        }
        if (useVaultStore.getState().activeFile === path) {
          const nextTab = useEditorStore.getState().getActiveTab();
          useVaultStore.getState().setActiveFile(nextTab?.path ?? null);
        }
      } catch (err) {
        console.error('Failed to delete note:', err);
      }
    },
    [refreshFiles, closeTab]
  );

  const hasContent = files.length > 0 || createdFolders.length > 0;

  return (
    <div className="flex flex-col h-full">
      {/* Header — 92px total (pt-12 + 44px bar) aligned with Notes and Chat */}
      <div
        className="h-[92px] pt-12 px-3 flex items-center shrink-0 titlebar-drag"
        style={{ borderBottom: '1px solid var(--border)' }}
      >
        <div className="flex items-center gap-1.5 w-full">
          <input
            ref={searchInputRef}
            type="text"
            aria-label="Search notes"
            placeholder="Search..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="flex-1 min-w-0 px-2.5 py-1 text-sm rounded text-left
                       placeholder:text-gray-500
                       focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring titlebar-no-drag"
            style={{
              backgroundColor: 'rgba(255,255,255,0.04)',
              border: '1px solid var(--border)',
              color: 'var(--text)',
            }}
          />
          <div className="flex items-center gap-0.5 shrink-0 rounded-xl px-1 py-1 glass titlebar-no-drag">
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={toggleSidebar}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronLeft className="size-3.5" />
            </Button>
            <div className="w-px h-4 bg-white/10 mx-0.5" />
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={openFolder}
              title="Open Folder"
              aria-label="Open folder"
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <FolderOpen className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => {
                cancelCreateNote();
                setCreatingFolder(true);
              }}
              title="New Folder"
              aria-label="New folder"
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <FolderPlus className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => {
                cancelCreateFolder();
                setCreatingInFolder(null);
                setCreating(true);
              }}
              title="New Note"
              aria-label="New note"
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <Plus className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* New note input */}
      {creating && (
        <div className="py-2 px-3" style={{ borderBottom: '1px solid var(--border)' }}>
          <input
            type="text"
            aria-label={creatingInFolder ? `New note name in ${creatingInFolder}` : 'New note name'}
            placeholder={creatingInFolder ? `Note in ${creatingInFolder}...` : 'Note name...'}
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreate();
              if (e.key === 'Escape') cancelCreateNote();
            }}
            autoFocus
            className="w-full px-2 py-1.5 text-xs rounded
                       placeholder:text-gray-500
                       focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            style={{
              backgroundColor: 'rgba(255,255,255,0.04)',
              border: '1px solid var(--border)',
              color: 'var(--text)',
            }}
          />
        </div>
      )}

      {/* New folder input */}
      {creatingFolder && (
        <div className="py-2 px-3" style={{ borderBottom: '1px solid var(--border)' }}>
          <input
            type="text"
            aria-label="New folder name"
            placeholder="Folder name..."
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateFolder();
              if (e.key === 'Escape') cancelCreateFolder();
            }}
            autoFocus
            className="w-full px-2 py-1.5 text-xs rounded
                       placeholder:text-gray-500
                       focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            style={{
              backgroundColor: 'rgba(255,255,255,0.04)',
              border: '1px solid var(--border)',
              color: 'var(--text)',
            }}
          />
        </div>
      )}

      {/* Vault name */}
      <div className="px-3 pt-3 pb-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-dim)' }}>
          {vaultName}
        </span>
      </div>

      {/* Tree */}
      <div
        role="tree"
        aria-label="Vault files"
        className="flex-1 overflow-y-auto py-1 text-left flex flex-col"
      >
        {!hasContent ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
            <div className="text-[13px] font-medium" style={{ color: 'var(--text)' }}>
              No notes yet
            </div>
            <div className="flex flex-col gap-2 w-full max-w-[168px]">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  cancelCreateFolder();
                  setCreatingInFolder(null);
                  setCreating(true);
                }}
                className="h-9 justify-center rounded-lg"
              >
                <Plus className="size-3.5" />
                New Note
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={openFolder}
                className="h-9 justify-center rounded-lg"
              >
                <FolderOpen className="size-3.5" />
                Open Folder
              </Button>
            </div>
          </div>
        ) : tree.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
            <SearchX className="size-5 text-muted-foreground/60" aria-hidden="true" />
            <div className="text-[12px] text-muted-foreground/80 leading-relaxed">
              No notes match &ldquo;{search}&rdquo;
            </div>
            <Button variant="ghost" size="sm" onClick={() => setSearch('')} className="text-muted-foreground hover:text-foreground">
              Clear search
            </Button>
          </div>
        ) : (
          tree.map((node) => (
            <FileTreeItem
              key={node.path}
              node={node}
              depth={0}
              activeFile={activeFile}
              forceExpand={Boolean(trimmedSearch)}
              renamingPath={renamingPath}
              onSelect={handleSelect}
              onDelete={handleDelete}
              onStartRename={setRenamingPath}
              onCommitRename={handleCommitRename}
              onCancelRename={() => setRenamingPath(null)}
              onCreateNoteInFolder={handleCreateNoteInFolder}
            />
          ))
        )}
      </div>

      {/* Bottom bar: file count — leave room for the settings gear */}
      <div className="pt-3" style={{ paddingLeft: 12, paddingRight: 20, paddingBottom: 56, borderTop: '1px solid var(--border)' }}>
        <div className="text-xs text-left" style={{ color: 'var(--text-dim)' }}>
          {files.length} notes
        </div>
      </div>
    </div>
  );
}
