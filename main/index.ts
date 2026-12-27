import { app, BrowserWindow, dialog, ipcMain, screen } from 'electron';
import path from 'path';
import fs from 'node:fs';
import {
  persistVaultPath,
  readSavedVaultPath,
  registerIpcHandlers,
} from './ipc/handlers';
import { setVaultRoot } from './ipc/file-system';
import { resetVaultFileCache, startVaultWatcher, stopVaultWatcher } from './ipc/vault-watcher';

const STARTER_NOTES: ReadonlyArray<{ relativePath: string; content: string }> = [
  {
    relativePath: 'Welcome.md',
    content: [
      '# Welcome to Traces',
      '',
      'Traces stores your notes as plain markdown files on disk and maps every `[[wiki-link]]` into a live 3D graph.',
      '',
      'Explore the starter notes:',
      '- [[Knowledge Graph]] — how links and folders shape the graph',
      '- [[First Project]] — a template for tracking work',
      '',
      'Open any folder as a vault from the Files sidebar, or press `Cmd/Ctrl + N` to create a new note.',
      '',
    ].join('\n'),
  },
  {
    relativePath: 'Concepts/Knowledge Graph.md',
    content: [
      '# Knowledge Graph',
      '',
      'Every note is a node colored by its top-level folder.',
      '',
      '- Link notes with [[Welcome]] or [[First Project]]',
      '- Switch between Galaxy, Terrain, Cluster, and Particle views',
      '- Click any node in the graph to open that note',
      '',
    ].join('\n'),
  },
  {
    relativePath: 'Projects/First Project.md',
    content: [
      '# First Project',
      '',
      'Use folders to organize projects, daily notes, or research.',
      '',
      '## Next steps',
      '- [ ] Read [[Welcome]]',
      '- [ ] Explore the [[Knowledge Graph]]',
      '- [ ] Ask TracesAI in the Chat panel to summarize or edit your notes',
      '',
    ].join('\n'),
  },
];

function seedDefaultVault(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  for (const note of STARTER_NOTES) {
    const fullPath = path.join(dir, ...note.relativePath.split('/'));
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    if (!fs.existsSync(fullPath)) {
      fs.writeFileSync(fullPath, note.content, 'utf-8');
    }
  }
}

function resolveInitialVaultPath(): string {
  // TRACES_VAULT_DIR lets automated checks point the app at a scratch vault
  // instead of the user's notes. Never seed starter notes into an explicit vault.
  if (process.env.TRACES_VAULT_DIR) {
    const explicit = path.resolve(process.env.TRACES_VAULT_DIR);
    fs.mkdirSync(explicit, { recursive: true });
    return explicit;
  }

  const saved = readSavedVaultPath();
  if (saved) {
    const resolvedSaved = path.resolve(saved);
    try {
      if (fs.existsSync(resolvedSaved) && fs.statSync(resolvedSaved).isDirectory()) {
        return resolvedSaved;
      }
    } catch {
      // Fall back to default vault below if saved path is inaccessible.
    }
  }

  const defaultVault = path.join(app.getPath('home'), 'Desktop', 'Traces Notes');
  if (!fs.existsSync(defaultVault)) {
    seedDefaultVault(defaultVault);
  } else {
    fs.mkdirSync(defaultVault, { recursive: true });
  }
  return defaultVault;
}

let vaultPath = '';
let mainWindow: BrowserWindow | null = null;
let isQuitting = false;
let allowClose = false;
let flushPurpose: 'quit' | 'close' | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let watcherStartTimer: ReturnType<typeof setTimeout> | null = null;

const FLUSH_TIMEOUT_MS = 4000;

function cancelDeferredWatcherStart() {
  if (watcherStartTimer) {
    clearTimeout(watcherStartTimer);
    watcherStartTimer = null;
  }
}

