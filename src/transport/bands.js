// Twelve 100 Hz-spaced carriers inside the existing output filter's passband.
export const BANDS = Object.freeze([20600, 20400, 20300])
export const TIMEOUTS = Object.freeze([0.46, 0.65, 1.05])

// Keep legacy IDs 1–9 for same-band presets. Two further groups cover
// every other ordered pair without changing the meanings of saved links.
export const PRESETS = Object.freeze(
  Array.from({ length: 27 }, (_, i) =>
    Object.freeze({
      bandHz: BANDS[i % 3],
      replyBandHz: BANDS[(i + Math.floor(i / 9)) % 3],
      profile: Math.floor(i / 3) % 3,
    }),
  ),
)
