import type { BrowserWindow } from 'electron';
import path from 'path';
import type { FSWatcher } from 'chokidar';
import { isMarkdownFile } from '../../shared/paths';
import { IGNORE_DIRS } from './file-system';
import { toRelativeVaultPath } from './path-utils';
import { currentIndex, resetVaultFileCache, startIndex } from './vault-file-cache';

let watcher: FSWatcher | null = null;
let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
const REBUILD_DEBOUNCE_MS = 400;
export { resetVaultFileCache };

export type VaultChangeEvent = 'add' | 'change' | 'unlink';

/**
 * Ignore dot-prefixed entries and IGNORE_DIRS inside the vault, without
 * matching ancestor directories above the vault root (e.g. ~/.notes or ~/Google-Drive/Notes).
 */
export function isIgnoredVaultPath(vaultRoot: string, filePath: string): boolean {
  const resolvedRoot = path.resolve(vaultRoot);
  const resolvedTarget = path.resolve(filePath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return false;
  }
  return rel
    .split(/[/\\]/)
    .some((part) => part.startsWith('.') || IGNORE_DIRS.includes(part));
}

function isCurrent(gen: number): boolean {
  return gen === generation;
}

export async function startVaultWatcher(
  vaultRoot: string,
  getWindow: () => BrowserWindow | null
) {
  const resolvedRoot = path.resolve(vaultRoot);
  const existingIndex = !watcher ? currentIndex(resolvedRoot) : undefined;
  if (existingIndex) {
    generation += 1;
    if (rebuildTimer) {
      clearTimeout(rebuildTimer);
      rebuildTimer = null;
    }
  } else {
    await stopVaultWatcher();
  }
  const gen = generation;
  const index = existingIndex ?? startIndex(resolvedRoot);

  // Lazy-load chokidar so initial BrowserWindow creation never pays its require cost.
  const { watch } = await import('chokidar');
  if (!isCurrent(gen)) return;

  // Watch before the first scan so files created during that scan are not missed.
  watcher = watch(resolvedRoot, {
    ignored: (filePath: string) => isIgnoredVaultPath(resolvedRoot, filePath),
    persistent: true,
    ignoreInitial: true,
    followSymlinks: false,
    awaitWriteFinish: {
      stabilityThreshold: 500,
      pollInterval: 200,
    },
  });

  const pushGraph = async () => {
    try {
      const graph = await index.readGraph();
      const win = getWindow();
      if (isCurrent(gen) && win && !win.isDestroyed()) {
        win.webContents.send('vault:graphUpdate', graph);
      }
    } catch (error) {
      if (isCurrent(gen)) console.error('Error rebuilding graph:', error);
    }
  };

  const handleChange = (eventType: 'add' | 'change' | 'unlink', filePath: string) => {
    if (!isCurrent(gen)) return;
    const win = getWindow();
    if (!win || win.isDestroyed() || !isMarkdownFile(filePath)) return;

    const relative = toRelativeVaultPath(resolvedRoot, filePath);
    win.webContents.send('vault:fileChange', eventType, relative);
    index.change(relative, eventType !== 'unlink');
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => void pushGraph(), REBUILD_DEBOUNCE_MS);
  };

  watcher.on('add', (p) => handleChange('add', p));
  watcher.on('change', (p) => handleChange('change', p));
  watcher.on('unlink', (p) => handleChange('unlink', p));

  // The renderer may already have indexed this vault. ignoreInitial hides
  // files that changed before watch() started, so rebuild from disk once.
  if (existingIndex) {
    try {
      await index.rescan();
    } catch (error) {
      if (isCurrent(gen)) console.error('Error rescanning vault:', error);
    }
  }
  await pushGraph();
}

export async function stopVaultWatcher() {
  generation += 1;
  if (rebuildTimer) {
    clearTimeout(rebuildTimer);
    rebuildTimer = null;
  }
  resetVaultFileCache();
  const current = watcher;
  watcher = null;
  if (current) {
    await current.close();
  }
}
