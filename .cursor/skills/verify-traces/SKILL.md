---
name: verify-traces
description: Use when proving Traces desktop behavior (Electron + Next.js on localhost:3333), the GitHub Pages marketing site, notes, graph, search, launch, doctor, or cleanup of a verification instance.
---

# Verify Traces

Traces is a local-first Electron desktop app. Notes are markdown files in a folder. Wiki-links become a 3D graph. Chat can edit those files. The marketing site at https://sdefendre.github.io/traces-app/ is static HTML in `docs/`.

Primary surface: the desktop window. Secondary surface: the Pages site. Opening `http://localhost:3333` in a normal browser is not the app. File, graph, and editor APIs no-op without `window.electronAPI`.

This skill is for the next agent. Drive the real window. Do not call internal store setters to fake a user action. Do not upload vault notes anywhere.

## Launch

Do not use `pnpm dev` for verification. `scripts/dev.mjs` starts Next on port 3333 and Electron with the real login `HOME`. Electron then creates and uses `~/Desktop/Traces Notes`. That is the user's vault.

`main/index.ts` uses `TRACES_VAULT_DIR` when set, otherwise a saved `settings.vaultPath` if it exists as a directory, otherwise `path.join(app.getPath('home'), 'Desktop', 'Traces Notes')` (seeding starter notes when that default folder does not exist yet). `launch.sh` sets `TRACES_VAULT_DIR` to the run's scratch vault in Electron's environment: a fake `HOME` isolates the vault on Linux but not on macOS, where `app.getPath('home')` is the OS account home. Isolation is that scratch vault plus a fake `HOME`, `--user-data-dir`, and `--remote-debugging-port`. Electron always gets `launch.sh`'s `TRACES_VAULT_DIR`, whereas `next dev` inherits the caller's environment; browser-only chat and realtime tool routes use `TRACES_VAULT_DIR` or `VAULT_PATH` the same way, so unset them if exercising those routes (the desktop window uses Electron IPC and does not call them).

From the repo root:

```bash
chmod +x .cursor/skills/verify-traces/helpers/*.sh
.cursor/skills/verify-traces/helpers/launch.sh
source /tmp/traces-verify-<run-id>/run.env
```

`launch.sh` does this, in order:

1. Refuses if port 3333 or the CDP port (default 9333) is already taken. It does not steal a port.
2. Creates `/tmp/traces-verify-<run-id>/` with `home/Desktop/Traces Notes`, `user-data/`, and `logs/`.
3. Seeds `Verify Alpha.md` and `Verify Beta.md` in that vault. Alpha wiki-links to Beta.
4. Compiles the Electron main process with `pnpm exec tsc -p tsconfig.electron.json`.
5. Starts `pnpm exec next dev -p 3333 --turbo` in its own session.
6. Starts `node_modules/.bin/electron .` with `ELECTRON_RUN_AS_NODE` unset (so Electron launches in GUI mode even from an Electron host), `HOME` set to the fake home, `TRACES_DEV=1` (required by `main/index.ts` to load `http://localhost:3333`), `TRACES_VAULT_DIR` set to the scratch vault, the real `XAUTHORITY` and `DISPLAY` (on Linux a fake HOME hides `~/.Xauthority` and Electron exits), `--user-data-dir` under the run dir, `--remote-debugging-port` (default 9333), `--remote-allow-origins="*"`, `--no-sandbox`, and `--disable-dev-shm-usage`. Both processes go through `start_detached` in `common.sh`: `setsid` where it exists, a `python3` `os.setsid()` shim on macOS, which has no `setsid(1)`. On Linux any X server on `$DISPLAY` works, Xvfb or a VNC server such as `Xtigervnc :1`; if none is running, start `Xvfb :1 -screen 0 1600x1000x24` yourself before launch, `launch.sh` does not start one. On macOS Electron uses the window server and `DISPLAY`/`XAUTHORITY` are ignored.
7. Waits until Next answers, CDP lists a page on `http://localhost:3333`, `document.title` is `Traces`, `window.electronAPI` exists, and the loading copy is gone.
8. Writes `state.json` and `run.env`. Evidence directory: `.cursor/skills/verify-traces/evidence/<run-id>/`.

