// Run after pnpm build:electron. Only writes generated notes in a new temporary directory.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const files = require('../main/dist/main/ipc/file-system.js');
const { startIndex, resetVaultFileCache } = require('../main/dist/main/ipc/vault-file-cache.js');
const { parseVault } = require('../main/dist/main/ipc/vault-parser.js');
const queries = ['the', 'bLOODpilot', 'absentXYZ', '[['];
const elapsed = async fn => {
  const start = performance.now();
  await fn();
  return performance.now() - start;
};
async function median(fn) {
  await fn();
  const samples = [];
  for (let i = 0; i < 7; i++) samples.push(await elapsed(fn));
  return samples.sort((a, b) => a - b)[3];
}

for (const mib of [16, 64, 128]) {
  const root = await mkdtemp(path.join(tmpdir(), 'traces-index-'));
  try {
    files.setVaultRoot(root);
    const raw = new Map();
    for (let i = 0; i < mib * 256; i++) {
      const name = 'vault/group' + Math.floor(i / 8) + '/note' + i + '.md';
      const text = ('The task ' + i + ' [[note' + (i + 1) + '|next]]\n`[[skip]]`\n~~~\n[[skip]]\n~~~\n')
        .repeat(8).padEnd(4086, 'x') + (i % 4 ? 'checkpoint' : 'BloodPilot');
      raw.set(name, text);
      if (i % 8 === 0) await mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await writeFile(path.join(root, name), text);
    }
    const paths = [...raw.keys()].sort();
    const memory = () => queries.map(q => {
      const needle = q.toLowerCase();
      return paths.filter(p => raw.get(p).toLowerCase().includes(needle));
    });
    const expected = memory();
    const search = async () => {
      const results = [];
      for (const query of queries) results.push(await files.searchFiles(query));
      return results;
    };
    let result;
    const disk = await elapsed(async () => { result = await search(); });
    assert.deepEqual(result, expected);
    let index;
    const cold = await elapsed(async () => {
      index = startIndex(root);
      result = await search();
    });
    assert.deepEqual(result, expected);
    const warm = await median(search);
    const uncached = await median(memory);
    const name = paths[0];
    let version = 0;
    const edit = await median(async () => {
      const token = 'update-' + ++version;
      const content = token.padEnd(4096, 'z');
      await files.writeFile(name, content);
      raw.set(name, content);
      assert.deepEqual(await files.searchFiles(token), [name]);
    });
    assert.deepEqual(await search(), memory());
    console.log('BENCH', JSON.stringify({ mib, disk, cold, warm, uncached, edit }));
    if (mib === 16) {
      const full = () => parseVault(root, paths, raw);
      assert.deepEqual(await index.graph(), await full());
      const reparse = await median(full);
      const worker = await median(() => index.graph());
      const editGraph = await median(async () => {
        const content = ('[[note1]] update-' + ++version).padEnd(4096, 'z');
        raw.set(name, content);
        await files.writeFile(name, content);
        await index.graph();
      });
      assert.deepEqual(await index.graph(), await full());
      console.log('GRAPH', JSON.stringify({ reparse, worker, editGraph }));
    }
  } finally {
    resetVaultFileCache();
    await rm(root, { recursive: true, force: true });
  }
}
