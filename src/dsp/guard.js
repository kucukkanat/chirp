import { audibleFilter } from './filters.js'

const difference = (power, reference) => 10 * Math.log10((power + 1e-14) / (reference + 1e-14))

// Relative power below the modem band. This cannot measure sound pressure
// or guarantee inaudibility. Never compensate by increasing output gain.
export class SoundGuard {
  constructor(rate) {
    this.filter = audibleFilter[rate].map((s) => [...s, 0, 0])
    this.period = rate / 5
    this.fadeLength = Math.round(rate * 0.004)
    this.sum = this.samples = this.windows = this.baseline = this.high = 0
    this.paused = false
    this.rechecks = []
    this.floor = []
    this.rise = 0
    this.held = false
    this.gain = 1
  }
  get warning() {
    return 'Sound repeatedly rose during transmission. Audio stopped. Check speaker volume and stop both devices if you heard tones.'
  }
  mute(codec) {
    if (!codec) return 0
    if (this.fade > 0) return codec.output() * (--this.fade / this.fadeLength)
    codec.pos = codec.end
    return 0
  }
  resume() {
    if (!this.held) return
    this.held = false
    this.gain *= 0.5
    this.rechecks.length = this.floor.length = this.high = 0
    this.pauseStart = this.windows
    this.samples = this.sum = 0
  }
  unsafe(sample, active) {
    if (this.held) return false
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
    this.rise = difference(p, this.baseline)
    if (this.paused) {
      // Discard the first 400 ms for output buffering and room echoes.
      if (this.windows - this.pauseStart <= 2) return false
      this.floor.push(p)
      if (this.floor.length < 5) return false
      const sorted = this.floor.slice().sort((a, b) => a - b)
      this.floor.shift()
      // Keep listening if an announcement or other transient is still varying.
      if (difference(sorted[3], sorted[1]) > 4) return false
      const ambient = sorted[2]
      if (difference(ambient, this.baseline) < 3) {
        this.rechecks = this.rechecks.filter((t) => this.windows - t < 75)
        this.rechecks.push(this.windows)
        if (this.rechecks.length >= 3) {
          this.held = true
          return true
        }
      }
      this.baseline = ambient
      this.high = 0
      this.paused = false
      return false
    }
    if (!active) {
      this.baseline += 0.18 * (p - this.baseline)
      this.high = 0
      return false
    }
    // Follow gentle changes, but never train on a sudden jump while sending.
    this.high = this.rise >= 6 ? this.high + 1 : 0
    if (!this.high) this.baseline += 0.06 * (p - this.baseline)
    if (this.high >= 2) {
      this.paused = true
      this.fade = this.fadeLength
      this.pauseStart = this.windows
      this.floor.length = 0
    }
    return false
  }
}
