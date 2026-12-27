'use client';

import { useEffect, useCallback, useRef, useState } from 'react';
import { useVaultStore } from '@/stores/vault-store';
import { useUIStore } from '@/stores/ui-store';
import { useGraphStore } from '@/stores/graph-store';
import { electronAPI } from '@/lib/electron-api';
import { useEditorStore } from '@/stores/editor-store';
import { normalizeRelativePath } from '@/lib/paths';
import { consumePendingRename } from '@/lib/pending-renames';
import { SEARCH_NOTES_EVENT } from '@/lib/webmcp';
import { useSettingsStore, flushPendingSettingsSave } from '@/stores/settings-store';
import { FileTree } from '@/components/sidebar/FileTree';
import { ViewToggle } from '@/components/graph/ViewToggle';
import { ShapePicker } from '@/components/graph/ShapePicker';
import { EditorPanel } from '@/components/editor/EditorPanel';
import { Button } from '@/components/ui/button';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { useWebMcpTools } from '@/hooks/useWebMcpTools';
import { preloadable, usePreload } from '@/lib/preloadable';
import { ChevronRight, ChevronLeft, Minus, Plus, Maximize, X, Settings } from 'lucide-react';

// Split heavy / initially closed panels out of the initial shell chunk.
const KnowledgeGraph = preloadable(() =>
  import('@/components/graph/KnowledgeGraph').then((m) => m.KnowledgeGraph)
);
const ChatPanel = preloadable(() =>
  import('@/components/chat/ChatPanel').then((m) => m.ChatPanel)
);
const SettingsPanel = preloadable(() =>
  import('@/components/settings/SettingsPanel').then((m) => m.SettingsPanel)
);
const CLOSED_PANELS = [ChatPanel, SettingsPanel];

/** Narrowest the graph may get before Notes/Chat start shrinking; keeps both toolbars from overlapping. */
const GRAPH_MIN_WIDTH = 320;
const SIDEBAR_MIN_WIDTH = 180;
const SIDEBAR_MAX_WIDTH = 400;
const EDITOR_MIN_WIDTH = 300;
const CHAT_MIN_WIDTH = 280;
const CHAT_MAX_WIDTH = 800;

