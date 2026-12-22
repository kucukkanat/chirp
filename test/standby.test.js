import test from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../src/transport/session.js'
import { Diagnostics } from '../src/transport/diagnostics.js'

for (const Engine of [Session, Diagnostics]) {
  test(Engine.name + ' separates guest standby from active and lost-peer deadlines', () => {
    const events = []
    const rate = 48000
    const guest = new Engine(rate, { role: 'guest', mode: 'state' }, (e) => events.push(e))
    guest.frame = rate * 410
    assert.equal(guest.step(0), 0)
    assert.equal(guest.dead, false)
    const msg = { id: 1, seq: 1, m: 0, input: new Uint8Array(10) }
    if (Engine === Session) guest.receive(msg, 0)
    else {
      msg.input[1] = 1
      guest.reply(msg, 0)
    }
    guest.frame += rate * 10
    guest.last = guest.frame
    guest.step(0)
    assert.equal(guest.dead, false)
    guest.frame += rate * 36
    guest.step(0)
    if (Engine === Session) {
      assert(!guest.dead)
      assert.equal(guest.quality.snapshot(guest).state, 'reconnecting')
    } else {
      assert(guest.dead)
      assert.match(events.at(-1).reason, /Listening ended/)
    }
  })
  test(Engine.name + ' caps unattended guest listening', () => {
    const guest = new Engine(44100, { role: 'guest', mode: 'messages' }, () => {})
    guest.frame = 44100 * 420 - 1
    assert.equal(guest.step(0), 0)
    assert(guest.dead)
  })
}
test('worklet discards muted input and mic startup before calibration, then guards audio', async () => {
  globalThis.sampleRate = 48000
  const events = []
  let Processor
  globalThis.AudioWorkletProcessor = class {
    port = { postMessage: (event) => events.push(event) }
  }
  globalThis.registerProcessor = (_, type) => {
    Processor = type
  }
  await import('../src/worklet.js')
  const host = new Processor({ processorOptions: { role: 'host', mode: 'state', id: 3 } })
  function feed(seconds, level) {
    const src = Float32Array.from({ length: 480 }, (_, i) => level * Math.sin((i * Math.PI) / 24))
    let sent = false
    for (let n = 0; n < seconds * 100; n++) {
      const out = new Float32Array(480)
      if (!host.process([[src]], [[out]])) break
      sent ||= out.some(Boolean)
    }
    return sent
  }
  assert.equal(feed(0.75, 0), false)
  assert.equal(feed(0.8, 0.00001), false)
  assert.equal(feed(1.21, 0.001), false)
  assert.equal(events.filter((e) => e.kind === 'ready').length, 1)
  assert.equal(feed(0.6, 0.001), true)
  assert(!host.session.dead)
  feed(0.6, 0.01)
  assert(!host.session.dead)
  assert(host.session.guard.paused)
  assert.equal(feed(0.6, 0.01), false)
  feed(1.2, 0.01)
  assert(!host.session.guard.paused)
  assert(events.some((e) => e.kind === 'quality' && e.value.state === 'adapting'))
})
