# Graph

The Graph panel draws the vault as a 3D wiki-link graph. Galaxy, Terrain, Cluster, and Particle share one camera. Clicking a node opens that note.

## Sub-features

- `graph-visible` shows the WebGL canvas while Graph is expanded.
- `graph-galaxy` selects Galaxy View.
- `graph-terrain` selects Terrain View.
- `graph-cluster` selects Cluster View.
- `graph-particle` selects Particle View and reveals the shape picker.
- `graph-shape` switches Möbius, Toroidal Vortex, Spherical Harmonics, Lissajous, and Fractal Branches.
- `graph-zoom` uses Zoom in and Zoom out.
- `graph-fullscreen` enters and exits fullscreen graph.
- `graph-collapse` collapses Graph to a left-edge tab and expands it again.
- `graph-empty` overlays `No notes yet` with `New Note` and `Open Folder` when the vault has no notes.
- `graph-open-node` clicks a node on the WebGL canvas to open that note (best-effort; see Gotchas).

## How to get to it (user POV)

- Look at the center Graph panel after launch. It is expanded by default.
- Choose a view button in the `Graph view` group, top left of the graph.
- In Particle View, choose a shape in the `Particle shape` group.
- Choose `Fullscreen`, or press Control+\ (Command+\ on macOS). Leave with `Exit fullscreen`, Control+\ again, or Escape.
- Choose `Collapse graph panel`, or press Control+2 (Command+2 on macOS). Expand from the `Graph` tab on the left.
- Delete every note, or open an empty folder. The overlay sits over whichever view is active.

## Driving it with verify-traces

Preconditions:

- Doctor passed on the isolated instance.
- Seeded Alpha and Beta are present so the graph has at least two nodes and one edge.
- Settings is closed. An open Settings overlay hides the graph (`visibility: hidden`).

- **Canvas present.** Since `748094f`, startup clears `Loading your knowledge graph` as soon as the file listing returns while the `KnowledgeGraph` chunk mounts asynchronously (`preloadable`) and graph data hydrates in the background. If driving immediately after `doctor.sh`, wait until `document.querySelectorAll("canvas").length > 0`. Run `node helpers/drive.mjs snapshot --path "$TRACES_VERIFY_EVIDENCE/graph/baseline.snapshot.json"`. `canvases` is greater than 0. Snapshot text does not include `Loading your knowledge graph`.
- **WebGL context.** After the graph has mounted, run the check below. A canvas element can still be present when the renderer failed to create a context.

  ```bash
  node helpers/drive.mjs eval --js '(() => {
    const gl = document.querySelector("canvas")?.getContext("webgl2");
    return !!gl && !gl.isContextLost() && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0;
  })()' | grep -qx true
  ```

