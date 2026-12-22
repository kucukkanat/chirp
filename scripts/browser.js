import { testSpectrum } from './spectrum.js'
import { testRecovery } from './recovery.js'
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { readFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
}
const server = createServer(async (req, res) => {
  try {
    let pathname = new URL(req.url, 'http://localhost').pathname
    if (!pathname.startsWith('/chirp/')) throw Error()
    if (pathname.endsWith('/')) pathname += 'index.html'
    const f = 'docs/' + pathname.slice(7)
    const data = await readFile(f)
    res.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'text/plain' })
    res.end(data)
  } catch {
    res.writeHead(404)
    res.end()
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = 'http://127.0.0.1:' + server.address().port + '/chirp/'
const shots = process.argv.includes('--shots')
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ||
    (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  args: [
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--mute-audio',
  ],
})
try {
  const errors = []
  await testSpectrum(browser, url)
  await testRecovery(browser, url, shots)
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => errors.push(String(e)))
  p.on('console', (m) => {
    if (m.text().includes('VALIDATE_STATUS')) errors.push(m.text())
  })
  const visit = async (sub) => {
    await p.goto(url + sub)
    await p.evaluate(() => document.fonts.ready)
    assert(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow ' + sub,
    )
  }
  await visit('connect/')
  await p.waitForSelector('nav:not([hidden])')
  assert((await p.locator('#state').innerText()).includes('Offline ready'))
  await visit('hockey/')
  await p.waitForFunction(() => document.querySelector('#offline').textContent.includes('ready'))
  await p.click('#practice')
  await p.waitForTimeout(3300)
  await p.mouse.move(160, 610)
  await p.mouse.down()
  await p.mouse.move(235, 583, { steps: 10 })
  await p.mouse.up()
  assert(await p.locator('#panel').isHidden())
  if (shots) await p.screenshot({ path: 'docs/assets/hockey.png' })
  await p.click('#exit')
  assert(await p.locator('#panel').isVisible())
  await p.click('#join')
  await p.waitForFunction(() => document.querySelector('#message').textContent.includes('Ready'))
  await p.click('#exit')
  await visit('messages/')
  await p.click('#loop')
  for (const text of ['Hey, are you there?', 'Loud and clear! 🟠']) {
    await p.fill('#text', text)
    await p.click('#send')
    await p.waitForTimeout(420)
  }
  assert.equal(await p.locator('.bubble').count(), 5)
  if (shots) await p.screenshot({ path: 'docs/assets/messages.png' })
  await p.click('#end')
  await p.click('#guest')
  await p.waitForFunction(() => document.querySelector('#status').textContent.includes('listening'))
  await p.click('#end')
  for (const sub of ['messages/', 'hockey/']) {
    await visit(sub)
    await p.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('Denied', 'NotAllowedError')
      }
    })
    await p.click('#host')
    assert(await p.locator('#transmit').isVisible())
    assert(await p.locator('#retry').isHidden())
    await p.click('#transmit')
    await p.waitForSelector('#retry')
    assert((await p.locator('body').innerText()).includes('Microphone blocked'))
    await p.click('#retry')
    await p.click('#transmit')
    await p.waitForSelector('#retry')
    await p.click('#back')
    assert(await p.locator('#host').isVisible())
  }
  await visit('diagnostics/')
  await p.click('#guest')
  await p.waitForFunction(() => document.querySelector('#status').textContent.includes('Ready'))
  await p.click('#stop')
  await p.click('#host')
  await p.click('#transmit')
  await p.waitForSelector('#history tr button')
  await p.click('#stop')
  assert(await p.locator('#result').isHidden())
  await visit('guide.html')
  await visit('')
  await p.waitForSelector('#coil.loaded')
  await p.focus('#coil')
  await p.keyboard.press('ArrowRight')
  if (shots) await p.screenshot({ path: '/tmp/chirp-mobile.png' })
  await p.setViewportSize({ width: 1440, height: 900 })
  await visit('')
  await p.waitForSelector('#coil.loaded')
  if (shots) {
    await mkdir('art', { recursive: true })
    await p.locator('.hero').screenshot({ path: 'art/hero.png' })
    await p.evaluate(() => {
      let a = document.querySelector('#coil')
      a.style.visibility = 'visible'
      document.body.style.background = 'transparent'
      document.querySelector('.hero').style.background = 'transparent'
      document.querySelector('main')?.remove()
      document.querySelector('header').style.visibility = 'hidden'
      document.querySelector('.headline').style.visibility = 'hidden'
      document.querySelector('.drag').style.visibility = 'hidden'
      document.querySelector('.strip').style.visibility = 'hidden'
    })
    const png = await p.locator('#coil').evaluate((el) => el.toDataURL())
    const { writeFile } = await import('node:fs/promises')
    await writeFile('docs/assets/spring.png', Buffer.from(png.split(',')[1], 'base64'))
    const icon = await p.evaluate(async () => {
      let img = new Image()
      img.src = './assets/icon.svg'
      await img.decode()
      const c = document.createElement('canvas')
      c.width = c.height = 512
      c.getContext('2d').drawImage(img, 0, 0, 512, 512)
      return c.toDataURL()
    })
    await writeFile('docs/assets/icon.png', Buffer.from(icon.split(',')[1], 'base64'))
  }
  await ctx.setOffline(true)
  for (let sub of ['hockey/', 'messages/', 'diagnostics/', 'spectrum/', 'guide.html', 'llms.txt']) {
    await p.goto(url + sub)
    assert(
      !(await p
        .locator('body')
        .innerText()
        .then((x) => x.includes('ERR_INTERNET_DISCONNECTED'))),
    )
    if (sub === 'diagnostics/') {
      await p.click('#guest')
      await p.click('#stop')
    }
    if (sub === 'hockey/') {
      await p.click('#practice')
      await p.click('#exit')
    }
    if (sub === 'messages/') {
      await p.click('#loop')
      await p.click('#end')
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    'Passed Chromium demos, AudioWorklet startup, WebGL, mobile layout and offline reloads',
  )
} finally {
  await browser.close()
  server.close()
}