Ready signals:

- Next: HTTP 200 from `http://127.0.0.1:3333`
- Electron: `http://127.0.0.1:9333/json/list` includes a `page` whose URL matches `localhost:3333`
- Renderer: `node helpers/drive.mjs ready` prints `"title": "Traces"` and `"hasElectronApi": true`

Electron in dev always loads `http://localhost:3333`. You cannot run two desktop instances side by side. If 3333 is taken, stop. Cleanup the verify run that owns it, or leave the foreign process alone. Never `pkill` by name.

`main/index.ts` loads `http://localhost:3333` only when `!app.isPackaged && process.env.TRACES_DEV === '1'` (`pnpm dev` and `launch.sh`). `pnpm start` (without `TRACES_DEV=1`) and packaged apps both load `path.join(app.getAppPath(), 'out', 'index.html')`. Neither is the verification launch. Both use the real login home (or saved `vaultPath`) unless `TRACES_VAULT_DIR` is set.

If `node_modules/.bin/electron --version` fails, the Electron binary was skipped on install; `pnpm install` reports it as `ERR_PNPM_IGNORED_BUILDS` when the postinstall script is not approved. `node node_modules/electron/install.js` is the documented repair, but Electron 43 with `@electron/get` 5.x fails it with `ERR_REQUIRE_ESM`; in that case copy `dist/` and `path.txt` from a checkout with the same Electron version into `node_modules/.pnpm/electron@<version>/node_modules/electron/`. Neither is a product change.

## Doctor

Read-only. Run this first whenever the instance looks wrong. Source `run.env` first.

```bash
source "$TRACES_VERIFY_RUN/run.env"
.cursor/skills/verify-traces/helpers/doctor.sh
```

Doctor fails unless all of these are true:

- `TRACES_VERIFY_RUN/state.json` exists and was written by `launch.sh`
- Isolated `HOME` is not the real login home
- Vault path is `$HOME/Desktop/Traces Notes` under that isolated home, and is not `~/Desktop/Traces Notes` of the real user
- Recorded Next and Electron PIDs are still alive
- `http://127.0.0.1:3333` returns 200 or 304
- CDP on the recorded port answers
- Renderer `document.title` is `Traces`
- `window.electronAPI.getVaultPath()` equals the isolated vault path
- The window is not stuck on `Loading your knowledge graph...`

If doctor fails, do not drive. Cleanup the run you started, then launch again. Do not attach to a `pnpm dev` window that used the real home.

Logic scripts in `scripts/verify-*.mjs` and `scripts/verify-*.ts` do not prove the window. Run them when the change is in that module. They are listed under Helpers. Since `f4e67e5`, `scripts/run-verification.sh` (`pnpm verify:all`) refuses a taken port 3333 and launches/cleans up via this skill's helpers in a private vault, but it runs a full build/test pipeline rather than feature drives; still use `helpers/cleanup.sh` for verification cleanup.

## Drive

Harness: the helpers in this skill. Source `run.env`, then doctor, then one feature file under `features/`.

```bash
source "$TRACES_VERIFY_RUN/run.env"
DRIVE=".cursor/skills/verify-traces/helpers/drive.mjs"
node "$DRIVE" ready
node "$DRIVE" click --title "New Note"
node "$DRIVE" fill --placeholder "Note name..." --value "Verify Gamma"
node "$DRIVE" press --key Enter
node "$DRIVE" wait-text --text "Verify Gamma"
node "$DRIVE" snapshot --path "$TRACES_VERIFY_EVIDENCE/notes.json"
node "$DRIVE" screenshot --path "$TRACES_VERIFY_EVIDENCE/notes.png"
```

`drive.mjs` talks to the Electron renderer over CDP. It picks the `page` target whose URL is `localhost:3333`. Ignore DevTools targets.

Stable handles from this repo, not coordinates:

