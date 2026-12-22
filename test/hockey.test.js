import test from 'node:test'
import assert from 'node:assert/strict'
import { Rink } from '../docs/hockey/physics.js'
test('five minutes, packet round trip, goals, impacts, replay', () => {
  const { Match, advance, dt, packet, unpack, target } = Rink
  const a = target(180, 515, 0),
    b = target(180, 85, 1)
  let m = new Match()
  for (let i = 0; i < 360; i++) m.step(a)
  assert.equal(m.s.time, 0)
  m.s.puck = { x: 180, y: 1, vx: 0, vy: -300 }
  m.step(a)
  assert.deepEqual(m.s.score, [1, 0])
  m.s.hold = 0
  m.s.puck = { x: 160, y: 485, vx: 0, vy: 350 }
  m.step(a)
  assert(m.s.puck.vy < 0)
  m.s.puck = { x: 13, y: 180, vx: -150, vy: 0 }
  m.step(a)
  assert(m.s.puck.vx > 0)
  m = new Match()
  for (let i = 0; i < 36360; i++) {
    if (i % 18 === 0)
      m.input(target(180 + 150 * Math.sin(i / 23), 100 + 90 * Math.sin(i / 37), 1), 0.115, 0.15)
    m.step(target(180 + 147 * Math.cos(i / 32), 470 + 90 * Math.sin(i / 22), 0))
    assert(Number.isFinite(m.s.puck.vx + m.s.puck.vy + m.s.puck.x + m.s.puck.y))
    if (i === 36358) assert(m.s.time < 300)
  }
  assert.equal(m.s.time, 300)
  assert.deepEqual(unpack(packet(m.s)).score, m.s.score)
  assert(unpack(packet(m.s)).end)
  console.log('5-minute match', m.s.score, 'contacts', m.s.touch)
})
