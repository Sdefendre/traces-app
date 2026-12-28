# Notes and editor

Notes are markdown files in the open vault. The Notes panel edits them in CodeMirror, auto-saves, previews, and renames the file when the `# Title` heading changes.

## Sub-features

- `notes-empty` shows `No note selected` when no tab is open.
- `notes-create-files` creates a note from the Files `New Note` button.
- `notes-create-editor` creates a note from the empty-editor `New Note` button.
- `notes-create-shortcut` creates a note from Control+N.
- `notes-open-tree` opens a note from the Files tree.
- `notes-edit-autosave` writes body text and persists it to disk after 800 ms.
- `notes-preview` switches to preview and back.
- `notes-heading-rename` renames the file 1500 ms after the `# Title` changes.
- `notes-wiki-preview` follows a preview wiki-link to the linked note.
- `notes-wiki-alias` shows the alias label for `[[Note|label]]` and still opens `Note`.
- `notes-wiki-ambiguous` fills Files search when several notes share the link name, instead of opening a guessed file.
- `notes-wiki-create` creates the note when a preview link has no match, opens it, and switches back to the editor.
- `notes-stats` shows `{n} words · {n} chars · {n} min read · {n} lines` under the editor and updates as you type.
- `notes-theme` toggles the editor between dark and light from the Notes toolbar.
- `notes-close-tab` closes a tab from its `Close tab` button and returns to `No note selected` when it was the last one.
- `notes-delete` removes a note from the Files row menu after a confirm, closing its tab and deleting the file.
- `notes-collapse` collapses the Notes panel to a left-edge `NOTES` tab and expands it again.

## How to get to it (user POV)

- Choose `New Note` in the Files header, or in the Files `No notes yet` empty state.
- Choose `New Note` in the empty Notes panel.
- Press Control+N (Command+N on macOS) while focus is not eating the chord. Escape cancels the name field.
- Choose a file row in the Files tree. Right-click it for `Rename`, `Copy Path`, and `Delete`. (Right-clicking a folder offers `New Note in Folder` and `Copy Path`; `New Folder` in the Files header creates an empty folder.)
- With a note open, type in the editor, choose `Switch to preview`, or choose `Switch to light editor`.
- Hover a tab for its `Close tab` button.
- Choose `Collapse notes` in the Notes header, or press Control+3. Expand from the `Notes` tab on the left. When Chat is closed, the header's `Open AI Chat` button opens the Chat panel (Control+4 toggles it).

## Driving it with verify-traces

Preconditions:

- Doctor passed on the isolated instance.
- Seeded `Verify Alpha` and `Verify Beta` exist.
- No note titled `Verify Gamma` exists.

