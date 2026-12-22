export async function offline(label) {
  try {
    await navigator.serviceWorker.register('../sw.js')
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise((r) => setTimeout(r, 700))
    if (!navigator.serviceWorker.controller) throw Error()
    label.textContent = '✓ Offline ready'
  } catch {
    label.textContent = 'Online only'
  }
}
