'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEditorStore } from '@/stores/editor-store';
import { useVaultStore } from '@/stores/vault-store';
import { useUIStore } from '@/stores/ui-store';
import { electronAPI } from '@/lib/electron-api';
import { buildNewNotePath, noteTitleFromName, sanitizeNoteName } from '@/lib/paths';
import { resolveWikiLinkTarget, sanitizeNoteTitle, wikiLinkSearchName } from '@/lib/wiki-links';
import { computeNoteStats } from '@/lib/note-stats';
import { SEARCH_NOTES_EVENT } from '@/lib/webmcp';
import { preloadable, usePreload } from '@/lib/preloadable';
import { Button } from '@/components/ui/button';
import { ChevronLeft, X, Sun, Moon, Plus, Eye, EyeOff, MessageCircle } from 'lucide-react';

const MarkdownEditor = preloadable(() => import('./MarkdownEditor').then((m) => m.MarkdownEditor));
const MarkdownPreview = preloadable(() => import('./MarkdownPreview').then((m) => m.MarkdownPreview));
const NOTE_VIEWS = [MarkdownEditor, MarkdownPreview];

export function EditorPanel() {
  usePreload(NOTE_VIEWS);
  const { tabs, activeTabId, openFile, closeTab } = useEditorStore();
  const { activeFile, refreshFiles, setActiveFile } = useVaultStore();
  const {
    editorLightMode,
    toggleEditorTheme,
    toggleEditorCollapsed,
    previewMode,
    togglePreview,
    chatOpen,
    setChatOpen,
  } = useUIStore();
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const activeTabRef = useRef<HTMLDivElement | null>(null);

  // Scroll the newly activated tab into view so opening many tabs never hides it off-screen.
  useEffect(() => {
    activeTabRef.current?.scrollIntoView({
      behavior: 'auto',
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeTabId, tabs.length]);

  const handleCloseTab = useCallback(
    async (tab: { id: string; saveError?: string | null }) => {
      const closed = await closeTab(
        tab.id,
        tab.saveError ? { discard: true } : undefined
      );
      if (!closed) {
        // Save-on-close failed: tab stays open; focus it so the error indicator is visible.
        useEditorStore.setState({ activeTabId: tab.id });
        return;
      }
      const nextTab = useEditorStore.getState().getActiveTab();
      setActiveFile(nextTab?.path ?? null);
    },
    [closeTab, setActiveFile]
  );

  const handleActivateTab = useCallback(
    (tab: { id: string; path: string }) => {
      useEditorStore.setState({ activeTabId: tab.id });
      setActiveFile(tab.path);
    },
    [setActiveFile]
  );

  // Editor-specific colors based on light/dark mode
  const editorBg = editorLightMode ? '#ffffff' : 'transparent';
  const editorText = editorLightMode ? '#09090b' : 'var(--text)';
  const editorSecondary = editorLightMode ? '#71717a' : 'var(--text-secondary)';
  const editorBorder = editorLightMode ? '#e4e4e7' : 'var(--border)';

  const actionPillClass = editorLightMode
    ? 'bg-zinc-100/90 border border-zinc-200/80 shadow-sm text-zinc-600'
    : 'glass';
  const actionBtnClass = editorLightMode
    ? 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 transition-colors'
    : 'text-muted-foreground hover:text-foreground transition-colors';
  const dividerClass = editorLightMode
    ? 'w-px h-4 bg-zinc-300/80 mx-0.5'
    : 'w-px h-4 bg-white/10 mx-0.5';

  const noteStats = useMemo(() => computeNoteStats(activeTab?.content ?? ''), [activeTab?.content]);

  // Wiki-link navigation: open the matching note, or create it when it does not exist yet.
  useEffect(() => {
    const handler = (e: Event) => {
      const target = (e as CustomEvent<{ target?: string }>).detail?.target;
      if (!target) return;

      void (async () => {
        const { openFile } = useEditorStore.getState();
        const { files, activeFile, setActiveFile, refreshFiles } = useVaultStore.getState();

        const resolution = resolveWikiLinkTarget(files, String(target));
        if (!resolution.path && resolution.candidates.length > 1) {
          // Several notes share this name: let the user pick from the sidebar
          // instead of guessing (or silently creating a third copy).
          window.dispatchEvent(
            new CustomEvent(SEARCH_NOTES_EVENT, {
              detail: { query: wikiLinkSearchName(String(target)) },
            })
          );
          return;
        }

        const existing = resolution.path;
        let path = existing;
        if (!path) {
          const title = sanitizeNoteTitle(String(target));
          if (!title) return;
          path = buildNewNotePath(title, activeFile);
          try {
            await electronAPI.createFile(path, `# ${title}\n\n`);
            await refreshFiles();
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Could not create the note.';
            window.alert(message);
            return;
          }
        }

        setActiveFile(path);
        await openFile(path);
        const { editorCollapsed, setEditorCollapsed, previewMode, togglePreview } = useUIStore.getState();
        if (editorCollapsed) setEditorCollapsed(false);
        // A freshly created note is empty, so drop the user into the editor rather than a blank preview.
        if (previewMode && !existing) togglePreview();
      })();
    };
    window.addEventListener('traces:open-note', handler);
    return () => window.removeEventListener('traces:open-note', handler);
  }, []);

  const handleCreateNote = useCallback(async () => {
    if (!newName.trim()) {
      setCreating(false);
      setNewName('');
      return;
    }
    const title = sanitizeNoteName(noteTitleFromName(newName));
    if (!title) {
      setCreating(false);
      setNewName('');
      return;
    }
    const filePath = buildNewNotePath(title, activeFile);
    try {
      await electronAPI.createFile(filePath, `# ${title}\n\n`);
      await refreshFiles();
      setActiveFile(filePath);
      await openFile(filePath);
      setCreating(false);
      setNewName('');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create the note.';
      window.alert(message);
    }
  }, [newName, refreshFiles, setActiveFile, openFile, activeFile]);

  if (!activeTab) {
    return (
      <div
        className="flex flex-col h-full"
        style={{ backgroundColor: editorBg, color: editorText, transition: 'background-color 0.3s, color 0.3s' }}
      >
        {/* Header — 92px total (pt-12 + 44px bar) aligned with Files and Chat */}
        <div
          className="flex items-center justify-end h-[92px] pt-12 pl-5 pr-6 shrink-0 relative z-[60] titlebar-drag"
          style={{ borderBottom: `1px solid ${editorBorder}` }}
        >
          <span
            className="text-sm font-medium absolute left-1/2 -translate-x-1/2 pointer-events-none"
            style={{ color: editorSecondary }}
          >
            Notes
          </span>
          <div className={`flex items-center gap-0.5 rounded-xl px-1.5 py-1 titlebar-no-drag ${actionPillClass}`}>
            {!chatOpen && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setChatOpen(true)}
                title="Open AI Chat"
                aria-label="Open AI Chat"
                className={actionBtnClass}
              >
                <MessageCircle className="size-3.5" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setCreating(true)}
              title="New note"
              aria-label="New note"
              className={actionBtnClass}
            >
              <Plus className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={toggleEditorTheme}
              title={editorLightMode ? 'Switch to dark editor' : 'Switch to light editor'}
              aria-label={editorLightMode ? 'Switch to dark editor' : 'Switch to light editor'}
              className={actionBtnClass}
            >
              {editorLightMode ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
            </Button>
            <div className={dividerClass} />
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={toggleEditorCollapsed}
              title="Collapse notes"
              aria-label="Collapse notes"
              className={actionBtnClass}
            >
              <ChevronLeft className="size-3.5" />
            </Button>
          </div>
        </div>

        <div className="flex-1 flex items-center justify-center px-4">
          {creating ? (
            <div className="w-full max-w-[240px]">
              <input
                type="text"
                aria-label="New note name"
                placeholder="Note name..."
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleCreateNote();
                  if (e.key === 'Escape') {
                    setCreating(false);
                    setNewName('');
                  }
                }}
                autoFocus
                className="w-full px-3 py-2 text-sm rounded-lg placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                style={{
                  backgroundColor: editorLightMode ? '#f4f4f5' : 'rgba(255,255,255,0.04)',
                  border: `1px solid ${editorBorder}`,
                  color: editorText,
                }}
              />
            </div>
          ) : (
            <div className="text-center flex flex-col items-center gap-4 max-w-[240px]">
              <div className="text-[15px] font-medium tracking-tight" style={{ color: editorText }}>
                No note selected
              </div>
              <Button
                variant={editorLightMode ? 'outline' : 'secondary'}
                size="sm"
                onClick={() => setCreating(true)}
                className={
                  editorLightMode
                    ? 'h-9 px-4 rounded-lg border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-100'
                    : 'h-9 px-4 rounded-lg'
                }
              >
                <Plus className="size-3.5" />
                <span>New Note</span>
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex flex-col h-full"
      style={{ backgroundColor: editorBg, color: editorText, transition: 'background-color 0.3s, color 0.3s' }}
    >
      {/* Unified Tab Bar + Actions — 92px total (pt-12 + 44px bar) aligned with Files and Chat */}
      <div
        className="flex items-end justify-between h-[92px] pt-12 pr-6 pl-5 shrink-0 relative z-[60] titlebar-drag"
        style={{ borderBottom: `1px solid ${editorBorder}` }}
      >
        <div
          role="tablist"
          aria-label="Open notes"
          className="flex items-center h-[38px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex-1 min-w-0"
        >
          {tabs.map((tab) => {
            const isActiveTab = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                ref={isActiveTab ? activeTabRef : undefined}
                role="tab"
                aria-selected={isActiveTab}
                tabIndex={0}
                className={`group flex items-center gap-1.5 px-3 h-full shrink-0 text-sm cursor-pointer transition-colors titlebar-no-drag focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset ${
                  !isActiveTab
                    ? editorLightMode
                      ? 'hover:bg-zinc-100'
                      : 'hover:bg-accent/50'
                    : ''
                }`}
                style={{
                  color: isActiveTab ? editorText : editorSecondary,
                  borderBottom: isActiveTab ? `2px solid ${editorText}` : '2px solid transparent',
                  fontWeight: isActiveTab ? 500 : 400,
                }}
                onClick={() => handleActivateTab(tab)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleActivateTab(tab);
                  }
                }}
              >
                {(tab.isDirty || tab.saveError) && (
                  <span
                    className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                    style={{ backgroundColor: tab.saveError ? '#f97316' : editorSecondary }}
                    title={tab.saveError ?? 'Unsaved changes'}
                  />
                )}
                <span className="truncate max-w-[120px]">{tab.name}</span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className={`ml-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity size-4 ${
                    editorLightMode
                      ? 'text-zinc-400 hover:bg-zinc-200/80 hover:text-zinc-900'
                      : 'text-[var(--text-dim)] hover:bg-accent/50 hover:text-foreground'
                  }`}
                  onClick={async (e) => {
                    e.stopPropagation();
                    await handleCloseTab(tab);
                  }}
                  title={
                    tab.saveError
                      ? `Discard unsaved changes (${tab.saveError})`
                      : 'Close tab'
                  }
                  aria-label={
                    tab.saveError
                      ? `Discard unsaved changes for ${tab.name}`
                      : `Close ${tab.name}`
                  }
                >
                  <X className="size-2.5" />
                </Button>
              </div>
            );
          })}
        </div>

        <div className={`flex items-center gap-0.5 rounded-xl px-1.5 py-1 mb-1 ml-4 titlebar-no-drag flex-shrink-0 ${actionPillClass}`}>
          {!chatOpen && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setChatOpen(true)}
              title="Open AI Chat"
              aria-label="Open AI Chat"
              className={actionBtnClass}
            >
              <MessageCircle className="size-3.5" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={togglePreview}
            title={previewMode ? 'Switch to editor' : 'Switch to preview'}
            aria-label={previewMode ? 'Switch to editor' : 'Switch to preview'}
            className={actionBtnClass}
          >
            {previewMode ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleEditorTheme}
            title={editorLightMode ? 'Switch to dark editor' : 'Switch to light editor'}
            aria-label={editorLightMode ? 'Switch to dark editor' : 'Switch to light editor'}
            className={actionBtnClass}
          >
            {editorLightMode ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
          </Button>
          <div className={dividerClass} />
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleEditorCollapsed}
            title="Collapse notes"
            aria-label="Collapse notes"
            className={actionBtnClass}
          >
            <ChevronLeft className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Editor / Preview */}
      <div
        className="flex-1 overflow-hidden"
        data-editor-theme={editorLightMode ? 'light' : 'dark'}
      >
        {previewMode ? (
          <MarkdownPreview content={activeTab.content} editorLightMode={editorLightMode} />
        ) : (
          <MarkdownEditor tabId={activeTab.id} content={activeTab.content} />
        )}
      </div>

      {/* Status bar */}
      <div
        className="flex items-center gap-3 px-5 py-1 text-[11px] flex-shrink-0"
        style={{
          color: editorSecondary,
          borderTop: `1px solid ${editorBorder}`,
        }}
      >
        <span>{noteStats.words} words</span>
        <span style={{ opacity: 0.4 }}>&middot;</span>
        <span>{noteStats.characters} chars</span>
        <span style={{ opacity: 0.4 }}>&middot;</span>
        <span>{noteStats.readingTime} min read</span>
        <span style={{ opacity: 0.4 }}>&middot;</span>
        <span>{noteStats.lines} lines</span>
      </div>
    </div>
  );
}
