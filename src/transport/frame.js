// Fixed-width frames keep synchronization independent of the application.
// CRC-16/CCITT-FALSE detects transmission errors. It cannot authenticate a peer.
export function checksum(bytes) {
  let c = 0xffff
  for (const byte of bytes) {
    c ^= byte << 8
    for (let i = 0; i < 8; i++) c = ((c << 1) ^ (c & 0x8000 ? 0x1021 : 0)) & 65535
  }
  return c
}
export const CAPACITY = 10
export const FRAME_SIZE = 15
export function pack(side, profile, id, seq, mode, payload) {
  if (!(payload instanceof Uint8Array) || payload.length > CAPACITY)
    throw new RangeError('Expected at most 10 bytes')
  const frame = new Uint8Array(FRAME_SIZE)
  frame[0] = (side << 7) | (profile << 5) | seq
  frame[1] = id
  frame[2] = tagFor(mode) | payload.length
  frame.set(payload, 3)
  const c = checksum(frame.subarray(0, 13))
  frame[13] = c >> 8
  frame[14] = c
  return frame
}
export function unpack(bytes, side, profile, mode) {
  const [header, id, tag] = bytes,
    len = tag & 15
  if (
    bytes.length !== FRAME_SIZE ||
    !id ||
    header >> 7 === side ||
    ((header >> 5) & 3) !== profile ||
    len > CAPACITY ||
    (tag & 240) !== tagFor(mode)
  )
    return null
  if (checksum(bytes.subarray(0, 13)) !== ((bytes[13] << 8) | bytes[14])) return null
  return { id, seq: header & 31, input: bytes.slice(3, 3 + len), m: profile }
}
const tagFor = (mode) => (mode === 'diagnostics' ? 0xc0 : mode === 'messages' ? 0xb0 : 0xa0)
