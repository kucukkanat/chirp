import { meter } from '../link-meter.js'
const signal = meter(
  () => link?.resumeAfterCheck(),
  () => $('end').click(),
)
import { prepareHost } from '../host.js'
import { tuning, range } from '../settings.js'
import { createChirp, MAX_TEXT_BYTES } from '../lib/chirp.js'
import { offline } from '../offline.js'
const $ = (id) => document.getElementById(id)
offline($('offline'))
const draft = $('text'),
  thread = $('thread')
let holding = false,
  lastRole,
  received,
  link,
  connected = false,
  busy = false,
  echo = false,
  session = 0
function controls() {
  let len = new TextEncoder().encode(draft.value).length
  $('counter').textContent = len + ' / ' + MAX_TEXT_BYTES + ' bytes'
  $('send').disabled = !connected || busy || !draft.value.trim() || len > MAX_TEXT_BYTES
  draft.disabled = !connected
}
function bubble(text, mine) {
  const item = document.createElement('div')
  item.className = mine ? 'bubble mine' : 'bubble'
  item.textContent = text
  const receipt = document.createElement('div')
  receipt.className = 'receipt'
  item.append(receipt)
  thread.append(item)
  thread.scrollTop = thread.scrollHeight
  return receipt
}
function reset(reason, failed = false) {
  session++
  signal.stop()
  holding = false
  connected = busy = echo = false
  link?.close()
  link = null
  if (!failed) thread.querySelectorAll('.bubble').forEach((el) => el.remove())
  $('setup').hidden = failed
  $('problem').hidden = !failed
  if (failed) {
    $('reason').textContent = reason
    $('retry').textContent = 'Retry as ' + lastRole
    thread.scrollTop = 0
  }
  $('end').hidden = true
  $('status').textContent = failed
    ? lastRole + ' · ' + received + ' packets received'
    : 'Choose a role'
  $('notice').textContent =
    (failed ? '' : reason) +
    ' No history is saved. Use low volume. Nearby devices can read messages.'
  controls()
}
async function start(role) {
  lastRole = role
  received = 0
  $('problem').hidden = true
  $('notice').textContent =
    'Use low volume and built-in speakers. Stop both devices if you hear tones. Nearby listeners can read messages.'
  const current = ++session
  $('setup').hidden = true
  $('end').hidden = false
  if (role === 'echo') {
    connected = echo = true
    $('notice').textContent = 'Local echo only. No microphone or second phone is in use.'
    $('status').textContent = 'Local preview'
    bubble('Send a note to see it echo back.', false)
    controls()
    return
  }
  signal.start(role)
  link = createChirp({
    onQuality(q) {
      if (current !== session) return
      signal.draw(q)
      holding = ['reconnecting', 'held', 'adapting', 'interrupted'].includes(q.state)
      if (q.state === 'verifying')
        $('status').textContent = 'Host heard · waiting for return confirmation'
      if (!connected && role === 'host') {
        $('status').textContent = holding ? 'Output paused' : 'Searching · ' + range(q.bandHz)
      }
      if (connected) {
        $('status').textContent = holding
          ? 'Chat stays open'
          : role + ' · ' + q.received + ' received'
        $('notice').textContent = holding
          ? (q.state === 'adapting' ? 'Checking background noise. ' : 'Looking for your peer. ') +
            'You can keep typing. Pending messages resume automatically.'
          : 'Tap the signal panel for details. Stop if tones are audible.'
      }
      const note = thread.querySelector('.pending')
      if (note)
        note.textContent = holding
          ? 'Waiting for link…'
          : performance.now() - Number(note.dataset.sent) > 3000
            ? 'Awaiting receipt · keep both devices open'
            : 'Sending…'
    },
    ...tuning,
    role,
    onListening(seconds) {
      if (current === session)
        $('status').textContent = 'Guest listening · ' + seconds + 's · start host'
    },
    onSearch(hz) {
      if (current === session) $('status').textContent = 'Trying ' + range(hz)
    },
    onStats(stats) {
      if (current !== session) return
      received = stats.received
    },
    onStatus(status, reason) {
      if (current !== session) return
      if (status === 'closed') {
        reset(reason, true)
        return
      }
      connected = status === 'connected'
      $('status').textContent =
        role +
        ' · ' +
        (status === 'ready'
          ? role === 'guest'
            ? 'listening · start host'
            : 'sending · waiting for guest'
          : status === 'starting'
            ? 'keep still · calibrating…'
            : status)
      controls()
    },
    onMessage: (text) => bubble(text, false),
  })
  try {
    await link.start()
  } catch (e) {
    if (current === session) reset(e.message)
  }
}
$('retry').onclick = () => (lastRole === 'host' ? standby() : start(lastRole))
$('back').onclick = () => reset('')
$('guest').onclick = () => start('guest')
const standby = prepareHost(
  () => start('host'),
  () => start('guest'),
)
$('host').onclick = standby
$('loop').onclick = () => start('echo')
$('end').onclick = () => reset('Disconnected.')
draft.oninput = controls
document.querySelector('form').onsubmit = async (e) => {
  e.preventDefault()
  if ($('send').disabled) return
  const current = session,
    text = draft.value
  let note = bubble(text, true)
  note.classList.add('pending')
  note.dataset.sent = performance.now()
  note.textContent = holding ? 'Waiting for link…' : 'Sending…'
  busy = true
  draft.value = ''
  controls()
  try {
    if (echo) {
      await new Promise((resolve) => setTimeout(resolve, 300))
      if (session !== current) return
      note.textContent = 'Local only'
      bubble(text, false)
    } else {
      await link.send(text)
      note.textContent = 'Delivered ✓'
    }
  } catch {
    note.textContent = 'Unconfirmed'
  } finally {
    note.classList.remove('pending')
    if (current === session) {
      busy = false
      controls()
    }
  }
}
