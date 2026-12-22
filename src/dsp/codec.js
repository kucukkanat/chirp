import { binPower } from './power.js'
import { sections } from './filters.js'
import { pack, unpack, FRAME_SIZE } from '../transport/frame.js'
const tau = 2 * Math.PI
const ramp = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)))
// Live link. Each packet starts with a known multitone symbol that also
// provides timing and a phase reference. Subsequent symbols carry 24 bits.
export class Codec {
  constructor(r, side, mode = 'state', bandHz = 20400) {
    if (!sections[r]) throw new RangeError('Expected 44100 or 48000 Hz')
    this.mode = mode
    this.blocks = FRAME_SIZE / 3
    this.r = r
    this.side = side
    this.L = Math.round(0.014 * r)
    this.stride = Math.round(r / 6000)
    this.start = Math.round(0.002 * r)
    this.size = Math.round(0.01 * r)
    this.tables = []
    this.drift = []
    for (let k = 0; k < 12; k++) {
      let c = new Float32Array(this.L),
        s = new Float32Array(this.L)
      for (let i = 0; i < this.L; i++) {
        let z = (tau * (bandHz + k * 100) * i) / r
        c[i] = Math.cos(z)
        s[i] = Math.sin(z)
      }
      this.tables.push([c, s])
      this.drift.push(tau * (bandHz + k * 100) * (this.L / r - 0.014))
    }
    this.window = Float32Array.from(
      { length: this.L },
      (_, i) => 0.026 * ramp(Math.min(i, this.L - 1 - i) / (0.0019 * r)),
    )
    this.out = new Float32Array(21 * this.L)
    this.history = new Float32Array(24 * this.L)
    this.time = 0
    this.end = 0
    this.pos = 0
    this.coeff = sections[r].map((s) => [...s, 0, 0])
    this.a = new Float64Array(12)
    this.b = new Float64Array(12)
    this.val = new Float64Array(FRAME_SIZE * 8)
    this.waiting = []
    this.lock = 0
    const d = this.stride
    this.c = Float64Array.from({ length: d }, (_, j) => Math.cos((tau * (bandHz + 550) * j) / r))
    this.s = Float64Array.from({ length: d }, (_, j) => -Math.sin((tau * (bandHz + 550) * j) / r))
    const n = (this.N = Math.floor(this.L / d))
    this.re = new Float64Array(n)
    this.im = new Float64Array(n)
    this.refR = new Float64Array(n)
    this.refI = new Float64Array(n)
    this.refEnergy = 0
    this.idx = 0
    this.u = 0
    this.v = 0
    this.symbol(0, side ^ 1, 0, 0)
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < d; j++) {
        this.refR[i] += this.c[j] * this.out[i * d + j]
        this.refI[i] += this.s[j] * this.out[i * d + j]
      }
      this.refEnergy += this.refR[i] ** 2 + this.refI[i] ** 2
    }
    this.top = 0
    this.when = -1
    this.energy = 0
  }
  symbol(j, side, mode, bits, phases = null) {
    const n = this.L,
      offset = j * n
    this.out.fill(0, offset, offset + n)
    for (let k = 0; k < 12; k++) {
      let shift = 0
      if (j) {
        if (mode === 0) shift = (bits >>> (2 * k)) & 3
        else {
          let index = ((j - 1) % 2) * 12 + (mode === 2 && (j - 1) % 4 >= 2 ? (k + 5) % 12 : k)
          shift = ((bits >>> index) & 1) * 2
        }
      }
      if (phases) shift = phases[k] = (phases[k] + shift) & 3
      const a = ((side ? -1 : 1) * Math.PI * k * k) / 12 + (shift * Math.PI) / 2 + j * this.drift[k]
      const c = Math.cos(a),
        s = Math.sin(a),
        [u, v] = this.tables[k]
      for (let i = 0; i < n; i++) this.out[offset + i] += c * u[i] - s * v[i]
    }
    for (let i = 0; i < n; i++) this.out[offset + i] *= this.window[i]
  }
  send(id, seq, input, m, replyHz) {
    const bytes = pack(this.side, m, id, seq, this.mode, input, replyHz)
    const phases = new Uint8Array(12),
      per = 1 << m
    this.symbol(0, this.side, m, 0)
    let j = 1
    for (let i = 0; i < bytes.length; i += 3) {
      const bits = bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2]
      for (let a = 0; a < per; a++) this.symbol(j++, this.side, m, bits, phases)
    }
    this.pos = 0
    this.end = j * this.L
  }
  unpack(m) {
    let bytes = []
    for (let o = 0; o < this.blocks * 24; o += 24) {
      let word = 0
      for (let i = 0; i < 24; i++) if (this.val[o + i] < 0) word |= 1 << i
      bytes.push(word >> 16, (word >> 8) & 255, word & 255)
    }
    return unpack(Uint8Array.from(bytes), this.side, m, this.mode)
  }
  output() {
    let x = this.pos < this.end ? this.out[this.pos++] : 0
    for (let j = 0; j < this.coeff.length; j++) {
      let f = this.coeff[j],
        y = f[0] * x + f[6]
      f[6] = f[1] * x - f[4] * y + f[7]
      f[7] = f[2] * x - f[5] * y
      x = y
    }
    return x
  }
  // Correlate the downsampled complex envelope with the opposite role’s reference.
  match() {
    const n = this.N,
      d = this.stride,
      i = this.idx
    this.energy += this.u * this.u + this.v * this.v - this.re[i] ** 2 - this.im[i] ** 2
    this.re[i] = this.u
    this.im[i] = this.v
    this.u = this.v = 0
    this.idx = (i + 1) % n
    if (this.time < this.lock || this.energy < 1e-10) return
    let a = 0,
      b = 0,
      k = this.idx
    for (let j = 0; j < n; j++) {
      a += this.re[k] * this.refR[j] + this.im[k] * this.refI[j]
      b += this.im[k] * this.refR[j] - this.re[k] * this.refI[j]
      if (++k === n) k = 0
    }
    let corr = (a * a + b * b) / (this.energy * this.refEnergy)
    if (corr > 0.31 && corr > this.top) {
      this.top = corr
      this.when = this.time
    }
    if (this.top && this.time - this.when > 0.0016 * this.r) {
      let start = this.when - n * d
      if (start >= 0 && this.waiting.length < 10) this.waiting.push({ start, m: 0 })
      this.top = 0
    }
  }
  // Compare adjacent symbols to remove fixed channel phase. Compensate for
  // fractional symbol rounding across 44.1/48 kHz devices.
  decode(start, m) {
    const L = this.L,
      h = this.history,
      H = h.length
    this.val.fill(0)
    const cnt = this.blocks,
      per = 1 << m
    for (let j = 0; j <= cnt * per; j++) {
      const off = Math.floor((j - 1) / per) * 24
      let first = (start + j * L + this.start) % H
      for (let k = 0; k < 12; k++) {
        let [u, v] = this.tables[k],
          a = 0,
          b = 0,
          p = first
        for (let i = this.start; i < this.start + this.size; i++) {
          a += h[p] * u[i]
          b -= h[p] * v[i]
          if (++p === H) p = 0
        }
        if (!j) {
          this.a[k] = a
          this.b[k] = b
          continue
        }
        const u0 = a * this.a[k] + b * this.b[k],
          v0 = b * this.a[k] - a * this.b[k],
          angle = this.drift[k]
        this.a[k] = a
        this.b[k] = b
        const re = u0 * Math.cos(angle) + v0 * Math.sin(angle),
          im = v0 * Math.cos(angle) - u0 * Math.sin(angle)
        if (!m) {
          let q = Math.abs(re) > Math.abs(im) ? (re < 0 ? 2 : 0) : im < 0 ? 3 : 1
          this.val[off + k * 2] = q & 1 ? -1 : 1
          this.val[off + k * 2 + 1] = q & 2 ? -1 : 1
        } else this.val[off + ((j - 1) % 2) * 12 + ((j - 1) % per >= 2 ? (k + 5) % 12 : k)] += re
      }
    }
    return this.unpack(m)
  }
  input(x) {
    const i = this.time % this.stride
    this.u += x * this.c[i]
    this.v += x * this.s[i]
    this.history[this.time % this.history.length] = x
    this.time++
    if (i + 1 !== this.stride) return
    this.match()
    for (let j = this.waiting.length - 1; j >= 0; j--) {
      let w = this.waiting[j]
      if (this.time < w.start + (1 + this.blocks * (1 << w.m)) * this.L) continue
      let msg = this.decode(w.start, w.m)
      if (++w.m > 2) this.waiting.splice(j, 1)
      if (msg) {
        if (this.mode === 'diagnostics') {
          const count = 1 + this.blocks * (1 << msg.m)
          let power = 0
          for (let j = 0; j < count; j++)
            power += binPower(
              this,
              this.history,
              (w.start + j * this.L + this.start) % this.history.length,
            )
          msg.power = power / count
        }
        this.waiting.length = 0
        this.top = 0
        this.lock = this.time + 0.005 * this.r
        return msg
      }
    }
  }
}
