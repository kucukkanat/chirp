// A silent graph keeps capture active without feeding the mic to the speaker.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Float32Array(4096)
    this.offset = 0
  }
  process(inputs) {
    const x = inputs[0]?.[0]
    if (x)
      for (const v of x) {
        this.buf[this.offset++] = v
        if (this.offset === this.buf.length) {
          this.port.postMessage(this.buf, [this.buf.buffer])
          this.buf = new Float32Array(4096)
          this.offset = 0
        }
      }
    return true
  }
}
registerProcessor('spectrum-capture', Capture)
