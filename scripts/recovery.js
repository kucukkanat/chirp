import { PRESETS } from '../src/transport/bands.js'
import assert from 'node:assert/strict'

// Drive the UIs through the same public callbacks as the worklet. PCM loss
// and actual receipts are covered separately in test/link.test.js.
export async function testRecovery(browser, url, shots = false) {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(15000)
  try {
    await page.route('**/lib/chirp.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `
 export const PRESETS=${JSON.stringify(PRESETS)}
 export const MAX_TEXT_BYTES=160
 export function createChirp(options){
  window.callbacks=options
  return {async start(){options.onStatus('ready')},close(){},setState(){},resumeAfterCheck(){window.resumed=true},
  send(){return new Promise(resolve=>window.receipt=resolve)}}
 }`,
      }),
    )
    await page.goto(url + 'diagnostics/')
    await page.click('#guest')
    await page.evaluate(() => {
      window.callbacks.onDiagnostic({
        kind: 'setting',
        bandHz: 20300,
        replyBandHz: 20600,
        profile: 0,
      })
      window.callbacks.onStatus('closed', 'Scan complete.')
    })
    assert.match(await page.locator('#choice').innerText(), /P12/)
    await page.click('#confirm')
    assert.match(await page.locator('#messages').getAttribute('href'), /preset=12$/)
    await page.click('#messages')
    await page.click('#guest')
    assert.deepEqual(
      await page.evaluate(() => [window.callbacks.bandHz, window.callbacks.replyBandHz]),
      [20300, 20600],
    )
    for (const demo of ['hockey', 'messages']) {
      await page.goto(url + demo + '/')
      await page.click('#host')
      await page.click('#transmit')
      await page.evaluate(() => {
        const c = window.callbacks
        c.onStatus('connected')
        window.packet = () =>
          c.onState?.(Uint8Array.of(0, 128, 64, 0), { profile: 0, rttMs: 215, bandHz: 20400 })
        window.paint = (state) =>
          c.onQuality({
            state,
            ageMs: state === 'reconnecting' ? 3950 : 120,
            delivery: 14 / 16,
            history: Array.from({ length: 16 }, (_, i) => i !== 5 && i !== 8),
            rttMs: 215,
            bandHz: 20400,
            replyBandHz: 20600,
            profile: 0,
            received: 22,
            noiseChangeDb: 2.5,
          })
        window.packet()
        window.packet()
        window.packet()
        window.paint('connected')
      })
      assert.equal(await page.locator('.hit').count(), 14)
      if (demo === 'messages') {
        await page.fill('#text', 'Did you get that?')
        await page.click('#send')
        await page.fill('#text', 'Still here')
      }
      await page.evaluate(() => window.paint('reconnecting'))
      await page.click('.link-meter summary')
      assert(await page.locator('.lm-detail').isVisible())
      assert.match(await page.locator('.lm-detail').innerText(), /20\.6–21\.7/)
      assert.equal(await page.locator('.lm-name').innerText(), 'Reconnecting')
      if (demo === 'hockey')
        await page.waitForFunction(() =>
          document.querySelector('#message').textContent.includes('Clock paused'),
        )
      else assert.match(await page.locator('.receipt').innerText(), /Waiting/)
      if (shots) await page.screenshot({ path: '/tmp/' + demo + '-quality.png' })
      await page.click('.link-meter summary')
      await page.evaluate(() => window.paint('held'))
      assert(await page.locator('.sound-check').isVisible())
      await page.locator('.sound-check button').last().click()
      assert(await page.evaluate(() => window.resumed))
      await page.evaluate(() => window.paint('adapting'))
      assert.equal(await page.locator('.lm-metric').innerText(), 'Muted')
      await page.evaluate(() => {
        window.paint('connected')
        window.packet()
        window.receipt?.()
      })
      assert(await page.locator('#problem').isHidden())
      if (demo === 'messages') {
        assert.equal(await page.inputValue('#text'), 'Still here')
        assert.match(await page.locator('.receipt').innerText(), /Delivered/)
      } else
        await page.waitForFunction(
          () => !document.querySelector('#message').textContent.includes('Clock paused'),
        )
    }
  } finally {
    await page.close()
  }
}
