import { highPass } from '../dsp/power.js'
import { TIMEOUTS } from './bands.js'
import { Codec } from '../dsp/codec.js'
import { SoundGuard } from '../dsp/guard.js'

// One outstanding host frame. The guest replies immediately with the same
// sequence. Deadlines use sample counts, independent of UI scheduling.
export class Session {
  constructor(rate, { role, id, mode, bandHz, profile = 0 }, emit) {
    this.rate = rate
    this.guest = role === 'guest'
    this.id = id
    this.emit = emit
    this.filter = highPass()
    this.bands = bandHz === undefined ? [20400, 20300, 20600] : [bandHz]
    this.codecs = this.bands.map((band) => new Codec(rate, +this.guest, mode, band))
    this.codec = this.codecs[0]
    this.band = 0
    this.guard = new SoundGuard(rate)
    this.local = new Uint8Array()
    this.seq = -1
    this.frame = 0
    this.last = 0
    this.started = 0
    this.profile = profile
    this.pending = false
    this.dead = false
    this.loss = 0
    this.streak = 0
    this.received = 0
  }
  finish(reason) {
    this.dead = true
    this.emit({ kind: 'end', reason })
  }
  transmit() {
    this.seq = (this.seq + 1) % 32
    this.sent = this.frame
    this.pending = true
    this.codec.send(this.id, this.seq, this.local, this.profile)
  }
  receive(msg, band) {
    let rtt = null
    if (this.guest) {
      if (!this.last) {
        this.id = msg.id
        this.started = this.frame
      }
      if (this.id !== msg.id || msg.seq === this.seq) return
      this.band = band
      this.codec = this.codecs[band]
      this.seq = msg.seq
      this.profile = msg.m
      this.codec.send(this.id, msg.seq, this.local, msg.m)
    } else {
      if (!this.pending || msg.seq !== this.seq || msg.id !== this.id || msg.m !== this.profile)
        return
      this.pending = false
      this.streak = 0
      rtt = (1000 * (this.frame - this.sent)) / this.rate
    }
    this.last = this.frame
    this.received++
    this.emit({
      kind: 'data',
      bytes: msg.input,
      stats: {
        bandHz: this.bands[this.band],
        profile: this.profile,
        rttMs: rtt,
        received: this.received,
        timeouts: this.guest ? null : this.loss,
      },
    })
  }
  step(sample) {
    if (this.dead) return 0
    this.frame++
    if (this.guard.unsafe(sample, this.last > 0 || this.pending)) {
      this.finish(this.guard.warning)
      return 0
    }
    if (this.frame === this.rate * 0.6) this.emit({ kind: 'ready' })
    if (this.frame < this.rate * 0.66) return 0
    const x = this.filter(sample)
    if (this.guest) {
      for (let i = 0; i < this.codecs.length; i++) {
        const msg = this.codecs[i].input(x)
        if (msg) this.receive(msg, i)
      }
    } else {
      const msg = this.codec.input(x)
      if (msg) this.receive(msg, this.band)
    }
    if (this.frame - this.started >= this.rate * 420) {
      this.finish(
        this.guest && !this.last
          ? 'Listening paused after seven minutes. Tap Retry to wait again.'
          : 'Seven-minute audio limit reached.',
      )
      return 0
    }
    if (this.last && this.frame - this.last > this.rate * 10) {
      this.finish('Signal lost for 10 s after ' + this.received + ' packets.')
      return 0
    }
    if (!this.guest && !this.dead) {
      if (this.pending && this.frame - this.sent > this.rate * TIMEOUTS[this.profile]) {
        this.pending = false
        this.loss++
        if (++this.streak >= 3) {
          if (this.profile === 2) {
            if (!this.last && this.band + 1 < this.codecs.length) {
              this.codec = this.codecs[++this.band]
              this.profile = 0
              this.streak = 0
              this.emit({ kind: 'search', bandHz: this.bands[this.band] })
            } else
              this.finish(
                this.last
                  ? 'Lost replies after ' + this.received + ' packets.'
                  : 'No replies on ' +
                      this.bands.length +
                      ' tested band(s). Start the guest first. Check audio routing or run Diagnostics.',
              )
          } else {
            this.profile++
            this.streak = 0
          }
        }
      }
      if (!this.pending && !this.dead) this.transmit()
    }
    return this.dead ? 0 : this.codec.output()
  }
}
