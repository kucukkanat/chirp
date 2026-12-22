// Fixed-duration, equal-amplitude probes. Never increase gain based on reception.
export const frequencies = Array.from({ length: 178 }, (_, i) => 4000 + i * 100)
export const peak = 0.02
const slot = 0.06
const marker = [4800, 7100, 5300, 6500, 4200, 5900]
const endMarker = marker.slice().reverse()
const sweep = [...frequencies, ...frequencies.slice().reverse()]
const tones = [...marker, ...sweep, ...endMarker]
export const duration = slot * tones.length
const trailer = slot * (marker.length + sweep.length)
export function generate(rate) {
  const data = new Float32Array(Math.round(rate * duration))
  tones.forEach((hz, index) => {
    const start = Math.round(rate * index * slot)
    for (let i = 0; i < rate * 0.03; i++) {
      const t = i / rate
      const edge = Math.min(1, t / 0.005, (0.03 - t) / 0.005)
      data[start + i] =
        peak * (0.5 - 0.5 * Math.cos(Math.PI * edge)) * Math.sin(2 * Math.PI * hz * t)
    }
  })
  return data
}
// Coherent 20 ms integration at the probe frequency. All tested tones are
// integer multiples of 100 Hz, so neighboring tones have orthogonal windows.
function power(x, start, rate, hz) {
  const count = Math.round(rate * 0.02),
    omega = (2 * Math.PI * hz) / rate
  const k = 2 * Math.cos(omega)
  let a = 0,
    b = 0
  for (let i = Math.round(start), end = i + count; i < end; i++) {
    const v = x[i] + k * a - b
    b = a
    a = v
  }
  return Math.max(0, (2 * (a * a + b * b - k * a * b)) / (count * count))
}
const db = (p) => 10 * Math.log10(Math.max(1e-14, p))
const rounded = (n) => Math.round(n * 10) / 10
function locate(x, rate, from, to, code) {
  let best = null,
    high = 0
  for (let s = Math.max(0, from); s <= to; s += Math.round(rate * 0.002)) {
    let score = 0,
      good = 0
    for (let i = 0; i < code.length; i++) {
      const t = s + rate * (slot * i + 0.005)
      const on = power(x, t, rate, code[i]),
        off = power(x, t + rate * 0.03, rate, code[i])
      const ratio = db(on) - db(off)
      if (on > 1e-12 && ratio >= 9) good++
      score += Math.min(40, ratio) + 0.2 * db(on)
      if (i - good >= 1) break
    }
    if (good >= 5 && score > high) {
      high = score
      best = s
    }
  }
  return best
}
export function findStart(x, rate, from, used) {
  return locate(x, rate, from, used - rate * slot * marker.length, marker)
}
export function analyze(x, rate, start) {
  const expected = start + trailer * rate
  const end = locate(
    x,
    rate,
    expected - 0.035 * rate,
    Math.min(expected + 0.035 * rate, x.length - marker.length * slot * rate),
    endMarker,
  )
  if (end === null)
    throw Error('Missing end marker. Keep both screens open and retry with the devices closer.')
  const scale = (end - start) / (rate * trailer)
  const sample = (i, hz) => {
    const t = start + rate * scale * (marker.length + i) * slot
    const on = power(x, t + 0.005 * rate, rate, hz)
    const noise = power(x, t + 0.035 * rate, rate, hz)
    const net = Math.max(0, on - noise)
    return {
      toneDbfs: rounded(db(on)),
      noiseDbfs: rounded(db(noise)),
      floorLimited: noise <= 1e-14,
      snrDb: net > 0 ? rounded(db(net) - db(noise)) : null,
    }
  }
  const bins = frequencies.map((hz, i) => {
    const up = sample(i, hz),
      down = sample(sweep.length - 1 - i, hz)
    const margin = Math.min(up.snrDb ?? -Infinity, down.snrDb ?? -Infinity)
    return {
      hz,
      up,
      down,
      marginDb: Number.isFinite(margin) ? margin : null,
      detected: margin >= 10 && Math.min(up.toneDbfs, down.toneDbfs) > -120,
    }
  })
  let clipped = 0
  for (let i = Math.round(start); i < end; i++) if (Math.abs(x[i]) >= 0.99) clipped++
  return {
    sampleRate: rate,
    clippedSamples: clipped,
    timingCorrectionMs: rounded(((end - expected) * 1000) / rate),
    bins,
  }
}
export function strongest(bins, minHz = 4000) {
  let best = null
  for (let i = 0; i <= bins.length - 12; i++) {
    const band = bins.slice(i, i + 12)
    if (band[0].hz < minHz || !band.every((b) => b.detected)) continue
    const marginDb = Math.min(...band.map((b) => b.marginDb))
    if (!best || marginDb > best.marginDb)
      best = { fromHz: band[0].hz, toHz: band.at(-1).hz, marginDb }
  }
  return best
}
