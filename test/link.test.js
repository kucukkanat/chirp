import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Messages } from '../src/transport/messages.js'
import { Session } from '../src/transport/session.js'

// Simulate one main-thread turn per worklet quantum. The channel transports
// only delayed PCM samples, including the endpoints' own speaker leakage.
function endpoint(rate, role) {
  const inbox = [],
    pending = []
  const session = new Session(
    rate,
    { role, id: role === 'host' ? 42 : 19, mode: 'messages' },
    (event) => pending.push(event),
  )
  const messages = new Messages(
    (bytes) => {
      session.local = bytes
    },
    (text) => inbox.push(text),
  )
  function tick() {
    for (const event of pending.splice(0)) {
      if (event.kind === 'end') assert.fail(event.reason)
      if (event.kind === 'data') messages.receive(event.bytes)
    }
  }
  return { session, inbox, tick, messages }
}

for (const rate of [44100, 48000]) {
  test('two-way UTF-8 over delayed audio with a lost reply at ' + rate, async () => {
    const host = endpoint(rate, 'host'),
      guest = endpoint(rate, 'guest')
    const delay = Math.round(0.018 * rate)
    const x = new Float32Array(delay),
      y = new Float32Array(delay)
    const question = 'Game? 🏒',
      answer = 'Evet, hazırım!'
    let seed = 111
    const noise = () =>
      ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.0004
    let receipts
    for (let i = 0; i < rate * 6; i++) {
      const j = i % delay,
        a = x[j],
        b = y[j]
      x[j] = host.session.step(noise() + a * 0.2 + (guest.session.received === 2 ? 0 : b * 0.07))
      y[j] = guest.session.step(noise() + b * 0.2 + a * 0.07)
      if (i % 128 === 0) {
        host.tick()
        guest.tick()
        if (host.session.received && !receipts) {
          receipts = Promise.all([host.messages.send(question), guest.messages.send(answer)])
        }
      }
    }
    assert.equal(host.session.loss, 1)
    assert.deepEqual(host.inbox, [answer])
    assert.deepEqual(guest.inbox, [question])
    assert.equal(host.messages.out, null)
    assert.equal(guest.messages.out, null)
    await receipts
  })
}
test('a blocked first band switches automatically on both devices', () => {
  const rate = 48000,
    events = []
  const a = new Session(rate, { role: 'host', mode: 'state', id: 33 }, (e) => events.push(e))
  const b = new Session(rate, { role: 'guest', mode: 'state' }, () => {})
  let seed = 5
  const noise = () =>
    ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.0004
  const x = new Float32Array(864),
    y = x.slice()
  for (let i = 0; i < rate * 10 && a.received < 3; i++) {
    const j = i % x.length,
      left = x[j],
      right = y[j]
    x[j] = a.step(noise() + right * 0.065)
    y[j] = b.step(noise() + (a.band === 0 ? 0 : left * 0.065))
  }
  assert.equal(a.received, 3)
  assert.equal(a.loss, 2)
  assert.equal(events.at(-1).stats.bandHz, 20300)
  assert.equal(b.band, 1)
  assert(events.some((e) => e.kind === 'search'))
})
test('a 14 second outage preserves both conversations and a partial delivery', async () => {
  const rate = 44100,
    a = endpoint(rate, 'host'),
    b = endpoint(rate, 'guest')
  const x = new Float32Array(794),
    y = x.slice()
  let seed = 5
  const noise = () =>
    ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.0004
  const text = 'Keep this message while the signal disappears.'
  let receipt
  for (let i = 0; i < rate * 34; i++) {
    const j = i % x.length,
      left = x[j],
      right = y[j],
      gain = i >= rate * 2 && i < rate * 16 ? 0 : 0.07
    x[j] = a.session.step(noise() + right * gain)
    y[j] = b.session.step(noise() + left * gain)
    if (i % 128 === 0) {
      a.tick()
      b.tick()
    }
    if (i === rate * 1.5) receipt = a.messages.send(text)
    if (i === rate * 15) {
      for (const peer of [a, b])
        assert.equal(peer.session.quality.snapshot(peer.session).state, 'reconnecting')
      assert(a.messages.out)
      assert.equal(b.inbox.length, 0)
    }
  }
  assert.equal(a.messages.out, null)
  assert.deepEqual(b.inbox, [text])
  assert.equal(a.session.quality.snapshot(a.session).state, 'connected')
  assert.equal(a.session.quality.history.length, 16)
  await receipt
})
test('a guest hearing probes waits for return path confirmation', () => {
  const host = endpoint(48000, 'host').session,
    guest = endpoint(48000, 'guest').session
  const x = new Float32Array(864),
    y = x.slice()
  for (let i = 0; i < 48000 * 6; i++) {
    const j = i % x.length,
      a = x[j],
      b = y[j]
    const ambient = 0.001 * Math.sin((i * Math.PI) / 240)
    x[j] = host.step(ambient + (i < 96000 ? 0 : b * 0.06))
    y[j] = guest.step(ambient + a * 0.06)
    if (i === 96000) {
      assert.equal(host.received, 0)
      assert(guest.received > 0)
      assert.equal(guest.quality.snapshot(guest).state, 'verifying')
    }
  }
  assert(host.received > 0)
  assert.equal(guest.verifying, false)
  assert.equal(guest.quality.snapshot(guest).state, 'connected')
})
test('sound hold keeps the pending message and requires explicit quieter resume', async () => {
  const a = endpoint(48000, 'host'),
    b = endpoint(48000, 'guest')
  const pending = a.messages.send('how does this work')
  const s = a.session
  const x = new Float32Array(864),
    y = x.slice()
  for (let i = 0; i < 48000 * 15; i++) {
    const j = i % x.length,
      h = x[j],
      g = y[j]
    const level = i >= 38400 && i < 48000 * 7 && !s.guard.paused ? 0.02 : 0.001
    x[j] = s.step(level * Math.sin((i * Math.PI) / 240) + (i > 48000 * 8 ? g * 0.06 : 0))
    y[j] = b.session.step(0.001 * Math.sin((i * Math.PI) / 240) + (i > 48000 * 8 ? h * 0.06 : 0))
    if (i % 128 === 0) {
      a.tick()
      b.tick()
    }
    if (i === 48000 * 8) {
      assert.equal(s.quality.snapshot(s).state, 'held')
      assert.equal(x[j], 0)
      assert(a.messages.out)
      s.guard.resume()
      s.guard.resume()
      assert.equal(s.guard.gain, 0.5)
      assert(s.guard.paused)
    }
  }
  assert.deepEqual(b.inbox, ['how does this work'])
  assert.equal(a.messages.out, null)
  await pending
})
test('chat avoids distinct interfering tones at the two receivers', async () => {
  const rate = 48000,
    host = endpoint(rate, 'host'),
    guest = endpoint(rate, 'guest')
  const x = new Float32Array(864),
    y = x.slice()
  let seed = 71,
    receipt
  const noise = () =>
    ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.0008
  for (let i = 0; i < rate * 12; i++) {
    const j = i % x.length,
      h = x[j],
      g = y[j],
      t = (i * 2 * Math.PI) / rate
    // Mix narrowband interference into PCM, regardless of which route is active.
    x[j] = host.session.step(noise() + h * 0.2 + g * 0.06 + 0.0025 * Math.sin(20400 * t))
    y[j] = guest.session.step(noise() + g * 0.2 + h * 0.06 + 0.0025 * Math.sin(21500 * t))
    if (i % 128 === 0) {
      host.tick()
      guest.tick()
      if (!receipt && !guest.session.verifying)
        receipt = Promise.all([
          host.messages.send('how does this work'),
          guest.messages.send('Mac to phone'),
        ])
    }
  }
  const q = host.session.quality.snapshot(host.session)
  assert.equal(q.bandHz, 20300)
  assert.equal(q.replyBandHz, 20600)
  assert(!q.scanning)
  assert.deepEqual(host.inbox, ['Mac to phone'])
  assert.deepEqual(guest.inbox, ['how does this work'])
  await receipt
})
