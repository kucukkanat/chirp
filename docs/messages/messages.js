import { tuning } from '../settings.js'
import { createChirp, MAX_TEXT_BYTES } from '../lib/chirp.js'
import { offline } from '../offline.js'
const $ = (id) => document.getElementById(id)
offline($('offline'))
const draft = $('text'),
  thread = $('thread')
let link,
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
function reset(reason) {
  session++
  connected = busy = echo = false
  link?.close()
  link = null
  thread.querySelectorAll('.bubble').forEach((el) => el.remove())
  $('setup').hidden = false
  $('end').hidden = true
  $('status').textContent = 'Choose a role'
  $('notice').textContent =
    reason + ' No history is saved. Use low volume. Nearby devices can read messages.'
  controls()
}
async function start(role) {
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
  link = createChirp({
    ...tuning,
    role,
    onStatus(status, reason) {
      if (current !== session) return
      if (status === 'closed') {
        reset(reason)
        return
      }
      connected = status === 'connected'
      $('status').textContent = role + ' · ' + (status === 'ready' ? 'listening' : status)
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
$('guest').onclick = () => start('guest')
$('host').onclick = () => start('host')
$('loop').onclick = () => start('echo')
$('end').onclick = () => reset('Disconnected.')
draft.oninput = controls
document.querySelector('form').onsubmit = async (e) => {
  e.preventDefault()
  if ($('send').disabled) return
  const current = session,
    text = draft.value
  let note = bubble(text, true)
  note.textContent = 'Sending…'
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
    if (current === session) {
      busy = false
      controls()
    }
  }
}