- **Galaxy.** Run `node helpers/drive.mjs click --name "Galaxy View"`. The button `aria-pressed` is `true`, other view buttons are `false`, and `canvases` stays greater than 0 (no ErrorBoundary fallback).
- **Terrain.** Run `node helpers/drive.mjs click --name "Terrain View"`. `Terrain View` is pressed and `canvases > 0`.
- **Cluster.** Run `node helpers/drive.mjs click --name "Cluster View"`. `Cluster View` is pressed and `canvases > 0`.
- **Particle.** Run `node helpers/drive.mjs click --name "Particle View"`. `Particle View` is pressed, `canvases > 0`, and the five `Use ... particle shape` buttons appear in `snapshot.buttons` (the `[role="group"][aria-label="Particle shape"]` wrapper is in the DOM and can be confirmed with `eval`).
- **Shape.** Run `node helpers/drive.mjs click --name "Use Toroidal Vortex particle shape"`. `snapshot.buttons` shows `Use Toroidal Vortex particle shape` with `pressed: "true"` (and in the DOM, `[data-particle-shape="toroidal"]` has `aria-pressed="true"`). Repeat for `Use Möbius Strip particle shape`, `Use Spherical Harmonics particle shape`, `Use Lissajous Curve particle shape`, and `Use Fractal Branches particle shape` if you are covering every shape.
- **Zoom.** Run `node helpers/drive.mjs click --title "Zoom in"` then `node helpers/drive.mjs click --title "Zoom out"`. The canvas stays mounted. There is no numeric zoom readout to assert.
- **Fullscreen.** Run `node helpers/drive.mjs click --title "Fullscreen"` (its `aria-label` is `Enter fullscreen graph`, so use `--title` or `--name`, not `--aria-label "Fullscreen"`). Files, Notes, Chat, Settings gear, zoom, and collapse controls go away; `Exit fullscreen` is present. Run `node helpers/drive.mjs click --title "Exit fullscreen"` to return. `press --key Escape` also returns.
- **Collapse.** Run `node helpers/drive.mjs click --title "Collapse graph panel"`. A left-edge tab titled `Expand graph` appears and `canvases` drops to 0. Its label is `Graph` in markup and `GRAPH` in snapshot text because the strip uppercases. Run `node helpers/drive.mjs click --title "Expand graph"` to restore the canvas.
- **Empty vault.** Precondition: Settings and Chat are closed (so `[role=status]` uniquely matches the graph overlay), and the isolated vault has no notes (and no empty subfolders if you assert `No notes yet` in `filesText`, since `FileTree` treats folders as content). Delete the seeds from the row menu (`notes-delete`) or delete the `.md` files inside `$TRACES_VERIFY_VAULT` as setup, then wait for the watcher's 400 ms graph rebuild (`[role=status]` mounts when `graphData.nodes` and `files` are both empty and `graphLoading` is false, slightly after `filesText` updates). Leave the vault directory itself in place. Snapshot: `canvases` is 1, `filesText` reads `No notes yet ... 0 notes`, `document.querySelector('[role=status]').innerText` starts with `No notes yet`, and view, shape, zoom, and fullscreen buttons are hidden (only `Collapse graph panel` stays visible). Run `node helpers/drive.mjs click --selector '[role=status] button'`. The `Note name...` field appears. Press Escape, then restore `Verify Alpha.md` and `Verify Beta.md` on disk. `[role=status]` disappears as soon as `hasFiles` flips after `awaitWriteFinish` (~500–700 ms), about 400 ms before `vault:graphUpdate` repopulates graph nodes, so wait ~1.2 s (`500 ms` `awaitWriteFinish` stability + `200 ms` poll + `400 ms` rebuild debounce) to confirm both the overlay is gone and the graph nodes are back.
- **Proof.** After Particle View is selected, run `node helpers/drive.mjs snapshot --path "$TRACES_VERIFY_EVIDENCE/graph/particle.snapshot.json"` and `node helpers/drive.mjs screenshot --path "$TRACES_VERIFY_EVIDENCE/graph/particle.png"`. The snapshot has `Particle View` pressed and `canvases > 0`. The PNG shows the graph panel, not Settings.

Module support, not a substitute: `pnpm verify:particles` (layout math), `pnpm verify:vault-watcher` (incremental worker indexing and startup-gap rescan), and `pnpm test` (includes `scripts/verify-shooting-star.mjs` for shooting-star trails across view switches). Keep the log when the change is in that module.

## Gotchas

- Node click-to-open hits a `<canvas>`. There is no accessible name per star. If a canvas click fails to open a note, report `graph-open-node` unreachable. Do not open the note from the Files tree and call the graph click proven.
- Settings hides the graph without unmounting it. Close Settings before asserting views.
- Particle shape buttons exist only in Particle View while the vault has at least one note (`hasFiles`). View, zoom, and fullscreen controls also hide when the vault is empty.
- Low Power Mode is a Settings > Graph switch with `aria-label="Low Power Mode"`. It is not required for the view toggles.
- Every view switch resets the camera, so a zoom level does not carry from Galaxy into Terrain. Zoom proof belongs inside one view.
- Control+2 also collapses Graph. If you already collapsed it from the button, the shortcut expands it again.
- The first switch into a heavy view can swallow the next click while the scene compiles. Seen once on 2026-09-07 (a cold Cluster to Particle click left Cluster pressed; six warm retries passed) and not reproduced on 2026-09-14 or 2026-09-21. Read `aria-pressed` after every view click and click once more if it did not change.
- `ViewToggle` and `ShapePicker` render outside `<ErrorBoundary>`, so checking `aria-pressed` alone can mask a crashed `<Canvas>`. Always confirm `canvases > 0` after view switches. Since `748094f`, `ClusterScene`, `TerrainScene`, and `ParticleScene` are code-split (`preloadable`) and preloaded in the background; a rapid switch right after mount can briefly render an empty `<Canvas>` until the scene chunk arrives, and a chunk load failure trips `<ErrorBoundary>` (`canvases` drops to 0).
- In an empty vault `click --text "New Note"` resolves to the Files empty-state button, not the overlay. Use `--selector '[role=status] button'` for the graph one. Do not click any `Open Folder` button.
- Emptying the vault on disk means deleting the `.md` files. Do not remove `$TRACES_VERIFY_VAULT` itself. The watcher is bound to that directory; if the folder is deleted and recreated, writing the seeds back does not clear the overlay.
- The optional native Blood index helper (`traces-index`, `820a078`) only loads in packaged `darwin`/`arm64` builds when bundled in `resourcesPath`; isolated dev runs (`electron .`) always exercise the JS worker path.
- The graph still needs Electron. A browser tab at `:3333` draws an empty scene with no vault nodes.