- **Empty state.** Close every tab with `node helpers/drive.mjs click --title "Close tab"` until none is left. The empty Notes panel shows `No note selected` and a `New Note` button, and `.cm-content` is gone.
- **Create from Files.** Choose `New Note`. Run `node helpers/drive.mjs click --title "New Note"`. An input with placeholder `Note name...` appears.
- **Name the note.** Type the title. Run `node helpers/drive.mjs fill --placeholder "Note name..." --value "Verify Gamma"` and `node helpers/drive.mjs press --key Enter`. The Files tree shows `Verify Gamma`, the note count increases by one, and a tab named `Verify Gamma` is active.
- **Confirm editor.** Run `node helpers/drive.mjs wait-text --text "Verify Gamma"`. Since `748094f`, `MarkdownEditor` and `MarkdownPreview` load as code-split chunks (`preloadable`), so `wait-text` can match the Files row or tab label before `.cm-content` mounts on a cold start; verify `.cm-content` exists and its first `.cm-line` contains `# Verify Gamma`.
- **Create from empty editor.** Close tabs until `No note selected` returns, then `node helpers/drive.mjs click --text "New Note"`. An editor-local `Note name...` input appears (title on the header plus button is `New note`, lowercase `n`). Submit or `press --key Escape` before running the next step so this input does not coexist with the Files `Note name...` field.
- **Shortcut create.** Run `node helpers/drive.mjs shortcut --key n`. The Files `Note name...` field appears. `press --key Escape` removes it without creating a file. Then collapse Files with `node helpers/drive.mjs click --title "Collapse sidebar"` and repeat the shortcut: Files expands and the field still appears.
- **Collapse Notes.** Run `node helpers/drive.mjs click --title "Collapse notes"`. A left-edge tab titled `Expand notes` appears, rendered `NOTES`, and `No note selected` and `.cm-content` are both gone. Run `node helpers/drive.mjs shortcut --key 3` to expand it again.
- **Open from tree.** Run `node helpers/drive.mjs click --text "Verify Alpha"`. The active tab reads `Verify Alpha` and the editor shows `# Verify Alpha`.
- **Edit and save.** Switch back to `Verify Gamma` (`node helpers/drive.mjs click --text "Verify Gamma"`), then append a line at the end of the note. Run `node helpers/drive.mjs type --selector ".cm-line:last-child" --text "Gamma body from verify-traces"`. Wait at least 800 ms. Run `node helpers/drive.mjs read-vault --rel "Verify Gamma.md"`. Stdout contains `Gamma body from verify-traces` after the heading.
- **Status bar.** Snapshot text after the edit matches `\d+ words · \d+ chars · \d+ min read · \d+ lines`, and the word and character counts are higher than right after create (`6 words · 45 chars · 1 min read · 3 lines` after appending `Gamma body from verify-traces` on line 3, vs `2 words · 16 chars · 1 min read · 3 lines` for a fresh `# Verify Gamma`). `min read` stays `1` until over 200 words, and `lines` stays `3` without a newline.
- **Preview.** Run `node helpers/drive.mjs click --title "Switch to preview"`. `.cm-content` is gone, the preview shows the heading, and every wiki-link is an `a.md-wiki-link` with `data-wiki-target`. `[data-editor-theme]` stays `dark` unless the toolbar or Settings changed it. Run `node helpers/drive.mjs click --title "Switch to editor"` to return.
- **Theme.** Run `node helpers/drive.mjs click --title "Switch to light editor"`. `[data-editor-theme]` becomes `light`. Run `node helpers/drive.mjs click --title "Switch to dark editor"` to return.
- **Wiki-link.** With a note in preview, run `node helpers/drive.mjs click --selector 'a.md-wiki-link[data-wiki-target="Verify Beta"]'`. The Beta tab opens and the preview `h1` reads `Verify Beta`. If the selector finds nothing, report that entry point unreachable instead of opening Beta from the tree.
- **Alias.** A preview link written `[[Verify Beta|the other note]]` shows `the other note` as its text and clicking it opens Beta. `a.md-wiki-link[data-wiki-target="Verify Beta"]` matches the plain `[[Verify Beta]]` first when the note has both. A single newline is a soft break, so both anchors share one `<p>`; target the alias with `node helpers/drive.mjs click --selector '.md-preview a.md-wiki-link:nth-of-type(2)'` after `eval` confirms that selector's `innerText` is `the other note`.
- **Ambiguous name.** Seed `Verify Index.md` at the vault root and in `Verify Sub/` on disk so two notes share that name. Open a note whose body contains `[[Verify Index]]`, switch to preview, and click `a.md-wiki-link[data-wiki-target="Verify Index"]`. Since `47f17ce`, a bare link disambiguates even when one candidate sits at the vault root: the Files search value becomes `Verify Index`, `filesText` keeps the two `Verify Index` rows (alongside the vault header, `Verify Sub` folder row, and total `{n} notes` footer) while hiding `Verify Alpha` and `Verify Beta`, and the tab list is unchanged. Do not treat opening the first candidate as a pass. Explicit paths (`[[./Verify Index]]`, `[[/Verify Index]]`, `[[Verify Index.md]]`, or `[[Verify Sub/Verify Index]]`) still open the targeted note directly.
- **Unresolved link.** With a vault-root note active (such as `Verify Gamma`, not a subfolder note — unresolved links create next to the active note's folder), type `[[Verify Missing]]` in the body, switch to preview, and run `node helpers/drive.mjs click --selector 'a.md-wiki-link.is-unresolved[data-wiki-target="Verify Missing"]'`. `Verify Missing` appears in `filesText` and as the active tab, `.cm-content` is back because preview turned off, and `read-vault --rel "Verify Missing.md"` prints `# Verify Missing`.
- **Heading rename.** Create a fresh `Verify Delta` so line 1 is `# Verify Delta`. Run `node helpers/drive.mjs type --selector ".cm-line" --text " Renamed"`. The first `.cm-line` reads `# Verify Delta Renamed`. Wait at least 1500 ms. The tab and tree row become `Verify Delta Renamed` and the vault file becomes `Verify Delta Renamed.md`. `read-vault --rel "Verify Delta Renamed.md"` succeeds and `Verify Delta.md` is gone.
- **Delete.** Run `node helpers/drive.mjs click --text "Verify Delta Renamed" --button right`. `role=menuitem` entries `Rename`, `Copy Path`, and `Delete` appear. Run `node helpers/drive.mjs click --text "Delete" --accept-dialog`. The row leaves `filesText`, the note count drops by one, its tab closes, and `read-vault --rel "Verify Delta Renamed.md"` fails with `missing`.
- **Proof.** Capture the populated editor. Run `node helpers/drive.mjs snapshot --path "$TRACES_VERIFY_EVIDENCE/notes-editor/after-create.snapshot.json"` and `node helpers/drive.mjs screenshot --path "$TRACES_VERIFY_EVIDENCE/notes-editor/after-create.png"`. Copy the `read-vault` stdout to `$TRACES_VERIFY_EVIDENCE/notes-editor/after-create.md`. The snapshot `filesText` includes the note title and `hasCodeMirror` is true. The PNG shows the Notes panel.

## Gotchas

- Files header title is `New Note` (`aria-label="New note"`). Empty-editor header title is `New note` (`aria-label="New note"`). Use `--title "New note"` for the empty-editor header button; `--aria-label "New note"` and `--name "New note"` hit the Files header button first. The empty-state CTA uses visible text `New Note`.
- Control+N works while Files is collapsed since `8947eb0`: `AppShell` dispatches `traces:new-note`, `requestNewNote` expands Files and sets `creatingNote`, and the mounted FileTree shows the `Note name...` field. Verified live 2026-11-30. Do not report the old no-op, and do not pre-expand Files before testing the collapsed case.
- A new note is created next to the currently active note's folder when a tab is open. Closing the active tab updates the active file to the last remaining open tab, or `null` when the last tab is closed, so creating a note from the empty editor (or after closing every tab) falls back to the vault root. Baseline seeds sit at the vault root, so `Verify Gamma.md` is the usual path when you have only opened root notes.
- CodeMirror does not update if you set `innerText` from `eval`. Use `type` or real key events. `type --focus-editor` inserts at the current cursor, usually the start of the file, so the text lands in front of `# Title` and turns the heading line into plain text. That still proves autosave. `type --selector ".cm-line:last-child"` clicks the right edge of the last line's last wrapped row and appends; a center click would split a line wider than half the editor.
- Auto-save is 800 ms. Heading rename is 1500 ms and keys off the first non-empty `# ` heading outside a backtick fenced code block, not only line 1 (an empty `# ` line does not take the next line as the title since `8d04481`). A glued heading (`glued # Verify Epsilon`) stops the rename until another `# ` line exists; appending `# Verify Zeta` as the last line renamed that file to `Verify Zeta.md`. Since `8d04481`, heading rename compares against the tab's `syncedTitle` (so body edits do not rename a note whose filename already differs from its `# ` heading, such as after a Files `Rename`), and unmounting `MarkdownEditor` (tab switch or `Switch to preview`) flushes a pending heading rename immediately. Assert disk, not only the tab label.
- The status bar is four labeled `<span>`s with middot separators. Raw `document.body.innerText` therefore looks like `2 words\n·\n16 chars\n·\n1 min read\n·\n3 lines`. `drive.mjs snapshot` collapses whitespace, so snapshot `text` matches `2 words · 16 chars · 1 min read · 3 lines` for a fresh `# Verify Gamma\n\n` note (16 chars, not 17). Match the snapshot string, not an un-normalized `innerText` regex.
- `.cm-line` innerText hides the `[[` `]]` of a wiki-link widget (rendering the display label, e.g., `[[Verify Missing]]` reads as `Verify Missing` unless the cursor is inside the link). Read raw markdown with `read-vault`, not from the editor DOM.
- `Close tab` is `opacity: 0` until hover. `click --title "Close tab"` still hits it. Each click closes the first tab in the bar. If a tab has a save error, its close button title changes to `Discard unsaved changes (...)`.
- Delete uses `window.confirm`. Without `--accept-dialog` the renderer blocks on the dialog and every later drive command times out.
- In an empty vault, Files shows `No notes yet` with `New Note` and `Open Folder`, and once background `graphLoading` finishes (`748094f`), the graph overlay adds a second `New Note` / `Open Folder` pair (the empty Notes panel adds a third visible `New Note` button, with no `Open Folder`). `click --text "New Note"` resolves to the Files one.
- Markdown files are indexed case-insensitively (`.md`, `.MD`, `.Md` since `d7920ea`). Typed note names strip `.md` case-insensitively, strip leading whitespace and leading dots (`8d04481`), and remove illegal filename characters; assert the rendered name `Verify Gamma`, not `Verify Gamma.md`.
- The editor theme button (`Switch to light editor` / `Switch to dark editor`) also renders in the empty Notes header, but `[data-editor-theme]` only wraps the open-tab body, so snapshot `editorTheme` is `null` when no tab is open.
- Browser-only Next.js will show `No note selected` forever. Doctor must have seen `electronAPI`.
- Do not prove create by writing a file into the vault from the shell.
- Ambiguous wiki-links are proven from the preview `<a>`. Clicking the CodeMirror `.cm-wiki-link` widget can unwrap before the click handler runs. Report that editor-widget path unreachable; do not fail the feature if preview works.
- Alias clicks still resolve the target on the left of `|`, not the visible label (escaped table pipes `[[Note\|label]]` also parse as aliases since `8d04481`). Since `8d04481`, `#Heading` fragments (`[[Note#Heading]]` / `[[Note#Heading|label]]`) strip the fragment to resolve or create `Note` (preserving trailing `#` such as `[[C#]]` and literal `A#B` filenames), and inline code spans in preview (`` `[[Note]]` ``) are not linked.
- A misspelled link is a create, not a miss. Clicking `[[Verify Betta]]` in preview writes `Verify Betta.md`. Check `filesText` and the note count after any preview click you did not expect to create a file.
