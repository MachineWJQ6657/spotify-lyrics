import { beforeEach, describe, expect, it } from 'vitest'
import { conditionsKey, markFadeChanged, notePlayback, playState, resetPlayConditions, subscribePlayConditions } from './play-conditions'

const report = (id: string, positionMs: number, durationMs = 240_000, more: Record<string, unknown> = {}) =>
  ({ track: { id, durationMs }, positionMs, isPlaying: true, playbackSource: 'local', ...more })

beforeEach(() => resetPlayConditions())

describe('how the song on now is being played', () => {
  it('counts plays: another song, and the same song started again from the top', () => {
    notePlayback(report('a', 0), 1000)
    expect(playState()).toMatchObject({ trackId: 'a', serial: 1, enteredAtEnd: false, local: true, fadeChangedAt: 0 })
    notePlayback(report('a', 30_000), 31_000)
    expect(playState()?.serial).toBe(1)
    notePlayback(report('b', 0, 200_000, { enteredAtEnd: true }), 32_000)
    expect(playState()).toMatchObject({ trackId: 'b', serial: 2, enteredAtEnd: true })
    // Seeking about inside the song is the same play.
    notePlayback(report('b', 90_000, 200_000), 40_000)
    notePlayback(report('b', 20_000, 200_000), 41_000)
    expect(playState()?.serial).toBe(2)
    // Back to the top from well inside: played again, and picked (it had not run out).
    notePlayback(report('b', 500, 200_000), 42_000)
    expect(playState()).toMatchObject({ serial: 3, enteredAtEnd: false })
    // Run to its end and round again (repeat one): the song ran into itself.
    notePlayback(report('b', 199_000, 200_000), 240_000)
    notePlayback(report('b', 300, 200_000), 242_000)
    expect(playState()).toMatchObject({ serial: 4, enteredAtEnd: true })
  })

  it('learns a moment later that the previous song ran into this one', () => {
    notePlayback(report('a', 0), 1000)
    notePlayback(report('a', 800, 240_000, { enteredAtEnd: true }), 1800)
    expect(playState()?.enteredAtEnd).toBe(true)
  })

  it('does not take the ordinary shortening of a picked song for a change of the setting', () => {
    notePlayback(report('a', 0, 256_000), 0)
    // About five seconds in, Spotify shortens the reported length by the crossfade time.
    notePlayback(report('a', 5200, 249_000, { fadeTrimMs: 7000 }), 5200)
    notePlayback(report('a', 60_000, 249_000, { fadeTrimMs: 7000 }), 60_000)
    expect(playState()?.fadeChangedAt).toBe(0)
  })

  it('sees the crossfade turned on in the middle of a song', () => {
    notePlayback(report('a', 0, 256_000), 0)
    notePlayback(report('a', 80_000, 256_000), 80_000)
    notePlayback(report('a', 81_000, 249_000, { fadeTrimMs: 7000 }), 81_000)
    expect(playState()?.fadeChangedAt).toBe(81_000)
  })

  it('sees it turned on in a song that began already short', () => {
    notePlayback(report('a', 0, 249_000, { enteredAtEnd: true }), 0)
    notePlayback(report('a', 6000, 244_000, { fadeTrimMs: 5000, enteredAtEnd: true }), 6000)
    expect(playState()?.fadeChangedAt).toBe(6000)
  })

  it('sees the crossfade turned off: the song gets its seconds back', () => {
    notePlayback(report('a', 0, 249_000, { enteredAtEnd: true }), 0)
    notePlayback(report('a', 40_000, 256_000, { enteredAtEnd: true }), 40_000)
    expect(playState()?.fadeChangedAt).toBe(40_000)
  })

  it('leaves the mix-up of two lengths where one song follows another alone', () => {
    notePlayback(report('a', 0, 200_000), 0)
    notePlayback(report('a', 900, 207_000), 900)
    expect(playState()?.fadeChangedAt).toBe(0)
    // And a change of length that is no whole number of seconds is another recording's length, not a crossfade.
    notePlayback(report('a', 50_000, 207_430), 50_000)
    expect(playState()?.fadeChangedAt).toBe(0)
  })

  it('names the conditions of a play', () => {
    expect(conditionsKey({ enteredAtEnd: true, local: true }, { trimMs: 7000, on: true })).toBe('f7e')
    expect(conditionsKey({ enteredAtEnd: false, local: true }, { trimMs: 7000, on: true })).toBe('f7p')
    // The time is remembered while the crossfade is off; off is off.
    expect(conditionsKey({ enteredAtEnd: false, local: true }, { trimMs: 7000, on: false })).toBe('f0p')
    expect(conditionsKey({ enteredAtEnd: true, local: true }, { trimMs: 0, on: null })).toBe('f0e')
    // On a Mac the Spotify app's keys are the Mac's own; the Web API's key is the same everywhere.
    expect(conditionsKey({ enteredAtEnd: true, local: true }, { trimMs: 7000, on: true }, true)).toBe('mf7e')
    expect(conditionsKey({ enteredAtEnd: false, local: true }, { trimMs: 7000, on: false }, true)).toBe('mf0p')
    expect(conditionsKey({ enteredAtEnd: false, local: false }, { trimMs: 7000, on: true }, true)).toBe('w')
    expect(conditionsKey({ enteredAtEnd: true, local: false }, { trimMs: 7000, on: true })).toBe('w')
    expect(conditionsKey(null, { trimMs: 7000, on: true })).toBe('w')
  })

  it('tells who listens when a play begins or the setting changes in it', () => {
    let told = 0
    const off = subscribePlayConditions(() => { told++ })
    notePlayback(report('a', 0), 0)
    notePlayback(report('a', 1000), 1000)
    expect(told).toBe(1)
    expect(markFadeChanged(5000)).toBe(true)
    expect(told).toBe(2)
    expect(playState()?.fadeChangedAt).toBe(5000)
    off()
    notePlayback(report('b', 0), 9000)
    expect(told).toBe(2)
  })

  it('has nothing to say without a song', () => {
    notePlayback(null)
    notePlayback({ track: null, positionMs: 0 })
    expect(playState()).toBeNull()
    expect(markFadeChanged()).toBe(false)
  })
})
