import { meter } from '../link-meter.js'
const signal = meter(
  () => link?.resumeAfterCheck(),
  () => $('exit').click(),
)
import { prepareHost } from '../host.js'
import { tuning, range } from '../settings.js'
import { createChirp } from '../lib/chirp.js'
import { Rink } from './physics.js'
import { offline } from '../offline.js'
offline(document.getElementById('offline'))
;('use strict')
const $ = (id) => document.getElementById(id),
  set = (id, s) => ($(id).textContent = s)
const { W, H, R, M, dt, target, clamp, Match, move, integrate, unpack, byte } = Rink
const canvas = $('rink'),
  g = canvas.getContext('2d'),
  colors = ['#ff820d', '#ff80e3']
let linkState = '',
  remotePause = false
let game = new Match(),
  side = 0,
  cpu = false,
  stage = 'menu',
  link,
  wake,
  ticket = 0,
  ending
let px = 1,
  scale = 1,
  left = 0,
  topY = 0,
  last = 0,
  acc = 0,
  local = target(180, 515, 0),
  far = target(180, 515, 0),
  pointer = null
let lastRx = 0,
  linked = 0,
  rtt = 210,
  guestHold = false,
  correction = [0, 0],
  trail = [],
  cpuAim = target(180, 85, 1),
  cpuNext = 0
let finalReceived = false,
  finishing = false,
  lastGoal = -1,
  noticeUntil = 0,
  notice = ''
const time = () => performance.now() / 1000
function size() {
  const { width: w, height: h } = canvas.getBoundingClientRect()
  px = Math.min(3, devicePixelRatio)
  canvas.width = w * px
  canvas.height = h * px
  scale = Math.min(w / (W + 26), h / (H + 26))
  left = (w - W * scale) / 2
  topY = (h - H * scale) / 2
}
new ResizeObserver(size).observe(canvas)
size()
function circle(x, y, r, fill, line, width = 2) {
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  if (fill) {
    g.fillStyle = fill
    g.fill()
  }
  if (line) {
    g.lineWidth = width
    g.strokeStyle = line
    g.stroke()
  }
}
function line(x, y, u, v, c, w = 2) {
  g.strokeStyle = c
  g.lineWidth = w
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(u, v)
  g.stroke()
}
function draw() {
  const s = game.s
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, canvas.width, canvas.height)
  g.setTransform(px * scale, 0, 0, px * scale, px * left, px * topY)
  if (side) {
    g.translate(W, H)
    g.rotate(Math.PI)
  }
  const ice = g.createLinearGradient(0, 0, 0, H)
  ice.addColorStop(0, '#48195c')
  ice.addColorStop(0.28, '#231653')
  ice.addColorStop(0.72, '#24164b')
  ice.addColorStop(1, '#45223e')
  g.lineCap = 'round'
  g.beginPath()
  g.roundRect(0, 0, W, H, 15)
  g.fillStyle = ice
  g.fill()
  g.lineWidth = 8
  g.strokeStyle = '#294563'
  g.stroke()
  g.lineWidth = 2
  g.strokeStyle = '#7798c4'
  g.stroke()
  for (let x = 15; x < W; x += 15)
    for (let y = 15; y < H; y += 15) {
      g.fillStyle = '#b9daff17'
      g.fillRect(x, y, 1.3, 1.3)
    }
  line(0, 300, 360, 300, '#779ac26b', 2)
  circle(180, 300, 59, null, '#7899c670', 2)
  circle(180, 300, 50, null, '#7899c636', 2)
  g.save()
  g.translate(180, 300)
  g.rotate(-0.27)
  for (let i = 0; i < 5; i++) {
    let x = i * 9 - 18,
      h = [5, 12, 21, 11, 5][i]
    line(x, -h, x, h, '#90b8e22e', 5)
  }
  g.restore()
  for (let i = 0; i < 2; i++) {
    const y = i ? 0 : H,
      z = i ? 1 : -1,
      c = colors[i]
    g.beginPath()
    g.arc(180, y, 89, i ? 0 : Math.PI, i ? Math.PI : 2 * Math.PI)
    g.fillStyle = c + '0a'
    g.fill()
    g.strokeStyle = c + '66'
    g.lineWidth = 2
    g.stroke()
    line(4, y + z * 168, 356, y + z * 168, c + '36')
    for (let x of [68, 292]) {
      circle(x, y + z * 168, 21, null, c + '40', 1.5)
      circle(x, y + z * 168, 3, c + '88')
    }
    line(112, y, 248, y, '#071023', 11)
    g.shadowColor = c
    g.shadowBlur = 12 * scale * px
    line(116, y - z * 4, 244, y - z * 4, c, 3)
    for (let x of [112, 248]) circle(x, y, 4, '#fff')
    g.shadowBlur = 0
    const p = s.pads[i]
    circle(p.x, p.y + 4, M + 1, '#050a18a0')
    circle(p.x, p.y, M, c + '45', c, 3)
    circle(p.x, p.y, M - 6, c + '25', c + 'aa', 1)
    circle(p.x, p.y, 13, c)
    circle(p.x - 3, p.y - 4, 5, '#ffffff3d')
  }
  const q = s.puck
  for (let j = 0; j < trail.length; j++) circle(trail[j].x, trail[j].y, 2 + j * 0.82, '#ffe29422')
  g.shadowColor = '#ffbf4a'
  g.shadowBlur = 10 * scale * px
  circle(q.x, q.y, R, '#ffcb64', '#ffefc0', 2)
  g.shadowBlur = 0
  circle(q.x, q.y, 6, '#a46719', '#ffedb0', 1.3)
  const rem = Math.ceil(Math.max(0, 300 - s.time))
  set('clock', Math.floor(rem / 60) + ':' + String(rem % 60).padStart(2, '0'))
  set('score0', s.score[0])
  set('score1', s.score[1])
}
function touch(e) {
  if (stage !== 'play') return
  const b = canvas.getBoundingClientRect(),
    x = (e.clientX - b.left - left) / scale,
    y = (e.clientY - b.top - topY) / scale
  local = side ? target(W - x, H - y + 24, 1) : target(x, y - 24, 0)
}
canvas.onpointerdown = (e) => {
  if (pointer === null) {
    pointer = e.pointerId
    canvas.setPointerCapture(pointer)
    touch(e)
  }
}
canvas.onpointermove = (e) => {
  if (pointer === e.pointerId) touch(e)
}
canvas.onlostpointercapture =
  canvas.onpointerup =
  canvas.onpointercancel =
    (e) => {
      if (pointer === e.pointerId) pointer = null
    }
