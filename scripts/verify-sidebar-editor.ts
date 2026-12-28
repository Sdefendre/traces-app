/**
 * Verifies:
 * 1. Collapsed sidebar actions (Cmd+N, Cmd+F, search-notes) expand the sidebar
 *    and record the pending intent in UI store so FileTree acts on mount.
 * 2. MarkdownEditor re-applies spellCheck and font size whenever tabId changes.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUIStore } from '../src/stores/create-ui-store';
import { createFile, createFolder, listFiles, listFolders, setVaultRoot } from '../main/ipc/file-system';

const store = createUIStore();

// Collapse Files sidebar
store.getState().toggleSidebar();
assert.equal(store.getState().sidebarCollapsed, true);
assert.equal(store.getState().pendingSearchFocus, false);
assert.equal(store.getState().creatingNote, false);

// Cmd+F while collapsed expands sidebar and flags pendingSearchFocus
store.getState().requestFocusSearch();
assert.equal(store.getState().sidebarCollapsed, false);
assert.equal(store.getState().pendingSearchFocus, true);
store.getState().clearFocusSearch();
assert.equal(store.getState().pendingSearchFocus, false);

// Re-collapsing and expanding normally must not trigger search focus
store.getState().toggleSidebar();
store.getState().toggleSidebar();
assert.equal(store.getState().sidebarCollapsed, false);
assert.equal(store.getState().pendingSearchFocus, false);

// search-notes while collapsed expands sidebar, sets query, and requests focus
store.getState().toggleSidebar();
store.getState().requestFocusSearch('Verify Index');
assert.equal(store.getState().sidebarCollapsed, false);
assert.equal(store.getState().sidebarSearch, 'Verify Index');
assert.equal(store.getState().pendingSearchFocus, true);
store.getState().clearFocusSearch();

// Cmd+N while collapsed expands sidebar and opens create input
store.getState().toggleSidebar();
store.getState().requestNewNote();
assert.equal(store.getState().sidebarCollapsed, false);
assert.equal(store.getState().creatingNote, true);

// Collapsing sidebar clears creatingNote so re-expanding starts clean
store.getState().toggleSidebar();
assert.equal(store.getState().sidebarCollapsed, true);
assert.equal(store.getState().creatingNote, false);

// Regression guard: MarkdownEditor spellCheck effect depends on tabId
const editorPath = path.resolve(__dirname, '../../../src/components/editor/MarkdownEditor.tsx');
const editorSource = readFileSync(editorPath, 'utf8');
assert.match(
  editorSource,
  /view\.contentDOM\.spellcheck\s*=\s*appSettings\.spellCheck;[\s\S]*?\[tabId,\s*appSettings\.editorFontSize,\s*appSettings\.spellCheck\]/,
  'MarkdownEditor must re-apply spellCheck when tabId changes',
);

// Regression guard: MarkdownPreview accepts empty headings (`# `, `## `) without infinite looping
const previewPath = path.resolve(__dirname, '../../../src/components/editor/MarkdownPreview.tsx');
const previewSource = readFileSync(previewPath, 'utf8');
assert.match(
  previewSource,
  /\/\^\(#\{1,4\}\) \(\.\*\)\$\/\.exec\(line\)/,
  'MarkdownPreview heading regex must accept empty headings so the parser always advances',
);

// Verify listFolders() enumerates empty directories on disk (so collapsed Files restores them)
async function verifyEmptyFolders() {
  const tmpVault = await fs.mkdtemp(path.join(os.tmpdir(), 'traces-folders-'));
  try {
    setVaultRoot(tmpVault);
    await createFolder('EmptyTop');
    await createFolder('Parent/EmptyNested');
    await fs.mkdir(path.join(tmpVault, '.hidden'), { recursive: true });
    await fs.mkdir(path.join(tmpVault, 'node_modules'), { recursive: true });
    const folders = await listFolders();
    assert.deepEqual(folders, ['EmptyTop', 'Parent', 'Parent/EmptyNested']);

    // A note in a folder the vault never lists could not be opened again.
    for (const hidden of ['Google-Drive/Plan.md', 'Parent/node_modules/Plan.md']) {
      await assert.rejects(createFile(hidden, '# Plan'), /does not show notes in/, hidden);
      await assert.rejects(fs.access(path.join(tmpVault, hidden)), hidden);
    }
    await createFile('Parent/Plan.md', '# Plan');
    assert.deepEqual(await listFiles(), ['Parent/Plan.md']);
  } finally {
    await fs.rm(tmpVault, { recursive: true, force: true });
  }
  console.log('sidebar-editor verification passed');
}

verifyEmptyFolders().catch((err) => {
  console.error(err);
  process.exit(1);
});
