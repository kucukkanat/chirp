import test from 'node:test'
import assert from 'node:assert/strict'
import { PRESETS } from '../src/index.js'
import { Routes } from '../src/transport/routes.js'
import { Session } from '../src/transport/session.js'
import { pack, unpack } from '../src/transport/frame.js'
import { winner } from '../src/transport/diagnostics.js'

test('all 27 presets are unique and original links stay symmetric', () => {
  assert.equal(new Set(PRESETS.map((p) => JSON.stringify(p))).size, 27)
  assert(PRESETS.every((p, i) => (p.bandHz === p.replyBandHz) === i < 9))
  assert.deepEqual(PRESETS[0], { bandHz: 20600, replyBandHz: 20600, profile: 0 })
})
test('the requested reply band is covered by the frame checksum and leaves all ten bytes available', () => {
  for (const mode of ['messages', 'state'])
    for (const { replyBandHz } of PRESETS.slice(0, 3)) {
      const input = Uint8Array.from({ length: 10 }, (_, i) => i)
      const frame = pack(0, 0, 9, 3, mode, input, replyBandHz)
      assert.deepEqual(unpack(frame, 1, 0, mode), {
        id: 9,
        seq: 3,
        input,
        m: 0,
        replyHz: replyBandHz,
      })
      assert.equal(unpack(frame, 1, 0, mode === 'state' ? 'messages' : 'state'), null)
      frame[2] ^= 16
      assert.equal(unpack(frame, 1, 0, mode), null)
    }
})
test('selection prioritizes reliable replies before throughput', () => {
  const slow = { qualified: true, kbps: 0.14, replies: 20 }
  assert.equal(winner([{ qualified: true, kbps: 0.36, replies: 19 }, slow]), slow)
  const routes = new Routes([20400, 20300, 20600])
  for (let i = 0; i < 27 && !routes.locked; i++) {
    const { tx, rx } = routes.current
    routes.record(routes.round === 1 || (tx === 2 && rx === 0))
  }
  assert(routes.locked)
  assert.deepEqual(routes.current, { tx: 2, rx: 0 })
})
for (const fixed of [true, false])
  test('opposite one-way paths carry full state, fixed = ' + fixed, () => {
    const preset = fixed ? { bandHz: 20300, replyBandHz: 20600 } : {}
    const rate = 48000,
      received = [],
      replies = []
    const phone = (role, events) =>
      new Session(rate, { role, id: 7, mode: 'state', ...preset }, (e) => {
        if (e.kind === 'data') events.push(e)
      })
    const a = phone('host', received),
      b = phone('guest', replies)
    a.local = new Uint8Array(10).fill(42)
    b.local = new Uint8Array(10).fill(17)
    const x = new Float32Array(864),
      y = x.slice()
    let seed = 5
    const noise = () =>
      ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.0004
    for (let i = 0; i < rate * 20; i++) {
      const j = i % x.length,
        h = x[j],
        g = y[j]
      // Change the only working paths after the initial automatic lock.
      const swap = !fixed && i >= rate * 9
      x[j] = a.step(noise() + h * 0.2 + g * 0.06)
      y[j] = b.step(noise() + g * 0.2 + h * 0.06)
      if (a.bands[a.band] !== (swap ? 20600 : 20300)) x[j] = 0
      if (b.bands[b.replyBand] !== (swap ? 20400 : 20600)) y[j] = 0
      if (i === rate * 9) {
        assert(received.length > 10)
        assert.equal(a.bands[a.band], 20300)
        assert.equal(a.bands[a.replyBand], 20600)
        assert(fixed || a.routes.locked)
      }
    }
    assert.equal(a.bands[a.band], fixed ? 20300 : 20600)
    assert.equal(a.bands[a.replyBand], fixed ? 20600 : 20400)
    assert(fixed || a.routes.locked)
    assert.equal(received.at(-1).stats.replyBandHz, fixed ? 20600 : 20400)
    assert.deepEqual(received.at(-1).bytes, b.local)
    assert.deepEqual(replies.at(-1).bytes, a.local)
    if (fixed) assert.equal(a.loss, 0)
  })
