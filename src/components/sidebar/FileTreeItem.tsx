'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { getCategoryColor, getCategoryForPath } from '@/types';
import type { TreeNode } from '@/lib/build-tree';
import { basenameWithoutExt } from '@/lib/paths';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';

export type { TreeNode };

interface FileTreeItemProps {
  node: TreeNode;
  depth: number;
  activeFile: string | null;
  forceExpand?: boolean;
  renamingPath: string | null;
  onSelect: (path: string) => void;
  onDelete: (path: string) => void;
  onStartRename: (path: string) => void;
  onCommitRename: (oldPath: string, newName: string) => void;
  onCancelRename: () => void;
  onCreateNoteInFolder: (folderPath: string) => void;
}

export function FileTreeItem({
  node,
  depth,
  activeFile,
  forceExpand = false,
  renamingPath,
  onSelect,
  onDelete,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onCreateNoteInFolder,
}: FileTreeItemProps) {
  const [expanded, setExpanded] = useState(depth < 2);
  const isRenaming = node.isFile && renamingPath === node.path;
  const displayName = node.isFile ? basenameWithoutExt(node.path) : node.name;
  const [draftName, setDraftName] = useState(displayName);
  const renameSettledRef = useRef(false);
  const startingRenameRef = useRef(false);
  const skipCloseFocusRef = useRef(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isRenaming) {
      setDraftName(displayName);
      renameSettledRef.current = false;
    }
  }, [isRenaming, displayName]);

  const isExpanded = forceExpand || expanded;
  const isActive = node.isFile && activeFile === node.path;
  const category = getCategoryForPath(node.path);
  const dotColor = getCategoryColor(category);

  const handleClick = useCallback(() => {
    if (isRenaming) return;
    if (node.isFile) {
      onSelect(node.path);
    } else {
      setExpanded((e) => !e);
    }
  }, [isRenaming, node, onSelect]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (isRenaming) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleClick();
      } else if (!node.isFile && e.key === 'ArrowRight' && !isExpanded) {
        e.preventDefault();
        setExpanded(true);
      } else if (!node.isFile && e.key === 'ArrowLeft' && isExpanded) {
        e.preventDefault();
        setExpanded(false);
      }
    },
    [isRenaming, handleClick, node.isFile, isExpanded]
  );

  const submitRename = useCallback(() => {
    if (renameSettledRef.current) return;
    renameSettledRef.current = true;
    onCommitRename(node.path, draftName);
  }, [node.path, draftName, onCommitRename]);

  const cancelRename = useCallback(() => {
    if (renameSettledRef.current) return;
    renameSettledRef.current = true;
    onCancelRename();
  }, [onCancelRename]);

  const row = (
    <div
      role="treeitem"
      aria-expanded={!node.isFile ? isExpanded : undefined}
      aria-selected={isActive || undefined}
      tabIndex={isRenaming ? -1 : 0}
      className={`flex items-center justify-start gap-1.5 px-2 py-1.5 cursor-pointer select-none transition-colors titlebar-no-drag rounded mx-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
        isActive ? 'bg-white/[0.06]' : 'hover:bg-white/[0.04]'
      }`}
      style={{
        paddingLeft: `${12 + depth * 16}px`,
        fontSize: '14px',
        fontWeight: node.isFile ? 400 : 600,
        color: 'var(--text)',
      }}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
    >
      {/* Folder arrow or file dot */}
      {node.isFile ? (
        <span
          className="rounded-full flex-shrink-0"
          style={{ width: '7px', height: '7px', backgroundColor: dotColor }}
        />
      ) : (
        <span className="flex-shrink-0 w-3 text-center text-muted-foreground text-[11px]">
          {isExpanded ? '\u25BE' : '\u25B8'}
        </span>
      )}

      {isRenaming ? (
        <input
          ref={renameInputRef}
          type="text"
          aria-label="Rename note"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={submitRename}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              submitRename();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancelRename();
            }
          }}
          autoFocus
          className="flex-1 min-w-0 px-1.5 py-0.5 text-sm rounded bg-white/[0.06] border border-white/[0.15] text-[var(--text)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      ) : (
        <span className="truncate text-left block">{displayName}</span>
      )}
    </div>
  );

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
        <ContextMenuContent
          className="min-w-[160px] bg-[rgba(10,10,20,0.95)] backdrop-blur-[20px] border-white/[0.08]"
          onCloseAutoFocus={(e) => {
            if (startingRenameRef.current) {
              e.preventDefault();
              startingRenameRef.current = false;
              requestAnimationFrame(() => {
                renameInputRef.current?.focus();
                renameInputRef.current?.select();
              });
            } else if (skipCloseFocusRef.current) {
              e.preventDefault();
              skipCloseFocusRef.current = false;
            }
          }}
        >
          {node.isFile ? (
            <>
              <ContextMenuItem
                onSelect={() => {
                  startingRenameRef.current = true;
                  onStartRename(node.path);
                }}
                className="text-xs"
              >
                Rename
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => navigator.clipboard.writeText(node.path)}
                className="text-xs"
              >
                Copy Path
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => onDelete(node.path)}
                className="text-xs text-destructive focus:text-destructive"
              >
                Delete
              </ContextMenuItem>
            </>
          ) : (
            <>
              <ContextMenuItem
                onSelect={() => {
                  skipCloseFocusRef.current = true;
                  setExpanded(true);
                  onCreateNoteInFolder(node.path);
                }}
                className="text-xs"
              >
                New Note in Folder
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => navigator.clipboard.writeText(node.path)}
                className="text-xs"
              >
                Copy Path
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>

      {/* Children */}
      {!node.isFile && isExpanded && node.children && (
        <>
          {node.children.map((child) => (
            <FileTreeItem
              key={child.path}
              node={child}
              depth={depth + 1}
              activeFile={activeFile}
              forceExpand={forceExpand}
              renamingPath={renamingPath}
              onSelect={onSelect}
              onDelete={onDelete}
              onStartRename={onStartRename}
              onCommitRename={onCommitRename}
              onCancelRename={onCancelRename}
              onCreateNoteInFolder={onCreateNoteInFolder}
            />
          ))}
        </>
      )}
    </>
  );
}
