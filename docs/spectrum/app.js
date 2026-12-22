import { offline } from '../offline.js'
import { generate, analyze, findStart, duration, peak, strongest, frequencies } from './probe.js'
const $ = (id) => document.getElementById(id)
offline($('offline'))
const pairs = {
  MacBook: 'iPhone',
  iPhone: 'MacBook',
  'Device A': 'Device B',
  'Device B': 'Device A',
}
const device = $('device')
device.value = /iPhone|iPad/.test(navigator.userAgent)
  ? 'iPhone'
  : /Mac/.test(navigator.platform)
    ? 'MacBook'
    : 'Device A'
let current, report
function consent() {
  $('play').disabled = !$('agree').checked
}
$('agree').onchange = consent
consent()
function finish(run, message) {
  if (current !== run) return
  current = null
  clearTimeout(run.timer)
  clearInterval(run.clock)
  if (run.node) {
    if (run.node.port) run.node.port.onmessage = null
    run.input?.disconnect()
    run.node.disconnect()
    run.node.port?.close()
  }
  run.stream?.getTracks().forEach((t) => t.stop())
  run.ctx?.close().catch(() => {})
  run.lock?.release().catch(() => {})
  $('running').hidden = true
  $('setup').hidden = false
  $('agree').checked = false
  consent()
  $('status').textContent = message
}
function stop() {
  if (current) finish(current, 'Stopped. Start the listener again before the next sweep.')
}
$('stop').onclick = stop
window.addEventListener('pagehide', stop)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop()
})
function progress(phase, value, hint) {
  $('phase').textContent = phase
  document.querySelector('progress').value = value
  $('hint').textContent = hint
}
function listen(run) {
  const { ctx, stream } = run,
    rate = ctx.sampleRate
  const samples = new Float32Array(rate * 55)
  const node = (run.node = new AudioWorkletNode(ctx, 'spectrum-capture', {
    outputChannelCount: [1],
  }))
  let used = 0,
    from = 0,
    start = null
  const track = stream.getAudioTracks()[0]
  track.onended = () => finish(run, 'Microphone disconnected. Retry with the built-in mic.')
  node.onprocessorerror = () => finish(run, 'Capture failed. Start listening again.')
  node.port.onmessage = ({ data }) => {
    if (current !== run) return
    if (used + data.length > samples.length)
      return finish(run, 'Listening timed out. Start both steps again.')
    samples.set(data, used)
    used += data.length
    if (start === null) {
      if (used < rate * 0.65) return
      start = findStart(samples, rate, from, used - Math.ceil(rate * 0.03))
      // Wait for samples on both sides of the correlation peak.
      if (start !== null && start > used - rate * 0.41) start = null
      from = Math.max(0, used - Math.round(rate * 0.45))
      if (start === null) {
        if (used > rate * 30)
          return finish(
            run,
            'No start marker detected. Check the speaker and microphone, move closer and retry.',
          )
        progress(
          'Ready · listening',
          used / (rate * 30),
          'Play the sweep on the other device now. Waiting ' + Math.ceil(30 - used / rate) + ' s.',
        )
        return
      }
    }
    const elapsed = (used - start) / rate
    progress(
      'Measuring · ' + Math.min(100, Math.floor((elapsed / duration) * 100)) + '%',
      elapsed / duration,
      'Keep still. Leave both screens on.',
    )
    if (elapsed < duration + 0.055) return
    try {
      const result = analyze(samples.subarray(0, used), rate, start)
      const { echoCancellation, noiseSuppression, autoGainControl, sampleRate, channelCount } =
        track.getSettings?.() ?? {}
      report = {
        format: 'chirp-spectrum-v1',
        timestamp: new Date().toISOString(),
        receiver: run.local,
        sender: pairs[run.local],
        receiverSettings: {
          echoCancellation,
          noiseSuppression,
          autoGainControl,
          sampleRate,
          channelCount,
        },
        probePeak: peak,
        slotMs: 60,
        windowMs: 20,
        thresholdDb: 10,
        ...result,
        best: strongest(result.bins),
        above19: strongest(result.bins, 19000),
      }
      finish(run, 'Sweep received. Save this result below, then swap roles.')
      render()
      $('caption').scrollIntoView({ block: 'start' })
    } catch (error) {
      finish(run, error.message)
    }
  }
  run.input = ctx.createMediaStreamSource(stream)
  run.input.connect(node).connect(ctx.destination)
}
async function start(sending) {
  if (current || (sending && !$('agree').checked)) return
  const run = (current = { local: device.value })
  const local = run.local
  $('setup').hidden = true
  $('running').hidden = false
  $('status').textContent = ''
  $('direction').textContent = sending ? local + ' → ' + pairs[local] : pairs[local] + ' → ' + local
  progress('Preparing…', 0, sending ? 'Low volume only.' : 'Allow microphone access.')
  $('stop').scrollIntoView({ block: 'nearest' })
  run.timer = setTimeout(
    () => finish(run, 'Audio timed out. Check permissions and try again.'),
    sending ? 30000 : 60000,
  )
  try {
    const ctx = (run.ctx = new AudioContext())
    await ctx.resume()
    if (current !== run) return
    if (ctx.sampleRate < 44100) throw Error('Use a built-in audio route at 44.1 kHz or higher.')
    ctx.onstatechange = () => {
      // Safari can suspend the context during microphone permission and route setup.
      if (current === run && run.node && ctx.state !== 'running')
        finish(run, 'Audio interrupted. Start both steps again.')
    }
    navigator.wakeLock
      ?.request('screen')
      .then((lock) => {
        if (current === run) run.lock = lock
        else lock.release()
      })
      .catch(() => {})
    if (sending) {
      const data = generate(ctx.sampleRate)
      const buf = ctx.createBuffer(1, data.length, ctx.sampleRate)
      buf.copyToChannel(data, 0)
      const source = (run.node = ctx.createBufferSource())
      source.buffer = buf
      source.connect(ctx.destination)
      source.onended = () =>
        finish(
          run,
          'Playback finished at ' +
            ctx.sampleRate / 1000 +
            ' kHz. Check the listener for results, then swap roles.',
        )
      const at = ctx.currentTime + 0.15
      source.start(at)
      run.clock = setInterval(() => {
        const elapsed = Math.max(0, ctx.currentTime - at)
        progress(
          'Playing · ' + Math.ceil(Math.max(0, duration - elapsed)) + ' s',
          elapsed / duration,
          'Stop immediately if uncomfortable. No microphone is active here.',
        )
      }, 100)
    } else {
      await ctx.audioWorklet.addModule('capture.js')
      if (current !== run) return
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      })
      if (current !== run) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      run.stream = stream
      await ctx.resume()
      if (current !== run) return
      if (ctx.state !== 'running')
        throw Error('Microphone audio paused. Tap Start listening again.')
      listen(run)
    }
  } catch (e) {
    finish(
      run,
      e.name === 'NotAllowedError'
        ? 'Microphone access blocked. Allow it in site settings and retry.'
        : e.message,
    )
  }
}
$('listen').onclick = () => start(false)
$('play').onclick = () => start(true)
const khz = (hz) => (hz / 1000).toFixed(1)
function inspect() {
  const i = Number($('point').value),
    b = report.bins[i]
  $('cursor').setAttribute('d', 'M' + (26 + i * 1.82) + ' 12v112')
  const reading = (v) => (v.snrDb === null ? '—' : v.snrDb + ' dB')
  $('read').textContent = khz(b.hz) + ' kHz · ↑ ' + reading(b.up) + ' · ↓ ' + reading(b.down)
}
$('point').oninput = inspect
function render() {
  const { bins, best, above19, receiver, sender, clippedSamples } = report
  $('results').hidden = false
  $('count').textContent = bins.filter((b) => b.detected).length + ' / ' + bins.length + ' detected'
  $('caption').textContent =
    sender +
    ' → ' +
    receiver +
    ' · ' +
    report.sampleRate / 1000 +
    ' kHz capture' +
    (clippedSamples ? ' · Possible clipping. Retest at lower volume.' : '')
  if (bins.some((b) => b.up.floorLimited || b.down.floorLimited))
    $('caption').textContent +=
      ' · Some noise readings hit the digital floor. SNR may reflect microphone gating.'
  $('bars').innerHTML = bins
    .map((b, i) => {
      const h = Math.min(60, Math.max(1, b.marginDb ?? 0)) * 1.8
      return (
        '<rect x="' +
        (25.2 + 1.82 * i) +
        '" y="' +
        (122 - h) +
        '" height="' +
        h +
        '" width="1.55" fill="' +
        (b.detected ? '#ff8b23' : '#958ab7') +
        '"/>'
      )
    })
    .join('')
  const format = (b) =>
    b
      ? khz(b.fromHz) + '–' + khz(b.toHz) + ' kHz · ' + b.marginDb + ' dB minimum'
      : 'No consistent 12-tone band'
  $('best').textContent = 'Strongest candidate · ' + format(best)
  $('upper').textContent = 'At or above 19 kHz · ' + format(above19)
  $('point').value = Math.max(0, frequencies.indexOf(best?.fromHz))
  inspect()
  $('saved').textContent = ''
  $('share').hidden = !navigator.canShare?.({ files: [file()] })
}
function json() {
  return JSON.stringify({ ...report, notes: $('notes').value }, null, 2)
}
function file() {
  return new File(
    [json()],
    'chirp-' +
      report.sender +
      '-to-' +
      report.receiver +
      '-' +
      report.timestamp.replace(/[:.]/g, '-') +
      '.json',
    { type: 'application/json' },
  )
}
$('save').onclick = () => {
  const f = file(),
    link = document.createElement('a')
  link.href = URL.createObjectURL(f)
  link.download = f.name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
$('share').onclick = async () => {
  try {
    await navigator.share({ files: [file()] })
  } catch (e) {
    if (e.name !== 'AbortError') $('saved').textContent = 'Use Save JSON instead.'
  }
}
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(json())
    $('saved').textContent = 'JSON copied.'
  } catch {
    $('saved').textContent = 'Clipboard unavailable. Use Save JSON.'
  }
}
