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
// The high nibble is CRC-covered. Original tags request a same-band
// response. Alternate tags encode the requested return frequency.
import { BANDS } from './bands.js'
const tags = { state: [10, 1, 2, 3], messages: [11, 4, 5, 6], diagnostics: [12] }
export function pack(side, profile, id, seq, mode, payload, replyHz) {
  if (!(payload instanceof Uint8Array) || payload.length > CAPACITY)
    throw new RangeError('Expected at most 10 bytes')
  const frame = new Uint8Array(FRAME_SIZE)
  frame[0] = (side << 7) | (profile << 5) | seq
  frame[1] = id
  const code = replyHz === undefined ? 0 : BANDS.indexOf(replyHz) + 1
  if (replyHz !== undefined && (!code || side || mode === 'diagnostics'))
    throw new RangeError('Invalid reply band')
  frame[2] = (tags[mode][code] << 4) | payload.length
  frame.set(payload, 3)
  const c = checksum(frame.subarray(0, 13))
  frame[13] = c >> 8
  frame[14] = c
  return frame
}
export function unpack(bytes, side, profile, mode) {
  const [header, id, tag] = bytes,
    len = tag & 15,
    code = tags[mode].indexOf(tag >> 4)
  if (
    bytes.length !== FRAME_SIZE ||
    !id ||
    header >> 7 === side ||
    ((header >> 5) & 3) !== profile ||
    len > CAPACITY ||
    code < 0 ||
    (code > 0 && side !== 1)
  )
    return null
  if (checksum(bytes.subarray(0, 13)) !== ((bytes[13] << 8) | bytes[14])) return null
  return {
    ...(code ? { replyHz: BANDS[code - 1] } : {}),
    id,
    seq: header & 31,
    input: bytes.slice(3, 3 + len),
    m: profile,
  }
}
