// Stop-and-wait in both directions. Each snapshot repeats the pending
// fragment AND the last accepted receipt. Losing either can only delay it.
export const MAX_TEXT_BYTES = 160
const SIZE = 5
export class Messages {
  constructor(write, deliver) {
    this.write = write
    this.deliver = deliver
    this.out = null
    this.id = 0
    this.ack = 0
    this.index = 0
    this.parts = []
  }
  send(text) {
    if (this.out) return Promise.reject(new Error('Wait for the previous message to arrive.'))
    if (typeof text !== 'string') return Promise.reject(new TypeError('Expected a string.'))
    const bytes = new TextEncoder().encode(text)
    if (!bytes.length || bytes.length > MAX_TEXT_BYTES)
      return Promise.reject(new RangeError('Send 1–160 UTF-8 bytes.'))
    this.id = (this.id % 255) + 1
    return new Promise((resolve, reject) => {
      this.out = { bytes, offset: 0, resolve, reject }
      this.flush()
    })
  }
  flush() {
    const packet = new Uint8Array(10)
    packet[0] = this.ack
    packet[1] = this.index
    if (this.out) {
      const { bytes, offset } = this.out
      packet[2] = this.id
      packet[3] = offset / SIZE
      packet[4] = bytes.length
      packet.set(bytes.subarray(offset, offset + SIZE), 5)
    }
    this.write(packet)
  }
  receive(packet) {
    if (packet.length !== 10) return
    const [receipt, step, id, index, length] = packet
    let dirty = false
    if (this.out && receipt === this.id && step === this.out.offset / SIZE) {
      this.out.offset += SIZE
      dirty = true
      if (this.out.offset >= this.out.bytes.length) {
        this.out.resolve()
        this.out = null
      }
    }
    if (id && length && length <= MAX_TEXT_BYTES && index * SIZE < length) {
      const fresh = id !== this.ack && index === 0
      if (fresh || (id === this.ack && index === this.index + 1 && this.length === length)) {
        if (fresh) {
          this.parts = []
          this.length = length
        }
        this.ack = id
        this.index = index
        this.parts.push(...packet.slice(5, 5 + Math.min(SIZE, length - SIZE * index)))
        this.flush()
        if (this.parts.length === length)
          this.deliver(new TextDecoder().decode(Uint8Array.from(this.parts)))
        return
      }
    }
    if (dirty) this.flush()
  }
  close() {
    this.out?.reject(new Error('Link closed before confirmation.'))
    this.out = null
  }
}
