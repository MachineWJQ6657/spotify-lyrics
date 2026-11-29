import { describe, expect, it } from 'vitest'
import { accentFromPixels, tintOfHue } from './cover-accent'

/** `count` pixels of one colour, blue-green-red-alpha. */
const pixels = (...runs: Array<[r: number, g: number, b: number, count: number, alpha?: number]>) =>
  Uint8Array.from(runs.flatMap(([r, g, b, count, alpha = 255]) => Array.from({ length: count }, () => [b, g, r, alpha]).flat()))
const hueOf = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))
  const max = Math.max(r, g, b), span = max - Math.min(r, g, b)
  return Math.round(60 * (max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4))
}

describe('the colour of a cover', () => {
  it('is a light tint in the hue the cover is mostly in', () => {
    const blue = accentFromPixels(pixels([20, 40, 200, 300], [230, 230, 230, 100]))!
    expect(blue).toMatch(/^#[0-9a-f]{6}$/)
    expect(hueOf(blue)).toBeGreaterThan(215)
    expect(hueOf(blue)).toBeLessThan(245)
    // Light enough for text: every channel well up.
    expect(Math.min(...[1, 3, 5].map(at => parseInt(blue.slice(at, at + 2), 16)))).toBeGreaterThan(150)
    expect(hueOf(accentFromPixels(pixels([220, 30, 30, 50]))!)).toBe(0)
  })

  it('takes the colour, not the grey or the dark around it', () => {
    const cover = pixels([18, 18, 22, 700], [128, 128, 128, 200], [240, 150, 20, 100])
    expect(hueOf(accentFromPixels(cover)!)).toBeGreaterThan(25)
    expect(hueOf(accentFromPixels(cover)!)).toBeLessThan(45)
  })

  it('gives none for a cover without a colour to speak of', () => {
    expect(accentFromPixels(pixels([0, 0, 0, 500], [255, 255, 255, 500]))).toBeUndefined()
    expect(accentFromPixels(pixels([120, 118, 115, 1000]))).toBeUndefined()
    expect(accentFromPixels(pixels([10, 10, 10, 990], [255, 0, 0, 10]))).toBeUndefined()
    expect(accentFromPixels(new Uint8Array())).toBeUndefined()
    expect(accentFromPixels(pixels([255, 0, 0, 100, 0]))).toBeUndefined()
  })

  it('reads a colour that lies across the edge of two hue steps as one', () => {
    // Reds on both sides of 0 degrees.
    expect([0, 1, 2, 358, 359]).toContain(hueOf(accentFromPixels(pixels([230, 20, 40, 100], [230, 40, 20, 100]))!))
  })

  it('reads red-green-blue order when told', () => {
    const rgba = Uint8Array.from(Array.from({ length: 50 }, () => [20, 40, 200, 255]).flat())
    expect(hueOf(accentFromPixels(rgba, 'rgba')!)).toBeGreaterThan(215)
  })

  it('makes the tint of a hue', () => {
    expect(tintOfHue(0)).toBe(tintOfHue(360))
    expect(tintOfHue(-120)).toBe(tintOfHue(240))
    expect(hueOf(tintOfHue(120))).toBe(120)
  })
})
