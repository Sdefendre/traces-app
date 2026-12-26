# Traces Blood comparison

This is an Apple Silicon prototype on the rewrite branch. Blood owns the desktop UI, vault, and application state. A small Objective-C
and JavaScript bridge hosts WebKit for WebMCP and OpenAI or Grok voice. Objective-C bindings also handle ChatGPT authentication, Keychain operations and macOS spelling services. Swift and Node are used only by external comparison harnesses. The production app
and installer are unchanged.

## Try it with disposable notes

The TracesBlood artifact includes an ad hoc signed Traces Blood.app inside
TracesBlood-app-arm64.zip. The test bundle has its own identifier and opens
a native folder picker when launched without a vault environment variable.
It has no Developer ID signature or notarization. Keep macOS protections on.

To use the bare executable with synthetic fixtures on a test runner, run
these commands from the extracted directory containing the tarball.

```sh
tar -xzf TracesBlood-macOS-arm64.tar.gz
app="$PWD/TracesBlood"
scratch="$(mktemp -d)"
cd "$scratch"
printf 'First page\n[[Design]]\n' > Overview.md
printf 'Review [[Overview]]\n' > Design.md
TRACES_VAULT_DIR="$PWD" "$app"
```

When supplied, TRACES_VAULT_DIR must refer to the working directory.
Use disposable synthetic notes only. The app scans nested Markdown files,
watches for changes on a background task, and autosaves after 600 ms.
Archive moves the note to a hidden sibling named `.Title.md.archived`.
Restore manually by moving it back to its original name while the app is closed.
Save compares the last saved text with the file on disk and refuses conflicts.
There is no atomic protection against simultaneous writers or path substitution.
For optional persistence, point TRACES_BLOOD_PROFILE at a separate empty
scratch directory. On normal quit the app stores the last relative path,
open tabs, vault root, theme, font size, panel widths, graph controls,
startup view, Files visibility, provider and model in traces-blood.json.
Omit the variable to run without settings files. Tools are disabled on restart.

To enable crash recovery, set TRACES_BLOOD_RECOVERY=1 with a separate
private profile directory per vault and app instance. This writes plaintext
drafts to the profile after edits. The journal is keyed by the vault directory's
device and inode. Restart opens unsaved text in new tabs without modifying
the original files. Saving clears the corresponding draft on the next
checkpoint. Recovery depends on a successful checkpoint and does not
guarantee durability after power loss. Use synthetic data only.

Chat defaults to local Ollama. Clicking the provider cycles through OpenAI,
Anthropic, Google, xAI, Codex CLI, Claude CLI, Grok CLI, ChatGPT and Ollama, clearing the system prompt, draft and conversation
on each switch. Model settings saves model names by provider and accepts a session-only
system prompt. Ollama accepts a custom loopback port. Clear on close
discards the chat, including any late response, without cancelling the request.
For API providers choose API key to save or remove a provider-specific
macOS Keychain item. An environment key takes precedence over stored keys.
The supported environment keys are TRACES_BLOOD_OPENAI_KEY,
TRACES_BLOOD_ANTHROPIC_KEY, TRACES_BLOOD_GOOGLE_KEY or TRACES_BLOOD_XAI_KEY. Remote use can incur charges. Tests use synthetic
messages and never invoke providers.

CLI providers require an explicit absolute executable path in
TRACES_BLOOD_CODEX_BIN, TRACES_BLOOD_CLAUDE_BIN or TRACES_BLOOD_GROK_BIN.
Selecting a CLI and pressing Send starts it inside the chosen folder with
access to its files and the account configured for that CLI. Codex and
Claude receive text over stdin. Grok receives the conversation as a command
argument, which local process viewers can see. Missing configuration stops
the request. Tests never launch agents.

## ChatGPT plan sessions

Select ChatGPT in Chat, enter a supported model ID and choose Sign in with
ChatGPT. The macOS host opens the system browser and listens on loopback
for up to two minutes. It uses PKCE and verifies the ID token against
OpenAI public keys before releasing a plan-scoped session to Blood.
Blood sends Responses requests with storage disabled. No API key fallback
is used. Add account starts a new sign-in. Switch account selects an
in-memory session. Expired sessions with refresh grants request renewal.
Save in Keychain opts the current account into storage, including rotated
refresh grants. Restore accounts loads saved records on request. Forget
saved session removes persistence while keeping the active login. Sign out
removes the current local session and its remembered record when loaded.
There is no server-side revocation. The host ID and last registered client ID
remain in app preferences. The account unit tests use in-memory records. A separate macOS test exercises
the system Keychain with synthetic data under a unique service name.

