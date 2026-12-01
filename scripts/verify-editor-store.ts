/**
 * Exercises a fresh editor store with injected file operations.
 */
import { planTabClose } from '../shared/tab-close-policy';
import { createEditorStore, pathToId } from '../src/stores/create-editor-store';

const files: Record<string, string> = {};

async function exerciseAllEditorPaths() {
  const useEditorStore = createEditorStore({
    readFile: async (path) => files[path] ?? '',
    writeFile: async (path, content) => {
      files[path] = content;
    },
  });

  const path = 'Memory/test.md';
  files[path] = '# Test\n\ninitial';

  await useEditorStore.getState().openFile(path);
  const id = pathToId(path);
  const opened = useEditorStore.getState().tabs.length === 1;

  useEditorStore.getState().setTabContent(id, '# Test\n\nupdated');
  const dirtyAfterEdit = useEditorStore.getState().tabs[0]?.isDirty === true;

  await useEditorStore.getState().saveTab(id);
  const cleanAfterSave = useEditorStore.getState().tabs[0]?.isDirty === false;

  useEditorStore.getState().setTabContent(id, '# Test\n\nclose me');
  const closedOk = await useEditorStore.getState().closeTab(id);
  const tabsAfterClose = useEditorStore.getState().tabs.length;
  const writtenOnClose = files[path] === '# Test\n\nclose me';

  files['Memory/rename.md'] = 'version one';
  await useEditorStore.getState().openFile('Memory/rename.md');
  const stableId = useEditorStore.getState().activeTabId;
  useEditorStore.getState().renameTab('Memory/rename.md', 'Memory/renamed.md');
  const idPreservedOnRename =
    Boolean(stableId) &&
    useEditorStore.getState().activeTabId === stableId &&
    useEditorStore.getState().tabs.find((t) => t.id === stableId)?.path === 'Memory/renamed.md';

  // Re-opening by the new path must focus the existing tab rather than creating a duplicate.
  await useEditorStore.getState().openFile('Memory/renamed.md');
  const noDuplicateAfterRename =
    useEditorStore.getState().tabs.length === 1 &&
    useEditorStore.getState().activeTabId === stableId;

  files['Memory/renamed.md'] = 'version two from disk';
  await useEditorStore.getState().reloadTab('Memory/renamed.md');
  const reloadOk =
    useEditorStore.getState().tabs.find((t) => t.id === stableId)?.content ===
    'version two from disk';

  // Opening a brand-new file at the old path must get a distinct tab id (no collision).
  files['Memory/rename.md'] = 'brand new file at old path';
  await useEditorStore.getState().openFile('Memory/rename.md');
  const oldPathReopenDistinctId =
    useEditorStore.getState().tabs.length === 2 &&
    useEditorStore.getState().activeTabId !== stableId &&
    useEditorStore.getState().getActiveTab()?.path === 'Memory/rename.md';

  const failStore = createEditorStore({
    readFile: async (p) => files[p] ?? '',
    writeFile: async () => {
      throw new Error('disk full');
    },
  });

  files['Memory/fail.md'] = 'initial';
  await failStore.getState().openFile('Memory/fail.md');
  const failId = failStore.getState().tabs[0]!.id;
  failStore.getState().setTabContent(failId, 'dirty but cannot save');

  // saveTab failure must set saveError on the tab (cleared on subsequent edit).
  let saveTabRejected = false;
  try {
    await failStore.getState().saveTab(failId);
  } catch {
    saveTabRejected = true;
  }
  const saveTabSetError = Boolean(failStore.getState().tabs[0]?.saveError);

  failStore.getState().setTabContent(failId, 'dirty again');
  const editClearedSaveError = failStore.getState().tabs[0]?.saveError === null;

  // saveAllDirty failure must return false and record saveError on the tab.
  const saveAllFailed = (await failStore.getState().saveAllDirty()) === false;
  const saveAllSetError = Boolean(failStore.getState().tabs[0]?.saveError);

  failStore.getState().setTabContent(failId, 'dirty but cannot save');
  const policyBeforeFail = planTabClose({ isDirty: true, saveError: null });
  const keptOpen = (await failStore.getState().closeTab(failId)) === false;
  const tabKept = failStore.getState().tabs.length === 1;
  const contentPreserved =
    failStore.getState().tabs[0]?.content === 'dirty but cannot save';
  const hasSaveError = Boolean(failStore.getState().tabs[0]?.saveError);
  const policyWithError = planTabClose({
    isDirty: true,
    saveError: failStore.getState().tabs[0]?.saveError,
  });
  const discarded = await failStore.getState().closeTab(failId, { discard: true });
  const tabsAfterDiscard = failStore.getState().tabs.length;

  console.log('store: create-editor-store');
  console.log('opened:', opened);
  console.log('dirtyAfterEdit:', dirtyAfterEdit);
  console.log('cleanAfterSave:', cleanAfterSave);
  console.log('closedOk:', closedOk);
  console.log('writtenOnClose:', writtenOnClose);
  console.log('tabsAfterClose:', tabsAfterClose);
  console.log('idPreservedOnRename:', idPreservedOnRename);
  console.log('noDuplicateAfterRename:', noDuplicateAfterRename);
  console.log('reloadOk:', reloadOk);
  console.log('oldPathReopenDistinctId:', oldPathReopenDistinctId);
  console.log('saveTabRejected:', saveTabRejected);
  console.log('saveTabSetError:', saveTabSetError);
  console.log('editClearedSaveError:', editClearedSaveError);
  console.log('saveAllFailed:', saveAllFailed);
  console.log('saveAllSetError:', saveAllSetError);
  console.log('policyBeforeFail:', policyBeforeFail);
  console.log('keptOpenOnFail:', keptOpen);
  console.log('tabKept:', tabKept);
  console.log('contentPreserved:', contentPreserved);
  console.log('hasSaveError:', hasSaveError);
  console.log('policyWithError:', policyWithError);
  console.log('discarded:', discarded);
  console.log('tabsAfterDiscard:', tabsAfterDiscard);

  const ok =
    opened &&
    dirtyAfterEdit &&
    cleanAfterSave &&
    closedOk &&
    writtenOnClose &&
    tabsAfterClose === 0 &&
    idPreservedOnRename &&
    noDuplicateAfterRename &&
    reloadOk &&
    oldPathReopenDistinctId &&
    saveTabRejected &&
    saveTabSetError &&
    editClearedSaveError &&
    saveAllFailed &&
    saveAllSetError &&
    policyBeforeFail === 'save-and-close' &&
    keptOpen &&
    tabKept &&
    contentPreserved &&
    hasSaveError &&
    policyWithError === 'keep-open' &&
    discarded &&
    tabsAfterDiscard === 0;

  if (!ok) process.exit(1);
}

async function exerciseSaveRace() {
  const disk: Record<string, string> = { 'a.md': 'one' };
  const gate: { release: () => void } = {
    release: () => {
      throw new Error('save did not start');
    },
  };
  const store = createEditorStore({
    readFile: async (filePath) => disk[filePath] ?? '',
    writeFile: (filePath, content) =>
      new Promise<void>((resolve) => {
        gate.release = () => {
          disk[filePath] = content;
          resolve();
        };
      }),
  });

  await store.getState().openFile('a.md');
  const id = pathToId('a.md');
  store.getState().setTabContent(id, 'one plus');
  const saving = store.getState().saveTab(id);
  store.getState().setTabContent(id, 'one plus more');
  gate.release();
  await saving;
  const tab = store.getState().tabs[0];
  const keptNewerText = tab?.isDirty === true && tab.content === 'one plus more';
  const wroteSnapshot = disk['a.md'] === 'one plus';
  console.log('keptNewerText:', keptNewerText);
  console.log('wroteSnapshot:', wroteSnapshot);
  if (!keptNewerText || !wroteSnapshot) process.exit(1);
}

async function main() {
  await exerciseAllEditorPaths();
  await exerciseSaveRace();
  console.log('editor-store verification passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
