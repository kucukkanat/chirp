import { PRESETS } from './lib/chirp.js'
export function preset({ bandHz, replyBandHz = bandHz, profile }) {
  return (
    1 +
    PRESETS.findIndex(
      (p) => p.bandHz === bandHz && p.replyBandHz === replyBandHz && p.profile === profile,
    )
  )
}
export function range(hz) {
  return (hz / 1000).toFixed(1) + '–' + ((hz + 1100) / 1000).toFixed(1) + ' kHz'
}
const id = Number(new URLSearchParams(location.search).get('preset'))
export const tuning = PRESETS[id - 1] ?? {}
if (tuning.bandHz)
  document.getElementById('offline').insertAdjacentText('beforebegin', 'P' + id + ' · ')
