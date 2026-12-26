const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const edit = (id, text) => ({id, text:text ?? '', active:text !== null})
const search = (query, ...edits) => ({edits, query, search:true, folders:[], roots:[]})
const requests = [
  search('é',edit(0,'café\n[[Demo]]'), edit(1,'two')),
  search('',edit(0,null)),
  search('two',edit(1,'updated')),
  {...search(''), search:false, folders:[[0,1,2],[3]], roots:[[0,1,2],[3]]}
]
const input = requests.map(r => {
  const edits = r.edits.map(({id,text,active})=>({id,size:Buffer.byteLength(text),active}))
  return JSON.stringify({...r,edits})+'\n'+r.edits.map(e=>e.text).join('')
}).join('')
const output = execFileSync('./traces-index',[],{input,encoding:'utf8',timeout:5000})
assert.deepEqual(output.trim().split('\n').map(s=>JSON.parse(s)), [[0],[1],[],[0,1,0,2,1,2,0,3]])
