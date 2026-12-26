'use strict'
const provider = document.querySelector('#provider')
const voice = document.querySelector('#voice')
const openaiVoice = document.querySelector('#openai-voice')
const grokVoice = document.querySelector('#grok-voice')
const feedback = document.querySelector('#status')
const tools = document.querySelector('#tools')
const audio = document.querySelector('audio')
const send = (action, value = '') => window.webkit.messageHandlers.traces.postMessage(
  action === 'offer' ? {action, value, voice:openaiVoice.value} : {action, value}
)
const lifetime = new AbortController()

async function register() {
  const context = document.modelContext?.registerTool ? document.modelContext : navigator.modelContext
  if (!context?.registerTool) {
    tools.textContent = 'WebMCP unavailable in this browser.'
    return
  }
  try {
    for (const [name, key, description] of [
      ['search-notes', 'query', 'Find local notes by path. Returns names and paths only.'],
      ['open-note', 'path', 'Open an existing local note by path or unique name.']
    ]) {
      await context.registerTool({
        name, description,
        inputSchema: {type:'object', properties:{[key]:{type:'string'}}, required:[key]},
        annotations: {readOnlyHint:true, untrustedContentHint:true},
        async execute(input, options) {
          options?.signal?.throwIfAborted()
          const result = await send(name, typeof input?.[key] === 'string' ? input[key] : '')
          options?.signal?.throwIfAborted()
          return result
        }
      }, {signal:lifetime.signal})
    }
    tools.textContent = 'WebMCP · Search and open notes'
  } catch {
    lifetime.abort()
    tools.textContent = 'WebMCP registration failed.'
  }
}

const noteTools = document.querySelector('#note-tools')
const vault = {
  type:'function', name:'vault',
  description:'Request one reviewed note operation. Use exact relative paths, text for query, write content or old passage, replacement for new passage. Supply empty strings for unused fields. Delete archives.',
  parameters:{type:'object', properties:{
    operation:{type:'string',enum:['list','search','read','write','edit','delete']},
    path:{type:'string'},text:{type:'string'},replacement:{type:'string'}
  }, required:['operation','path','text','replacement']}
}
async function reviewCall(session, channel, event) {
  if (session !== current || !session.tools || event.name !== 'vault' ||
      typeof event.call_id !== 'string' || typeof event.arguments !== 'string') return
  let output = 'Request declined or unavailable.'
  if (!session.reviewing) {
    session.reviewing = true
    feedback.textContent = 'Review the request in Traces.'
    try {
      const result = await send(session.source,event.arguments)
      if (typeof result?.output === 'string') output = result.output
    } catch {
      // The panel may have closed while the user reviewed the request.
    } finally {
      session.reviewing = false
      if (current === session) feedback.textContent = 'Connected'
    }
  }
  if (current !== session) return
  try {
    channel.send(JSON.stringify({type:'conversation.item.create',item:{
      type:'function_call_output',call_id:event.call_id,output
    }}))
    channel.send(JSON.stringify({type:'response.create'}))
  } catch { stop('Disconnected') }
}

let current
function stop(message = '') {
  const session = current
  current = undefined
  if (session) {
    session.stream?.getTracks().forEach(track => track.stop())
    session.peer?.close()
    clearTimeout(session.timer)
    session.socket?.close()
    session.processor?.disconnect()
    session.context?.close().catch(() => {})
    send('stop').catch(() => {})
  }
  audio.srcObject = null
  noteTools.disabled = provider.disabled = openaiVoice.disabled = grokVoice.disabled = false
  voice.textContent = 'Start voice'
  feedback.textContent = message
}

