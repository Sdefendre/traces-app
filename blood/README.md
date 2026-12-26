# Traces Blood comparison

This is an Apple Silicon prototype on the rewrite branch. The desktop source is
Blood. Swift and Node are used only by external comparison harnesses. The production app
and installer are unchanged.

## Try it with disposable notes

Extract the TracesBlood artifact from the successful macOS Actions run, then
run these commands from the extracted directory containing the tarball.

```sh
tar -xzf TracesBlood-macOS-arm64.tar.gz
app="$PWD/TracesBlood"
scratch="$(mktemp -d)"
cd "$scratch"
printf 'First page\n[[Design]]\n' > Overview.md
printf 'Review [[Overview]]\n' > Design.md
TRACES_VAULT_DIR="$PWD" "$app"
```

The working directory and TRACES_VAULT_DIR must refer to the same directory.
Use disposable synthetic notes only. The app scans nested Markdown files,
watches for changes on a background task, and autosaves after 600 ms.
Archive moves the note to a hidden sibling named `.Title.md.archived`.
Restore manually by moving it back to its original name while the app is closed.
Save compares the last saved text with the file on disk and refuses conflicts.
There is no atomic protection against simultaneous writers or path substitution.
For optional persistence, point TRACES_BLOOD_PROFILE at a separate empty
scratch directory. On normal quit the app stores the last relative path,
theme, font size, Files visibility and model in traces-blood.json. Omit
the variable to run without settings files.
Chat defaults to local Ollama. Clicking the provider cycles through OpenAI,
Anthropic, Google, xAI and Ollama, clearing the draft, model and conversation
on each switch. Only Send initiates a request. Remote chat requires an
explicit model and the corresponding TRACES_BLOOD_OPENAI_KEY,
TRACES_BLOOD_ANTHROPIC_KEY, TRACES_BLOOD_GOOGLE_KEY or TRACES_BLOOD_XAI_KEY
environment variable. Remote use can incur charges. Tests use synthetic
messages and never invoke providers.

## Cloud reproduction

On an Apple Silicon GitHub runner, use the branch workflow in
`.github/workflows/blood.yml`. A push changing Blood files runs tests and a
window smoke check. Include `[compare]` in the commit message for timings.
The workflow verifies the two download digests before extraction. With
the pinned SDK on PATH, in this directory, run

```sh
blood --version
blood pkg lock
blood check --all-errors
blood test
blood build --release -o TracesBlood
swift compare.swift --smoke
# Extract the verified v0.2.3 arm64 zip here before the next two commands.
node index-compare.cjs
swift compare.swift
```

The Node harness launches the published Electron executable in Node mode
and loads its packaged vault worker. It compares that worker with the native
executable's headless index mode. It checks the full sets of wiki, sibling and
cross-folder edges plus all 50 search result sets against a generated oracle for 256 and 2,048 notes.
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
synthetic Markdown files. The two programs alternate order. Each measurement
ends at the first visible, normal-layer window at least 600 by 400 points
belonging to that launch. One warm-up pair is excluded per size. The log
contains the seven samples and median in milliseconds for each build and size.

The metric does not establish first usable frame, data readiness, typing
latency, energy use, or memory. In particular Electron can display a window
before indexing completes. The native app reads files before opening its
window. A full replacement decision requires equivalent functionality.

## Remaining work

- The native editor uses line fields. Block preview, tabs, undo/redo, cached
  search, reading stats and wiki navigation cover only part of CodeMirror's behavior.
- The four graph layouts use a perspective canvas. Rendering, interaction,
  particle transitions and edge styling differ from the release.
- Full file tree, vault chooser, full preferences, flexible panel layout,
  recovery and accessibility testing remain open.
- Live provider verification, account authentication, tool calls, CLI agents, realtime
  voice and WebMCP remain open. No live provider calls were made during tests.
- No signed installer, updater or production migration is included.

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
