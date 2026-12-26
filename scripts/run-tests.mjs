import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const tests = [
  ...(process.platform === 'win32' ? [] : ['scripts/verify-runner.mjs']),
  'scripts/verify-ts-nocheck.mjs',
  'scripts/verify-shooting-star.mjs',
  'scripts/verify-proof-freshness.mjs',
  'scripts/.verify-out/scripts/verify-editor-store.js',
  'scripts/.verify-out/scripts/verify-byo-agents.js',
  'scripts/.verify-out/scripts/verify-particle-layout.js',
  'scripts/.verify-out/scripts/verify-wiki-link.js',
  'scripts/.verify-out/scripts/verify-note-stats.js',
  'scripts/.verify-out/scripts/verify-api-errors.js',
  'scripts/.verify-out/scripts/verify-ai-stream.js',
  'scripts/.verify-out/scripts/verify-vault-watcher.js',
  'scripts/.verify-out/scripts/verify-chat-settings.js',
  'scripts/.verify-out/scripts/verify-chat-providers.js',
  'scripts/.verify-out/scripts/verify-sidebar-editor.js',
  'scripts/.verify-out/scripts/verify-chatgpt-auth.js',
  'scripts/.verify-out/scripts/verify-secret-storage.js',
  'scripts/.verify-out/scripts/verify-bug-sweep.js',
  'scripts/verify-webmcp.mjs',
];

for (const testFile of tests) {
  const fullPath = path.join(root, testFile);
  const res = spawnSync(process.execPath, [fullPath], {
    cwd: root,
    stdio: 'inherit',
  });
  if (res.error) {
    console.error(`[test] Failed to run ${testFile}:`, res.error);
    process.exit(1);
  }
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}
