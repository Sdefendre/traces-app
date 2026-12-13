// A developer server already owns the port. Verification must leave it alone.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'traces-runner-'));
function stub(name, body) {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

try {
  stub('ss', 'echo "LISTEN 0 128 127.0.0.1:3333 0.0.0.0:*"');
  stub('lsof', 'echo 999999');
  stub('pkill', 'touch "$SCRATCH/signalled"');
  stub('xargs', 'touch "$SCRATCH/signalled"');
  stub('pnpm', 'exit 42');
  const result = spawnSync('bash', ['scripts/run-verification.sh'], {
    env: { ...process.env, SCRATCH: dir, PATH: dir + ':' + process.env.PATH },
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(existsSync(join(dir, 'signalled')), false, 'must never signal unrelated processes');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /3333.*already taken/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('verification runner busy-port check passed');
