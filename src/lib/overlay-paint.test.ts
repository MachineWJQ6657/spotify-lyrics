import { describe, expect, it } from 'vitest'
import { lineSweep } from './overlay-paint'

const lines = [
  { startMs: 10_000, text: 'あさのまど' },
  { startMs: 13_000, text: 'とおいえき' },
  { startMs: 16_000, text: '' },
  { startMs: 60_000, text: 'よあけのバス', endMs: 62_500 },
  { startMs: 70_000, text: 'うみまでのちず' }
]

describe('the sweep through the line being sung', () => {
  it('runs over the time the line has, in ten steps a second', () => {
    expect(lineSweep(lines, 0, 10_000)).toEqual({ durationMs: 3000, elapsedMs: 0, steps: 30 })
    expect(lineSweep(lines, 0, 11_250)).toEqual({ durationMs: 3000, elapsedMs: 1250, steps: 30 })
  })

  it('is over when the line is, and has not begun before it', () => {
    expect(lineSweep(lines, 0, 99_000)?.elapsedMs).toBe(3000)
    expect(lineSweep(lines, 0, 9_000)?.elapsedMs).toBe(0)
  })

  it('ends with the line where the line says when it ends', () => {
    expect(lineSweep(lines, 3, 61_000)).toEqual({ durationMs: 2500, elapsedMs: 1000, steps: 25 })
  })

  it('does not crawl through a line that an interlude follows', () => {
    // Five characters before 44 seconds without words: a breath and 450 ms a character.
    const before = [{ startMs: 16_000, text: 'あさのまど' }, { startMs: 60_000, text: 'つぎ' }]
    expect(lineSweep(before, 0, 16_000)?.durationMs).toBe(1500 + 5 * 450)
    // The last line of a song has no next line to end it.
    expect(lineSweep(lines, 4, 70_000)?.durationMs).toBe(1500 + 7 * 450)
  })

  it('gives a line that is over at once a moment all the same', () => {
    const quick = [{ startMs: 1000, text: 'あ' }, { startMs: 1100, text: 'い' }]
    expect(lineSweep(quick, 0, 1000)).toEqual({ durationMs: 600, elapsedMs: 0, steps: 6 })
  })

  it('has nothing to sweep in a row without words, or outside the song', () => {
    expect(lineSweep(lines, 2, 20_000)).toBeUndefined()
    expect(lineSweep(lines, -1, 0)).toBeUndefined()
    expect(lineSweep(lines, 9, 0)).toBeUndefined()
  })

  it('counts characters, not the spaces between phrases', () => {
    const spaced = [{ startMs: 0, text: 'あさ　の まど' }, { startMs: 90_000, text: 'つぎ' }]
    expect(lineSweep(spaced, 0, 0)?.durationMs).toBe(1500 + 5 * 450)
  })
})
