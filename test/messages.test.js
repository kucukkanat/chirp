import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Messages } from '../src/transport/messages.js'
function pair() {
  const a = [],
    b = [],
    toA = [],
    toB = []
  const left = new Messages(
    (x) => toB.push(x),
    (m) => a.push(m),
  )
  const right = new Messages(
    (x) => toA.push(x),
    (m) => b.push(m),
  )
  return { left, right, a, b, toA, toB }
}
for (const text of [
  'Hi!',
  'Do you hear me? 🏒',
  'é'.repeat(80),
  'a'.repeat(159) + '!',
  '🐣'.repeat(40),
  '\u0000<>',
]) {
  test(
    'reassemble ' + JSON.stringify(text.slice(0, 8)) + ' with duplicates and missing receipts',
    async () => {
      const { left, right, b, toA, toB } = pair()
      const sent = left.send(text)
      while (toB.length) {
        let fragment = toB.shift()
        right.receive(fragment)
        right.receive(fragment)
        if (fragment[2] === 0) continue
        assert.equal(toA.length, 1)
        // Worklet repeats the same ack until a new fragment arrives.
        const ack = toA.shift()
        left.receive(ack)
        left.receive(ack)
      }
      await sent
      assert.deepEqual(b, [text])
    },
  )
}
test('concurrent bidirectional messages and ID rollover', async () => {
  const { left, right, a, b, toA, toB } = pair()
  for (let i = 0; i < 270; i++) {
    const sent = Promise.all([left.send('🧡' + i), right.send('ping ' + i)])
    while (toA.length || toB.length) {
      if (toA.length) left.receive(toA.pop())
      if (toB.length) right.receive(toB.pop())
    }
    await sent
    assert.equal(b[i], '🧡' + i)
    assert.equal(a[i], 'ping ' + i)
  }
})
test('input limits, backpressure and abort', async () => {
  const { left } = pair()
  for (let v of ['', false, '🪐'.repeat(41)]) await assert.rejects(left.send(v))
  let pending = left.send('wait')
  await assert.rejects(left.send('busy'), /previous/)
  left.close()
  await assert.rejects(pending, /confirmation/)
})
