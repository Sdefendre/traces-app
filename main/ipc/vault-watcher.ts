import type { BrowserWindow } from 'electron';
import path from 'path';
import { watch, FSWatcher } from 'chokidar';
import { isMarkdownFile } from '../../shared/paths';
import { listFiles, readFile, IGNORE_DIRS } from './file-system';
import { parseVault } from './vault-parser';
import { toRelativeVaultPath } from './path-utils';
import {
  getContentCache,
  getKnownFiles,
  isWarm,
  markWarm,
  resetVaultFileCache,
  setKnownFiles,
} from './vault-file-cache';

let watcher: FSWatcher | null = null;
let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
let rebuildChain: Promise<void> = Promise.resolve();
let generation = 0;
const pendingChanges = new Map<string, 'add' | 'change' | 'unlink'>();

const REBUILD_DEBOUNCE_MS = 400;
const READ_RETRY_DELAY_MS = 100;
const READ_RETRY_COUNT = 2;

export { resetVaultFileCache };

export type VaultChangeEvent = 'add' | 'change' | 'unlink';

/**
 * Coalesce rapid watcher events for the same path within a debounce window.
 * A 'change' immediately following an 'add' must preserve 'add' so the new
 * file is still added to knownFiles when the batch flushes.
 */
export function mergePendingEvent(
  previous: VaultChangeEvent | undefined,
  next: VaultChangeEvent
): VaultChangeEvent {
  if (previous === 'add' && next === 'change') {
    return 'add';
  }
  return next;
}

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

async function readFileWithRetry(rel: string): Promise<string | null> {
  for (let attempt = 0; attempt < READ_RETRY_COUNT; attempt++) {
    try {
      return await readFile(rel);
    } catch {
      if (attempt < READ_RETRY_COUNT - 1) {
        await new Promise((resolve) => setTimeout(resolve, READ_RETRY_DELAY_MS));
      }
    }
  }
  return null;
}

async function hydrateCacheForFiles(files: string[]) {
  const contentCache = getContentCache();
  for (const file of files) {
    if (!contentCache.has(file)) {
      const content = await readFileWithRetry(file);
      if (content !== null) {
        contentCache.set(file, content);
      }
    }
  }
}

/** Full listFiles scan — only on cold vault open (not warm watcher restarts). */
async function bootstrapKnownFiles() {
  const files = (await listFiles()).sort();
  setKnownFiles(files);
  await hydrateCacheForFiles(files);
}

async function applyPendingChanges(gen: number): Promise<boolean> {
  const contentCache = getContentCache();
  let knownFiles = getKnownFiles();

  const changes = new Map(pendingChanges);
  pendingChanges.clear();
  if (changes.size === 0) return false;

  for (const [rel, evt] of changes) {
    if (evt === 'unlink') {
      contentCache.delete(rel);
      knownFiles = knownFiles.filter((f) => f !== rel);
      continue;
    }

    const wasKnown = knownFiles.includes(rel);
    if ((evt === 'add' || evt === 'change') && !wasKnown) {
      knownFiles.push(rel);
    }

    const content = await readFileWithRetry(rel);
    if (content !== null) {
      contentCache.set(rel, content);
    } else if (evt === 'add' || !wasKnown) {
      contentCache.delete(rel);
      knownFiles = knownFiles.filter((f) => f !== rel);
    } else {
      // A failed re-read must not keep showing the previous text.
      contentCache.delete(rel);
    }
  }

  if (!isCurrent(gen)) return false;
  knownFiles.sort();
  setKnownFiles(knownFiles);
  return true;
}

async function pushGraphFromCache(
  resolvedRoot: string,
  getWindow: () => BrowserWindow | null
) {
  const win = getWindow();
  if (!win || win.isDestroyed()) return;

  const graphData = await parseVault(
    resolvedRoot,
    getKnownFiles(),
    getContentCache()
  );
  win.webContents.send('vault:graphUpdate', graphData);
}

async function rebuildGraph(
  resolvedRoot: string,
  getWindow: () => BrowserWindow | null,
  gen: number
) {
  if (!isCurrent(gen)) return;
  const win = getWindow();
  if (!win || win.isDestroyed()) return;

  try {
    const hadChanges = await applyPendingChanges(gen);
    if (!isCurrent(gen) || !hadChanges) return;
    await pushGraphFromCache(resolvedRoot, getWindow);
  } catch (err) {
    console.error('Error rebuilding graph:', err);
  }
}

export async function startVaultWatcher(
  vaultRoot: string,
  getWindow: () => BrowserWindow | null
) {
  await stopVaultWatcher();
  const gen = generation;
  const resolvedRoot = path.resolve(vaultRoot);
  pendingChanges.clear();

  // Watch before the first scan so files created during that scan are not missed.
  watcher = watch(resolvedRoot, {
    ignored: (filePath: string) => isIgnoredVaultPath(resolvedRoot, filePath),
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 500,
      pollInterval: 200,
    },
  });

  const scheduleGraphRebuild = () => {
    if (!isCurrent(gen)) return;
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      rebuildTimer = null;
      // Run one rebuild at a time so an older pass cannot overwrite a newer one.
      rebuildChain = rebuildChain
        .then(() => rebuildGraph(resolvedRoot, getWindow, gen))
        .catch((err) => {
          console.error('Error rebuilding graph:', err);
        });
    }, REBUILD_DEBOUNCE_MS);
  };

  const handleChange = (eventType: 'add' | 'change' | 'unlink', filePath: string) => {
    if (!isCurrent(gen)) return;
    const win = getWindow();
    if (!win || win.isDestroyed() || !isMarkdownFile(filePath)) return;

    const relative = toRelativeVaultPath(resolvedRoot, filePath);
    win.webContents.send('vault:fileChange', eventType, relative);
    pendingChanges.set(relative, mergePendingEvent(pendingChanges.get(relative), eventType));
    scheduleGraphRebuild();
  };

  watcher.on('add', (p) => handleChange('add', p));
  watcher.on('change', (p) => handleChange('change', p));
  watcher.on('unlink', (p) => handleChange('unlink', p));

  const coldStart = !isWarm(resolvedRoot);
  if (coldStart) {
    await bootstrapKnownFiles();
    if (!isCurrent(gen)) return;
    markWarm(resolvedRoot);
  }

  if (!isCurrent(gen)) return;
  await applyPendingChanges(gen);
  if (!isCurrent(gen)) return;
  await pushGraphFromCache(resolvedRoot, getWindow);
}

export async function stopVaultWatcher() {
  generation += 1;
  if (rebuildTimer) {
    clearTimeout(rebuildTimer);
    rebuildTimer = null;
  }
  pendingChanges.clear();
  const current = watcher;
  watcher = null;
  if (current) {
    await current.close();
  }
}