| What | Handle |
| --- | --- |
| Files search | `input` placeholder `Search...` |
| New note, Files header | `button` title `New Note` (`New Folder` creates an empty folder) |
| Open folder | `button` title `Open Folder`. Native dialog. Do not click it. |
| Collapse / expand Files | `button` title `Collapse sidebar`, then `Expand sidebar` on the left strip |
| Empty Files | `No notes yet`, buttons `New Note` and `Open Folder`, footer `0 notes` |
| No search match | `No notes match “{query}”`, button `Clear search` |
| File row menu | right-click a file row: `role=menuitem` `Rename`, `Copy Path`, `Delete` (Delete asks `window.confirm`). Right-click a folder row: `New Note in Folder`, `Copy Path`. |
| New note empty editor | button text `New Note`, or title `New note` |
| Note name field | `input` placeholder `Note name...` |
| Empty editor copy | `No note selected` |
| Collapse / expand Notes | title `Collapse notes`, then `Expand notes` on the left strip, rendered `NOTES`. Header `Open AI Chat` opens Chat. |
| Tab close | title `Close tab`. Hover-only opacity, still clickable. |
| Editor theme root | `[data-editor-theme=light\|dark]`, toolbar title `Switch to light editor` / `Switch to dark editor` |
| Editor status bar | `{n} words · {n} chars · {n} min read · {n} lines` under the editor |
| CodeMirror | `.cm-content`, lines `.cm-line` |
| Preview toggle | title `Switch to preview` or `Switch to editor` |
| Empty graph | `[role=status]` overlay `No notes yet`, buttons `New Note` and `Open Folder` (view, shape, zoom, and fullscreen controls hide when the vault has no notes) |
| Graph views | `role=group` `aria-label="Graph view"`, buttons `Galaxy View`, `Terrain View`, `Cluster View`, `Particle View` |
| Particle shapes | `[data-particle-shape=mobius\|toroidal\|harmonics\|lissajous\|fractal]`, `aria-label` like `Use Möbius Strip particle shape` |
| Graph zoom / chrome | titles `Zoom out`, `Zoom in`, `Collapse graph panel` (then `Expand graph` on the left strip, rendered `GRAPH`), `Fullscreen` (`aria-label="Enter fullscreen graph"`), `Exit fullscreen` |
| Settings gear | title `Settings` |
| Settings close | title `Close settings (Esc)` or key `Escape` |
| Settings nav | visible text `AI & Models`, `Editor`, `Graph`, `General` |
| Chat heading | `Chat`, empty-state `TracesAI` |
| Chat compose | placeholder `Message your Traces...` |
| File tree row | visible name without `.md` (extension matched case-insensitively since `d7920ea`) |
| Note count | `{n} notes` at the bottom of Files |
| Vault label | folder name, `Traces Notes` in an isolated launch |

Keyboard, Control on Linux, Meta on macOS. `drive.mjs shortcut` sends Control:

| Shortcut | Action |
| --- | --- |
| Control+1 | Toggle Files |
| Control+2 | Toggle Graph |
| Control+3 | Toggle Notes |
| Control+4 | Toggle Chat |
| Control+n | New note. Same as `window` event `traces:new-note` |
| Control+f | Focus search. Same as `traces:focus-search` |
| Control+\ | Fullscreen graph. Escape exits it. |

Control+n and Control+f are handled by `AppShell`, which dispatches `traces:new-note` and `traces:focus-search` and calls `requestNewNote` / `requestFocusSearch` on the UI store; that expands Files (`sidebarCollapsed: false`), and `FileTree` consumes the pending intent on mount. Since `8947eb0` both shortcuts work while Files is collapsed: they expand the panel, then open the name field or focus search. Since `8d04481`, `AppShell` skips `keydown` events with `defaultPrevented`, so while `.cm-content` has focus, CodeMirror keeps `Mod+F` (in-editor find) and on macOS keeps `Control+F` / `Control+N` cursor moves when the caret can move. Click a non-editor target (such as `canvas`) before driving `shortcut --key f` or `shortcut --key n` for Files.