function scheduleVaultWatcherStart(targetVaultPath: string) {
  cancelDeferredWatcherStart();
  // Yield one macrotask so AppKit/WindowServer can present the initial window
  // before loading chokidar and spawning the vault index worker.
  watcherStartTimer = setTimeout(() => {
    watcherStartTimer = null;
    if (isQuitting || !mainWindow || mainWindow.isDestroyed() || vaultPath !== targetVaultPath) {
      return;
    }
    void startVaultWatcher(targetVaultPath, () => mainWindow);
  }, 0);
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;

  mainWindow = new BrowserWindow({
    width: Math.min(1800, width),
    height: Math.min(1100, height),
    minWidth: 1200,
    minHeight: 700,
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 16 } }
      : {}),
    backgroundColor: '#0a0a0f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const isDev = !app.isPackaged && process.env.TRACES_DEV === '1';
  if (isDev) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
  const renderer = isDev
    ? mainWindow.loadURL('http://localhost:3333')
    : mainWindow.loadFile(path.join(app.getAppPath(), 'out', 'index.html'));
  void renderer.catch((err) => {
    console.error('Failed to load renderer:', err);
  });

  mainWindow.on('close', (event) => {
    if (allowClose || isQuitting) return;
    event.preventDefault();
    requestFlush('close');
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function clearFlushTimer() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

/** Ask the window to write unsaved notes, then quit or close. */
function requestFlush(purpose: 'quit' | 'close') {
  if (flushPurpose) {
    // Cmd+Q while a window close is still saving: finish as a quit.
    if (purpose === 'quit') flushPurpose = 'quit';
    return;
  }
  const win = mainWindow;
  if (!win || win.isDestroyed()) {
    finishFlush(true);
    return;
  }
  flushPurpose = purpose;
  win.webContents.send('app:before-quit');
  clearFlushTimer();
  // If the window never answers, still quit or close so the app cannot get stuck.
  flushTimer = setTimeout(() => {
    finishFlush(true);
  }, FLUSH_TIMEOUT_MS);
}

function finishFlush(saved: boolean) {
  clearFlushTimer();
  const purpose = flushPurpose;
  flushPurpose = null;
  if (!purpose) return;

  if (!saved) {
    const win = mainWindow;
    if (win && !win.isDestroyed()) {
      const response = dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: purpose === 'quit' ? ['Quit anyway', 'Stay'] : ['Close anyway', 'Stay'],
        defaultId: 1,
        cancelId: 1,
        message: 'Some notes could not be saved.',
        detail:
          purpose === 'quit'
            ? 'Quit anyway and lose those unsaved changes?'
            : 'Close the window anyway and lose those unsaved changes?',
      });
      if (response !== 0) return;
    }
  }

  if (purpose === 'quit') {
    isQuitting = true;
    allowClose = true;
    cancelDeferredWatcherStart();
    void stopVaultWatcher();
    resetVaultFileCache();
    app.quit();
    return;
  }

  allowClose = true;
  mainWindow?.close();
  allowClose = false;
}

app.whenReady().then(() => {
  vaultPath = resolveInitialVaultPath();
  registerIpcHandlers(vaultPath);
  createWindow();
  scheduleVaultWatcherStart(vaultPath);

  // IPC handler: open a native folder picker and switch the vault root
  ipcMain.handle('vault:openFolder', async () => {
    const win = mainWindow;
    if (!win) return null;

    const result = await dialog.showOpenDialog(win, {
      title: 'Open Folder',
      properties: ['openDirectory'],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const selectedPath = result.filePaths[0];

    // Update vault root in file-system module and persist for next launch
    vaultPath = selectedPath;
    setVaultRoot(selectedPath);
    try {
      persistVaultPath(selectedPath);
    } catch (err) {
      console.error('Failed to persist vault path:', err);
    }

    // Cold restart: new vault requires full cache reset
    cancelDeferredWatcherStart();
    await stopVaultWatcher();
    resetVaultFileCache();
    void startVaultWatcher(selectedPath, () => mainWindow);

    return selectedPath;
  });
});

// Defer quit until renderer flushes dirty editor tabs via onBeforeQuit.
app.on('before-quit', (event) => {
  if (isQuitting) return;
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;

  event.preventDefault();
  requestFlush('quit');
});

ipcMain.handle('app:ready-to-quit', (_event, saved?: boolean) => {
  finishFlush(saved !== false);
});

app.on('window-all-closed', () => {
  cancelDeferredWatcherStart();
  void stopVaultWatcher();
  resetVaultFileCache();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) {
    createWindow();
    scheduleVaultWatcherStart(vaultPath);
  }
});
