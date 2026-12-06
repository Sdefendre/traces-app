import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const check = fileURLToPath(new URL('./check-ts-nocheck.mjs', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'traces-ts-nocheck-'));

try {
  const cases = [
    ['lowercase.ts', '// @ts-nocheck — explanation', 1],
    ['uppercase.tsx', '\n  // @TS-NOCHECK', 2],
    ['mixed.mts', '/// @ts-NoCheck: explanation', 1],
    ['disabled.cts', '/* eslint-disable */\n// @ts-nocheck', 2],
    ['checked-js.js', '// @ts-nocheck', 1],
    ['lookalike.ts', '// @ts-nocheck-example', 0],
    ['block.ts', '/* @ts-nocheck */', 0],
    ['after-code.ts', 'export {};\n// @ts-nocheck', 0],
  ];

  const paths = cases.map(([name, source]) => {
    const path = join(directory, name);
    writeFileSync(path, `${source}\nexport {};\n`);
    return path;
  });

  const result = spawnSync(process.execPath, [check, ...paths], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(
    result.stderr.trim().split('\n'),
    cases.flatMap(([, , line], index) => line
      ? [`${paths[index]}:${line}: Remove @ts-nocheck and fix the underlying type errors.`]
      : []),
  );
  const allowedPaths = paths.filter((_, index) => cases[index][2] === 0);
  assert.equal(spawnSync(process.execPath, [check, ...allowedPaths]).status, 0);
} finally {
  rmSync(directory, { recursive: true });
}

console.log('ts-nocheck verification passed');
