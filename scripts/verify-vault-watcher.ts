/**
 * Vault watcher ignore rules must only inspect paths relative to the vault root.
 * A vault stored under a hidden parent (e.g. ~/.notes) or an ancestor named
 * Google-Drive must still receive chokidar events for notes inside it.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { watch } from 'chokidar';
import { setVaultRoot, searchFiles, writeFile, renameFile, deleteFile } from '../main/ipc/file-system';
import { currentIndex, startIndex } from '../main/ipc/vault-file-cache';
import type { GraphData } from '../main/ipc/vault-parser';
import {
  isIgnoredVaultPath,
  resetVaultFileCache,
  startVaultWatcher,
  stopVaultWatcher,
} from '../main/ipc/vault-watcher';

async function main() {
  const dotParentVault = '/tmp/.hidden-parent/vault';
  assert.equal(isIgnoredVaultPath(dotParentVault, dotParentVault), false, 'vault root itself is not ignored');
  assert.equal(isIgnoredVaultPath(dotParentVault, path.join(dotParentVault, 'note.md')), false, 'note inside dot-parent vault is watched');
  assert.equal(isIgnoredVaultPath(dotParentVault, path.join(dotParentVault, 'sub', 'note.md')), false, 'nested note inside dot-parent vault is watched');
  assert.equal(isIgnoredVaultPath(dotParentVault, path.join(dotParentVault, '.obsidian', 'config.json')), true, 'hidden dir inside vault is ignored');
  assert.equal(isIgnoredVaultPath(dotParentVault, path.join(dotParentVault, '.hidden.md')), true, 'dotfile inside vault is ignored');
  assert.equal(isIgnoredVaultPath(dotParentVault, path.join(dotParentVault, 'node_modules', 'pkg', 'a.md')), true, 'node_modules inside vault is ignored');
  assert.equal(isIgnoredVaultPath(dotParentVault, path.join(dotParentVault, 'Google-Drive', 'a.md')), true, 'Google-Drive inside vault is ignored');

  const driveParentVault = '/tmp/Google-Drive/Notes';
  assert.equal(isIgnoredVaultPath(driveParentVault, path.join(driveParentVault, 'daily.md')), false, 'vault inside Google-Drive ancestor is watched');

  // Live chokidar proof: creating a note inside a dot-prefixed ancestor emits `add`,
  // while creating a file in `.hidden/` inside the vault does not.
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'traces-watcher-'));
  const vaultRoot = path.join(base, '.dot-parent', 'vault');
  await fs.mkdir(path.join(vaultRoot, '.hidden'), { recursive: true });

  const added: string[] = [];
  const watcher = watch(vaultRoot, {
    ignored: (filePath: string) => isIgnoredVaultPath(vaultRoot, filePath),
    persistent: true,
    ignoreInitial: true,
  });

  try {
    await new Promise<void>((resolve) => watcher.on('ready', () => resolve()));
    const noteAdded = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for note add event')), 5000);
      watcher.on('add', (p: string) => {
        added.push(p);
        if (path.basename(p) === 'visible.md') {
          clearTimeout(timer);
          resolve(p);
        }
      });
    });

    await fs.writeFile(path.join(vaultRoot, '.hidden', 'ignored.md'), '# ignored', 'utf8');
    await fs.writeFile(path.join(vaultRoot, 'visible.md'), '# visible', 'utf8');
    const seen = await noteAdded;
    assert.equal(path.basename(seen), 'visible.md');
    assert.equal(
      added.some((p) => path.basename(p) === 'ignored.md'),
      false,
      'hidden file inside vault must stay ignored',
    );
  } finally {
    await watcher.close();
    await fs.rm(base, { recursive: true, force: true });
  }

  // End-to-end watcher regression: create a new note and immediately edit it
  // within the 400ms debounce window; graphUpdate must include the note and its link.
  const rapidBase = await fs.mkdtemp(path.join(os.tmpdir(), 'traces-watcher-rapid-'));
  try {
    await fs.writeFile(path.join(rapidBase, 'Target.md'), '# Target\n', 'utf8');
    await fs.writeFile(path.join(rapidBase, 'Guide.MD'), '# Guide\n');
    await fs.writeFile(path.join(rapidBase, 'Skip.md.bak'), '# Backup\n');
    setVaultRoot(rapidBase);
    resetVaultFileCache();

    let latestGraph: GraphData | null = null;
    const fakeWin = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: unknown) => {
          if (channel === 'vault:graphUpdate') {
            latestGraph = payload as GraphData;
          }
        },
      },
    } as unknown as import('electron').BrowserWindow;

    await startVaultWatcher(rapidBase, () => fakeWin);
    const initial = latestGraph as GraphData | null;
    assert.deepEqual(initial?.nodes.map((node) => node.id), ['Guide.MD', 'Target.md']);
    // Give chokidar a moment to finish initial watch setup on macOS/Linux.
    await new Promise((resolve) => setTimeout(resolve, 250));

    const newNotePath = path.join(rapidBase, 'Rapid.md');
    await fs.writeFile(newNotePath, '# Rapid\n', 'utf8');
    // Immediately edit within the 400ms debounce window.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await fs.writeFile(newNotePath, '# Rapid\nLinks to [[Target]].\n', 'utf8');
    await fs.writeFile(path.join(rapidBase, 'Later.Md'), 'See [[Guide]]');

    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const graph = latestGraph as GraphData | null;
      const hasRapidNode = graph?.nodes.some((n) => n.id === 'Rapid.md') ?? false;
      const hasWikiLink =
        graph?.edges.some(
          (e) =>
            e.type === 'wiki-link' &&
            ((e.source === 'Rapid.md' && e.target === 'Target.md') ||
              (e.source === 'Target.md' && e.target === 'Rapid.md'))
        ) ?? false;
      if (hasRapidNode && hasWikiLink && graph?.nodes.some((n) => n.id === 'Later.Md')) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const finalGraph = latestGraph as GraphData | null;
    assert.ok(finalGraph, 'expected a graphUpdate payload');
    assert.ok(finalGraph.edges.some((edge) =>
      edge.type === 'wiki-link' && edge.source === 'Later.Md' && edge.target === 'Guide.MD'
    ), 'new mixed-case note links to the original uppercase file');
    assert.ok(
      finalGraph.nodes.some((n) => n.id === 'Rapid.md'),
      'newly created note edited within 400ms must appear in graph nodes',
    );
    assert.ok(
      finalGraph.edges.some(
        (e) =>
          e.type === 'wiki-link' &&
          ((e.source === 'Rapid.md' && e.target === 'Target.md') ||
            (e.source === 'Target.md' && e.target === 'Rapid.md'))
      ),
      'updated wiki-link from rapid edit must appear in graph edges',
    );
    assert.deepEqual(await searchFiles('links TO'), ['Rapid.md']);
    const index = currentIndex(rapidBase)!;
    const first = index.graph();
    assert.equal(first, index.graph(), 'concurrent graph requests share one build');
    await first;
    await writeFile('other/Target.md', 'duplicate');
    const hasTargetLink = (graph: GraphData) => graph.edges.some(edge =>
      edge.type === 'wiki-link' && edge.source === 'Rapid.md' && edge.target === 'Target.md'
    );
    assert.equal(hasTargetLink(await index.graph()), false);
    await deleteFile('other/Target.md');
    assert.equal(hasTargetLink(await index.graph()), true);
    await writeFile('Draft.md', 'obsolete');
    await writeFile('Draft.md', 'CAFÉ [a.b]');
    assert.deepEqual(await searchFiles('obsolete'), []);
    assert.deepEqual(await searchFiles('café [a.b]'), ['Draft.md']);
    await renameFile('Draft.md', 'Final.md');
    assert.deepEqual(await searchFiles('CAFÉ'), ['Final.md']);
    await deleteFile('Final.md');
    assert.deepEqual(await searchFiles('CAFÉ'), []);
    await writeFile('.hidden.md', 'secret');
    assert.deepEqual(await searchFiles('secret'), []);
    const other = path.join(rapidBase, '.other');
    await fs.mkdir(other);
    await fs.writeFile(path.join(other, 'Target.md'), 'new vault');
    setVaultRoot(other);
    await startVaultWatcher(other, () => fakeWin);
    assert.deepEqual(await searchFiles('links to'), []);
    assert.deepEqual(await searchFiles('new vault'), ['Target.md']);
    await assert.rejects(index.search('links'), /closed/);
  } finally {
    await stopVaultWatcher();
    resetVaultFileCache();
    await fs.rm(rapidBase, { recursive: true, force: true });
  }

  // Startup gap: the renderer can finish the first graph build before the
  // deferred watcher attaches. A disk change in that window must still appear.
  const gapBase = await fs.mkdtemp(path.join(os.tmpdir(), 'traces-watcher-gap-'));
  try {
    await fs.writeFile(path.join(gapBase, 'Keep.md'), '# Keep\n', 'utf8');
    setVaultRoot(gapBase);
    resetVaultFileCache();
    const earlyIndex = startIndex(gapBase);
    const earlyGraph = await earlyIndex.graph();
    assert.deepEqual(earlyGraph.nodes.map((node) => node.id), ['Keep.md']);

    await fs.writeFile(path.join(gapBase, 'Gap.md'), '# Gap\nSee [[Keep]]\n', 'utf8');
    await fs.writeFile(path.join(gapBase, 'Keep.md'), '# Keep\nEdited during startup\n', 'utf8');

    let gapGraph: GraphData | null = null;
    const gapWin = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: unknown) => {
          if (channel === 'vault:graphUpdate') {
            gapGraph = payload as GraphData;
          }
        },
      },
    } as unknown as import('electron').BrowserWindow;

    await startVaultWatcher(gapBase, () => gapWin);
    const attached = gapGraph as GraphData | null;
    assert.ok(attached, 'watcher startup must publish a graph');
    assert.ok(
      attached.nodes.some((node) => node.id === 'Gap.md'),
      'note created after the first graph build and before the watcher attaches must appear',
    );
    assert.ok(
      attached.edges.some(
        (edge) => edge.type === 'wiki-link' && edge.source === 'Gap.md' && edge.target === 'Keep.md',
      ),
      'wiki-link from the startup-gap note must appear',
    );
    assert.deepEqual(await searchFiles('edited during startup'), ['Keep.md']);
    assert.deepEqual(await searchFiles('see [[keep]]'), ['Gap.md']);
  } finally {
    await stopVaultWatcher();
    resetVaultFileCache();
    await fs.rm(gapBase, { recursive: true, force: true });
  }

  // A failed startup rescan must not hide a graph that already built, and the
  // watcher must still publish that graph to the renderer.
  const failBase = await fs.mkdtemp(path.join(os.tmpdir(), 'traces-watcher-rescan-fail-'));
  try {
    await fs.writeFile(path.join(failBase, 'Keep.md'), '# Keep\n', 'utf8');
    setVaultRoot(failBase);
    resetVaultFileCache();
    const earlyIndex = startIndex(failBase);
    const first = await earlyIndex.readGraph();
    assert.deepEqual(first.nodes.map((node) => node.id), ['Keep.md']);

    await fs.rm(failBase, { recursive: true, force: true });
    await assert.rejects(() => earlyIndex.rescan());
    const recovered = await earlyIndex.readGraph();
    assert.deepEqual(recovered.nodes.map((node) => node.id), ['Keep.md']);

    await fs.mkdir(failBase, { recursive: true });
    await fs.writeFile(path.join(failBase, 'Keep.md'), '# Keep\n', 'utf8');
    let failGraph: GraphData | null = null;
    const failWin = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: unknown) => {
          if (channel === 'vault:graphUpdate') {
            failGraph = payload as GraphData;
          }
        },
      },
    } as unknown as import('electron').BrowserWindow;

    const originalRescan = earlyIndex.rescan.bind(earlyIndex);
    earlyIndex.rescan = async () => {
      throw new Error('startup rescan failed');
    };
    await startVaultWatcher(failBase, () => failWin);
    earlyIndex.rescan = originalRescan;
    const published = failGraph as GraphData | null;
    assert.ok(published, 'failed startup rescan must still publish a graph');
    assert.deepEqual(published.nodes.map((node) => node.id), ['Keep.md']);
  } finally {
    await stopVaultWatcher();
    resetVaultFileCache();
    await fs.rm(failBase, { recursive: true, force: true });
  }

  console.log('vault-watcher verification passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