async function toggle() {
  if (current) return stop()
  const session = current = {tools:noteTools.checked, source:provider.value === 'Grok' ? 'voice-grok' : 'voice-openai'}
  noteTools.disabled = provider.disabled = openaiVoice.disabled = grokVoice.disabled = true
  voice.textContent = 'Stop voice'
  feedback.textContent = 'Connecting…'
  try {
    const stream = await navigator.mediaDevices.getUserMedia({audio:true})
    if (current !== session) return stream.getTracks().forEach(track => track.stop())
    session.stream = stream
    if (provider.value === 'Grok') return await grok(session)
    const peer = session.peer = new RTCPeerConnection()
    peer.ontrack = event => {
      if (current === session) audio.srcObject = event.streams[0] || new MediaStream([event.track])
    }
    peer.onconnectionstatechange = () => {
      if (current !== session) return
      if (peer.connectionState === 'connected') feedback.textContent = 'Connected'
      if (['failed','closed','disconnected'].includes(peer.connectionState)) stop('Disconnected')
    }
    stream.getTracks().forEach(track => peer.addTrack(track, stream))
    const channel = peer.createDataChannel('oai-events')
    if (session.tools) {
      channel.onopen = () => {
        if (session === current) channel.send(JSON.stringify({type:'session.update',session:{type:'realtime',tools:[vault]}}))
      }
      channel.onmessage = event => {
        let data
        try { data = JSON.parse(event.data) } catch { return }
        if (data.type === 'response.function_call_arguments.done') void reviewCall(session, channel, data)
      }
    }
    await peer.setLocalDescription(await peer.createOffer())
    if (current !== session) return
    const sdp = await send('offer', peer.localDescription.sdp)
    if (current === session) await peer.setRemoteDescription({type:'answer', sdp})
  } catch {
    if (current === session) stop('Check microphone access and provider configuration.')
  }
}

function availability() {
  document.querySelector('#openai-choice').hidden = provider.value === 'Grok'
  document.querySelector('#grok-choice').hidden = provider.value !== 'Grok'
  const supported = provider.value === 'Grok' ? window.AudioContext && window.WebSocket : window.RTCPeerConnection
  voice.disabled = !(navigator.mediaDevices?.getUserMedia && supported)
  feedback.textContent = voice.disabled ? 'Voice unavailable in this browser.' : ''
}
provider.onchange = availability
voice.onclick = toggle
availability()
window.addEventListener('pagehide', () => { lifetime.abort(); stop() })
register()

function encodePCM(samples) {
  let raw = ''
  for (const sample of samples) {
    const value = Math.round(Math.min(1, Math.max(-1, sample)) * (sample < 0 ? 32768 : 32767))
    raw += String.fromCharCode(value & 255, (value >> 8) & 255)
  }
  return btoa(raw)
}

async function grok(session) {
  const ctx = session.context = new AudioContext({sampleRate:24000})
  await ctx.resume()
  if (current !== session) return
  const token = await send('grok')
  if (current !== session) return
  const socket = session.socket = new WebSocket('wss://api.x.ai/v1/realtime', ['realtime','xai-client-secret.' + token])
  const fail = () => { if (current === session) stop('Grok disconnected.') }
  socket.onclose = socket.onerror = fail
  session.timer = setTimeout(fail, 15000)
  const playing = new Set()
  let next = 0
  socket.onopen = () => {
    if (current !== session) return
    clearTimeout(session.timer)
    socket.send(JSON.stringify({type:'session.update',session:{tools:session.tools ? [vault] : [],voice:grokVoice.value,turn_detection:{type:'server_vad'}}}))
    const processor = session.processor = ctx.createScriptProcessor(4096,1,1)
    processor.onaudioprocess = event => {
      if (current === session && socket.readyState === 1 && socket.bufferedAmount < 262144) {
        socket.send(JSON.stringify({type:'input_audio_buffer.append',audio:encodePCM(event.inputBuffer.getChannelData(0))}))
      }
    }
    ctx.createMediaStreamSource(session.stream).connect(processor)
    processor.connect(ctx.destination)
    feedback.textContent = 'Connected'
  }
  socket.onmessage = event => {
    if (current !== session) return
    try {
      const data = JSON.parse(event.data)
      if (data.type === 'response.function_call_arguments.done') return void reviewCall(session, socket, data)
      if (data.type === 'error') return fail()
      if (data.type === 'input_audio_buffer.speech_started') {
        for (const source of playing) source.stop()
        playing.clear()
        next = 0
      }
      if (!['response.audio.delta','response.output_audio.delta'].includes(data.type)) return
      const bytes = Uint8Array.from(atob(data.delta), c => c.charCodeAt(0))
      const pcm = new DataView(bytes.buffer)
      const buffer = ctx.createBuffer(1, bytes.length / 2, 24000)
      const output = buffer.getChannelData(0)
      for (let i = 0; i < output.length; i++) output[i] = pcm.getInt16(i * 2, true) / 32768
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      playing.add(source)
      source.onended = () => playing.delete(source)
      next = Math.max(next, ctx.currentTime)
      source.start(next)
      next += buffer.duration
    } catch { fail() }
  }
}
