import { describe, expect, it } from 'vitest'
import { LISTEN_MIN_LINES, LyricOffsetEstimator, type LineDelta } from './lyric-offset'

const delta = (index: number, deltaMs: number, repeated = false): LineDelta =>
  ({ index, lineMs: index * 4000, sungMs: index * 4000 + deltaMs, deltaMs, score: -0.2, phones: 10, ...(repeated ? { repeated: true } : {}) })

describe('adjusted early, settled later', () => {
  it('offers what the first lines agree on while it goes on collecting', () => {
    const estimator = new LyricOffsetEstimator()
    expect(estimator.add([delta(1, 1020), delta(2, 1060)])).toEqual({ state: 'collecting', lines: 2, windows: 1 })
    const third = estimator.add([delta(3, 1040)])
    expect(third).toMatchObject({ state: 'collecting', lines: 3, provisionalOffsetMs: 890 })
    // The result itself still waits for the usual number of lines.
    estimator.add([delta(4, 1030), delta(5, 1050)])
    const settled = estimator.add([delta(6, 1045)])
    expect(settled).toMatchObject({ state: 'decided', lines: LISTEN_MIN_LINES, offsetMs: 890 })
    expect(settled.provisionalOffsetMs).toBeUndefined()
  })

  it('says "no shift" early too', () => {
    const estimator = new LyricOffsetEstimator()
    expect(estimator.add([delta(1, 120), delta(2, 160), delta(3, 180)])).toMatchObject({ state: 'collecting', provisionalOffsetMs: 0 })
  })

  it('offers nothing while the lines disagree, or are words the song repeats', () => {
    const scattered = new LyricOffsetEstimator()
    expect(scattered.add([delta(1, 1000), delta(2, -3000), delta(3, 9000)]).provisionalOffsetMs).toBeUndefined()
    const repeated = new LyricOffsetEstimator()
    expect(repeated.add([delta(1, 1000, true), delta(2, 1010, true), delta(3, 1020, true)]).provisionalOffsetMs).toBeUndefined()
    // One stray line among four does not stop it.
    const mostly = new LyricOffsetEstimator()
    expect(mostly.add([delta(1, 1000), delta(2, 1010), delta(3, 1020), delta(4, 24_000)]).provisionalOffsetMs).toBe(870)
  })
})

describe('checking a result that is saved', () => {
  it('is settled by three lines at the saved offset, two of them words sung once', () => {
    const estimator = new LyricOffsetEstimator()
    expect(estimator.add([delta(1, 300)], 320).state).toBe('collecting')
    expect(estimator.add([delta(2, 340), delta(3, 280, true)], 320)).toMatchObject({ state: 'decided', lines: 3, measuredDeltaMs: 300, offsetMs: 0 })
  })

  it('goes on to the full rule when this play is somewhere else', () => {
    const estimator = new LyricOffsetEstimator()
    // Saved: 300 ms. This play: 4.5 s.
    expect(estimator.add([delta(1, 4500), delta(2, 4520), delta(3, 4480)], 300)).toMatchObject({ state: 'collecting', provisionalOffsetMs: 4350 })
    estimator.add([delta(4, 4510), delta(5, 4490)], 300)
    expect(estimator.add([delta(6, 4500)], 300)).toMatchObject({ state: 'decided', measuredDeltaMs: 4500 })
  })

  it('is not settled by repeated words alone, or by a minority of the lines heard', () => {
    const repeated = new LyricOffsetEstimator()
    expect(repeated.add([delta(1, 300, true), delta(2, 310, true), delta(3, 290, true)], 300).state).toBe('collecting')
    const minority = new LyricOffsetEstimator()
    expect(minority.add([delta(1, 300), delta(2, 310), delta(3, 290), delta(4, 5000), delta(5, 5020)], 300).state).toBe('collecting')
  })
})
