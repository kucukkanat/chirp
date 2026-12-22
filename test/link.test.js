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
