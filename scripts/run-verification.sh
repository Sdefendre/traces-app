#!/usr/bin/env bash
# Runs plan.md verification steps literally; artifacts go to $SCRATCH.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRATCH="${SCRATCH:-${TMPDIR:-/tmp}/traces-verify}"
cd "$ROOT"
source "$ROOT/.cursor/skills/verify-traces/helpers/common.sh"
if port_in_use "$DEFAULT_NEXT_PORT"; then
  die "port $DEFAULT_NEXT_PORT is already taken. Stop the existing server before verifying."
fi
mkdir -p "$SCRATCH"
rm -f "$SCRATCH"/tsc.log "$SCRATCH"/tsc2.log "$SCRATCH"/build.log "$SCRATCH"/build2.log \
  "$SCRATCH"/logic.log "$SCRATCH"/launch.log "$SCRATCH"/launch-full.log \
  "$SCRATCH"/editor-store.log "$SCRATCH"/editor-store2.log "$SCRATCH"/checks.log

run_tsc() {
  local out="$1"
  {
    pnpm exec tsc --noEmit 2>&1
    local ec=$?
    if [ "$ec" -eq 0 ]; then
      echo "success: tsc --noEmit passed with zero errors"
    fi
    exit "$ec"
  } | tee "$out"
}

# Step 1 (plan): tsc twice
run_tsc "$SCRATCH/tsc.log"
run_tsc "$SCRATCH/tsc2.log"

# Step 1 continued: production build twice
pnpm build 2>&1 | tee "$SCRATCH/build.log"
pnpm build 2>&1 | tee "$SCRATCH/build2.log"

# Step 2 (plan): after build:electron, load real compiled exports
pnpm build:electron 2>&1 | tee -a "$SCRATCH/build2.log"
node scripts/verify-logic.mjs 2>&1 | tee "$SCRATCH/logic.log"
node scripts/verify-byo-runtime.mjs 2>&1 | tee "$SCRATCH/byo-runtime.log"

# Step 3: launch in a private vault and stop only this run's process groups.
(
  TRACES_VERIFY_RUN="$(mktemp -d /tmp/traces-verify-XXXXXXXX)"
  export TRACES_VERIFY_RUN TRACES_VERIFY_EVIDENCE_ROOT="$SCRATCH"
  cleanup_launch() {
    if [ -f "$TRACES_VERIFY_RUN/state.json" ]; then
      "$HELPERS_DIR/cleanup.sh"
    else
      # launch.sh stops its own children if startup fails before recording state.
      rm -rf "$TRACES_VERIFY_RUN"
    fi
  }
  trap cleanup_launch EXIT
  "$HELPERS_DIR/launch.sh" 2>&1 | tee "$SCRATCH/launch-full.log"
  "$HELPERS_DIR/doctor.sh" 2>&1 | tee "$SCRATCH/launch.log"
)

# Step 4 (plan): editor store — run twice for consistency
pnpm verify:editor 2>&1 | tee "$SCRATCH/editor-store.log"
pnpm verify:editor 2>&1 | tee "$SCRATCH/editor-store2.log"
pnpm verify:byo 2>&1 | tee "$SCRATCH/byo-agents.log"
pnpm verify:particles 2>&1 | tee "$SCRATCH/particle-layout.log"
pnpm verify:wiki-link 2>&1 | tee "$SCRATCH/wiki-link.log"
pnpm verify:note-stats 2>&1 | tee "$SCRATCH/note-stats.log"
pnpm verify:api-errors 2>&1 | tee "$SCRATCH/api-errors.log"
pnpm verify:webmcp 2>&1 | tee "$SCRATCH/webmcp.log"

# Step 5 (plan): source inspection
{
  echo "=== setRenderTick ==="
  grep -rn "setRenderTick" src/components/graph/ || echo "none"
  echo "=== creating finally ==="
  grep -n "finally" src/components/editor/EditorPanel.tsx src/components/sidebar/FileTree.tsx
  echo "=== clearChatOnClose ==="
  grep -n "clearChatOnClose" src/components/chat/ChatPanel.tsx
  echo "=== before-quit ==="
  grep -n "before-quit\|ready-to-quit" main/index.ts main/preload.ts
  echo "=== handleCloseTab await ==="
  grep -n "await handleCloseTab\|createEditorStore" src/components/editor/EditorPanel.tsx src/stores/editor-store.ts
  echo "=== tab-close-policy ==="
  grep -n "planTabClose" shared/tab-close-policy.ts
  echo "=== vault warm cache ==="
  grep -n "isWarm\|resetVaultFileCache\|coldStart" main/ipc/vault-file-cache.ts main/ipc/vault-watcher.ts
} | tee "$SCRATCH/checks.log"

echo "verification complete"
