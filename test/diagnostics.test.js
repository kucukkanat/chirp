import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Diagnostics, summarize, winner } from '../src/transport/diagnostics.js'
for (const rate of [44100, 48000])
  test('scan ' + rate, () => {
    let seed = 5
    const noise = () =>
      ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.0004
    const events = [],
      peer = []
    const a = new Diagnostics(rate, { role: 'host', id: 19 }, (e) => events.push(e))
    const b = new Diagnostics(rate, { role: 'guest' }, (e) => peer.push(e))
    const x = new Float32Array(Math.round(rate * 0.018)),
      y = x.slice()
    for (let i = 0; i < rate * 310 && !a.dead; i++) {
      const j = i % x.length,
        left = x[j],
        right = y[j]
      x[j] = a.step(noise() + right * 0.065 + left * 0.2)
      y[j] = b.step(noise() + left * 0.065 + right * 0.2)
    }
    const best = events.at(-2).best
    assert.equal(best.profile, 0)
    assert(Math.abs(best.rttMs - 205) < 3)
    assert(Math.abs(best.kbps - 0.39) < 0.01)
    assert(best.hostDb > 40 && best.guestDb > 40)
    assert.deepEqual(peer.at(-2), {
      kind: 'setting',
      bandHz: best.bandHz,
      replyBandHz: best.replyBandHz,
      profile: best.profile,
    })
    assert.equal(a.rows.length, 27)
    assert(a.rows.every((r) => r.qualified))
  })
import { snrDb } from '../src/dsp/power.js'
import { createChirp } from '../src/index.js'
test('band power subtracts baseline and refuses unknown noise', () => {
  assert.equal(snrDb(101, 1), 20)
  assert.equal(snrDb(1, 0), null)
  assert.equal(snrDb(0.1, 1), null)
})
test('rate includes lost time and ranking excludes faster unreliable profiles', () => {
  const row = {
    bandHz: 20400,
    profile: 0,
    attempts: 20,
    elapsed: 4260,
    roundTrips: Array(19).fill(200),
    host: [22, 24, null],
    guest: [26],
  }
  const ok = summarize(row)
  assert.equal(ok.hostDb, 23)
  assert.equal(ok.kbps, (80 * 19) / 4260)
  assert(Math.abs(ok.loss - 0.05) < 1e-8)
  const bad = summarize({ ...row, elapsed: 3000, roundTrips: Array(18).fill(125) })
  assert(bad.kbps > ok.kbps)
  assert.equal(winner([bad]), null)
  assert.equal(winner([bad, ok]), ok)
})
test('no peer ends every preset after two timeouts without inventing a winner', () => {
  const events = []
  const host = new Diagnostics(44100, { role: 'host', id: 1 }, (e) => events.push(e))
  for (let i = 0; i < 44100 * 45 && !host.dead; i++) host.step(0)
  assert.equal(host.rows.length, 27)
  assert(
    host.rows.every(
      (r) =>
        r.loss === 1 && r.attempts === 2 && r.rttMs === null && r.hostDb === null && r.kbps === 0,
    ),
  )
  assert.deepEqual(events.at(-2), { kind: 'complete', best: null })
})
test('rejects out-of-band and unsupported profile options', () => {
  for (const bad of [
    { bandHz: 18000 },
    { profile: 3 },
    { replyBandHz: 20400 },
    { bandHz: 20300, replyBandHz: 18500 },
  ])
    assert.throws(() => createChirp({ role: 'host', ...bad }), RangeError)
})
