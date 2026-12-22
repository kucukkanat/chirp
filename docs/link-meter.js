import { range } from './settings.js'

const labels = {
  held: 'Muted',
  verifying: 'Checking reply',
  starting: 'Calibrating',
  listening: 'Listening',
  searching: 'Finding peer',
  connected: 'Connected',
  weak: 'Unstable',
  reconnecting: 'Reconnecting',
  adapting: 'Checking noise',
  interrupted: 'Audio paused',
}
export function meter(resume, stop) {
  const dialog = document.createElement('dialog')
  dialog.className = 'sound-check'
  dialog.setAttribute('aria-label', 'Transmission muted')
  dialog.innerHTML = `<strong>Transmission muted</strong>
 <p>Sound rose repeatedly while sending. Your session is still open. The microphone stays on.</p>
 <p>If anyone heard tones, stop both devices. Otherwise lower the speaker volume before continuing.</p>
 <button type="button">Stop on this device</button>
 <button type="button">No tones heard · Resume quieter</button>`
  document.body.append(dialog)
  dialog.oncancel = (e) => {
    e.preventDefault()
    stop()
  }
  dialog.querySelector('button').onclick = stop
  dialog.lastElementChild.onclick = () => {
    resume()
    dialog.close()
  }
  const el = document.querySelector('.link-meter')
  el.innerHTML = `<summary>
 <span class="lm-light"></span><span class="lm-name" role="status"></span>
 <span class="lm-bars" aria-hidden="true">${'<i></i>'.repeat(16)}</span>
 <span class="lm-metric"></span><span class="lm-arrow">⌄</span>
 </summary>
 <div class="lm-detail">
 <div><span>Recent delivery</span><b></b></div>
 <div><span>Last packet</span><b></b></div>
 <div><span>Host → Guest</span><b></b></div>
 <div><span>Guest → Host</span><b></b></div>
 <div><span>Noise change</span><b></b></div>
 <p></p></div>`
  const name = el.querySelector('.lm-name'),
    stat = el.querySelector('.lm-metric'),
    bars = el.querySelectorAll('i'),
    detail = el.querySelectorAll('b'),
    hint = el.querySelector('p')
  let role
  function draw(q) {
    const { state, history = [], ageMs, delivery, bandHz, noiseChangeDb, received = 0 } = q
    const age = ageMs == null ? '—' : (ageMs / 1000).toFixed(1) + 's'
    const percent = delivery == null ? '—' : Math.round(delivery * 100) + '%'
    const guest = role === 'guest'
    const metric = guest ? q.gapMs : q.rttMs
    if (state === 'held' && !dialog.open) dialog.showModal()
    if (state !== 'held' && dialog.open) dialog.close()
    el.dataset.state = state
    const label = q.scanning && state === 'connected' ? 'Tuning bands' : labels[state]
    if (name.textContent !== label) name.textContent = label
    stat.textContent =
      state === 'held' || state === 'adapting'
        ? 'Muted'
        : state === 'reconnecting'
          ? age + ' ago'
          : state === 'interrupted'
            ? 'Resuming'
            : state === 'starting'
              ? 'Starting'
              : !received
                ? '0 packets'
                : state === 'weak'
                  ? percent + ' recent'
                  : metric
                    ? Math.round(metric) + ' ms ' + (guest ? 'gap' : 'RTT')
                    : received + ' received'
    bars.forEach((bar, i) => {
      const v = history[i + history.length - bars.length]
      bar.className = v === undefined ? '' : v ? 'hit' : 'miss'
    })
    detail[0].textContent = history.length
      ? percent + ' · ' + history.filter(Boolean).length + '/' + history.length
      : 'Waiting'
    detail[1].textContent = age
    detail[2].textContent = bandHz ? range(bandHz) : '—'
    detail[3].textContent = q.replyBandHz ? range(q.replyBandHz) : '—'
    detail[4].textContent = Number.isFinite(noiseChangeDb)
      ? (noiseChangeDb > 0 ? '+' : '') + Math.round(noiseChangeDb) + ' dB'
      : '—'
    hint.textContent =
      state === 'held' || state === 'adapting'
        ? 'Output is muted while Chirp measures background noise. It will resume when stable. Stop both devices if you hear tones.'
        : state === 'reconnecting'
          ? 'Trying automatically. Keep both devices still, 10–20 cm apart. The bars show the last known results.'
          : state === 'interrupted'
            ? 'Waiting for the audio device. Keep this page open.'
            : !received
              ? 'Each tall bar is a received packet. A short pink bar marks a miss.'
              : guest
                ? 'Last 16 host frames, estimated from sequence gaps. Gap is the time between arrivals.'
                : 'Last 16 round trips. Tall bars show replies and short pink bars show timeouts. RTT is the latest round trip.'
  }
  return {
    start(side) {
      role = side
      el.hidden = false
      draw({ state: 'starting' })
    },
    draw,
    stop() {
      dialog.close()
      el.open = false
      el.hidden = true
    },
  }
}
