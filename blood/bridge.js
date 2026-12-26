'use strict'
const voice = document.querySelector('#voice')
const feedback = document.querySelector('#status')
const tools = document.querySelector('#tools')
const audio = document.querySelector('audio')
const send = (action, value = '') => window.webkit.messageHandlers.traces.postMessage({action, value})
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
        annotations: {readOnlyHint:name === 'search-notes', untrustedContentHint:true},
        async execute(input, options) {
          options?.signal?.throwIfAborted()
          const result = await send(name, input[key])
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

let current
function stop(message = '') {
  const session = current
  current = undefined
  if (session) {
    session.stream?.getTracks().forEach(track => track.stop())
    session.peer?.close()
    send('stop').catch(() => {})
  }
  audio.srcObject = null
  voice.textContent = 'Start voice'
  feedback.textContent = message
}

async function toggle() {
  if (current) return stop()
  const session = current = {}
  voice.textContent = 'Stop voice'
  feedback.textContent = 'Connecting…'
  try {
    const stream = await navigator.mediaDevices.getUserMedia({audio:true})
    if (current !== session) return stream.getTracks().forEach(track => track.stop())
    session.stream = stream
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
    peer.createDataChannel('oai-events')
    await peer.setLocalDescription(await peer.createOffer())
    if (current !== session) return
    const sdp = await send('offer', peer.localDescription.sdp)
    if (current === session) await peer.setRemoteDescription({type:'answer', sdp})
  } catch {
    if (current === session) stop('Check microphone access and OpenAI configuration.')
  }
}

if (navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection) {
  voice.disabled = false
  voice.onclick = toggle
} else feedback.textContent = 'Voice unavailable in this browser.'
window.addEventListener('pagehide', () => { lifetime.abort(); stop() })
register()
