import { createChirp, type Status, type Stats } from '@kucukkanat/chirp'
let status: Status = 'idle'
const link = createChirp({
  role: 'host',
  onStatus: (s) => (status = s),
  onStats: (stats: Stats) => console.log(stats.rttMs),
})
link.send('hello').catch(console.error)
// @ts-expect-error Invalid peer role
createChirp({ role: 'server' })
// @ts-expect-error State is bytes
link.setState('abc')
