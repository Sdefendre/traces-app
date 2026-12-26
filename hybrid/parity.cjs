// Compare complete worker responses, including edge order, weights and file sizes.
const assert = require('node:assert/strict')
const {Worker} = require('node:worker_threads')
const {once} = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hybrid-parity-'))
const workers = []
function create(helper, mode) {
  const worker = new Worker(path.resolve('main/dist/main/ipc/vault-index-worker.js'), {
    workerData: {root, helper}, env: {TRACES_INDEX_ENGINE:mode}
  })
  workers.push(worker)
}
async function compare(query, changes = []) {
  const values = await Promise.all(workers.map(async worker => {
    const reply = once(worker,'message')
    worker.postMessage({query,changes:new Map(changes)})
    const [{error,result,folders}] = await reply
    if (error) throw error
    if (folders) require('../main/dist/main/ipc/vault-parser.js').expandFolders(result,folders)
    return result
  }))
  for (const value of values.slice(1)) assert.deepEqual(value,values[0])
  return values[0]
}
async function run() {
  for (const dir of ['A','A/Nested','B']) fs.mkdirSync(path.join(root,dir))
  const write = (name,body)=>fs.writeFileSync(path.join(root,name),body)
  write('A/Index.md','[[Index]] [[B/Index.md|alias]]\nCAFÉ\0😀')
  write('A/Extra.md','[[Index]]\n~~~\n[[Missing]]\n~~~')
  write('B/Index.md','[[A/Index]]')
  write('A/Nested/Orphan.md','')
  create(undefined,'js')
  create(path.resolve('hybrid/traces-index'),'required')
  create(path.resolve('hybrid/exit-after-reply'),'auto')
  await compare(undefined)
  for (const query of ['CAFÉ','😀','\0','index','','nope','CAFÉ']) await compare(query)
  write('A/Index.md','changed')
  assert.deepEqual(await compare('café',[['A/Index.md',true]]),[])
  await compare(undefined,[['B/Index.md',false]])
  write('A/New.md','CAFÉ')
  assert.deepEqual(await compare('café',[['A/New.md',true]]),['A/New.md'])
  await compare(undefined,[['B/Index.md',true]])
  console.log('Worker graph, Unicode, invalidation, slot reuse and helper exit parity passed')
}
run().finally(async()=>{
  await Promise.all(workers.map(worker=>worker.terminate()))
  fs.rmSync(root,{recursive:true,force:true})
})
