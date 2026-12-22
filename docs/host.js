// Host selection is silent until the user explicitly confirms the other
// device is listening. Invoke start directly from a tap for Safari.
export function prepareHost(start, listen) {
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-labelledby', 'host-title')
  dialog.innerHTML = `
 <style>
 dialog.chirp-host{margin:auto;box-sizing:border-box;width:min(92vw,390px);padding:24px;background:#fffaf0;color:#200958;border:0;border-radius:26px;text-align:left;font:16px/1.5 system-ui,sans-serif}
 dialog.chirp-host::backdrop{background:#160442bb}
 .chirp-host #host-title{display:block;font-size:26px;letter-spacing:-.05em;line-height:1.15}
 .chirp-host p{color:#39285a;font:15px/1.45 system-ui,sans-serif;margin:12px 0}
 .chirp-host button{display:block;width:100%;margin:8px 0 0;padding:13px;border-radius:25px;border:0;font:700 15px system-ui,sans-serif;background:#efe5ff;color:#200958}
 .chirp-host #transmit{background:#ff810d}
 .chirp-host #listen{background:#ff9cdf}
 </style>
 <b id="host-title">Host on standby</b>
 <p>Microphone and tones are off. Tap Join on the other device. Wait for its listening counter to move.</p>
 <p>Use low speaker volume. Set both devices down 10–20 cm apart. Stay quiet during calibration and stop if you hear tones.</p>
 <button id="transmit">Guest is ready · Start host</button>
 <button id="listen">Listen here as guest instead</button>
 <button id="cancelHost">Cancel</button>`
  dialog.className = 'chirp-host'
  document.body.append(dialog)
  dialog.querySelector('#transmit').onclick = () => {
    dialog.close()
    start()
  }
  dialog.querySelector('#listen').onclick = () => {
    dialog.close()
    listen()
  }
  dialog.querySelector('#cancelHost').onclick = () => dialog.close()
  return () => dialog.showModal()
}
