# Traces Blood comparison

This is an Apple Silicon prototype on the rewrite branch. The desktop source is
Blood. Swift is used only by the external timing harness. The production app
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
"$app"
```

The working directory is the vault. Use synthetic notes only. Save explicitly
before quitting. The app reads top-level Markdown files, supports one field
per line, appending lines, creating numbered notes, search, links and
backlinks. Save checks for conflicting text on disk. There is no general
protection against external deletions, renames, or simultaneous writers.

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

- Nested vaults, folder selection, rename/delete, automatic saving, recovery,
  external file watching, and incremental background indexing.
- Full Markdown editor, tabs, Unicode search, path resolution, and 3D graph.
- Assistant, voice, provider sign-in, local agents, secure settings, and WebMCP.
- Accessibility and platform verification, installers and release signing.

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