function say(t) {
  $('message').hidden = !t
  set('message', t)
}
function publish() {
  if (!link) return
  let state = side
    ? [finalReceived ? 1 : 0, byte(local.x, W), byte(local.y, H), 0]
    : stage === 'play' || finishing
      ? Rink.packet(game.s)
      : [0, 128, 220, 128, 128, 128, 128, 0, 0, 44]
  if (!side && stage === 'play' && paused()) state[0] |= 16
  link.setState(Uint8Array.from(state))
}
function release() {
  ticket++
  clearTimeout(ending)
  signal.stop()
  linkState = ''
  remotePause = false
  link?.close()
  link = null
  wake?.release().catch(() => {})
  wake = null
  pointer = null
}
function closeGame(reason, done = false, failed = false) {
  const role = side ? 'Guest' : 'Host'
  $('problem').hidden = !failed
  $('help').hidden = failed
  set('retry', 'Retry as ' + role)

  release()
  stage = 'menu'
  finishing = false
  say('')
  $('panel').hidden = false
  $('choices').hidden = failed
  $('lab').hidden = false
  $('exit').hidden = true
  const [a, b] = game.s.score
  set(
    'title',
    done
      ? a === b
        ? 'Tie game'
        : a > b
          ? 'Orange wins'
          : 'Pink wins'
      : failed
        ? linked
          ? 'Link lost'
          : 'No link'
        : 'Match stopped',
  )
  set(
    'tag',
    done
      ? 'Full time · ' + a + ' – ' + b
      : failed
        ? role + ' · ' + linked + ' packets received'
        : 'Chirp • Air Hockey',
  )
  set('intro', reason)
  set('status', 'Rink closed')
  set('net', 'Audio off')
}
function finish() {
  if (finishing) return
  finishing = true
  stage = 'result'
  publish()
  if (cpu) return closeGame('Five minutes complete. Play again?', true)
  say('Full time · ' + game.s.score.join(' – '))
  ending = setTimeout(
    () =>
      closeGame(
        side ? 'Final score from orange.' : 'Final score sent. Confirmation unavailable.',
        true,
      ),
    side ? 1700 : 3000,
  )
}
function startPlay() {
  stage = 'play'
  last = time()
  acc = 0
  say('')
  set('status', cpu ? 'Practice · Orange' : side ? 'You · Pink' : 'You · Orange')
  if (cpu) set('net', 'No audio')
}
function paused() {
  return ['held', 'adapting', 'reconnecting', 'interrupted'].includes(linkState)
}
function guestUpdate(arr, age) {
  remotePause = !!(arr[0] & 16)
  const s = game.s,
    d = unpack(arr)
  if (!(arr[0] & 2)) return
  if (stage === 'wait') startPlay()
  if (stage !== 'play') return
  far = d.p
  let changed = d.score[0] !== s.score[0] || d.score[1] !== s.score[1]
  if (changed) {
    lastGoal = d.score[0] > s.score[0] ? 0 : 1
    notice = (lastGoal ? 'Pink' : 'Orange') + ' scores!'
    noticeUntil = time() + 1
  }
  s.score = d.score
  if (d.end) {
    s.time = 300
    finalReceived = true
    finish()
    return
  }
  let t = 300 - d.remaining
  if (s.time < t || s.time > t + 1.1) s.time = t
  guestHold = d.hold
  let prediction = {
    puck: d.q,
    pads: [
      { ...d.p, vx: 0, vy: 0 },
      { ...s.pads[1], vx: 0, vy: 0 },
    ],
    touch: 0,
  }
  if (!d.hold) for (let j = 0; j < Math.round(age / dt); j++) integrate(prediction, false)
  let q = s.puck,
    v = prediction.puck,
    dx = v.x - q.x,
    dy = v.y - q.y
  if (d.hold || changed || Math.hypot(dx, dy) > 54) {
    s.puck = v
    correction = [0, 0]
    trail = []
  } else {
    correction = [dx, dy]
    q.vx = v.vx
    q.vy = v.vy
  }
}
function receiveState(remote, { profile, rttMs }) {
  const now = time(),
    gap = lastRx ? now - lastRx : 0.12
  lastRx = now
  linked++
  if (side) {
    set('net', Math.round(1 / Math.max(0.05, gap)) + ' Hz')
    guestUpdate(remote, [0.115, 0.19, 0.33][profile])
  } else {
    rtt = linked === 1 ? rttMs : rtt * 0.76 + rttMs * 0.24
    set('net', Math.round(rtt) + ' ms RTT')
    if (finishing) {
      if (remote[0] === 1) closeGame('Both phones confirmed the final score.', true)
      return
    }
    if (stage === 'wait' && linked >= 3) startPlay()
    const b = target((remote[1] * W) / 255, (remote[2] * H) / 255, 1)
    game.input(b, rtt / 2000 + 0.012, gap)
  }
  publish()
}
$('retry').onclick = () => (side ? begin('join') : standby())
$('back').onclick = () => {
  $('problem').hidden = true
  $('choices').hidden = $('help').hidden = false
  set('title', 'Air Hockey')
  set('tag', 'Two players · Five minutes')
  set('intro', 'Start the guest first. Use built-in speakers and microphones on both devices.')
}
async function begin(mode) {
  release()
  const n = ticket
  game = new Match()
  side = mode === 'join' ? 1 : 0
  cpu = mode === 'cpu'
  stage = 'wait'
  linked = lastRx = 0
  cpuNext = 0
  trail = []
  guestHold = false
  noticeUntil = 0
  correction = [0, 0]
  finalReceived = finishing = false
  local = target(180, side ? 85 : 515, side)
  far = target(180, 515, 0)
  $('panel').hidden = true
  $('lab').hidden = true
  $('exit').hidden = false
  set('status', 'Connecting')
  set('net', cpu ? 'No audio' : 'Mic setup')
  say('Allow microphone access')
  navigator.wakeLock
    ?.request('screen')
    .then((w) => {
      if (n === ticket) wake = w
      else w.release()
    })
    .catch(() => {})
  if (cpu) {
    startPlay()
    return
  }
  try {
    signal.start(side ? 'guest' : 'host')
    link = createChirp({
      onQuality(q) {
        if (n !== ticket) return
        const was = paused()
        linkState = q.state
        signal.draw(q)
        if (stage === 'wait' && was && !paused()) say(side ? 'Ready · listening' : 'Finding pink…')
        if (paused()) set('net', q.state === 'adapting' ? 'Muted' : 'Searching')
        if (stage === 'wait' && paused())
          say(q.state === 'adapting' ? 'Measuring noise · Audio muted' : 'Restoring link…')
        if (!side && stage === 'play' && was !== paused()) publish()
      },
      ...tuning,
      mode: 'state',
      role: side ? 'guest' : 'host',
      onListening(seconds) {
        if (n === ticket && stage === 'wait')
          say('Ready · listening ' + seconds + 's · Start orange')
      },
      onSearch(hz) {
        if (n === ticket) say('Trying ' + range(hz))
      },
      onStatus(status, reason) {
        if (n !== ticket) return
        if (status === 'closed') closeGame(reason, finishing, !finishing)
        if (status === 'ready') say(side ? 'Ready · Start orange now' : 'Finding pink…')
      },
      onState(remote, stats) {
        if (n === ticket && stage === 'wait')
          say('Received ' + (linked + 1) + ' · ' + range(stats.bandHz))
        if (n === ticket && remote.length === (side ? 10 : 4)) receiveState(remote, stats)
      },
    })
    await link.start()
    if (n !== ticket) return
    publish()
    say('Keep still · measuring room noise…')
  } catch (e) {
    if (n === ticket)
      closeGame(
        e.name === 'NotAllowedError'
          ? 'Allow microphone access for both phones, then try again.'
          : e.message,
      )
  }
}
function tick(t) {
  let now = t / 1000,
    elapsed = clamp(now - last, 0, 0.25)
  last = now
  if (stage === 'play') {
    let s = game.s
    const stale = !cpu && (paused() || remotePause || now - lastRx > Math.max(1.1, rtt * 0.004))
    if (stale) {
      say(linkState === 'adapting' ? 'Audio muted · Clock paused' : 'Reconnecting · Clock paused')
      acc = 0
    } else {
      acc += elapsed
      while (acc >= dt) {
        acc -= dt
        if (side) {
          move(s.pads[1], local)
          move(s.pads[0], far)
          if (!guestHold) {
            integrate(s, false)
            s.puck.x += correction[0] * 0.15
            s.puck.y += correction[1] * 0.15
            correction[0] *= 0.85
            correction[1] *= 0.85
          }
          if (!guestHold || s.time > 0) s.time = Math.min(299.99, s.time + dt)
        } else {
          if (cpu) {
            if (now > cpuNext) {
              cpuNext = now + 0.115
              const q = s.puck
              cpuAim = target(
                q.x + q.vx * 0.12 + 19 * Math.sin(now * 3),
                q.y < 278 ? Math.min(247, q.y - 15) : 72,
                1,
              )
            }
            game.remote = cpuAim
          }
          game.step(local)
          if (s.time >= 300) {
            finish()
            break
          }
        }
      }
      if (stage === 'play') {
        const q = s.puck
        trail.push({ ...q })
        if (trail.length > 10) trail.shift()
        if ((s.hold && !side) || (guestHold && side)) trail = []
        if (side) say(now < noticeUntil ? notice : guestHold ? 'Face-off' : '')
        else
          say(
            s.hold
              ? s.goal < 0
                ? 'Serve in ' + Math.ceil(s.hold)
                : (s.goal ? 'Pink' : 'Orange') + ' scores!'
              : '',
          )
        publish()
      }
    }
  }
  draw()
  requestAnimationFrame(tick)
}
const standby = prepareHost(
  () => begin('host'),
  () => begin('join'),
)
$('host').onclick = standby
$('join').onclick = () => begin('join')
$('practice').onclick = () => begin('cpu')
$('exit').onclick = () => closeGame('Game ended. Start both phones again for a new match.')
$('help').onclick = () => {
  $('choices').hidden = !$('choices').hidden
  let h = $('choices').hidden
  set('help', h ? 'Back to rink' : 'How to play & save offline')
  set('title', h ? 'How to play' : 'Air Hockey')
  set(
    'intro',
    h
      ? 'Drag anywhere in your half. Your mallet sits just above your finger. Hit the gold puck through the opposite goal. Most goals in five minutes wins.'
      : 'Tap Join on pink first. When ready, tap Host on orange. Keep the phones still, 10–20 cm apart.',
  )
  set(
    'hint',
    h
      ? 'Safari → Share → Add to Home Screen. Launch both apps online until Offline ready. Try Airplane Mode before traveling. Audio stays on each phone.'
      : 'Use low volume, no headphones. Stop both phones if you hear tones.',
  )
}
document.onvisibilitychange = () => {
  if (document.hidden && stage !== 'menu')
    closeGame('Keep both screens open. Start a new match to reconnect.')
}
window.onpagehide = () => {
  if (stage !== 'menu') closeGame('Match interrupted.')
}
requestAnimationFrame(tick)
