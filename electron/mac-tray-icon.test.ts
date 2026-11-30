import { describe, expect, it } from 'vitest'
import { MAC_TRAY_POINTS, macTrayBitmap } from './mac-tray-icon'

const alphaAt = (bitmap: Buffer, pixels: number, x: number, y: number) => bitmap[(Math.round(y) * pixels + Math.round(x)) * 4 + 3]

describe('the mark for the macOS menu bar', () => {
  for (const pixels of [MAC_TRAY_POINTS, MAC_TRAY_POINTS * 2]) {
    it(`is black with transparency only, ${pixels} pixels a side`, () => {
      const bitmap = macTrayBitmap(pixels)
      expect(bitmap).toHaveLength(pixels * pixels * 4)
      for (let at = 0; at < bitmap.length; at += 4) expect([bitmap[at], bitmap[at + 1], bitmap[at + 2]]).toEqual([0, 0, 0])
    })

    it(`draws three lines set as an S and leaves the rest clear, ${pixels} pixels a side`, () => {
      const bitmap = macTrayBitmap(pixels)
      const unit = pixels / MAC_TRAY_POINTS
      // The corners and the edge rows are clear.
      for (const [x, y] of [[0, 0], [pixels - 1, 0], [0, pixels - 1], [pixels - 1, pixels - 1], [pixels / 2, 0], [pixels / 2, pixels - 1]]) expect(alphaAt(bitmap, pixels, x, y)).toBe(0)
      const rowOf = (line: number) => (3.6 + line * 5.4) * unit
      // First line: at the right, solid; nothing at the left.
      expect(alphaAt(bitmap, pixels, 12 * unit, rowOf(0))).toBe(255)
      expect(alphaAt(bitmap, pixels, 3 * unit, rowOf(0))).toBe(0)
      // Second line: the whole width, solid where it has been sung and lighter after.
      expect(alphaAt(bitmap, pixels, 5 * unit, rowOf(1))).toBe(255)
      expect(alphaAt(bitmap, pixels, 13.5 * unit, rowOf(1))).toBeGreaterThan(100)
      expect(alphaAt(bitmap, pixels, 13.5 * unit, rowOf(1))).toBeLessThan(160)
      // Third line: at the left, lightest; nothing at the right.
      expect(alphaAt(bitmap, pixels, 6 * unit, rowOf(2))).toBeGreaterThan(60)
      expect(alphaAt(bitmap, pixels, 6 * unit, rowOf(2))).toBeLessThan(100)
      expect(alphaAt(bitmap, pixels, 15 * unit, rowOf(2))).toBe(0)
    })
  }

  it('has smooth round ends: some pixels are neither clear nor solid', () => {
    const bitmap = macTrayBitmap(MAC_TRAY_POINTS * 2)
    const tones = new Set<number>()
    for (let at = 3; at < bitmap.length; at += 4) tones.add(bitmap[at])
    expect(tones.size).toBeGreaterThan(8)
  })
})
