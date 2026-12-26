import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
// Run with Node in the same directory as the released app and Blood binary.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
const electron = path.resolve('Traces.app/Contents/MacOS/Traces')
const native = path.resolve('Traces Blood.app/Contents/MacOS/TracesBlood')
const hybrid = path.resolve('Hybrid.app/Contents/MacOS/Traces')

async function released() {
  const load = createRequire(path.join(process.resourcesPath, 'app.asar/package.json'))
  const { startIndex } = load('./main/dist/main/ipc/vault-file-cache.js')
  const start = process.hrtime.bigint()
  const index = startIndex(process.cwd())
  try {
    const graph = await index.graph()
    const elapsed = process.hrtime.bigint() - start
    const paths = new Map(graph.nodes.map(n => [n.id, n.path]))
    const edges = graph.edges.map(e => ({'wiki-link':'','folder-sibling':'S:','cross-folder':'B:'}[e.type]) + paths.get(e.source) + '>' + paths.get(e.target))
    const results = []
    const before = process.hrtime.bigint()
    for (let i = 0; i < 10; i++) {
      for (const q of ['CAFÉ', 'tally-17.', 'no-such-text', 'synthetic', '[[draft0]]']) results.push(await index.search(q))
    }
    const search = process.hrtime.bigint() - before
    // New terms bypass the hybrid result cache. Time them separately.
    const fresh = []
    const distinctStart = process.hrtime.bigint()
    for (let i = 0; i < 50; i++) fresh.push(await index.search('tally-' + i + '.'))
    const distinct = process.hrtime.bigint() - distinctStart
    console.error('DISTINCT',Number(distinct),JSON.stringify(fresh))
    const last = [...paths.values()].sort().at(-1)
    index.change(last, false)
    assert.equal((await index.graph()).nodes.length, graph.nodes.length - 1)
    assert.deepEqual(await index.search('restored-marker'), [])
    const refreshStart = process.hrtime.bigint()
    index.change(last, true)
    const refreshed = await index.graph()
    const hits = await index.search('restored-marker')
    const refresh = process.hrtime.bigint() - refreshStart
    const restoredPaths = new Map(refreshed.nodes.map(n => [n.id, n.path]))
    const rebuilt = refreshed.edges.map(e => ({'wiki-link':'','folder-sibling':'S:','cross-folder':'B:'}[e.type]) + restoredPaths.get(e.source) + '>' + restoredPaths.get(e.target))
    console.error('RESTORE', Number(refresh), refreshed.nodes.length)
    console.error('RESTORED',JSON.stringify(hits))
    console.error('REBUILT',JSON.stringify(rebuilt))
    console.error('INDEX', Number(elapsed), Number(search), graph.nodes.length)
    console.error('EDGES', JSON.stringify(edges))
    console.error('RESULTS', JSON.stringify(results))
  } finally { index.close() }
}

