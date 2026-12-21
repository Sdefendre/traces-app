# Search

Search filters the Files tree by a case-insensitive substring of the vault-relative path. It does not search note bodies. It does not upload anything.

## Sub-features

- `search-focus-click` focuses the Files search box from the mouse.
- `search-focus-shortcut` focuses the box from Control+F.
- `search-match` keeps matching rows and hides the rest.
- `search-empty` shows `No notes match “{query}”` and a `Clear search` button when no path matches.
- `search-clear` restores the full tree when the box is emptied or `Clear search` is chosen.
- `search-collapsed` expands Files and focuses the box when Control+F arrives while the sidebar is collapsed.

## How to get to it (user POV)

- Click the `Search...` field at the top of Files.
- Press Control+F (Command+F on macOS).
- A WebMCP `search-notes` tool, when the browser exposes `document.modelContext` or `navigator.modelContext`, fills the same box. It returns matching paths only, never note bodies.
- Clicking a wiki-link that matches several notes also fills this box. That path is proven in [notes-editor.md](./notes-editor.md), not here.

## Driving it with verify-traces

Preconditions:

- Doctor passed on the isolated instance.
- Seeded `Verify Alpha` and `Verify Beta` are visible in Files.
- Files is expanded. If it is not, `node helpers/drive.mjs click --title "Expand sidebar"`.

- **Click focus.** Run `node helpers/drive.mjs click --placeholder "Search..."`. `eval --js 'document.activeElement?.placeholder'` returns `Search...` (a snapshot lists the input whenever Files is expanded, even without focus).
- **Shortcut focus.** With Files expanded, click `canvas` (or `.cm-content` if a note is open) so the box loses focus, then run `node helpers/drive.mjs shortcut --key f`. `document.activeElement.placeholder` is `Search...`.
- **Shortcut while collapsed.** Run `node helpers/drive.mjs click --title "Collapse sidebar"`, then `node helpers/drive.mjs shortcut --key f`. Files expands (`Expand sidebar` is gone) and `document.activeElement.placeholder` is `Search...`. Do not pre-expand Files, or the recipe proves nothing about the collapsed state.
- **Title match.** Run `node helpers/drive.mjs fill --placeholder "Search..." --value "alpha"`. Snapshot `filesText` includes `Verify Alpha` and does not include `Verify Beta`. Note count at the bottom still reports the full vault size. Filtering is visual only.
- **Second match / path match.** Clear the box, then fill `beta`: `filesText` keeps `Verify Beta` and drops `Verify Alpha`. To prove folder-path matching and `forceExpand` (not just root filenames), clear the box again so the tree is unfiltered and `forceExpand` is off, seed a subfolder note (such as `Verify Sub/Verify Index.md`), click `Verify Sub` to collapse it first (depth < 2 folders start expanded by default), then fill `verify sub`: the folder re-expands and stays visible while root seeds drop. Remove the extra note before running the 2-note proof below.
- **Empty.** Fill `volcano`. `filesText` reads `No notes match “volcano”` followed by `Clear search`, with no `Verify Alpha` or `Verify Beta` rows. The `{n} notes` footer still shows the real count.
- **Clear.** Run `node helpers/drive.mjs fill --placeholder "Search..." --value ""`, or `node helpers/drive.mjs click --text "Clear search"` from the empty state. Both seeded names return in `filesText` and the input value is empty.
- **Open a result.** With `alpha` in the box, run `node helpers/drive.mjs click --text "Verify Alpha"`. The click reports a `SPAN` inside Files, `.cm-content` appears, and its first line is `# Verify Alpha`.
- **Proof.** Capture the `alpha` filter. Run `node helpers/drive.mjs snapshot --path "$TRACES_VERIFY_EVIDENCE/search/alpha.snapshot.json"` and `node helpers/drive.mjs screenshot --path "$TRACES_VERIFY_EVIDENCE/search/alpha.png"`. The snapshot input value is `alpha` and `filesText` is `TRACES NOTES Verify Alpha 2 notes`. The PNG shows the Files list with Alpha and without Beta.

Module support, not a substitute: `pnpm verify:webmcp` covers `matchNotePaths` and marketing tools, and `pnpm verify:sidebar-editor` covers collapsed-Files search focus in the UI store. Passing scripts are not a Files search proof.

## Gotchas

- Search matches the path string, not the markdown body. Body text in Alpha will not match. Empty folders are also filtered by vault-relative path, so a matching empty folder stays visible instead of showing `No notes match`.
- Snapshot `text` is the whole window. Graph node labels are DOM overlays, so `Verify Beta` stays in `text` under any filter. Only `filesText` proves the tree.
- `wait-text --text "Verify Alpha"` is satisfied by the graph label before any note opens. Assert `.cm-content` or the first `.cm-line` instead.
- The query lives in the UI store, so it survives collapsing and expanding Files. Clear it before a recipe that expects an empty box.
- The footer `{n} notes` is the unfiltered vault length. Do not assert it against the visible row count.
- Control+F is a custom AppShell handler (`preventDefault` + `traces:focus-search`). Files search still focuses when the editor has focus because that listener is on `window`. CodeMirror also installs `searchKeymap`, so the in-editor find panel can open at the same time (Files box focused and `.cm-search` visible). Seen live on Linux 2026-10-05, 2026-10-19, 2026-11-09, and 2026-11-23. `drive.mjs shortcut` sends Control, which is CodeMirror's Mod on Linux but not on macOS; there the real chord is Command, Control opens only Files search, and the harness cannot reproduce the dual panel. That is a product gap; do not treat the CodeMirror panel as Files search proof, and do not edit this map to say Control+F is meant to open both.
- Fixed at `8947eb0` (2026-11-23): `AppShell` handles `traces:focus-search` and `traces:new-note` and calls `requestFocusSearch` / `requestNewNote`, which expand Files and record the intent for the FileTree to consume. Both shortcuts work while Files is collapsed. Verified live 2026-11-30. Do not re-report the old no-op, and do not pre-expand Files before testing the collapsed case.
- WebMCP `search-notes` is absent in ordinary Electron and Chrome. Missing `document.modelContext` / `navigator.modelContext` is expected. Do not fail the feature for that.
- `Control+F` / `Command+F` is suppressed while Settings is open or Graph is fullscreen. Close Settings and exit fullscreen before driving the shortcut.
- Do not read note bodies out of the vault to "confirm" search. Confirm the visible tree.
