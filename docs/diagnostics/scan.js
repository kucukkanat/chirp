import { prepareHost } from '../host.js'
import { createChirp, PRESETS } from '../lib/chirp.js'
import { offline } from '../offline.js'
import { preset, range } from '../settings.js'

const $ = (id) => document.getElementById(id)
const show = (id, text) => {
  $(id).textContent = text
}
const ms = [84, 154, 294]
const db = (n) => (Number.isFinite(n) ? n.toFixed(1) + ' dB' : '—')
const tracks = Array.from({ length: PRESETS.length }, () =>
  document.querySelector('.tracks').appendChild(document.createElement('i')),
)
const table = document.querySelector('tbody')
let link, selected, latest, complete
offline($('offline'))
function display(r) {
  show('band', r ? 'Host ' + range(r.bandHz) : 'Waiting for signal')
  show('reply', r ? 'Guest ' + range(r.replyBandHz) : '')
  show('phase', r ? 'P' + preset(r) + ' · ' + ms[r.profile] + ' ms' : 'IDLE')
  show('speed', r?.attempts ? r.kbps.toFixed(3) + ' kbps' : '—')
  show('rtt', r?.rttMs ? Math.round(r.rttMs) + ' ms' : '—')
  show('loss', r?.attempts ? Math.round(100 * r.loss) + '%' : '—')
  show('count', r?.attempts ? r.replies + ' / ' + r.attempts : '—')
  show('hostDb', db(r?.hostDb))
  show('guestDb', db(r?.guestDb))
  tracks.forEach((t, i) => t.classList.toggle('active', !!r && preset(r) === i + 1))
  for (const row of table.rows) row.classList.toggle('selected', r && row.id === 'row' + preset(r))
}
function updateRow(r) {
  const id = preset(r)
  let row = $('row' + id)
  if (!row) {
    row = table.insertRow()
    row.id = 'row' + id
    for (let i = 0; i < 4; i++) row.insertCell()
    row.cells[0].append(document.createElement('button'))
    row.onclick = () => {
      selected = id
      display(row.result)
    }
  }
  row.result = r
  const cells = row.cells
  cells[0].firstChild.textContent =
    (r.qualified ? '✓ ' : '') + 'P' + id + ' ' + r.bandHz / 1000 + ' / ' + r.replyBandHz / 1000
  cells[1].textContent = r.kbps.toFixed(3)
  cells[2].textContent = r.rttMs ? Math.round(r.rttMs) : '—'
  cells[3].textContent = Math.round(r.loss * 100) + '%'
  const lost = r.attempts - r.replies
  tracks[id - 1].className = r.qualified ? 'pass' : lost >= 2 ? 'fail' : ''
  $('history').hidden = false
  if (!selected || selected === id) display(r)
}
function finish(best) {
  complete = true
  $('live').hidden = true
  $('result').hidden = false
  $('confirm').hidden = !best
  show(
    'choice',
    best
      ? 'P' + preset(best) + ' · ' + best.bandHz / 1000 + ' / ' + best.replyBandHz / 1000 + ' kHz'
      : 'No reliable link',
  )
  show(
    'summary',
    best
      ? 'Highest delivery, then fastest rate. Keep your roles. Confirm you both heard nothing before using it.'
      : 'Stop the guest. Move closer, check both microphones and retry in a quiet room. Some phones filter these bands.',
  )
  if (!best) return
  display(best)
  for (const name of ['hockey', 'messages'])
    $(name).href = '../' + name + '/?preset=' + preset(best)
}
function report(event) {
  switch (event.kind) {
    case 'probe':
      latest = event.result
      updateRow(latest)
      show(
        'status',
        'Testing preset ' + preset(latest) + ' of 27 · probe ' + latest.attempts + ' of 20',
      )
      break
    case 'peer':
      display(event)
      show('status', 'Replying to host · see host for round-trip results')
      break
    case 'complete':
      finish(event.best)
      break
    case 'setting':
      finish(event)
      break
  }
}
async function start(role) {
  complete = false
  selected = latest = null
  table.replaceChildren()
  tracks.forEach((t) => (t.className = ''))
  display(null)
  for (const id of ['setup', 'result', 'links', 'history']) $(id).hidden = true
  for (const id of ['stop', 'live']) $(id).hidden = false
  show('status', 'Allow microphone access. Keep still for 2 seconds…')
  const current = createChirp({
    role,
    mode: 'diagnostics',
    onDiagnostic: report,
    onGuard(paused) {
      if (paused) show('status', 'Measuring background noise · output muted')
      else if (latest) show('status', 'Resuming scan…')
    },
    onListening(seconds) {
      show('status', 'Ready · listening ' + seconds + 's · Start host on the other device')
    },
    onStatus(status, reason) {
      if (status === 'ready')
        show(
          'status',
          role === 'guest' ? 'Ready · start the host now' : 'Scanning · keep both phones still',
        )
      if (status === 'closed') {
        link = null
        $('stop').hidden = $('live').hidden = true
        $('setup').hidden = false
        show(
          'status',
          complete
            ? 'Scan complete. Microphone off.'
            : (reason === 'Closed.' ? 'Stopped.' : reason) +
                ' Check that both phones have stopped.',
        )
        if (complete) $('result').scrollIntoView({ block: 'nearest' })
      }
    },
  })
  link = current
  // Startup failures are reported through onStatus('closed', reason).
  try {
    await current.start()
  } catch {}
}
const standby = prepareHost(
  () => start('host'),
  () => start('guest'),
)
$('host').onclick = standby
$('guest').onclick = () => start('guest')
$('stop').onclick = () => link?.close()
$('live').onclick = () => {
  selected = null
  display(latest)
}
$('confirm').onclick = () => {
  $('confirm').hidden = true
  $('links').hidden = false
  show(
    'summary',
    'Open the same demo on both phones with matching preset numbers. Keep the same roles and start the guest first.',
  )
}
