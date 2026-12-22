import { BANDS } from './transport/bands.js'
import { Messages } from './transport/messages.js'
import { CAPACITY } from './transport/frame.js'
export { MAX_TEXT_BYTES } from './transport/messages.js'
export { PRESETS } from './transport/bands.js'
export { CAPACITY } from './transport/frame.js'

export function isSupported() {
  return !!(
    globalThis.isSecureContext &&
    globalThis.AudioContext &&
    globalThis.AudioWorkletNode &&
    globalThis.navigator?.mediaDevices?.getUserMedia
  )
}

// Creating a link does not touch the microphone. Each link owns one audio
// context and cannot be restarted after close, even during a permission prompt.
export function createChirp(options = {}) {
  const {
    role,
    bandHz = 20400,
    replyBandHz,
    profile = 0,
    onDiagnostic,
    mode = 'messages',
    workletUrl = new URL('../docs/lib/worklet.js', import.meta.url),
    onStatus,
    onMessage,
    onState,
    onStats,
    onSearch,
    onQuality,
    onGuard,
    onListening,
  } = options
  if (!['host', 'guest'].includes(role)) throw new TypeError('Set role to host or guest.')
  if (!['messages', 'state', 'diagnostics'].includes(mode))
    throw new TypeError('Unknown link mode.')
  if (
    (replyBandHz !== undefined && (!BANDS.includes(replyBandHz) || options.bandHz === undefined)) ||
    !BANDS.includes(bandHz) ||
    ![0, 1, 2].includes(profile)
  )
    throw new RangeError('Unsupported band or profile.')
  let status = 'idle',
    ctx,
    stream,
    source,
    node,
    latestQuality,
    interruption,
    deadline
  const change = (next, reason) => {
    status = next
    onStatus?.(next, reason)
  }
  const inbox = new Messages(
    (bytes) => node.port.postMessage(bytes),
    (text) => onMessage?.(text),
  )
  const hide = () => {
    if (document.hidden) close('Page hidden.')
  }
  const leave = () => close('Page closed.')
  function close(reason = 'Closed.') {
    if (status === 'closed') return
    clearTimeout(deadline)
    clearTimeout(interruption)
    if (ctx) {
      ctx.onstatechange = null
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', leave)
      if (node) {
        node.port.onmessage = null
        node.onprocessorerror = null
        node.port.close()
        node.disconnect()
      }
      source?.disconnect()
      stream?.getTracks().forEach((track) => track.stop())
      ctx.close().catch(() => {})
    }
    inbox.close()
    change('closed', reason)
  }
  function receive({ data }) {
    if (status === 'closed') return
    if (data.kind === 'end') return close(data.reason)
    if (data.kind === 'ready') {
      clearTimeout(deadline)
      change('ready')
      return
    }
    if (data.kind === 'quality') {
      latestQuality = data.value
      onQuality?.(data.value)
      return
    }
    if (data.kind === 'guard') {
      onGuard?.(data.paused)
      return
    }
    if (data.kind === 'listening') {
      if (status === 'ready') onListening?.(data.seconds)
      return
    }
    if (data.kind === 'search') {
      onSearch?.(data.bandHz, data.replyBandHz)
      return
    }
    if (mode === 'diagnostics') {
      if (data.kind === 'peer' || data.result?.replies)
        if (status !== 'connected') change('connected')
      onDiagnostic?.(data)
      return
    }
    if (data.verified === false) {
      onStats?.(data.stats)
      return
    }
    if (status !== 'connected') change('connected')
    if (status === 'closed') return
    if (mode === 'messages') inbox.receive(data.bytes)
    else if (data.bytes.length) onState?.(data.bytes, data.stats)
    onStats?.(data.stats)
  }
  function checkOpen() {
    if (status === 'closed') throw new Error('Link closed during startup.')
  }
  async function resumeAudio() {
    let timer
    try {
      await Promise.race([
        ctx.resume(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Audio is paused. Close other audio apps and tap Retry.')),
            3000,
          )
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  async function start() {
    if (status !== 'idle') throw new Error('Create a fresh link for each session.')
    try {
      if (!isSupported())
        throw new Error('Use HTTPS or localhost in a browser with Web Audio and microphone access.')
      change('starting')
      checkOpen()
      ctx = new AudioContext({ latencyHint: 'interactive' })
      document.addEventListener('visibilitychange', hide)
      window.addEventListener('pagehide', leave)
      await resumeAudio()
      checkOpen()
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          autoGainControl: false,
          noiseSuppression: false,
          echoCancellation: false,
        },
      })
      if (status === 'closed') mic.getTracks().forEach((t) => t.stop())
      checkOpen()
      stream = mic
      if (![44100, 48000].includes(ctx.sampleRate))
        throw new Error('Use a 44.1 or 48 kHz audio route. Disconnect headphones.')
      try {
        await ctx.audioWorklet.addModule(workletUrl)
      } catch {
        throw new Error('Audio processor failed to load. Reopen this page online and retry.')
      }
      checkOpen()
      // Changing to the microphone route can suspend the context on Safari.
      if (ctx.state !== 'running') await resumeAudio()
      checkOpen()
      if (ctx.state !== 'running') throw new Error('Audio interrupted. Tap to start again.')
      const id = 1 + Math.floor(Math.random() * 255)
      source = ctx.createMediaStreamSource(stream)
      node = new AudioWorkletNode(ctx, 'chirp-v1', {
        outputChannelCount: [1],
        processorOptions: { role, id, mode, bandHz: options.bandHz, replyBandHz, profile },
      })
      node.port.onmessage = receive
      node.onprocessorerror = () => close('Audio processing failed.')
      ctx.onstatechange = () => {
        if (ctx.state === 'running') {
          clearTimeout(interruption)
          interruption = undefined
        } else if (ctx.state === 'closed') {
          close('Audio interrupted.')
        } else if (!interruption) {
          if (latestQuality) onQuality?.({ ...latestQuality, state: 'interrupted' })
          // A route change may briefly interrupt Safari after mic permission.
          // Keep the existing track and try once, never reopen the microphone.
          interruption = setTimeout(() => {
            if (ctx.state !== 'running')
              close('Audio stayed paused. Check the microphone and tap Retry.')
          }, 8000)
          ctx.resume().catch(() => {})
        }
      }
      stream.getAudioTracks()[0].onended = () => close('Microphone disconnected.')
      deadline = setTimeout(
        () =>
          close('No live microphone input. Check mute and the selected microphone, then retry.'),
        5000,
      )
      source.connect(node)
      node.connect(ctx.destination)
    } catch (err) {
      close(
        err.name === 'NotAllowedError'
          ? 'Microphone blocked. Allow microphone access in browser and system settings, then retry.'
          : err.message || err.name || 'Audio could not start.',
      )
      throw err
    }
  }
  return {
    get status() {
      return status
    },
    start,
    close,
    resumeAfterCheck() {
      if (status !== 'closed' && latestQuality?.state === 'held')
        node.port.postMessage({ kind: 'resume' })
    },
    async send(text) {
      if (mode !== 'messages' || status !== 'connected')
        throw new Error('Wait for a connected messages link.')
      return inbox.send(text)
    },
    setState(bytes) {
      if (mode !== 'state' || !node || status === 'closed')
        throw new Error('Start a state link first.')
      if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > CAPACITY)
        throw new RangeError('Expected 1–10 bytes in a Uint8Array.')
      node.port.postMessage(bytes)
    },
  }
}
