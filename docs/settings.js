// The scan is opt-in. A link from Diagnostics carries only a public preset ID.
export const bands = [20600, 20400, 20300]
export function preset({ bandHz, profile }) {
  return 1 + bands.indexOf(bandHz) + 3 * profile
}
export function range(hz) {
  return (hz / 1000).toFixed(1) + '–' + ((hz + 1100) / 1000).toFixed(1) + ' kHz'
}
const id = Number(new URLSearchParams(location.search).get('preset'))
export const tuning =
  Number.isInteger(id) && id >= 1 && id <= 9
    ? { bandHz: bands[(id - 1) % 3], profile: Math.floor((id - 1) / 3) }
    : {}
if (tuning.bandHz)
  document.getElementById('offline').insertAdjacentText('beforebegin', 'P' + id + ' · ')
