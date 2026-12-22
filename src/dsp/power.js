// Compare like-for-like 10 ms rectangular DFT windows over the 12 carrier bins.
// The scale cancels in the ratio. Never report infinite SNR for muted input.
export function binPower(codec, samples, first) {
  let total = 0
  for (const [cos, sin] of codec.tables) {
    let a = 0,
      b = 0,
      p = first
    for (let i = 0; i < codec.size; i++) {
      a += samples[p] * cos[i]
      b += samples[p] * sin[i]
      if (++p === samples.length) p = 0
    }
    total += a * a + b * b
  }
  return total
}

export function snrDb(total, noise) {
  if (!(noise > 0 && total > noise)) return null
  return 10 * Math.log10((total - noise) / noise)
}

// A first difference reduces low-frequency room noise before decimation.
// The guard still monitors unfiltered microphone samples.
export function highPass() {
  let previous = 0
  return function filter(x) {
    const y = (x - previous) * 0.5
    previous = x
    return y
  }
}
