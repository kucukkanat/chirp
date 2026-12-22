// Sweep the diagonal first, then both off-diagonals. A trial carries real
// data. Only a CRC-valid round trip counts toward a pair's score.
export class Routes {
  constructor(bands) {
    this.pairs = bands.flatMap((_, offset) =>
      bands.map((_, tx) => ({ tx, rx: (tx + offset) % bands.length })),
    )
    this.restart()
  }
  restart() {
    this.queue = [...this.pairs]
    this.scores = new Map(this.pairs.map((pair) => [pair, 0]))
    this.round = 1
    this.current = this.queue.shift()
    this.locked = false
  }
  record(ok) {
    if (this.locked) return
    if (ok) this.scores.set(this.current, this.scores.get(this.current) + 1)
    if (!this.queue.length) {
      const ranked = this.pairs.slice().sort((a, b) => this.scores.get(b) - this.scores.get(a))
      const best = this.scores.get(ranked[0])
      if (!best) {
        this.restart()
        return 'empty'
      }
      if (this.round === 3) {
        this.current = ranked[0]
        this.locked = true
        return
      }
      // Once a route cannot catch the leader, avoid further lost traffic on it.
      this.queue = ranked.filter(
        (p) => this.scores.get(p) + 3 - this.round >= best && this.scores.get(p) > 0,
      )
      this.round++
    }
    this.current = this.queue.shift()
  }
}
