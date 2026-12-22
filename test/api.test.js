import test from 'node:test'
import assert from 'node:assert/strict'
import { createChirp, isSupported } from '../src/index.js'
test('SSR import and invalid configuration', async () => {
  assert.equal(isSupported(), false)
  assert.throws(() => createChirp({ role: 'client' }))
  assert.throws(() => createChirp({ role: 'host', mode: 'other' }))
  const link = createChirp({ role: 'guest' })
  await assert.rejects(link.start(), /HTTPS/)
  assert.equal(link.status, 'closed')
  await assert.rejects(link.start(), /fresh/)
})
function mocks(t) {
  const calls = [],
    track = {
      stop() {
        calls.push('stop')
      },
    }
  let node
  const mic = { getTracks: () => [track], getAudioTracks: () => [track] }
  class Context {
    state = 'running'
    sampleRate = 48000
    audioWorklet = { addModule: async () => {} }
    async resume() {}
    async close() {
      calls.push('close')
    }
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} }
    }
  }
  class Worklet {
    constructor() {
      node = this
    }
    port = { postMessage: (b) => calls.push(b), close() {} }
    connect() {}
    disconnect() {}
  }
  for (const [key, value] of Object.entries({
    isSecureContext: true,
    window: new EventTarget(),
    document: new EventTarget(),
    AudioContext: Context,
    AudioWorkletNode: Worklet,
    navigator: { mediaDevices: { getUserMedia: async () => mic } },
  })) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
    t.after(() => {
      if (prev) Object.defineProperty(globalThis, key, prev)
      else delete globalThis[key]
    })
  }
  return { mic, calls, emit: (data) => node.port.onmessage({ data }) }
}
test('state lifecycle, typed payloads, visibility teardown', async (t) => {
  const { calls, emit } = mocks(t),
    states = [],
    seen = []
  const l = createChirp({
    role: 'host',
    mode: 'state',
    onStatus: (s) => states.push(s),
    onState: (b) => seen.push(b),
  })
  assert.throws(() => l.setState(new Uint8Array(1)))
  await l.start()
  emit({ kind: 'ready' })
  for (let bad of [[], new Uint8Array(), new Uint8Array(11)]) assert.throws(() => l.setState(bad))
  l.setState(Uint8Array.of(42))
  emit({ kind: 'data', bytes: Uint8Array.of(9) })
  await assert.rejects(l.send('text'))
  assert.equal(seen[0][0], 9)
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  l.close()
  assert.deepEqual(states, ['starting', 'ready', 'connected', 'closed'])
  assert.deepEqual(calls, [Uint8Array.of(42), 'stop', 'close'])
})
test('closing during a prompt releases late tracks', async (t) => {
  const { calls, mic } = mocks(t)
  const l = createChirp({ role: 'guest' })
  navigator.mediaDevices.getUserMedia = async () => {
    l.close()
    return mic
  }
  await assert.rejects(l.start(), /closed/)
  assert.deepEqual(calls, ['close', 'stop'])
})
test('permission denied releases the context', async (t) => {
  const { calls } = mocks(t)
  navigator.mediaDevices.getUserMedia = async () => {
    throw Error('denied')
  }
  const l = createChirp({ role: 'guest' })
  await assert.rejects(l.start(), /denied/)
  assert.deepEqual(calls, ['close'])
})
test('opening the microphone can suspend the audio context before startup', async (t) => {
  const { mic } = mocks(t)
  const Context = globalThis.AudioContext
  let ctx
  globalThis.AudioContext = class extends Context {
    constructor() {
      super()
      ctx = this
    }
    async resume() {
      this.state = 'running'
    }
  }
  navigator.mediaDevices.getUserMedia = async () => {
    ctx.state = 'suspended'
    return mic
  }
  const link = createChirp({ role: 'guest' })
  await link.start()
  assert.equal(ctx.state, 'running')
  link.close()
})
test('a guest cannot send until the host acknowledges the return path', async (t) => {
  const { calls, emit } = mocks(t)
  const peer = createChirp({ role: 'guest' })
  await peer.start()
  emit({ kind: 'ready' })
  emit({ kind: 'data', verified: false, bytes: new Uint8Array() })
  assert.equal(peer.status, 'ready')
  await assert.rejects(peer.send('hello'), /connected/)
  emit({ kind: 'data', verified: true, bytes: Uint8Array.of(1) })
  assert.equal(peer.status, 'connected')
  emit({ kind: 'quality', value: { state: 'held' } })
  peer.resumeAfterCheck()
  assert.deepEqual(calls.at(-1), { kind: 'resume' })
  peer.close()
})
