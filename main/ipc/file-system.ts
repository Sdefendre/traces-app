import type { Dirent } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import { isMarkdownFile } from '../../shared/paths';
import { realpathInsideRoot } from '../../shared/vault-guard';
import { normalizeRelativePath } from './path-utils';
import { currentIndex, IGNORE_DIRS } from './vault-file-cache';
export { IGNORE_DIRS };

let vaultRoot = '';

export function setVaultRoot(root: string) {
  vaultRoot = path.resolve(root); // normalized for safePath checks
}

export function getVaultRoot(): string {
  return vaultRoot;
}

/** Resolve a vault-relative path and refuse shortcuts that point outside the vault. */
async function safePath(filePath: string): Promise<string> {
  return realpathInsideRoot(vaultRoot, filePath);
}

/**
 * One locked or just-deleted subfolder must not stop the whole vault from loading.
 * An unreadable vault root is still an error.
 */
async function readVaultDir(dir: string): Promise<Dirent[]> {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (dir === vaultRoot) throw err;
    console.warn(`Skipping unreadable folder: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

export async function listVaultEntries(): Promise<{ files: string[]; folders: string[] }> {
  const files: string[] = [];
  const folders: string[] = [];

  async function walk(dir: string) {
    const entries = await readVaultDir(dir);
    const subdirs: string[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORE_DIRS.includes(entry.name)) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        folders.push(normalizeRelativePath(path.relative(vaultRoot, fullPath)));
        subdirs.push(fullPath);
      } else if (entry.isFile() && isMarkdownFile(entry.name)) {
        files.push(normalizeRelativePath(path.relative(vaultRoot, fullPath)));
      }
    }
    for (let i = 0; i < subdirs.length; i += 16) {
      await Promise.all(subdirs.slice(i, i + 16).map(walk));
    }
  }

  await walk(vaultRoot);
  files.sort();
  folders.sort();
  return { files, folders };
}

export async function listFiles(): Promise<string[]> {
  return (await listVaultEntries()).files;
}

export async function listFolders(): Promise<string[]> {
  return (await listVaultEntries()).folders;
}

export async function readFile(filePath: string): Promise<string> {
  const resolved = await safePath(filePath);
  return fs.readFile(resolved, 'utf-8');
}

export async function writeFile(filePath: string, content: string): Promise<void> {
  const index = currentIndex(vaultRoot);
  const resolved = await safePath(filePath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, content, 'utf-8');
  index?.change(filePath, true);
}

/** Create a new note. Fails if that file already exists, so a new note cannot erase an old one. */
export async function createFile(filePath: string, content = ''): Promise<void> {
  // The vault never lists these folders, so a note made there could not be opened again.
  const hidden = normalizeRelativePath(filePath).split('/').find((part) => IGNORE_DIRS.includes(part));
  if (hidden) throw new Error(`Traces does not show notes in ${hidden}, so it can't create one there.`);
  const index = currentIndex(vaultRoot);
  const resolved = await safePath(filePath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  try {
    await fs.writeFile(resolved, content, { encoding: 'utf-8', flag: 'wx' });
    index?.change(filePath, true);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`A note already exists at ${normalizeRelativePath(filePath)}`);
    }
    throw err;
  }
}

/** Create a folder inside the vault, validating path and symlink bounds. */
export async function createFolder(folderPath: string): Promise<void> {
  const normalized = normalizeRelativePath(folderPath).replace(/\/+$/, '');
  if (!normalized) {
    throw new Error('Folder path is required');
  }
  const resolved = await safePath(normalized);
  await fs.mkdir(resolved, { recursive: true });
}

async function isSameFile(a: string, b: string): Promise<boolean> {
  if (a === b) return true;
  try {
    const [statA, statB] = await Promise.all([fs.stat(a), fs.stat(b)]);
    return statA.dev === statB.dev && statA.ino === statB.ino;
  } catch {
    return false;
  }
}

export async function renameFile(oldPath: string, newPath: string): Promise<void> {
  const index = currentIndex(vaultRoot);
  const renamed = () => {
    index?.change(oldPath, false);
    index?.change(newPath, true);
  };
  const normOld = normalizeRelativePath(oldPath);
  const normNew = normalizeRelativePath(newPath);
  const resolvedOld = await safePath(oldPath);
  const resolvedNew = await safePath(newPath);

  if (resolvedOld === resolvedNew) {
    if (normOld === normNew) return;
    // Case-only rename on a case-insensitive filesystem (macOS/Windows):
    // rename through a temporary filename so on-disk casing updates cleanly.
    const desiredTarget = path.join(path.dirname(resolvedOld), path.basename(normNew));
    await renameViaTemp(resolvedOld, desiredTarget);
    renamed();
    return;
  }

  if (
    resolvedOld.toLowerCase() === resolvedNew.toLowerCase() &&
    (await isSameFile(resolvedOld, resolvedNew))
  ) {
    const desiredTarget = path.join(path.dirname(resolvedOld), path.basename(normNew));
    await renameViaTemp(resolvedOld, desiredTarget);
    renamed();
    return;
  }

  let destinationExists = true;
  try {
    await fs.access(resolvedNew);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') destinationExists = false;
    else throw err;
  }
  if (destinationExists) {
    throw new Error(`A note already exists at ${normNew}`);
  }

  await fs.mkdir(path.dirname(resolvedNew), { recursive: true });
  await fs.rename(resolvedOld, resolvedNew);
  renamed();
}

async function renameViaTemp(sourcePath: string, targetPath: string): Promise<void> {
  const dir = path.dirname(sourcePath);
  const tempPath = path.join(
    dir,
    `.traces-rename-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`
  );
  await fs.rename(sourcePath, tempPath);
  try {
    await fs.rename(tempPath, targetPath);
  } catch (err) {
    await fs.rename(tempPath, sourcePath).catch(() => {});
    throw err;
  }
}

export async function deleteFile(filePath: string): Promise<void> {
  const index = currentIndex(vaultRoot);
  const resolved = await safePath(filePath);
  await fs.unlink(resolved);
  index?.change(filePath, false);
}

export async function searchFiles(query: string): Promise<string[]> {
  const index = currentIndex(vaultRoot);
  if (index) return index.search(query);
  // Headless callers and windows without a running watcher.
  const needle = query.toLowerCase();
  const results: string[] = [];
  for (const file of await listFiles()) {
    try {
      if ((await readFile(file)).toLowerCase().includes(needle)) results.push(file);
    } catch {
      // Skip unreadable notes.
    }
  }
  return results;
}
