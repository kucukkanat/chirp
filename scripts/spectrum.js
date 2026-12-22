import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
export async function testSpectrum(browser, url) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  try {
    await page.goto(url + 'spectrum/')
    assert(await page.locator('#play').isDisabled())
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.check('#agree')
    await page.click('#play')
    await page.waitForFunction(() =>
      document.querySelector('#phase').textContent.includes('Playing'),
    )
    await page.click('#stop')
    assert(await page.locator('#play').isDisabled())
    await page.selectOption('#device', 'iPhone')
    // Route synthetic playback to a microphone track. The receiver uses its real
    // AudioWorklet, start/end detection, report rendering and file export.
    await page.evaluate(async () => {
      const { generate } = await import('./probe.js')
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = (window.testContext = new AudioContext({ sampleRate: 44100 }))
        await ctx.resume()
        const dest = ctx.createMediaStreamDestination()
        const src = ctx.createBufferSource(),
          data = generate(ctx.sampleRate)
        src.buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
        src.buffer.copyToChannel(data, 0)
        src.connect(dest)
        src.start(ctx.currentTime + 1.6)
        window.testTrack = dest.stream.getAudioTracks()[0]
        return dest.stream
      }
    })
    await page.click('#listen')
    await page.waitForFunction(() => document.querySelector('#phase').textContent.includes('Ready'))
    await page.waitForFunction(
      () => !document.querySelector('#results').hidden || !document.querySelector('#setup').hidden,
      null,
      { timeout: 40000 },
    )
    assert(await page.locator('#results').isVisible(), await page.locator('#status').innerText())
    assert.equal(await page.evaluate(() => window.testTrack.readyState), 'ended')
    await page.fill('#notes', 'Test')
    const pending = page.waitForEvent('download')
    await page.click('#save')
    const file = await pending
    const report = JSON.parse(await readFile(await file.path(), 'utf8'))
    assert.equal(report.receiver, 'iPhone')
    assert.equal(report.sender, 'MacBook')
    assert.equal(report.notes, 'Test')
    assert.equal(report.bins.length, 178)
    const detected = report.bins.filter((b) => b.detected).length
    assert(
      detected > 145,
      JSON.stringify({
        detected,
        first: report.bins[0],
        mid: report.bins[85],
        timing: report.timingCorrectionMs,
      }),
    )
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
