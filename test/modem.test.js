import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Codec } from '../src/dsp/codec.js'
import { Session } from '../src/transport/session.js'
import { checksum, pack, unpack } from '../src/transport/frame.js'
test('CCITT reference and every one-bit error', () => {
  assert.equal(checksum(new TextEncoder().encode('123456789')), 0x29b1)
  const p = pack(0, 1, 152, 30, 'messages', new Uint8Array([0, 2, 254]))
  assert.deepEqual([...unpack(p, 1, 1, 'messages').input], [0, 2, 254])
  for (let i = 0; i < 120; i++) {
    const bad = p.slice()
    bad[i >> 3] ^= 1 << (i % 8)
    assert.equal(unpack(bad, 1, 1, 'messages'), null)
  }
  for (const args of [
    [0, 1, 'messages'],
    [1, 2, 'messages'],
    [1, 1, 'state'],
  ])
    assert.equal(unpack(p, ...args), null)
})
const rng = () => {
  let seed = 321
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 4294967296 - 0.5
  }
}
for (let rate of [44100, 48000]) {
  for (let side of [0, 1])
    for (let profile of [0, 1, 2])
      test('noisy echoes ' + [rate, side, profile], () => {
        const rand = rng(),
          a = new Codec(rate, side),
          b = new Codec(rate, 1 - side)
        for (let j = 0; j < 12; j++) {
          let payload = Uint8Array.from({ length: 10 }, () => Math.floor((rand() + 0.5) * 256))
          a.send(7, j, payload, profile)
          let x = new Float32Array(a.end + 900),
            got = []
          for (let i = 0; i < x.length; i++) {
            x[i] = a.output()
            const result = b.input(0.05 * x[i] + 0.009 * (x[i - 25] || 0) + 0.0004 * rand())
            if (result) got.push(result)
          }
          assert.deepEqual(got, [{ id: 7, seq: j, m: profile, input: payload }])
        }
      })
  for (let ppm of [-80, 80])
    test('mixed rates and clock drift ' + [rate, ppm], () => {
      const other = rate === 48000 ? 44100 : 48000
      const a = new Codec(rate, 0),
        b = new Codec(other, 1)
      for (let m of [0, 1, 2]) {
        const bytes = new Uint8Array([12, 98, 1, 49, 231, 3, 33, 0, 66, 8])
        a.send(5, 2, bytes, m)
        const x = Float32Array.from({ length: a.end + 800 }, () => a.output()),
          got = []
        for (let i = 0; i < (x.length * other) / rate; i++) {
          let t = ((i * rate) / other) * (1 + ppm / 1e6),
            y = 0
          for (let k = Math.floor(t) - 32; k <= t + 32; k++) {
            const d = Math.PI * (k - t)
            y += (x[k] || 0) * (d ? Math.sin(d) / d : 1) * (0.5 + 0.5 * Math.cos(d / 33))
          }
          const p = b.input(y)
          if (p) got.push(p)
        }
        assert.deepEqual(got, [{ id: 5, seq: 2, m, input: bytes }])
      }
    })
  for (const drop of [false, true])
    test('round trip and adaptive mute ' + [rate, drop], () => {
      const rand = rng(),
        events = []
      const a = new Session(rate, { role: 'host', mode: 'state', id: 7 }, (e) => events.push(e)),
        b = new Session(rate, { role: 'guest', mode: 'state', id: 1 }, () => {})
      a.local = Uint8Array.of(5)
      b.local = Uint8Array.of(42)
      let d = Math.round(0.018 * rate),
        x = new Float32Array(d),
        y = new Float32Array(d)
      for (let i = 0; i < rate * (drop ? 9 : 6); i++) {
        let j = i % d,
          tx = x[j],
          ty = y[j]
        x[j] = a.step((drop && a.profile === 0 ? 0 : ty * 0.06) + tx * 0.25 + rand() * 0.00045)
        y[j] = b.step(tx * 0.06 + ty * 0.25 + rand() * 0.00045)
      }
      assert.equal(a.profile, Number(drop))
      assert.equal(a.loss, drop ? 9 : 0)
      assert(a.received >= 8)
      assert.equal(events.at(-1).bytes[0], 42)
      assert(Math.abs(events.at(-1).stats.rttMs - (drop ? 345 : 205)) < 4)
      for (let i = 0; i < rate && !a.dead; i++) a.step(rand() * 0.01)
      assert(a.guard.paused && !a.dead)
    })
}
