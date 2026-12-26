const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const source = require('node:fs').readFileSync(__dirname + '/bridge.js', 'utf8')

async function load({supported=true, fail=false} = {}) {
  const elements = { '#provider':{value:'OpenAI'}, '#voice':{disabled:true}, '#tools':{}, '#status':{}, audio:{} }
  const tools = new Map(), messages = []
  let stopped = 0, closed = 0, leave
  class Peer {
    addTrack() {}
    createDataChannel() {}
    createOffer() { return {sdp:'v=0'} }
    setLocalDescription(d) { this.localDescription = d }
    setRemoteDescription(d) { assert.equal(d.sdp,'answer') }
    close() { closed++ }
  }
  const context = {
    AbortController, clearTimeout, setTimeout, btoa, atob,
    document:{querySelector: key => elements[key], modelContext:supported && {
      registerTool(tool, {signal}) {
        tools.set(tool.name, tool)
        signal.addEventListener('abort', () => tools.delete(tool.name))
      }
    }},
    navigator:{mediaDevices:supported && {
      async getUserMedia() { return {getTracks: () => [{stop(){ stopped++ }}]} }
    }},
    RTCPeerConnection: Peer,
    addEventListener(name, action) { if(name === 'pagehide') leave = action },
    webkit:{messageHandlers:{traces:{async postMessage(msg) {
      messages.push(msg.action)
      if (fail) throw Error('mock')
      return msg.action === 'offer' ? 'answer' : msg.value
    }}}}
  }
  context.window = context
  vm.runInNewContext(source, context)
  await new Promise(resolve => setImmediate(resolve))
  return {context, elements, tools, messages, leave, cleanup:()=>[stopped,closed]}
}

test('tool lifecycle and explicit voice start', async () => {
  const app = await load()
  assert.deepEqual(app.messages, [])
  assert.equal(await app.tools.get('open-note').execute({path:'Demo.md'}), 'Demo.md')
  assert.equal(await app.tools.get('search-notes').execute({query:'demo'}), 'demo')
  await app.elements['#voice'].onclick()
  app.leave()
  assert.deepEqual(app.messages,['open-note','search-notes','offer','stop'])
  assert.deepEqual(app.cleanup(),[1,1])
  assert.equal(app.tools.size,0)
})
test('failed negotiation closes peer and microphone', async () => {
  const app = await load({fail:true})
  await app.elements['#voice'].onclick()
  assert.deepEqual(app.cleanup(),[1,1])
})
test('unsupported APIs stay inactive', async () => {
  const app = await load({supported:false})
  assert.equal(app.elements['#voice'].disabled,true)
  assert.equal(app.tools.size,0)
  assert.deepEqual(app.messages,[])
})

test('Grok streams little-endian PCM, interrupts playback and closes the socket', async () => {
  const app = await load()
  let socket, processor, played, stopped = false
  const sent = []
  app.context.WebSocket = class {
    constructor(url, protocols) {
      assert.equal(url, 'wss://api.x.ai/v1/realtime')
      assert.equal(protocols[0], 'realtime')
      socket = this
      this.readyState = 1
      this.bufferedAmount = 0
    }
    send(data) { sent.push(JSON.parse(data)) }
    close() { this.readyState = 3 }
  }
  app.context.AudioContext = class {
    currentTime = 0
    async resume() {}
    async close() {}
    createScriptProcessor() { return processor = {connect(){}, disconnect(){}} }
    createMediaStreamSource() { return {connect(){}} }
    createBuffer(_, n) {
      played = new Float32Array(n)
      return {getChannelData:()=>played, duration:n/24000}
    }
    createBufferSource() { return {connect(){},start(){},stop(){stopped=true}} }
  }
  app.elements['#provider'].value = 'Grok'
  await app.elements['#voice'].onclick()
  socket.onopen()
  processor.onaudioprocess({inputBuffer:{getChannelData:()=>[-1,0,1]}})
  assert.equal(sent[1].audio, Buffer.from([0,128,0,0,255,127]).toString('base64'))
  socket.onmessage({data:JSON.stringify({type:'response.audio.delta',delta:sent[1].audio})})
  assert.equal(played[0],-1)
  socket.onmessage({data:'{"type":"input_audio_buffer.speech_started"}'})
  assert.ok(stopped)
  app.leave()
  assert.equal(socket.readyState,3)
  assert.deepEqual(app.cleanup(),[1,0])
})
