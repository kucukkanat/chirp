'use strict'
export const Rink = (() => {
  const W = 360,
    H = 600,
    R = 12,
    M = 26,
    dt = 1 / 120
  const clamp = (n, l, h) => Math.max(l, Math.min(h, n))
  const pad = (x, y) => ({ x, y, vx: 0, vy: 0 })
  function target(x, y, i) {
    return { x: clamp(x, M, W - M), y: i ? clamp(y, M, H / 2 - M) : clamp(y, H / 2 + M, H - M) }
  }
  function move(p, to) {
    let x = to.x - p.x,
      y = to.y - p.y,
      k = Math.min(1, (930 * dt) / (Math.hypot(x, y) || 1))
    p.vx = (k * x) / dt
    p.vy = (k * y) / dt
    p.x += k * x
    p.y += k * y
  }
  function fresh() {
    return {
      pads: [pad(180, 515), pad(180, 85)],
      puck: pad(180, 300),
      score: [0, 0],
      time: 0,
      hold: 3,
      goal: -1,
      touch: 0,
    }
  }
  function clone(s) {
    return { ...s, puck: { ...s.puck }, pads: s.pads.map((p) => ({ ...p })), score: [...s.score] }
  }
  function integrate(s, goals = true) {
    const q = s.puck
    q.x += q.vx * dt
    q.y += q.vy * dt
    q.vx *= 0.99968
    q.vy *= 0.99968
    for (let i = 0; i < 2; i++) {
      let p = s.pads[i],
        x = q.x - p.x,
        y = q.y - p.y,
        d = Math.hypot(x, y)
      if (d >= R + M) continue
      let nx = d ? x / d : 0,
        ny = d ? y / d : i ? 1 : -1
      q.x = p.x + nx * (M + R + 0.01)
      q.y = p.y + ny * (M + R + 0.01)
      let rel = (q.vx - p.vx) * nx + (q.vy - p.vy) * ny
      if (rel < 0) {
        let boost = -1.87 * rel
        q.vx += boost * nx
        q.vy += boost * ny
        s.touch++
      }
    }
    for (const x of [112, 248])
      for (const y of [0, H]) {
        let a = q.x - x,
          b = q.y - y,
          d = Math.hypot(a, b) || 0.001
        if (d >= R + 4) continue
        a /= d
        b /= d
        q.x = x + a * (R + 4)
        q.y = y + b * (R + 4)
        let v = Math.min(0, a * q.vx + b * q.vy)
        q.vx -= 1.94 * v * a
        q.vy -= 1.94 * v * b
      }
    if (q.x < R || q.x > W - R) {
      q.vx = (q.x < R ? 1 : -1) * Math.abs(q.vx) * 0.975
      q.x = clamp(q.x, R, W - R)
    }
    if (q.x <= 112 || q.x >= 248) {
      if (q.y < R || q.y > H - R) {
        q.vy = (q.y < R ? 1 : -1) * Math.abs(q.vy) * 0.975
        q.y = clamp(q.y, R, H - R)
      }
    } else if (q.y <= 0 || q.y >= H) {
      if (!goals) {
        q.y = clamp(q.y, 0, H)
        q.vx = q.vy = 0
        return
      }
      s.goal = q.y <= 0 ? 0 : 1
      s.score[s.goal]++
      s.hold = 1.35
      s.puck = pad(180, 300)
      return
    }
    const speed = Math.hypot(q.vx, q.vy)
    if (speed < 25) {
      q.vx = 75
      q.vy = q.y < 300 ? 145 : -145
    } else {
      let factor = clamp(speed, 170, 660) / speed
      q.vx *= factor
      q.vy *= factor
      if (Math.abs(q.vy) < 32) q.vy = q.vy < 0 ? -32 : 32
    }
  }
  function advance(s, a, b) {
    if (s.time >= 300) return
    move(s.pads[0], a)
    move(s.pads[1], b)
    if (s.hold > 0) {
      if (s.goal !== -1) s.time = Math.min(300, s.time + dt)
      s.hold = Math.max(0, s.hold - dt)
      if (s.hold < 1e-8) {
        s.hold = 0
        const n = s.score[0] + s.score[1]
        s.puck = { x: 180, y: 300, vx: Math.cos(n * 4.32) * 127, vy: s.goal === 1 ? 238 : -238 }
        s.goal = -1
      }
    } else {
      s.time = Math.min(300, s.time + dt)
      integrate(s)
    }
    if (s.time > 300 - 1e-7) s.time = 300
  }
  // Replay the last fraction of a second when a delayed guest input arrives.
  // Committed goals and the clock are never rewound.
  class Match {
    constructor() {
      this.s = fresh()
      this.past = []
      this.remote = target(180, 85, 1)
      this.last = null
    }
    input(point, age, interval) {
      const count = Math.min(this.past.length, Math.round(clamp(age, 0, 0.18) / dt))
      let lead = clamp(age * 0.5, 0, 0.07) / Math.max(0.06, interval),
        last = this.last || point
      this.remote = target(
        point.x + clamp((point.x - last.x) * lead, -16, 16),
        point.y + clamp((point.y - last.y) * lead, -16, 16),
        1,
      )
      this.last = point
      if (!count || this.s.time >= 300 || this.s.hold > 0) return
      const start = this.past.length - count
      let replay = clone(this.past[start].s)
      for (let j = start; j < this.past.length; j++) {
        const step = this.past[j]
        step.s = clone(replay)
        advance(replay, step.a, point)
        if (replay.hold > 0) {
          this.past = []
          break
        }
      }
      replay.time = this.s.time
      this.s = replay
    }
    step(a) {
      if (!this.s.hold) this.past.push({ s: clone(this.s), a })
      if (this.past.length > 24) this.past.shift()
      advance(this.s, a, this.remote)
      if (this.s.hold > 0) this.past = []
    }
  }
  const byte = (x, max) => clamp(Math.round((x / max) * 255), 0, 255)
  function packet(s, delay) {
    let p = s.pads[0],
      q = s.puck,
      clock = Math.ceil(300 - s.time)
    return [
      (clock >> 8) | 2 | (s.hold > 0 ? 4 : 0) | (clock === 0 ? 8 : 0),
      byte(p.x, W),
      byte(p.y, H),
      byte(q.x, W),
      byte(q.y, H),
      Math.round(q.vx / 5.25) + 128,
      Math.round(q.vy / 5.25) + 128,
      ...s.score,
      clock & 255,
    ]
  }
  function unpack(arr) {
    const [flags, x, y, px, py, vx, vy, a, b, left] = arr
    return {
      p: target((x * W) / 255, (y * H) / 255, 0),
      q: { x: (px * W) / 255, y: (py * H) / 255, vx: (vx - 128) * 5.25, vy: (vy - 128) * 5.25 },
      score: [a, b],
      remaining: ((flags & 1) << 8) + left,
      hold: !!(flags & 4),
      end: !!(flags & 8),
    }
  }
  return {
    W,
    H,
    R,
    M,
    dt,
    clamp,
    target,
    fresh,
    clone,
    advance,
    move,
    integrate,
    Match,
    packet,
    unpack,
    byte,
  }
})()