function compare(n) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'traces-synthetic-'))
  const cwd = path.join(home, 'vault')
  const edges = []
  const files = []
  const file = i => 'Set' + Math.floor(i / 32) + '/Draft' + i + '.md'
  const last = Array.from({length:n}, (_,i)=>file(i)).sort().at(-1)
  try {
    for (let i = 0; i < n; i++) {
      const target = (i + 1) % n
      // Duplicate, reciprocal, self and qualified aliases must not add graph edges.
      const extra = i === 0 ? '[[Draft1#Tasks|alias]] [[Draft0]] [[Set0/Draft1.md]]\n' :
        i === 1 ? '[[Draft0|back]]\n' : ''
      // Asymmetric indentation, longer false closers and literal tildes in prose.
      const markdown = i % 8 === 0
        ? '  ~~~lang\n[[Draft9]]\n~~~~\n[[Draft10]]\n\t~~~  \ntext ~~~ '
        : ''
      const content = (file(i) === last ? 'restored-marker\n' : '') + extra + markdown + '# Draft ' + i + '\n[[Draft' + target + ']]\n`[[Draft4]]`\n~~~\n[[Draft7]]\n~~~\n' +
        (i % 7 ? '' : 'Café\n') + 'tally-' + i % 37 + '.\n' + 'Synthetic Markdown content. '.repeat(140)
      const dest = path.join(cwd, file(i))
      fs.mkdirSync(path.dirname(dest), {recursive: true})
      fs.writeFileSync(dest, content)
      edges.push(file(i) + '>' + file(target))
      files.push([file(i), content.toLowerCase()])
    }
    const groups = new Map()
    for (const name of files.map(([name]) => name).sort()) {
      const folder = path.dirname(name)
      if (!groups.has(folder)) groups.set(folder, [])
      groups.get(folder).push(name)
    }
    const dirs = [...groups.values()]
    dirs.forEach((group, i) => {
      group.forEach((a, j) => {
        for (const b of group.slice(j + 1)) edges.push('S:' + a + '>' + b)
      })
      for (const other of dirs.slice(i + 1)) {
        for (let k = 0; k < 3; k++) edges.push('B:' + group[k] + '>' + other[k])
      }
    })
    edges.sort()
    const expected = ['café', 'tally-17.', 'no-such-text', 'synthetic', '[[draft0]]'].map(q => files.filter(([, text]) => text.includes(q)).map(([p]) => p).sort())
    const unique = Array.from({length:50},(_,i)=>files.filter(([,text])=>text.includes('tally-'+i+'.')).map(([name])=>name).sort())
    const samples = [[], [], []]
    const distinct = [[], [], []]
    for (let round = 0; round < 8; round++) {
      for (const id of [round % 3, (round+1) % 3, (round+2) % 3]) {
        const env = { HOME: home, TMPDIR: home + '/', PATH: '/usr/bin:/bin', TRACES_VAULT_DIR: cwd, TRACES_SYNTHETIC_BENCH: '1' }
        if (id === 2) env.TRACES_INDEX_ENGINE = 'required'
        if (id !== 1) env.ELECTRON_RUN_AS_NODE = '1'
        const result = spawnSync([electron,native,hybrid][id], id === 1 ? [] : [fileURLToPath(import.meta.url), '--released'], {
          cwd, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60000
        })
        if (result.status !== 0) throw result.error || Error(result.stderr.slice(0, 900))
        const lines = result.stderr.split('\n')
        const read = key => lines.find(l => l.startsWith(key + ' ')).slice(key.length + 1)
        if (id !== 1) {
          const data = read('DISTINCT')
          const cut = data.indexOf(' ')
          assert.deepEqual(JSON.parse(data.slice(cut+1)).map(hits=>hits.sort()),unique)
          if (round) distinct[id].push(Number(data.slice(0,cut))/1e6)
        }
        const [cold, warm, count] = read('INDEX').split(' ').map(Number)
        assert.equal(count, n)
        assert.deepEqual(JSON.parse(read('EDGES')).sort(), edges)
        const actual = JSON.parse(read('RESULTS'))
        assert.equal(actual.length, 50)
        actual.forEach((hits, i) => assert.deepEqual(hits.sort(), expected[i % 5]))
        const [refresh, restoredCount] = read('RESTORE').split(' ').map(Number)
        assert.equal(restoredCount,n)
        assert.deepEqual(JSON.parse(read('RESTORED')), [last])
        assert.deepEqual(JSON.parse(read('REBUILT')).sort(), edges)
        if (round) samples[id].push([cold / 1e6, warm / 1e6, refresh / 1e6])
      }
    }
    for (let id = 0; id < 3; id++) {
      if (id !== 1) console.log('DISTINCT_OK',n,id ? 'Hybrid' : 'Electron',JSON.stringify(distinct[id]))
      const median = col => samples[id].map(r => r[col]).sort((a,b) => a-b)[3]
      console.log('PARITY_OK', n, ['Electron','Blood','Hybrid'][id], 'INDEX_MS', median(0), 'SEARCH_50_MS', median(1), 'RESTORE_MS', median(2), JSON.stringify(samples[id]))
    }
  } finally { fs.rmSync(home, {recursive: true, force: true}) }
}
if (process.argv[2] === '--released') released().catch(err => { console.error(err); process.exitCode = 1 })
else for (const size of [256, 2048]) compare(size)