The automated tests use an ephemeral test key and synthetic callback and
stream data. No live account or paid request is involved.

## Reviewing note tools

For OpenAI, Anthropic, Google and xAI, enable **Note tools** to advertise
one vault function. The supported operations are list, search, read, write,
edit and delete. New files are limited to root Markdown notes. Edits require
one matching passage. Delete moves the note to its hidden archive.

The model can propose one action at a time. Review the operation in the main
pane, then reject it or run it locally. Changing providers clears pending
actions. A change to the reviewed note invalidates the proposal. The local
result stays out of the conversation until **Send result**. This sends it
as a user message to the current provider, which can incur charges.
**Discard** drops the result, without reversing a completed local edit.
Mixed text/tool replies and multiple parallel actions are unsupported.
CLI agents run separately and do not use this review mechanism.

## Browser panel

Use **Voice & WebMCP** in the app bundle. The standalone binary lacks the
bundled page. The panel uses a nonpersistent WebKit store, loads only local
resources and disables navigation to other pages. It registers search-notes
and open-note only when the browser offers a modelContext implementation.
While the panel is open these tools can filter by path and open an existing
note in Blood. The tool replies contain paths and names, never note bodies.
No browser experiment flags are required or changed. A WebKit build without
the experimental API displays an unavailable status.

Start voice requests microphone access and sends audio to the selected provider.
OpenAI uses WebRTC. Grok uses a 24 kHz PCM WebSocket stream. Both use the same provider key lookup as chat. The host exchanges SDP with
OpenAI or requests a short-lived Grok session token. The page receives no
long-lived API key. Calls can incur charges.
Choose a voice before starting. To let the voice provider request note
operations, select Allow note requests for review. The main window shows
the proposed operation. Run locally performs it, including any write.
Send result shares the displayed output with the voice provider. Discard
does not undo local changes. Closing the panel cancels outstanding review.
Stop voice or close the panel to end capture. The automated tests use
synthetic browser APIs and a WebKit message round trip without capturing
audio or starting a paid session.

## Cloud reproduction

On an Apple Silicon GitHub runner, use the branch workflow in
`.github/workflows/blood.yml`. A push changing Blood files runs tests and a
window smoke check. Include `[compare]` in the commit message for timings.
The workflow verifies the two download digests before extraction. With
the pinned SDK on PATH, in this directory, run

```sh
node --test bridge.test.cjs
blood --version
blood pkg lock
blood check --all-errors
blood test
blood build --release -o TracesBlood
bundle="Traces Blood.app"
mkdir -p "$bundle/Contents/MacOS"
cp Info.plist "$bundle/Contents/"
mkdir -p "$bundle/Contents/Resources"
cp bridge.html bridge.js "$bundle/Contents/Resources/"
cp TracesBlood "$bundle/Contents/MacOS/"
codesign --force --sign - "$bundle"
codesign --verify --strict "$bundle"
swift compare.swift --smoke
# Extract the verified v0.2.3 arm64 zip here before the next two commands.
node index-compare.cjs
swift compare.swift
```

The Node harness launches the published Electron executable in Node mode
and loads its packaged vault worker. It compares that worker with the native
executable's headless index mode. It checks the full sets of wiki, sibling and
cross-folder edges plus all 50 search result sets against a generated oracle for 256 and 2,048 notes.
The current fixture also includes repeated, reciprocal, self and aliased links.
The restore test evicts the lexically last note from each in-memory index,
leaving the file untouched. It times reintroducing the file, rebuilding
the graph and searching for a unique marker. Blood scans directory metadata
and applies the change. Electron receives a changed-path notification and
transfers worker results. The harness checks all restored edges and paths.
It excludes the watcher delay, file writes and interactive rendering.
Results exclude process startup. Cold index includes launching Electron's
worker. Both build folder relationships. The comparison checks edge
endpoints and types, excluding display names, weights, styling and layout. Warm search includes worker messaging on Electron. The fixtures
exercise fenced and inline code, mixed case, Unicode and literal punctuation.
They do not establish general Markdown, Unicode or UI parity.

## Compare

