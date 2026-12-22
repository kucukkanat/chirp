import { audibleFilter } from './filters.js'
// Relative low-band RMS is a warning signal, not a sound-level meter.
export class SoundGuard {
  constructor(rate) {
    this.filter = audibleFilter[rate].map((s) => [...s, 0, 0])
    this.period = rate / 5
    this.sum = this.samples = this.windows = this.baseline = this.high = 0
  }
  unsafe(sample, active) {
    for (const f of this.filter) {
      const y = f[0] * sample + f[6]
      f[6] = f[1] * sample - f[4] * y + f[7]
      f[7] = f[2] * sample - f[5] * y
      sample = y
    }
    this.sum += sample * sample
    if (++this.samples < this.period) return false
    const p = this.sum / this.period
    this.samples = this.sum = 0
    if (++this.windows <= 3) {
      this.baseline += p / 3
      return false
    }
    if (!active) return false
    const rise = 10 * Math.log10((p + 1e-14) / (this.baseline + 1e-14))
    this.high = rise >= 6 ? this.high + 1 : 0
    return this.high >= 2
  }
}
