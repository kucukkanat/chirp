import { Codec } from '../dsp/codec.js'
import { SoundGuard } from '../dsp/guard.js'
import { highPass, binPower, snrDb } from '../dsp/power.js'
import { BANDS, TIMEOUTS, PRESETS } from './bands.js'

const trials = 20
function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b)
  const mid = Math.floor(v.length / 2)
  return !v.length ? null : v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}
export function summarize({
  bandHz,
  replyBandHz = bandHz,
  profile,
  attempts,
  elapsed,
  roundTrips,
  host,
  guest,
}) {
  const replies = roundTrips.length
  return {
    bandHz,
    replyBandHz,
    profile,
    attempts,
    replies,
    loss: 1 - replies / attempts,
    kbps: (replies * 80) / elapsed,
    rttMs: median(roundTrips),
    hostDb: median(host),
    guestDb: median(guest),
    qualified: attempts === trials && replies >= trials - 1,
  }
}
export function winner(rows) {
  return (
    rows
      .filter((r) => r.qualified)
      .sort(
        (a, b) =>
          b.replies - a.replies || b.kbps - a.kbps || a.rttMs - b.rttMs || b.bandHz - a.bandHz,
      )[0] ?? null
  )
}
function payload(index, serial) {
  const data = Uint8Array.of(index, serial, 0, 0, 0, 0, 0, 0, 0, 0)
  data[3] = serial >>> 8
  for (let i = 4; i < data.length; i++) data[i] = (serial * 73 + i * 157) ^ (serial >>> i)
  return data
}
// The guest listens across all bands, so even complete loss on one band
// needs no clock synchronization or control channel to switch to the next.
export class Diagnostics {
  constructor(rate, { role, id }, emit) {
    this.rate = rate
    this.emit = emit
    this.guest = role === 'guest'
    this.id = this.guest ? null : id
    this.guard = new SoundGuard(rate)
    this.filter = highPass()
    this.codecs = BANDS.map((hz) => new Codec(rate, +this.guest, 'diagnostics', hz))
    this.noise = BANDS.map(() => 0)
    this.window = new Float32Array(this.codecs[0].size)
    this.started = 0
    this.frame = this.last = this.serial = this.index = 0
    this.dead = false
    this.rows = []
  }
  finish(reason) {
    this.dead = true
    this.emit({ kind: 'end', reason })
    return 0
  }
  send() {
    const { profile, bandHz, replyBandHz } = PRESETS[this.index]
    const band = BANDS.indexOf(bandHz)
    this.receiveBand = BANDS.indexOf(replyBandHz)
    this.row ??= {
      bandHz,
      replyBandHz,
      profile,
      attempts: 0,
      elapsed: 0,
      roundTrips: [],
      host: [],
      guest: [],
    }
    this.sent = this.frame
    this.active = this.codecs[band]
    this.serial++
    this.active.send(this.id, this.serial % 32, payload(this.index, this.serial), profile)
    this.deadline = this.sent + this.rate * TIMEOUTS[profile]
  }
  record(msg) {
    const r = this.row
    const ms = ((this.frame - this.sent) * 1000) / this.rate
    r.elapsed += ms
    r.attempts++
    if (msg) {
      r.roundTrips.push(ms)
      r.host.push(snrDb(msg.power, this.noise[this.receiveBand]))
      r.guest.push(msg.input[2] ? msg.input[2] - 101 : null)
    }
    const result = summarize(r)
    this.emit({ kind: 'probe', result })
    // With two losses 19/20 is impossible, even if every remaining probe succeeds.
    if (r.attempts === trials || r.attempts - r.roundTrips.length >= 2) {
      this.rows.push(result)
      this.row = null
      if (++this.index === PRESETS.length) {
        const best = winner(this.rows)
        if (!best) {
          this.emit({ kind: 'complete', best: null })
          return this.finish('Scan complete.')
        }
        // Repeat the winning setting on its own band. The host still shows it
        // locally if the guest misses all three completion frames.
        this.best = best
        this.active = this.codecs[BANDS.indexOf(best.bandHz)]
        this.repeats = 3
        return this.announce()
      }
    }
    this.send()
  }
  announce() {
    const data = payload(255, 255)
    data[2] = BANDS.indexOf(this.best.replyBandHz)
    this.active.send(this.id, 31, data, this.best.profile)
    this.next = this.frame + this.active.end + Math.round(0.04 * this.rate)
    this.repeats--
  }
  reply(msg, band) {
    if (
      this.id === msg.id &&
      msg.input.length === 10 &&
      msg.input[2] < 3 &&
      msg.seq === 31 &&
      msg.input[0] === 255 &&
      msg.input[1] === 255
    ) {
      this.emit({
        kind: 'setting',
        bandHz: BANDS[band],
        replyBandHz: BANDS[msg.input[2]],
        profile: msg.m,
      })
      return this.finish('Scan complete.')
    }
    const index = msg.input[0],
      serial = msg.input[1] + 256 * msg.input[3]
    const setting = PRESETS[index]
    if (
      msg.input.length !== 10 ||
      !setting ||
      setting.bandHz !== BANDS[band] ||
      setting.profile !== msg.m ||
      serial > trials * PRESETS.length ||
      serial <= this.serial ||
      msg.seq !== serial % 32 ||
      (this.id !== null && this.id !== msg.id)
    )
      return
    this.id = msg.id
    this.serial = serial
    if (!this.last) this.started = this.frame
    this.last = this.frame
    const db = snrDb(msg.power, this.noise[band])
    const data = payload(index, serial)
    data[2] = db === null ? 0 : Math.min(255, Math.max(1, Math.round(db) + 101))
    this.active = this.codecs[BANDS.indexOf(setting.replyBandHz)]
    this.active.send(this.id, msg.seq, data, msg.m)
    this.emit({ kind: 'peer', ...setting, guestDb: db })
  }
  step(sample) {
    if (this.dead) return 0
    this.frame++
    if (this.guard.unsafe(sample, this.serial > 0)) return this.finish(this.guard.warning)
    sample = this.filter(sample)
    if (this.frame <= this.rate * 0.6) {
      this.window[(this.frame - 1) % this.window.length] = sample
      if (this.frame % this.window.length === 0)
        this.codecs.forEach((c, i) => {
          this.noise[i] += binPower(c, this.window, 0) / 60
        })
      if (this.frame === this.rate * 0.6) this.emit({ kind: 'ready' })
      return 0
    }
    if (this.guest && !this.last) {
      if (this.frame >= this.rate * 420)
        return this.finish('Listening paused after seven minutes. Start the guest again.')
    } else if (this.frame - this.started > this.rate * 390)
      return this.finish('Scan time limit reached.')
    if (this.guard.paused) return this.guard.mute(this.active)
    if (this.best) {
      if (this.frame >= this.next) {
        if (this.repeats) this.announce()
        else {
          this.emit({ kind: 'complete', best: this.best })
          return this.finish('Scan complete.')
        }
      }
      return this.active.output()
    }
    if (this.guest) {
      if (this.last && this.frame - this.last > this.rate * 35)
        return this.finish('Listening ended. Check the host results or restart both phones.')
      for (let i = 0; i < this.codecs.length; i++) {
        const msg = this.codecs[i].input(sample)
        if (msg) this.reply(msg, i)
      }
    } else {
      if (!this.row) this.send()
      const msg = this.codecs[this.receiveBand].input(sample)
      if (
        msg &&
        msg.id === this.id &&
        msg.seq === this.serial % 32 &&
        msg.m === this.row.profile &&
        msg.input.length === 10 &&
        msg.input[0] === this.index &&
        msg.input[1] + 256 * msg.input[3] === this.serial
      )
        this.record(msg)
      else if (this.frame >= this.deadline) this.record(null)
    }
    return this.dead ? 0 : (this.active?.output() ?? 0)
  }
}
