/**
 * The colour a song's cover is mostly in, as a light tint for lyric text.
 *
 * The desktop lyrics take it for the reading rows and for the gradient of the
 * line being sung, so each song has its own colour. The tint is always light
 * and saturated (text on any desktop, over a dark edge), only its hue comes
 * from the cover. A cover without a colour to speak of (black and white, grey)
 * gives none, and the lyrics keep their usual colours.
 */

const BINS = 24

/** #rrggbb for a hue in degrees at the lightness and saturation lyric text is drawn in. */
export function tintOfHue(hue: number, saturation = .92, lightness = .84): string {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const h = ((hue % 360) + 360) % 360 / 60
  const x = chroma * (1 - Math.abs(h % 2 - 1))
  const [r, g, b] = h < 1 ? [chroma, x, 0] : h < 2 ? [x, chroma, 0] : h < 3 ? [0, chroma, x] : h < 4 ? [0, x, chroma] : h < 5 ? [x, 0, chroma] : [chroma, 0, x]
  const m = lightness - chroma / 2
  return '#' + [r, g, b].map(value => Math.round((value + m) * 255).toString(16).padStart(2, '0')).join('')
}

/**
 * `pixels`: four bytes a pixel, blue-green-red-alpha as Electron's `toBitmap()`
 * gives them (`order` says otherwise). A small copy of the cover is enough.
 */
export function accentFromPixels(pixels: ArrayLike<number>, order: 'bgra' | 'rgba' = 'bgra'): string | undefined {
  const weights = new Float64Array(BINS), xs = new Float64Array(BINS), ys = new Float64Array(BINS)
  let counted = 0, total = 0
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    if (pixels[index + 3] < 128) continue
    const r = pixels[order === 'bgra' ? index + 2 : index], g = pixels[index + 1], b = pixels[order === 'bgra' ? index : index + 2]
    counted++
    const max = Math.max(r, g, b), min = Math.min(r, g, b)
    const value = max / 255, saturation = max ? (max - min) / max : 0
    // Shadows and greys have a hue only by accident.
    if (value < .18 || saturation < .22) continue
    const span = max - min
    const hue = 60 * (max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4)
    const weight = saturation * Math.sqrt(value)
    const bin = Math.min(BINS - 1, Math.floor(hue / (360 / BINS)))
    const angle = hue * Math.PI / 180
    weights[bin] += weight; xs[bin] += Math.cos(angle) * weight; ys[bin] += Math.sin(angle) * weight
    total += weight
  }
  if (!counted || total / counted < .04) return undefined
  // The strongest hue with its two neighbours: a colour spread over a bin's edge is one colour.
  let best = 0, bestWeight = -1
  for (let bin = 0; bin < BINS; bin++) {
    const around = weights[bin] + .5 * (weights[(bin + BINS - 1) % BINS] + weights[(bin + 1) % BINS])
    if (around > bestWeight) { bestWeight = around; best = bin }
  }
  let x = 0, y = 0
  for (const bin of [(best + BINS - 1) % BINS, best, (best + 1) % BINS]) { x += xs[bin]; y += ys[bin] }
  return tintOfHue(Math.atan2(y, x) * 180 / Math.PI)
}