`click --text` takes the first clickable leaf match in document order, so a name that is both a Files row, a graph label, and an editor tab resolves to the Files row. Graph labels are `pointer-events: none` DOM overlays and are skipped. In Galaxy and Terrain views (with labels enabled, the default), body `text` therefore always names every note. Assert Files state on the snapshot's `filesText`, which is scoped to the panel holding `Search...` and the `{n} notes` footer.

Do not click `Open Folder`. The native dialog is not in the renderer and can point the app at a real folder. In an empty vault there are three `Open Folder` buttons (Files header icon, Files empty state, graph overlay) and three text `New Note` buttons (Files empty state, graph overlay, empty editor), plus the icon-only header buttons titled `New Note` (Files) and `New note` (Notes).

Create notes only with a `Verify ` prefix. After a mutation, prove the file on disk with `node helpers/drive.mjs read-vault --rel "Verify Gamma.md"`. Auto-save is 800 ms. Title rename is 1500 ms and keys off the first non-empty `# ` heading outside a fenced code block when it differs from the tab's synced title (so a glued heading stops the rename only until another `# ` line exists, and unmounting the editor via tab switch or preview flushes a pending rename). `type --focus-editor` inserts at the cursor, usually the start of the file, which glues text onto the heading. To append, `type --selector ".cm-line:last-child" --text "..."`; when the located element is inside CodeMirror, `type` clicks the right edge of that line's last wrapped row, so the caret sits at the logical end of the line whatever its width.

Delete a note from the row menu: `click --text "Verify Beta" --button right`, then `click --text "Delete" --accept-dialog`. The flag answers the `window.confirm` over CDP. Without it the renderer blocks on the dialog.

Graph node clicks land on a WebGL canvas. There is no DOM node per note. Prove view toggles and particle shape buttons from ARIA. Treat canvas picking as best-effort.

Chat needs a signed-in ChatGPT account, a signed-in CLI, a configured Ollama endpoint, or an API key. Traces fails closed. Missing ChatGPT sign-in, Codex, Grok CLI, or Claude is not a product regression. Do not paste keys into Settings to force a chat proof.

The Pages site is `features/pages-site.md`. Use `helpers/pages-check.sh`. That path does not need Electron.

## Evidence

Put proof under `.cursor/skills/verify-traces/evidence/<run-id>/`. Launch creates that directory. Cleanup must not delete it.

Every proof needs:

1. The feature id and the entry point you used, written next to the files.
2. The user action and the resulting state. A final screenshot alone is not enough.
3. A `drive.mjs snapshot` JSON and a `drive.mjs screenshot` PNG of the window after the action.
4. For a write: the vault-relative file contents from `read-vault`, after the auto-save wait. The file must live under the isolated vault.
5. For search: the filtered tree in the snapshot `filesText`, plus the input `value`. Body `text` includes graph labels and is not a tree proof.
6. For graph view changes: `aria-pressed="true"` on the chosen view button.

Standards:

- Exercise the real Files / Notes / Graph / Pages path. Do not `useEditorStore.setState` or write the vault from a Node script and call that a UI proof.
- `pnpm test` and the individual `pnpm verify:*` scripts listed under Helpers are module proofs. Keep those logs in evidence when the change is in that module. They do not replace a window drive.
- Mocks are already how `scripts/verify-webmcp.mjs` and `scripts/verify-byo-agents.ts` work. That is the production boundary for those scripts. Do not invent a fake `electronAPI` in the window.
- Never upload notes. Never copy vault files to the Pages site, a gist, or chat.

Name files like `notes-editor/create-gamma.snapshot.json` and `notes-editor/create-gamma.png`.

## Cleanup

```bash
source "$TRACES_VERIFY_RUN/run.env"
.cursor/skills/verify-traces/helpers/cleanup.sh
```

Cleanup kills the Next and Electron PIDs and process groups recorded in `state.json`. It then deletes `/tmp/traces-verify-<run-id>/` only. It prints the evidence directory and lists it.

Never `pkill electron`, `pkill -f next`, or `lsof -ti:3333 | xargs kill`. Those can destroy a human `pnpm dev` session.

After cleanup, confirm:

