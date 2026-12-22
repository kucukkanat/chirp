import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  generate,
  findStart,
  analyze,
  strongest,
  peak,
  frequencies,
  duration,
} from '../docs/spectrum/probe.js'
for (const rate of [44100, 48000]) {
  test('two-pass spectrum with capture offset, hiss and an attenuated high end at ' + rate, () => {
    const signal = generate(rate)
    assert.equal(signal.length, Math.round(duration * rate))
    assert(signal.every((x) => Math.abs(x) <= peak + 1e-8))
    const offset = Math.round(rate * 1.133)
    let seed = 5
    const data = Float32Array.from({ length: offset + signal.length + rate }, (_, i) => {
      const j = i - offset
      const slot = Math.floor(j / (rate * 0.06)) - 6
      const hz = frequencies[slot < 178 ? slot : 355 - slot]
      const gain = hz >= 19000 ? 0 : 0.05
      const noise =
        ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 0.0004
      return noise + gain * ((signal[j] ?? 0) + 0.16 * (signal[j - 17] ?? 0))
    })
    const start = findStart(data, rate, 0, rate * 2)
    assert(start !== null && Math.abs(start - offset) < rate * 0.005)
    const { bins } = analyze(data, rate, start)
    assert.equal(bins.length, 178)
    assert.equal(bins[177].hz, 21700)
    assert.equal(bins.filter((b) => b.detected).length, 150)
    assert(strongest(bins))
    assert.equal(strongest(bins, 19000), null)
    assert.throws(() => analyze(data.slice(0, -rate * 2), rate, start), /end marker/)
  })
}
test('silence and a continuous interfering tone cannot trigger a sweep', () => {
  for (const level of [0, 0.001]) {
    const data = Float32Array.from(
      { length: 96000 },
      (_, i) => level * Math.sin((2 * Math.PI * 4800 * i) / 48000),
    )
    assert.equal(findStart(data, 48000, 0, data.length), null)
  }
})
test('a digital loopback reports a bounded estimate for zero noise', () => {
  const x = generate(48000)
  const result = analyze(x, 48000, 0)
  assert(result.bins.every((b) => b.detected && b.up.floorLimited && Number.isFinite(b.up.snrDb)))
})
test('the closing marker corrects for independent clocks', () => {
  const rate = 48000,
    offset = 13573
  const source = generate(rate * 1.00012)
  const x = new Float32Array(offset + source.length + 4800)
  x.set(source, offset)
  const start = findStart(x, rate, 0, rate)
  const result = analyze(x, rate, start)
  assert(result.timingCorrectionMs > 0)
  assert(result.bins.every((b) => b.detected))
})
