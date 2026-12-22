import { Diagnostics } from './transport/diagnostics.js'
import { Session } from './transport/session.js'
class ChirpProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const Engine = options.processorOptions.mode === 'diagnostics' ? Diagnostics : Session
    this.session = new Engine(sampleRate, options.processorOptions, (msg) =>
      this.port.postMessage(msg),
    )
    // Discard the route switch and mic gain ramp before measuring the
    // 600 ms noise floor. Never use a muted start as the reference.
    this.warmup = Math.round(sampleRate * 1.4)
    this.nextTick = sampleRate
    this.nextReport = sampleRate * 0.6
    this.port.onmessage = (e) => {
      if (e.data?.kind === 'resume') {
        if (this.session instanceof Session) this.session.guard.resume()
      } else this.session.local = e.data
    }
  }
  process(inputs, outputs) {
    const source = inputs[0][0],
      dest = outputs[0][0]
    if (source)
      for (let i = 0; i < dest.length; i++) {
        if (this.warmup > 0) {
          if (this.warmup < Math.round(sampleRate * 1.4) || source[i] !== 0) this.warmup--
          continue
        }
        dest[i] = this.session.step(source[i])
      }
    // Count actual processed samples so a stalled input never looks live.
    const s = this.session
    if (s.guest && !s.dead && !s.last && s.frame >= this.nextTick) {
      this.port.postMessage({ kind: 'listening', seconds: this.nextTick / sampleRate })
      this.nextTick += sampleRate
    }
    if (!s.dead && s.frame >= this.nextReport) {
      if (s.quality) this.port.postMessage({ kind: 'quality', value: s.quality.snapshot(s) })
      if (this.paused !== s.guard.paused) {
        this.paused = s.guard.paused
        this.port.postMessage({ kind: 'guard', paused: this.paused })
      }
      this.nextReport += sampleRate / 4
    }
    return !this.session.dead
  }
}
registerProcessor('chirp-v1', ChirpProcessor)