```bash
test -d "$TRACES_VERIFY_EVIDENCE"
ls "$TRACES_VERIFY_EVIDENCE"
```

If those fail, cleanup ate the proof. That is a skill bug.

Leave seeded `Verify *` files behind only if cleanup could not remove the scratch dir. Isolated vaults live under `/tmp/traces-verify-*`. The real `~/Desktop/Traces Notes` must still be untouched.

## Helpers

All of these are executable and live in `.cursor/skills/verify-traces/helpers/`.

```bash
helpers/launch.sh
# starts the isolated instance, prints source /tmp/traces-verify-<id>/run.env

source /tmp/traces-verify-<id>/run.env
helpers/doctor.sh
# read-only instance check

node helpers/drive.mjs ready
node helpers/drive.mjs doctor-json
node helpers/drive.mjs click --title "New Note"
node helpers/drive.mjs click --name "Galaxy View"
node helpers/drive.mjs click --text "Verify Alpha"
node helpers/drive.mjs click --text "Verify Beta" --button right
node helpers/drive.mjs click --text "Delete" --accept-dialog
node helpers/drive.mjs click --selector '[role=status] button'
node helpers/drive.mjs fill --placeholder "Search..." --value "alpha"
node helpers/drive.mjs fill --placeholder "Search..." --value ""
node helpers/drive.mjs press --key Enter
node helpers/drive.mjs shortcut --key f
node helpers/drive.mjs type --focus-editor --text $'\n\nmore text'
node helpers/drive.mjs type --selector ".cm-line:last-child" --text "appended at the end"
node helpers/drive.mjs wait-text --text "Verify Alpha"
node helpers/drive.mjs snapshot --path "$TRACES_VERIFY_EVIDENCE/snap.json"
node helpers/drive.mjs screenshot --path "$TRACES_VERIFY_EVIDENCE/snap.png"
node helpers/drive.mjs vault-path
node helpers/drive.mjs read-vault --rel "Verify Alpha.md"
node helpers/drive.mjs eval --js 'document.title'

helpers/pages-check.sh
# curl https://sdefendre.github.io/traces-app/ (or $TRACES_PAGES_URL) and assert hero, principles, and clone/run copy; writes to $TRACES_VERIFY_EVIDENCE/pages when run.env is sourced or evidence/pages standalone

helpers/cleanup.sh
# kill recorded PIDs, delete /tmp/traces-verify-<id>, keep evidence
```

Repo logic scripts, from the repo root. Run the matching one when you change that code. They use temp dirs. They do not open the window.

```bash
pnpm test                   # full unit/module verification suite (includes verify-runner, verify-proof-freshness, secret-storage, shooting-star, ts-nocheck, bug-sweep)
pnpm verify:editor          # editor store, tab close, rename, failed save
pnpm verify:particles       # particle layout and morph math
pnpm verify:wiki-link       # [[Note|label]] parse, root-vs-nested ambiguity, ./ and / disambiguation, and preview
pnpm verify:webmcp          # marketing tools + in-app path helpers
pnpm verify:logic           # parseVault + file tree after build:electron
pnpm verify:byo             # bring-your-own agent argument builders
pnpm verify:byo-runtime     # compiled BYO chat against a temp vault
pnpm verify:note-stats      # editor footer counts prose, not markdown punctuation
pnpm verify:api-errors      # upstream AI and voice errors stay readable sentences
pnpm verify:ai-stream       # AI SDK 5 streaming through streamChatWithModel (mocked)
pnpm verify:vault-watcher   # watcher ignore rules use paths relative to the vault root
pnpm verify:chat-settings   # provider/model default, Ollama endpoint, missing-key send guard
pnpm verify:chat-providers  # shared multi-provider chat loop used by IPC and Next route
pnpm verify:sidebar-editor  # collapsed-Files shortcuts and spellcheck after a tab switch
pnpm verify:chatgpt-auth    # Sign in with ChatGPT OAuth PKCE, JWKS, and account store
```

Feature map: `features/README.md`. Keep it honest with `/maintain-verification-skill` when the app changes.
