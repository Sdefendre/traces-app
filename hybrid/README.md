# Traces hybrid comparison

This opt-in macOS arm64 build keeps the Electron desktop and its existing
vault worker. The worker owns guarded reads, Unicode lowercase conversion,
Markdown parsing, wiki resolution and orphan handling. It sends length-framed
normalized text changes and numeric folder groups over private pipes to one
Blood helper per vault. Blood maintains reusable search slots and computes
sibling and bridge pairs. The worker transfers those pairs as a typed array.
The main process expands them into ordinary graph edges for the renderer.

The worker retains its JavaScript text cache so it can finish the current
request if the helper exits or times out. This duplicates normalized text in
memory. Sixteen recent searches are retained until a file change. The helper
has no vault path argument or inherited environment. It is a local process
with the user's privileges, not an OS sandbox.

## Run the comparison

Use the Hybrid comparison workflow on the branch. It pins Blood 0.0.23 and
verifies the archive hashes for Electron 0.2.3 and Blood 60e9921. The latter
comes from Actions run 51899322068 and must still be retained. The workflow
builds the optional package with hybrid/builder.mjs. Normal release packaging
is unchanged. The artifact is ad hoc signed and intended for disposable test
profiles on a runner. It shares the production Electron bundle identity.

TRACES_INDEX_ENGINE=js disables the helper. The packaged smoke test and
hybrid index comparison use TRACES_INDEX_ENGINE=required to make fallback
a failure. The worker parity test compares full graphs and search results
with JavaScript, including a helper that exits after its first response.

The three-way benchmark rotates launch order, discards one warm-up round,
and logs seven samples per workload in milliseconds. Window timing stops
at the first visible window. It does not measure readiness. Cold graph time
includes worker startup for Electron builds. Warm search repeats five terms
ten times. A separate 50-distinct-term check compares the two Electron
builds because the pinned native app has a fixed query list. Restore times
reinserting an evicted cache entry, building the graph and finding its marker.
It excludes watcher latency. Blood rescans metadata. Electron gets a change
event. Only synthetic Markdown is used.
