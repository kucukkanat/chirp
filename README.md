[![Chirp • Offline data over sound](art/hero.png)](https://kucukkanat.com/chirp/)

[Documentation](https://kucukkanat.com/chirp/guide.html) · [API](https://kucukkanat.com/chirp/guide.html#api) · [Agent guide](https://kucukkanat.com/chirp/llms.txt)

Chirp is an experimental JavaScript library for exchanging short messages or live game state between two nearby browsers over sound. It uses Web Audio, has no runtime dependencies and includes TypeScript declarations.

## Try it on two phones

Open [Connect](https://kucukkanat.com/chirp/connect/) on both devices and check the build codes match. Host stays silent until you confirm the guest is ready. The guest listens for up to seven minutes before connecting.

Open Messages or Air Hockey on both devices for automatic tuning. Start the guest first. The host compares nine combinations of send and reply bands using live traffic, keeps the pair with the most valid replies and searches again after repeated misses. Tap the signal strip to see both ranges. Update both devices before pairing.

For one-way audio problems, open [Spectrum](https://kucukkanat.com/chirp/spectrum/) on both devices. This separate tool plays audible tones with explicit consent. Start listening on one device, play the sweep on the other and save the receiver’s JSON. Swap roles and repeat. Reports contain two readings for each of 178 frequencies, processing settings and optional notes. No recording is saved. Test actual packet reliability separately.

For a longer test, open [Diagnostics](https://kucukkanat.com/chirp/diagnostics/) on both phones. Start the guest first and wait for Ready before starting the host. Chirp compares 27 presets and favors more replies, then higher throughput. The host shows delivered kbps, median RTT, SNR at each receiver and round-trip loss. Only presets with at least 19 replies out of 20 qualify. Stop both phones if anyone hears tones. If both screens show the same winning preset and neither listener heard tones, follow the demo links to use it. Keep the same host and guest roles. To pin a pair in code, pass the same options on both sides, for example `{ bandHz: 20300, replyBandHz: 20600, profile: 0 }`. Omit both frequencies for automatic tuning.

| [Air hockey](https://kucukkanat.com/chirp/hockey/) | [Messages](https://kucukkanat.com/chirp/messages/) |
| --- | --- |
| <img src="docs/assets/hockey.png" width="270" alt="Five-minute match in CPU practice mode"> | <img src="docs/assets/messages.png" width="270" alt="Messages in local echo mode"> |
| Practice against the CPU or play a five-minute match. | Preview local echo or send acknowledged text. |

The screenshots show the single-device modes. For a live link, open the same demo on both phones while online. On iOS you can use Safari → Share → Add to Home Screen. Launch each installed app **while online** and wait for offline readiness before switching to airplane mode. Keep both screens active.

Start the guest (pink) first, then the host (orange). Grant microphone access. Use the built-in speakers at low volume, 10–20 cm apart, in a quiet private space. Avoid headphones. High frequencies may be audible or filtered by the hardware. Stop if anyone can hear the tones. Test before traveling.

**Anyone nearby could receive or inject data.** There is no authentication or encryption. Keep sensitive data out of demos. The library processes microphone samples locally.

## Send your first message

Copy [chirp.js](https://kucukkanat.com/chirp/lib/chirp.js) and [worklet.js](https://kucukkanat.com/chirp/lib/worklet.js) into the same local `lib/` directory. Serve this page over HTTPS or localhost. Open it on two devices, adding `#host` on just one.

```html
<button id="start">Connect</button>
<button id="send" disabled>Say hello</button>
<button id="stop">Stop</button>
<output></output>
<script type="module">
  import { createChirp } from './lib/chirp.js'

  const $ = selector => document.querySelector(selector)
  const show = value => { $('output').textContent = String(value) }
  const link = createChirp({
    role: location.hash === '#host' ? 'host' : 'guest',
    onMessage: show,
    onStatus(status, reason) {
      $('#send').disabled = status !== 'connected'
      show(reason || status)
    }
  })
  $('#start').onclick = () => {
    $('#start').disabled = true
    link.start().catch(show)
  }
  $('#send').onclick = async () => {
    $('#send').disabled = true
    try {
      await link.send('Hello!')
      show('Delivered')
    } catch (error) {
      show(error)
    } finally {
      $('#send').disabled = link.status !== 'connected'
    }
  }
  $('#stop').onclick = () => link.close()
</script>
```

For bundlers, run `npm install github:kucukkanat/chirp`, import from `@kucukkanat/chirp` and serve the package’s `docs/lib/worklet.js` at a same-origin URL passed as `workletUrl`. Cache both files with your service worker. Pin matching revisions.

- **Messages** are 1–160 UTF-8 bytes. Await each receipt before sending again. A disconnect before receipt leaves delivery uncertain.
- **State** uses `mode: 'state'` on both peers. Call `link.setState(bytes)` with a 1–10 byte Uint8Array after startup. Handle `onState(bytes, stats)` as a complete snapshot. Updates may repeat or skip. See the [game implementation](docs/hockey/hockey.js).
- **Lifecycle** starts with a user gesture. Ready means the audio graph is listening. Connected means a peer frame arrived. Signal loss triggers automatic recovery in the same session. Keep both tabs visible. A closed link requires a new instance.

## Connection quality

Tap the signal strip in either demo for recent deliveries, packet age, carrier band and noise change. Hockey pauses during dropouts. Messages retains drafts and retries pending fragments. The adaptive guard mutes output to check sudden noise rises, then resumes when the background stabilizes. Repeated rises that disappear when muted keep output muted. In messages and state modes, watch for the held quality state. Only after a user confirms nobody heard tones and lowers volume, call `link.resumeAfterCheck()` to recheck and resume at half amplitude. Diagnostics stops its scan. Keep volume low and stop if anyone hears tones.

## Develop

Use Node.js 22 or newer and a current Chromium browser.

```sh
npm ci
npm run check
npx playwright install chromium
npm run test:browser
python3 -m http.server 8080 -d docs
```

Open http://localhost:8080. Edit the modem in [src/dsp](src/dsp), protocol in [src/transport](src/transport), browser lifecycle in [src/index.js](src/index.js) and interactive scene in [scripts/coil.js](scripts/coil.js). Run `npm run build` after changes to regenerate the bundles and offline cache in `docs/`. GitHub Pages serves this directory.

Tests cover synthetic audio at 44.1 and 48 kHz, clock drift, packet loss, message receipts, browser lifecycle, physics and offline reloads. Chromium uses a simulated microphone. Verify audibility, delivery and round-trip timing on the actual device pair before relying on it.