The branch workflow verifies Blood 0.0.23 and the published Electron v0.2.3
ZIP by SHA-256. It runs the Blood tests, builds the release executable, then
runs `swift compare.swift` with TracesBlood and Traces.app in the working
directory on the same macOS runner. Each launch receives a fresh profile and
synthetic Markdown files. The 16 and 256 note sets are flat. The 2,048 note set uses 64 folders. The two programs alternate order. Each measurement
ends at the first visible, normal-layer window at least 600 by 400 points
belonging to that launch. One warm-up pair is excluded per size. The log
contains the seven samples and median in milliseconds for each build and size.

The metric does not establish first usable frame, data readiness, typing
latency, energy use, or memory. In particular Electron can display a window
before indexing completes. The native app reads files before opening its
window. A full replacement decision requires equivalent functionality.

## Desktop coverage

- The editor uses one multiline surface. It supports selection, cut/copy/paste,
  grapheme navigation, undo/redo, soft wraps, link completion and block preview.
  Command-F opens find and replace. Both literal and regex searches use literal replacement text. Command-G and
  Shift-Command-G move through matches while the document has focus. The
  editor displays logical line numbers and follows the caret in wrapped rows.
  Preview supports headings through level four, quotes, lists, aliases, code
  spans, bold and simple emphasis. Missing links create sibling notes.
  Source highlighting covers headings, quotes, links, emphasis and code.
  Full nested formatting, zero-width regex matches, precise font metrics,
  smooth scrolling and accessibility remain incomplete. Command-; checks
  spelling using macOS and selects the next flagged word. Choose a
  suggestion to replace it or Next to skip. Corrections support undo.
- Files has a collapsible tree for folders containing notes. Search exposes
  matching descendants. Saving a changed heading can rename the note after
  1.5 seconds. A collision leaves the existing paths intact.
- Wide windows can display Files, Graph, Notes and Chat together. On smaller
  windows Graph and Notes share the center. Command-\ expands Graph inside
  the window and Escape restores the previous layout.
- Side panels can be resized. The graph supports rotation and a low-power
  setting that suspends rotation, starfield rendering and galaxy attraction and hides folder edges. Labels prioritize the active note and omit overlaps. Particle surfaces interpolate in 3D. Rendering and some settings differ from Electron.
- Live sign-in, live API tool verification, live voice verification,
  end-to-end WebMCP agent verification,
  live provider and CLI sessions, and production distribution remain open.

## Native integration checks

The macOS workflow uses a unique synthetic Keychain service to check rotation,
restore and removal. It calls the system spelling service and creates a WebRTC
offer without microphone capture. A separate instrumented build writes a draft
before a forced process kill. The harness changes the original, restarts, saves
the recovered copy and checks both files. It also runs the Ollama adapter against
a loopback fixture and three CLI adapters against a synthetic executable.
The packaged app excludes the test entry points. These checks use no personal
notes, sign-ins or live provider calls.

The historical runs below predate the packaged app and multiline editor. They are
historical measurements and cannot establish performance of the new build.

## Initial measurements

[Run 51876765823](https://github.com/Sdefendre/traces-app/actions/runs/51876765823)
on commit `a3aead0` passed all five Blood tests. Median first-window times:

| Notes | Electron v0.2.3 | Blood |
| ---: | ---: | ---: |
| 16 | 564 ms | 207 ms |
| 256 | 544 ms | 230 ms |

The runner reported 727,496 KiB for the Electron bundle and 1,636 KiB for
the Blood executable with `du -sk`. This compares a complete distribution
to a partial implementation. Keep v0.2.3 for normal work.

## Expanded comparison

[Run 51880968227](https://github.com/Sdefendre/traces-app/actions/runs/51880968227)
on commit `25dc57d` passed 18 tests, the native window smoke check, and all
synthetic result checks on macOS arm64. Medians in milliseconds follow.

| Work | Notes | Electron v0.2.3 | Blood |
| --- | ---: | ---: | ---: |
| First visible window | 16 | 960.3 | 319.5 |
| First visible window | 256 | 965.7 | 310.4 |
| Index and graph | 256 | 109.0 | 12.6 |
| Index and graph | 2,048 | 585.0 | 105.2 |
| 50 warm searches | 256 | 27.6 | 13.1 |
| 50 warm searches | 2,048 | 216.6 | 170.0 |

The larger fixture has 2,048 wiki edges, 31,744 sibling edges, and 6,048
bridges. Both programs matched all 39,840 typed endpoints and every query's
expected file set. The 50 searches repeat five queries ten times. The larger
warm-search samples overlap. The comparison measures two implementations
with different threading and metadata work. It cannot isolate language speed.
Keep the published app for normal work until the missing workflows are covered.
