import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {setTimeout as pause} from 'node:timers/promises'
import {mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'

const home = mkdtempSync(join(tmpdir(),'traces-probe-'))
const cwd = join(home,'vault')
mkdirSync(cwd)
const original = join(cwd,'Source.md')
writeFileSync(original, 'original')
const cli = resolve('fixture-cli')
let requests = 0
const server = createServer(async (req,res) => {
  assert.equal(req.url,'/api/chat')
  assert.equal(req.method,'POST')
  let body = ''
  req.setEncoding('utf8')
  for await (const chunk of req) body += chunk
  assert.deepEqual(JSON.parse(body).messages,[{role:'user',content:'synthetic café'}])
  requests++
  res.end(JSON.stringify({message:{role:'assistant',content:'loopback OK'}}))
})

async function run(phase) {
  const child = spawn(resolve('Probe'),[],{cwd,stdio:'inherit',timeout:20000,killSignal:'SIGKILL',env:{
    HOME:home,TMPDIR:home+'/',PATH:'/usr/bin:/bin',TRACES_VAULT_DIR:cwd,
    TRACES_BLOOD_PROFILE:home,TRACES_BLOOD_RECOVERY:'1',TRACES_PROBE:phase,
    TRACES_PORT:String(server.address().port),TRACES_BLOOD_CODEX_BIN:cli,
    TRACES_BLOOD_CLAUDE_BIN:cli,TRACES_BLOOD_GROK_BIN:cli
  }})
  const exit = once(child,'exit')
  if (phase === 'draft') {
    let journal
    for (let i=0;i<300 && child.exitCode === null;i++) {
      journal = readdirSync(home).find(file=>/^drafts-.*\.json$/.test(file))
      if (journal) break
      await pause(40)
    }
    child.kill('SIGKILL')
    assert.deepEqual(await exit,[null,'SIGKILL'])
    assert.ok(journal)
    assert.equal(JSON.parse(readFileSync(join(home,journal))).drafts[0].body,'unsaved café [[Target]]')
  } else assert.deepEqual(await exit,[0,null],phase)
}

try {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  await run('draft')
  assert.equal(readFileSync(original,'utf8'),'original')
  writeFileSync(original,'changed externally')
  await run('resume')
  assert.equal(readFileSync(original,'utf8'),'changed externally')
  assert.equal(readFileSync(join(cwd,'Note 2.md'),'utf8'),'unsaved café [[Target]]')
  console.log('Forced restart and conflict preservation passed')
  await run('transport')
  assert.equal(requests,1)
  console.log('Loopback Ollama and three CLI fixtures passed')
} finally {
  server.close()
  rmSync(home,{recursive:true,force:true})
}
