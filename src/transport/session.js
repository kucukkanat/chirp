import { Routes } from './routes.js'
import { Quality } from './quality.js'
import { highPass } from '../dsp/power.js'
import { TIMEOUTS } from './bands.js'
import { Codec } from '../dsp/codec.js'
import { SoundGuard } from '../dsp/guard.js'

// One outstanding host frame. The guest replies immediately with the same
// sequence. Deadlines use sample counts, independent of UI scheduling.
export class Session {
  constructor(rate, { role, id, mode, bandHz, replyBandHz = bandHz, profile = 0 }, emit) {
    this.rate = rate
    this.guest = role === 'guest'
    this.id = id
    this.messaging = mode === 'messages'
    this.verifying = this.messaging && this.guest
    this.emit = emit
    this.filter = highPass()
    this.bands = [20400, 20300, 20600]
    this.fixed = bandHz !== undefined
    if (!this.guest && !this.fixed) this.routes = new Routes(this.bands)
    this.codecs = this.bands.map((band) => new Codec(rate, +this.guest, mode, band))
    this.band = this.fixed ? this.bands.indexOf(bandHz) : 0
    this.replyBand = this.fixed ? this.bands.indexOf(replyBandHz) : 0
    this.codec = this.codecs[this.guest ? this.replyBand : this.band]
    this.guard = new SoundGuard(rate)
    this.local = new Uint8Array()
    this.seq = -1
    this.frame = 0
    this.last = 0
    this.started = 0
    this.profile = this.initialProfile = profile
    this.quality = new Quality()
    this.misses = this.good = this.nextAttempt = 0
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
    if (this.routes) {
      const { tx, rx } = this.routes.current
      this.band = tx
      this.replyBand = rx
      this.codec = this.codecs[tx]
      if (!this.routes.locked && !this.received)
        this.emit({ kind: 'search', bandHz: this.bands[tx], replyBandHz: this.bands[rx] })
    }
    this.seq = (this.seq + 1) % 32
    this.sent = this.frame
    this.pending = true
    // An idle host acknowledges a previous guest reply. Empty probes alone
    // tell a guest nothing about the path back to the host.
    const payload =
      this.messaging && this.received && !this.local.length ? Uint8Array.of(1) : this.local
    this.codec.send(
      this.id,
      this.seq,
      payload,
      this.profile,
      this.band === this.replyBand ? undefined : this.bands[this.replyBand],
    )
  }
  receive(msg, band) {
    let rtt = null
    if (this.guest) {
      const reply = msg.replyHz === undefined ? band : this.bands.indexOf(msg.replyHz)
      if (reply < 0 || (this.fixed && (band !== this.band || reply !== this.replyBand))) return
      if (!this.last) {
        this.id = msg.id
        this.started = this.frame
      }
      if (this.id !== msg.id || msg.seq === this.seq) return
      if (this.last) {
        this.quality.gapMs = ((this.frame - this.last) * 1000) / this.rate
        const skipped = (msg.seq - this.seq + 31) % 32
        for (let i = 0; i < Math.min(16, skipped); i++) this.quality.record(false)
      }
      if (msg.input.length === 10 || (msg.input.length === 1 && msg.input[0] === 1))
        this.verifying = false
      this.band = band
      this.replyBand = reply
      this.codec = this.codecs[reply]
      this.seq = msg.seq
      this.profile = msg.m
      this.codec.send(this.id, msg.seq, this.local, msg.m)
    } else {
      if (!this.pending || msg.seq !== this.seq || msg.id !== this.id || msg.m !== this.profile)
        return
      this.routes?.record(true)
      this.pending = false
      this.streak = this.misses = 0
      if (++this.good >= 12 && this.profile > this.initialProfile) {
        this.profile--
        this.good = 0
      }
      rtt = (1000 * (this.frame - this.sent)) / this.rate
    }
    this.quality.record(true)
    this.quality.rttMs = rtt
    this.last = this.frame
    this.received++
    this.emit({
      kind: 'data',
      verified: !this.verifying,
      bytes: msg.input,
      stats: {
        bandHz: this.bands[this.band],
        replyBandHz: this.bands[this.replyBand],
        profile: this.profile,
        rttMs: rtt,
        received: this.received,
        timeouts: this.guest ? null : this.loss,
      },
    })
  }
  missedReply() {
    this.pending = false
    this.loss++
    this.misses++
    this.good = 0
    this.quality.record(false)
    // Slow down probes during outages. Never change identity, reset receipts
    // or reopen the microphone when changing bands.
    if (this.misses >= 9) this.nextAttempt = this.frame + Math.round(0.8 * this.rate)
    if (this.routes && !this.routes.locked) {
      if (this.routes.record(false) === 'empty')
        this.profile = this.profile === 2 ? this.initialProfile : this.profile + 1
      return
    }
    if (++this.streak < 3) return
    this.routes?.restart()
    this.streak = 0
    if (this.profile < 2) {
      this.profile++
      return
    }
    this.profile = this.initialProfile
  }
  step(sample) {
    if (this.dead) return 0
    this.frame++
    if (this.frame - this.started >= this.rate * 420) {
      this.finish(
        this.guest && !this.last
          ? 'Listening paused after seven minutes. Tap Retry to wait again.'
          : 'Seven-minute audio limit reached.',
      )
      return 0
    }
    if (this.guard.unsafe(sample, this.last > 0 || this.pending)) {
      // Remain muted until the caller explicitly resumes after a sound check.
      return 0
    }
    if (this.frame === this.rate * 0.6) this.emit({ kind: 'ready' })
    if (this.frame < this.rate * 0.66) return 0
    if (this.guard.paused) return this.guard.gain * this.guard.mute(this.codec)
    const x = this.filter(sample)
    if (this.guest) {
      for (let i = 0; i < this.codecs.length; i++) {
        const msg = this.codecs[i].input(x)
        if (msg) this.receive(msg, i)
      }
    } else {
      const msg = this.codecs[this.replyBand].input(x)
      if (msg) this.receive(msg, this.band)
    }
    if (!this.guest) {
      if (this.pending && this.frame - this.sent > this.rate * TIMEOUTS[this.profile])
        this.missedReply()
      if (!this.pending && this.frame >= this.nextAttempt) this.transmit()
    }
    return this.guard.gain * this.codec.output()
  }
}