export function AppShell() {
  useWebMcpTools();
  usePreload(CLOSED_PANELS);
  const loadVault = useVaultStore((s) => s.loadVault);
  const setGraphData = useVaultStore((s) => s.setGraphData);
  const refreshFiles = useVaultStore((s) => s.refreshFiles);
  const loading = useVaultStore((s) => s.loading);
  const hasFiles = useVaultStore((s) => s.files.length > 0);
  const {
    sidebarWidth,
    editorWidth,
    chatOpen,
    chatWidth,
    graphFullscreen,
    graphCollapsed,
    sidebarCollapsed,
    editorCollapsed,
    toggleGraphFullscreen,
    toggleGraphCollapsed,
    toggleSidebar,
    toggleEditorCollapsed,
    toggleChat,
    settingsOpen,
    toggleSettings,
  } = useUIStore();
  const zoomIn = useGraphStore((state) => state.zoomIn);
  const zoomOut = useGraphStore((state) => state.zoomOut);
  const { loadSettings, settings, loaded } = useSettingsStore();
  const collapsedStripRef = useRef<HTMLDivElement>(null);
  const editorDividerRef = useRef<HTMLDivElement>(null);
  const sidebarDividerRef = useRef<HTMLDivElement>(null);
  const chatDividerRef = useRef<HTMLDivElement>(null);
  const graphPanelRef = useRef<HTMLDivElement>(null);
  const editorPanelRef = useRef<HTMLDivElement>(null);
  const chatPanelRef = useRef<HTMLDivElement>(null);
  const [editorDividerHover, setEditorDividerHover] = useState(false);
  const [sidebarDividerHover, setSidebarDividerHover] = useState(false);
  const [chatDividerHover, setChatDividerHover] = useState(false);
  const [editorDragging, setEditorDragging] = useState(false);
  const [sidebarDragging, setSidebarDragging] = useState(false);
  const [chatDragging, setChatDragging] = useState(false);

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Escape leaves fullscreen graph (Settings handles its own Escape and sits on top).
      if (e.key === 'Escape') {
        const { graphFullscreen: isFullscreen, settingsOpen: isSettingsOpen } = useUIStore.getState();
        if (isFullscreen && !isSettingsOpen) {
          e.preventDefault();
          toggleGraphFullscreen();
        }
        return;
      }

      // Only handle Cmd (Mac) / Ctrl (Win) combos
      if (!(e.metaKey || e.ctrlKey)) return;

      // The editor already used this key (Cmd+F opens its own search, Ctrl+N moves the cursor).
      if (e.defaultPrevented) return;

      // Ignore workspace shortcuts (including Cmd+\) while Settings modal is open.
      if (useUIStore.getState().settingsOpen) return;

      // Fullscreen hides the other panels. Don't collapse them from here.
      if (useUIStore.getState().graphFullscreen && e.key !== '\\') return;

      switch (e.key) {
        case '1': // Cmd+1: Toggle sidebar
          e.preventDefault();
          toggleSidebar();
          break;
        case '2': // Cmd+2: Toggle graph
          e.preventDefault();
          toggleGraphCollapsed();
          break;
        case '3': // Cmd+3: Toggle editor/notes
          e.preventDefault();
          toggleEditorCollapsed();
          break;
        case '4': // Cmd+4: Toggle chat
          e.preventDefault();
          toggleChat();
          break;
        case 'n': // Cmd+N: New note
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('traces:new-note'));
          break;
        case 'f': // Cmd+F: Focus search
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('traces:focus-search'));
          break;
        case '\\': // Cmd+\: Toggle fullscreen graph
          e.preventDefault();
          toggleGraphFullscreen();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebar, toggleGraphCollapsed, toggleEditorCollapsed, toggleChat, toggleGraphFullscreen]);

  // Handle sidebar events at the shell level so they still expand Files when FileTree is unmounted.
  useEffect(() => {
    const handleNewNote = () => {
      useUIStore.getState().requestNewNote();
    };
    const handleFocusSearch = () => {
      useUIStore.getState().requestFocusSearch();
    };
    const handleSearchNotes = (event: Event) => {
      const query =
        event instanceof CustomEvent && typeof event.detail?.query === 'string'
          ? event.detail.query
          : '';
      useUIStore.getState().requestFocusSearch(query);
    };

    window.addEventListener('traces:new-note', handleNewNote);
    window.addEventListener('traces:focus-search', handleFocusSearch);
    window.addEventListener(SEARCH_NOTES_EVENT, handleSearchNotes);
    return () => {
      window.removeEventListener('traces:new-note', handleNewNote);
      window.removeEventListener('traces:focus-search', handleFocusSearch);
      window.removeEventListener(SEARCH_NOTES_EVENT, handleSearchNotes);
    };
  }, []);

  useEffect(() => {
    loadVault();
    loadSettings();
  }, [loadVault, loadSettings]);

  const didHydrate = useRef(false);
  useEffect(() => {
    if (!loaded || loading || didHydrate.current) return;
    didHydrate.current = true;

    // Restore sliders / theme that used to reset every launch.
    useUIStore.setState({ editorLightMode: settings.editorLightMode });
    useGraphStore.getState().updateSettings(settings.graphVisual);

    const { startupBehavior, lastNotePath } = settings;
    if (startupBehavior === 'lastNote' && lastNotePath) {
      const normalizedLast = normalizeRelativePath(lastNotePath);
      if (useVaultStore.getState().files.includes(normalizedLast)) {
        useVaultStore.getState().setActiveFile(normalizedLast);
        void useEditorStore.getState().openFile(normalizedLast);
      }
    } else if (startupBehavior === 'empty') {
      useVaultStore.getState().setActiveFile(null);
      useEditorStore.getState().clearTabs();
      useUIStore.setState({ graphCollapsed: true, editorCollapsed: false, chatOpen: false });
    }
  }, [loaded, loading, settings]);

  useEffect(() => {
    const unsubFile = electronAPI.onFileChange((event, filePath) => {
      void (async () => {
        await refreshFiles();
        const normalized = normalizeRelativePath(filePath);
        const { tabs, closeTab, reloadTab } = useEditorStore.getState();
        const tab = tabs.find((t) => t.path === normalized);
        if (event === 'unlink') {
          // A heading rename deletes the old filename. That is not the user deleting the note.
          if (consumePendingRename(normalized)) return;
          if (tab) {
            await closeTab(tab.id, { discard: true });
          }
          if (useVaultStore.getState().activeFile === normalized) {
            useVaultStore
              .getState()
              .setActiveFile(useEditorStore.getState().getActiveTab()?.path ?? null);
          }
          return;
        }
        if (tab && (event === 'change' || event === 'add')) {
          await reloadTab(normalized);
        }
      })();
    });

    const unsubGraph = electronAPI.onGraphUpdate((data) => {
      setGraphData(data);
    });

    const unsubQuit = electronAPI.onBeforeQuit(async () => {
      try {
        await flushPendingSettingsSave();
      } catch (err) {
        // A failed settings write must not stop unsaved notes from being written.
        console.error('Failed to save settings before quit:', err);
      }
      return useEditorStore.getState().saveAllDirty();
    });

    return () => {
      unsubFile();
      unsubGraph();
      unsubQuit();
    };
  }, [refreshFiles, setGraphData]);

  /** Remaining slack on whichever panel is currently acting as the flexible filler. */
  const flexPanelSlack = useCallback((dragging: 'sidebar' | 'editor' | 'chat') => {
    const s = useUIStore.getState();
    if (!s.graphCollapsed) {
      const w = graphPanelRef.current?.getBoundingClientRect().width;
      return w === undefined ? Number.POSITIVE_INFINITY : Math.max(0, w - GRAPH_MIN_WIDTH);
    }
    if (!s.editorCollapsed && dragging !== 'editor') {
      const w = editorPanelRef.current?.getBoundingClientRect().width;
      return w === undefined ? Number.POSITIVE_INFINITY : Math.max(0, w - EDITOR_MIN_WIDTH);
    }
    if (s.chatOpen && dragging !== 'chat') {
      const w = chatPanelRef.current?.getBoundingClientRect().width;
      return w === undefined ? Number.POSITIVE_INFINITY : Math.max(0, w - CHAT_MIN_WIDTH);
    }
    return Number.POSITIVE_INFINITY;
  }, []);

  /** Maximum width for the dragged panel without crushing any other visible panel below its minimum. */
  const viewportCapFor = useCallback((dragging: 'sidebar' | 'editor' | 'chat') => {
    const s = useUIStore.getState();
    const hasStrip = s.sidebarCollapsed || s.graphCollapsed || s.editorCollapsed || !s.chatOpen;
    const stripW = hasStrip ? (collapsedStripRef.current?.getBoundingClientRect().width ?? 75) : 0;
    const chatIsFlex = s.chatOpen && s.graphCollapsed && s.editorCollapsed;
    const dividersCount =
      (!s.sidebarCollapsed ? 1 : 0) +
      (!s.editorCollapsed && !s.graphCollapsed ? 1 : 0) +
      (s.chatOpen && !chatIsFlex ? 1 : 0);

    let otherMins = stripW + dividersCount * 4;
    if (!s.sidebarCollapsed && dragging !== 'sidebar') otherMins += SIDEBAR_MIN_WIDTH;
    if (!s.graphCollapsed) otherMins += GRAPH_MIN_WIDTH;
    if (!s.editorCollapsed && dragging !== 'editor') otherMins += EDITOR_MIN_WIDTH;
    if (s.chatOpen && dragging !== 'chat') otherMins += CHAT_MIN_WIDTH;

    return Math.max(0, window.innerWidth - otherMins);
  }, []);

  const handleEditorDividerDrag = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = useUIStore.getState().editorWidth;
    const maxWidth = Math.max(
      EDITOR_MIN_WIDTH,
      Math.min(
        Math.floor(window.innerWidth * 0.8),
        startWidth + flexPanelSlack('editor'),
        viewportCapFor('editor'),
      ),
    );

    setEditorDragging(true);

    const onMouseMove = (e: MouseEvent) => {
      const delta = startX - e.clientX;
      const newWidth = Math.max(EDITOR_MIN_WIDTH, Math.min(maxWidth, startWidth + delta));
      useUIStore.getState().setEditorWidth(newWidth);
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setEditorDragging(false);
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [flexPanelSlack, viewportCapFor]);

  const handleSidebarDividerDrag = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = useUIStore.getState().sidebarWidth;
    const maxWidth = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(
        SIDEBAR_MAX_WIDTH,
        startWidth + flexPanelSlack('sidebar'),
        viewportCapFor('sidebar'),
      ),
    );

    setSidebarDragging(true);

    const onMouseMove = (e: MouseEvent) => {
      const delta = e.clientX - startX;
      const newWidth = Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxWidth, startWidth + delta));
      useUIStore.getState().setSidebarWidth(newWidth);
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setSidebarDragging(false);
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [flexPanelSlack, viewportCapFor]);

  const handleChatDividerDrag = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = useUIStore.getState().chatWidth;
    const maxWidth = Math.max(
      CHAT_MIN_WIDTH,
      Math.min(
        CHAT_MAX_WIDTH,
        startWidth + flexPanelSlack('chat'),
        viewportCapFor('chat'),
      ),
    );

    setChatDragging(true);

    const onMouseMove = (e: MouseEvent) => {
      const delta = startX - e.clientX;
      const newWidth = Math.max(CHAT_MIN_WIDTH, Math.min(maxWidth, startWidth + delta));
      useUIStore.getState().setChatWidth(newWidth);
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setChatDragging(false);
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [flexPanelSlack, viewportCapFor]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen relative z-10">
        <div className="text-center">
          <div className="text-2xl font-semibold mb-4 text-foreground">TRACES</div>
          <div className="text-sm text-muted-foreground">Loading your knowledge graph...</div>
        </div>
      </div>
    );
  }

  if (graphFullscreen) {
    return (
      <div className="fixed inset-0 z-[100]">
        <div className="fixed top-0 left-0 right-0 h-8 titlebar-drag z-[110]" />
        <ErrorBoundary>
          <KnowledgeGraph />
        </ErrorBoundary>
        {hasFiles && <ViewToggle useSafeArea />}
        {hasFiles && <ShapePicker useSafeArea />}
        <div className="fixed top-12 right-3 z-[120] flex gap-1 rounded-xl px-2 py-1.5 glass">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={toggleGraphFullscreen}
            title="Exit fullscreen"
            aria-label="Exit fullscreen"
            className="titlebar-no-drag"
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    );
  }

  // Determine which panels are visible
  const graphVisible = !graphCollapsed;
  const editorVisible = !editorCollapsed;
  const chatVisible = chatOpen;
  const hasCollapsedPanels = sidebarCollapsed || graphCollapsed || editorCollapsed || !chatOpen;

  // Dynamic flex: panels expand to fill space when graph is collapsed
  const editorFlex = editorVisible && !graphVisible;
  const chatFlex = chatVisible && !graphVisible && !editorVisible;

  // Collapsed tab strip — horizontal label with icon
  const CollapsedTab = ({ label, icon: Icon, onClick, title }: { label: string; icon: React.ComponentType<{ className?: string }>; onClick: () => void; title: string }) => (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="flex-shrink-0 flex items-center gap-1.5 cursor-pointer titlebar-no-drag relative z-[60] px-2 py-4 hover:bg-white/[0.04] transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <Icon className="size-3.5 text-muted-foreground shrink-0" />
      <span className="text-[11px] text-muted-foreground tracking-wider uppercase whitespace-nowrap">{label}</span>
    </button>
  );

  const settingsGearButton = (
    <button
      type="button"
      onClick={toggleSettings}
      title="Settings"
      aria-label="Open settings"
      className="flex items-center justify-center size-8 rounded-lg titlebar-no-drag text-muted-foreground hover:text-foreground hover:bg-white/[0.06] transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring"
      style={{
        backgroundColor: settingsOpen ? 'rgba(255,255,255,0.08)' : 'transparent',
      }}
    >
      <Settings className="size-4" aria-hidden="true" />
    </button>
  );

  return (
    <div className="flex h-screen overflow-hidden relative z-10">
      <div
        className="flex flex-1 min-w-0 h-full overflow-hidden relative"
        inert={settingsOpen}
      >
        <div className="fixed top-0 left-0 right-0 h-8 titlebar-drag z-40" />

        {/* Collapsed panel strip — vertical tabs on the left, with Settings gear anchored at bottom */}
        {hasCollapsedPanels && (
          <div
            ref={collapsedStripRef}
            className="flex-shrink-0 flex flex-col items-stretch justify-between panel-glass relative z-[46]"
            style={{ paddingTop: 52, minWidth: 75, borderRight: '1px solid var(--glass-border)' }}
          >
            <div className="flex flex-col items-stretch gap-3">
              {sidebarCollapsed && (
                <CollapsedTab label="Files" icon={ChevronRight} onClick={toggleSidebar} title="Expand sidebar" />
              )}
              {graphCollapsed && (
                <CollapsedTab label="Graph" icon={ChevronRight} onClick={toggleGraphCollapsed} title="Expand graph" />
              )}
              {editorCollapsed && (
                <CollapsedTab label="Notes" icon={ChevronRight} onClick={toggleEditorCollapsed} title="Expand notes" />
              )}
              {!chatOpen && (
                <CollapsedTab label="Chat" icon={ChevronRight} onClick={toggleChat} title="Expand chat" />
              )}
            </div>
            <div className="pl-3 pb-3 pt-4 flex items-center">
              {settingsGearButton}
            </div>
          </div>
        )}

        {/* Sidebar */}
        {!sidebarCollapsed && (
          <>
            <div
              className="panel-glass overflow-hidden relative z-[45]"
              style={{
                // Shrinks at half the rate of Notes/Chat so the search box stays readable.
                flex: `0 0.5 ${sidebarWidth}px`,
                minWidth: SIDEBAR_MIN_WIDTH,
                borderRight: '1px solid var(--glass-border)',
              }}
            >
              <FileTree />
            </div>
            <div
              ref={sidebarDividerRef}
              onMouseDown={handleSidebarDividerDrag}
              onMouseEnter={() => setSidebarDividerHover(true)}
              onMouseLeave={() => setSidebarDividerHover(false)}
              className="flex-shrink-0 cursor-col-resize transition-colors relative z-[50]"
              style={{
                width: 4,
                backgroundColor: sidebarDragging || sidebarDividerHover ? '#2383e2' : 'rgba(255,255,255,0.06)',
              }}
            >
              <div className="absolute inset-y-0 -left-2 -right-2" />
            </div>
          </>
        )}

        {/* Graph — always flex-grow so layout never breaks; minWidth keeps its toolbars from overlapping */}
        <div
          ref={graphPanelRef}
          className="relative transition-all duration-300 ease-in-out"
          style={{
            flex: '1 1 0%',
            minWidth: graphCollapsed ? 0 : GRAPH_MIN_WIDTH,
            overflow: graphCollapsed ? 'hidden' : 'visible',
            maxWidth: graphCollapsed ? 0 : undefined,
            opacity: graphCollapsed ? 0 : 1,
            pointerEvents: graphCollapsed ? 'none' : 'auto',
          }}
        >
          {/* Keep the 3D graph mounted under Settings so camera position is not lost.
              visibility:hidden also hides drei HTML labels, which sit above z-[200]. */}
          {!graphCollapsed && (
            <div
              className="absolute inset-0"
              style={{ visibility: settingsOpen ? 'hidden' : 'visible' }}
            >
              <ErrorBoundary>
                <KnowledgeGraph />
              </ErrorBoundary>
            </div>
          )}

          {!graphCollapsed && !settingsOpen && hasFiles && <ViewToggle />}
          {!graphCollapsed && !settingsOpen && hasFiles && <ShapePicker />}

          {!graphCollapsed && !settingsOpen && (
            <div className="absolute top-12 right-3 z-30 flex items-center gap-0.5 rounded-xl px-1.5 py-1 glass titlebar-no-drag">
              {hasFiles && (
                <>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={zoomOut}
                    title="Zoom out"
                    aria-label="Zoom out"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <Minus className="size-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={zoomIn}
                    title="Zoom in"
                    aria-label="Zoom in"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                  </Button>
                  <div className="w-px h-4 bg-white/10 mx-0.5" />
                </>
              )}

              <Button
                variant="ghost"
                size="icon-sm"
                onClick={toggleGraphCollapsed}
                title="Collapse graph panel"
                aria-label="Collapse graph panel"
                className="text-muted-foreground hover:text-foreground"
              >
                <ChevronLeft className="size-3.5" aria-hidden="true" />
              </Button>
              {hasFiles && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={toggleGraphFullscreen}
                  title="Fullscreen"
                  aria-label="Enter fullscreen graph"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Maximize className="size-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Editor resize divider */}
        {!editorCollapsed && !graphCollapsed && (
          <div
            ref={editorDividerRef}
            onMouseDown={handleEditorDividerDrag}
            onMouseEnter={() => setEditorDividerHover(true)}
            onMouseLeave={() => setEditorDividerHover(false)}
            className="flex-shrink-0 cursor-col-resize transition-colors relative z-[50]"
            style={{
              width: 4,
              backgroundColor: editorDragging || editorDividerHover ? '#2383e2' : 'rgba(255,255,255,0.06)',
            }}
          >
            <div className="absolute inset-y-0 -left-2 -right-2" />
          </div>
        )}

        {/* Editor */}
        {!editorCollapsed && (
          <div
            ref={editorPanelRef}
            className="panel-glass overflow-hidden transition-all duration-300 ease-in-out relative z-[45]"
            style={{
              ...(editorFlex ? { flex: '1 1 0%' } : { flex: `0 1 ${editorWidth}px` }),
              minWidth: EDITOR_MIN_WIDTH,
              borderLeft: '1px solid var(--glass-border)',
            }}
          >
            <EditorPanel />
          </div>
        )}

        {/* Chat resize divider — show whenever chat is beside another panel */}
        {chatOpen && !chatFlex && (
          <div
            ref={chatDividerRef}
            onMouseDown={handleChatDividerDrag}
            onMouseEnter={() => setChatDividerHover(true)}
            onMouseLeave={() => setChatDividerHover(false)}
            className="flex-shrink-0 cursor-col-resize transition-colors relative z-[50]"
            style={{
              width: 4,
              backgroundColor: chatDragging || chatDividerHover ? '#2383e2' : 'rgba(255,255,255,0.06)',
            }}
          >
            <div className="absolute inset-y-0 -left-2 -right-2" />
          </div>
        )}

        {/* Chat Panel */}
        {chatOpen && (
          <div
            ref={chatPanelRef}
            className="panel-glass overflow-hidden relative z-[45]"
            style={{
              ...(chatFlex ? { flex: '1 1 0%' } : { flex: `0 1 ${chatWidth}px` }),
              minWidth: CHAT_MIN_WIDTH,
              borderLeft: '1px solid var(--glass-border)',
            }}
          >
            <ErrorBoundary>
              <ChatPanel />
            </ErrorBoundary>
          </div>
        )}

        {/* Settings button in Sidebar footer when all 4 panels are open (no collapsed strip) */}
        {!hasCollapsedPanels && (
          <div className="fixed bottom-3 left-3 z-[60]">
            {settingsGearButton}
          </div>
        )}
      </div>

      {/* Settings overlay — full screen */}
      {settingsOpen && <SettingsPanel />}
    </div>
  );
}
