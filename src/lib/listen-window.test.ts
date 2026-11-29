import { describe, expect, it } from 'vitest'
import { positionAt, windowHasLines } from './listen-window'

// A song with a 40 s intro, two verses and a 30 s break between them.
const lines = [40_000, 44_000, 48_000, 52_000, 56_000, 90_000, 94_000, 98_000].map(startMs => ({ startMs }))

describe('when a stretch of sound is worth listening to', () => {
  it('is not during the intro, and is as the singing comes near', () => {
    expect(windowHasLines(lines, 0, 8000)).toBe(false)
    expect(windowHasLines(lines, 12_000, 24_000)).toBe(false)
    expect(windowHasLines(lines, 24_000, 36_000)).toBe(true)
    expect(windowHasLines(lines, 36_000, 48_000)).toBe(true)
  })

  it('is not in a long break between verses', () => {
    expect(windowHasLines(lines, 62_000, 74_000)).toBe(false)
    expect(windowHasLines(lines, 74_000, 86_000)).toBe(true)
  })

  it('allows for a file that is some seconds off, both ways', () => {
    // The last line starts at 98 s: a window that begins three seconds after it may still hold it.
    expect(windowHasLines(lines, 101_000, 113_000)).toBe(true)
    expect(windowHasLines(lines, 103_000, 115_000)).toBe(false)
    expect(windowHasLines(lines, 20_000, 35_000)).toBe(false)
    expect(windowHasLines(lines, 20_000, 36_500)).toBe(true)
  })

  it('has nothing to say for no lines or no window', () => {
    expect(windowHasLines([], 0, 12_000)).toBe(false)
    expect(windowHasLines(lines, 50_000, 50_000)).toBe(false)
  })

  it('reads the song position at a moment from the last report', () => {
    expect(positionAt({ positionMs: 30_000, observedAtMs: 1000, isPlaying: true }, 5000)).toBe(34_000)
    expect(positionAt({ positionMs: 30_000, observedAtMs: 1000, isPlaying: false }, 5000)).toBeNull()
    expect(positionAt(null, 5000)).toBeNull()
  })
})
