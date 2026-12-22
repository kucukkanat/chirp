import { Diagnostics } from './transport/diagnostics.js'
import { Session } from './transport/session.js'
class ChirpProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const Engine = options.processorOptions.mode === 'diagnostics' ? Diagnostics : Session
    this.session = new Engine(sampleRate, options.processorOptions, (msg) =>
      this.port.postMessage(msg),
    )
    this.port.onmessage = (e) => {
      this.session.local = e.data
    }
  }
  process(inputs, outputs) {
    const source = inputs[0][0],
      dest = outputs[0][0]
    if (source) for (let i = 0; i < dest.length; i++) dest[i] = this.session.step(source[i])
    return !this.session.dead
  }
}
registerProcessor('chirp-v1', ChirpProcessor)
