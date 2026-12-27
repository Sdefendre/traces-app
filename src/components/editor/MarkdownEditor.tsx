'use client';

import { useEffect, useRef, useCallback } from 'react';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
import { history, historyKeymap } from '@codemirror/commands';
import { defaultKeymap } from '@codemirror/commands';
import { searchKeymap } from '@codemirror/search';
import { autocompletion, CompletionContext } from '@codemirror/autocomplete';
import { neuralTheme, neuralHighlightStyle } from './extensions/theme';
import { wikiLinkPlugin } from './extensions/wikiLink';
import { useEditorStore } from '@/stores/editor-store';
import { useVaultStore } from '@/stores/vault-store';
import { useSettingsStore } from '@/stores/settings-store';
import { electronAPI } from '@/lib/electron-api';
import { extractTitle } from '@/lib/note-title';
import { basenameWithoutExt, dirnameRelative, normalizeRelativePath, sanitizeNoteName } from '@/lib/paths';
import { clearPendingRename, markPendingRename } from '@/lib/pending-renames';

interface MarkdownEditorProps {
  tabId: string;
  content: string;
}

export function MarkdownEditor({ tabId, content }: MarkdownEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const renameTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const opChainRef = useRef<Promise<void>>(Promise.resolve());
  const applyingExternalRef = useRef(false);
  // Heading the file name was last in step with. Only a heading the user changes renames the file.
  const syncedTitleRef = useRef<{ value: string | null; path: string }>({ value: null, path: '' });
  const { setTabContent } = useEditorStore();
  const { files } = useVaultStore();
  const { settings: appSettings } = useSettingsStore();

  // Wiki-link autocomplete — read files from a ref so the list stays current
  // without tearing down the editor (which would drop undo history).
  const filesRef = useRef(files);
  filesRef.current = files;

  const wikiLinkCompletion = useCallback(
    (context: CompletionContext) => {
      const before = context.matchBefore(/\[\[[^\]]*$/);
      if (!before) return null;

      const query = before.text.slice(2).toLowerCase();
      const options = filesRef.current
        .map((f) => {
          const name = basenameWithoutExt(f);
          return { label: name, apply: `${name}]]`, type: 'text' };
        })
        .filter((o) => o.label.toLowerCase().includes(query));

      return {
        from: before.from + 2,
        options,
        filter: false,
      };
    },
    []
  );

  useEffect(() => {
    if (!containerRef.current) return;

    // Serialize saves and heading-driven renames so an in-flight writeFile(oldPath)
    // can never finish after renameFile(oldPath, newPath) and recreate the old file.
    const enqueueOp = (op: () => Promise<void>): Promise<void> => {
      const next = opChainRef.current.catch(() => {}).then(op);
      opChainRef.current = next.catch(() => {});
      return next;
    };

    const flushSave = (id: string): Promise<void> => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = undefined;
      }
      return enqueueOp(async () => {
        const currentTab = useEditorStore.getState().tabs.find((t) => t.id === id);
        if (!currentTab?.isDirty) return;
        await useEditorStore.getState().saveTab(id);
      });
    };

    // One object per open note, so a rename that finishes after a tab switch
    // still compares against its own heading.
    const initialPath = normalizeRelativePath(
      useEditorStore.getState().tabs.find((t) => t.id === tabId)?.path ?? ''
    );
    const syncedTitle = { value: extractTitle(content), path: initialPath };
    syncedTitleRef.current = syncedTitle;

    const renameFromTitle = () =>
      enqueueOp(async () => {
        // Flush any pending/dirty save to oldPath first.
        const preTab = useEditorStore.getState().tabs.find((t) => t.id === tabId);
        if (!preTab) return;
        if (preTab.isDirty) {
          try {
            await useEditorStore.getState().saveTab(tabId);
          } catch {
            // Leave path unchanged when saving the latest content fails.
            return;
          }
        }

        const tab = useEditorStore.getState().tabs.find((t) => t.id === tabId);
        if (!tab) return;

        const title = extractTitle(tab.content);
        const normalizedPath = normalizeRelativePath(tab.path);
        if (syncedTitle.path && normalizedPath !== syncedTitle.path) {
          // Renamed outside the heading (e.g. in the sidebar) after the heading edit:
          // keep the chosen name instead of renaming the file back.
          syncedTitle.value = title;
          syncedTitle.path = normalizedPath;
          return;
        }
        if (!title || title === syncedTitle.value) return;
        const sanitized = sanitizeNoteName(title);
        if (!sanitized) return;

        const currentName = basenameWithoutExt(normalizedPath);
        if (sanitized === currentName) {
          syncedTitle.value = title;
          syncedTitle.path = normalizedPath;
          return;
        }

        const dir = dirnameRelative(normalizedPath);
        const newPath = dir ? `${dir}/${sanitized}.md` : `${sanitized}.md`;
        const newKey = newPath.toLowerCase();
        const taken = useVaultStore.getState().files.some((file) => {
          const normalized = normalizeRelativePath(file);
          return normalized.toLowerCase() === newKey && normalized !== normalizedPath;
        });
        if (taken) return;

        markPendingRename(normalizedPath);
        try {
          await electronAPI.renameFile(normalizedPath, newPath);
          syncedTitle.value = title;
          syncedTitle.path = newPath;
          useEditorStore.getState().renameTab(normalizedPath, newPath);
          if (useEditorStore.getState().activeTabId === tabId) {
            useVaultStore.getState().setActiveFile(newPath);
          }
          await useVaultStore.getState().refreshFiles();
        } catch (err: unknown) {
          clearPendingRename(normalizedPath);
          console.error('Failed to rename note from title:', err);
          // Title reverts on next reload; tab path unchanged until rename succeeds.
        }
      });

    const state = EditorState.create({
      doc: content,
      extensions: [
        lineNumbers(),
        history(),
        markdown(),
        neuralTheme,
        neuralHighlightStyle,
        wikiLinkPlugin,
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        autocompletion({ override: [wikiLinkCompletion] }),
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            if (applyingExternalRef.current) return;
            // A sidebar rename before this edit changes the path the heading should work from.
            const currentPath = normalizeRelativePath(
              useEditorStore.getState().tabs.find((t) => t.id === tabId)?.path ?? ''
            );
            if (currentPath && currentPath !== syncedTitle.path) {
              syncedTitle.path = currentPath;
            }
            const newContent = update.state.doc.toString();
            setTabContent(tabId, newContent);

            // Debounced auto-save
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
            saveTimerRef.current = setTimeout(() => {
              saveTimerRef.current = undefined;
              void flushSave(tabId).catch(() => {
                // saveTab already logs the error and records saveError on the tab.
              });
            }, 800);

            // Debounced title-based rename
            if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
            renameTimerRef.current = setTimeout(() => {
              renameTimerRef.current = undefined;
              if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
                saveTimerRef.current = undefined;
              }
              void renameFromTitle();
            }, 1500);
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });

    viewRef.current = view;

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      const renamePending = renameTimerRef.current !== undefined;
      clearTimeout(renameTimerRef.current);
      renameTimerRef.current = undefined;
      const tab = useEditorStore.getState().tabs.find((item) => item.id === tabId);
      if (tab?.isDirty) {
        void flushSave(tabId).catch(() => {
          // saveTab already logs the error and records saveError on the tab.
        });
      }
      // Leaving within the delay must not drop the rename.
      if (tab && renamePending) void renameFromTitle();
      view.destroy();
    };
    // Only recreate the CodeMirror view when the tab changes; content and store
    // actions are read through refs/closures so edits do not tear down the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId]);

  // Sync external content changes (e.g. AI edits) into the editor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (content !== current) {
      applyingExternalRef.current = true;
      view.dispatch({
        changes: { from: 0, to: current.length, insert: content },
      });
      applyingExternalRef.current = false;
      syncedTitleRef.current.value = extractTitle(content);
    }
  }, [content]);

  // Apply font size and spell check from settings (and re-apply after tabId recreates the view)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.contentDOM.spellcheck = appSettings.spellCheck;
    view.dom.style.setProperty('--editor-font-size', `${appSettings.editorFontSize}px`);
  }, [tabId, appSettings.editorFontSize, appSettings.spellCheck]);

  return (
    <div
      ref={containerRef}
      className="h-full overflow-auto"
      style={{ ['--editor-font-size' as string]: `${appSettings.editorFontSize}px` }}
    />
  );
}
