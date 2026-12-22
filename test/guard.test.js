import test from 'node:test'
import assert from 'node:assert/strict'
import { SoundGuard } from '../src/dsp/guard.js'

function room() {
  const rate = 48000,
    guard = new SoundGuard(rate)
  let frame = 0
  function feed(windows, level, active = true) {
    for (let i = 0; i < (windows * rate) / 5; i++) {
      const t = (2 * Math.PI * frame++) / rate
      if (guard.unsafe(level * (Math.sin(t * 90) + 0.4 * Math.sin(t * 175)), active)) return true
    }
    return false
  }
  feed(3, 0.001, false)
  return { guard, feed }
}
test('follows gradual engine rumble and ignores a single transient', () => {
  const { guard, feed } = room()
  for (let n = 0; n < 160; n++) {
    feed(1, 0.001 * (1 + n / 40))
    assert(!guard.paused)
  }
  feed(1, 0.1)
  feed(2, 0.005)
  assert(!guard.paused)
})
test('a sustained noise step mutes output before sampling a fresh floor', () => {
  const { guard, feed } = room()
  const initial = guard.baseline
  feed(2, 0.01)
  assert(guard.paused)
  assert.equal(guard.baseline, initial)
  feed(6, 0.01)
  assert(guard.paused)
  assert(!feed(2, 0.01))
  assert(!guard.paused)
  assert(guard.baseline > initial * 90)
})
test('repeated increases that vanish during mute still stop the session', () => {
  const { guard, feed } = room()
  for (let n = 1; n <= 3; n++) {
    feed(2, 0.01)
    assert(guard.paused)
    assert.equal(feed(7, 0.001), n === 3)
  }
})
