// The host observes reply deadlines. The guest can only infer missing host
// frames from sequence gaps. Keep these separate from bidirectional SNR.
export class Quality {
  constructor() {
    this.history = []
    this.rttMs = null
    this.gapMs = null
  }
  record(ok) {
    this.history.push(ok)
    if (this.history.length > 16) this.history.shift()
  }
  snapshot(s) {
    const ageMs = s.last ? (1000 * (s.frame - s.last)) / s.rate : null
    const delivery = this.history.length
      ? this.history.filter(Boolean).length / this.history.length
      : null
    const late = ageMs !== null && ageMs > [1100, 1500, 2200][s.profile]
    let state
    if (s.guard.held) state = 'held'
    else if (s.guard.paused) state = 'adapting'
    else if (!s.last) state = s.guest ? 'listening' : 'searching'
    else if (late || s.misses >= 2) state = 'reconnecting'
    else if (s.verifying) state = 'verifying'
    else if (delivery < 0.85 || s.misses) state = 'weak'
    else state = 'connected'
    return {
      state,
      ageMs,
      delivery,
      history: this.history.slice(),
      rttMs: this.rttMs,
      gapMs: this.gapMs,
      bandHz: s.bands[s.band],
      replyBandHz: s.bands[s.replyBand],
      scanning: !!s.routes && !s.routes.locked,
      profile: s.profile,
      received: s.received,
      noiseChangeDb: s.guard.rise,
    }
  }
}
