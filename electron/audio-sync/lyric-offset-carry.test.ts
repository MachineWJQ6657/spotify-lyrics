import { describe, expect, it } from 'vitest'
import { LyricOffsetEstimator, type LineDelta } from './lyric-offset'

const delta = (index: number, deltaMs: number, score = -0.2): LineDelta => ({ index, lineMs: index * 4000, sungMs: index * 4000 + deltaMs, deltaMs, score, phones: 10 })

describe('lines of an unfinished session count in the next play', () => {
  it('lets a song come to its result over two plays that were each too short', () => {
    // First play: three lines, then the song was skipped.
    const first = new LyricOffsetEstimator()
    expect(first.add([delta(1, 300), delta(2, 320), delta(3, 290)]).state).toBe('collecting')
    const left = first.evidence
    expect(left).toHaveLength(3)
    expect(left[0]).not.toHaveProperty('window')
    // Second play: three more lines are enough.
    const second = new LyricOffsetEstimator()
    second.seed(left)
    expect(second.add([delta(4, 310)]).state).toBe('collecting')
    expect(second.add([delta(5, 330), delta(6, 300)])).toMatchObject({ state: 'decided', lines: 6, measuredDeltaMs: 305 })
  })

  it('counts what was carried as one earlier window, and offers the provisional offset at once', () => {
    const estimator = new LyricOffsetEstimator()
    estimator.seed([delta(1, 1000), delta(2, 1010), delta(3, 1020)])
    expect(estimator.decision()).toMatchObject({ state: 'collecting', lines: 3, windows: 1, provisionalOffsetMs: 860 })
  })

  it('takes this play\u2019s own hearing of a line over the carried one', () => {
    const estimator = new LyricOffsetEstimator()
    estimator.seed([delta(1, 300, -0.1), delta(2, 320)])
    estimator.add([delta(1, 340, -0.9)])
    expect(estimator.observations.find(item => item.index === 1)).toMatchObject({ deltaMs: 340, window: 1 })
    expect(estimator.observations.find(item => item.index === 1)).not.toHaveProperty('carried')
  })

  it('drops what was carried when three lines of this play sit elsewhere', () => {
    // The earlier play was 4.2 s off (its clock, not the file); this one is not.
    const estimator = new LyricOffsetEstimator()
    estimator.seed([delta(1, 4500), delta(2, 4520), delta(3, 4480)])
    estimator.add([delta(4, 300), delta(5, 310)])
    expect(estimator.observations).toHaveLength(5)
    const after = estimator.add([delta(6, 290)])
    expect(estimator.observations.map(item => item.index)).toEqual([4, 5, 6])
    expect(after).toMatchObject({ state: 'collecting', lines: 3, provisionalOffsetMs: 0 })
    // And never calls the file inconsistent for it.
    expect(after.state).not.toBe('inconsistent')
  })

  it('is seeded only when it has heard nothing yet, and can let go of the carried lines', () => {
    const estimator = new LyricOffsetEstimator()
    estimator.add([delta(1, 300)])
    estimator.seed([delta(7, 900)])
    expect(estimator.observations).toHaveLength(1)
    const other = new LyricOffsetEstimator()
    other.seed([delta(1, 300), delta(2, 310)])
    other.add([delta(3, 305)])
    other.dropCarried()
    expect(other.observations.map(item => item.index)).toEqual([3])
    expect(other.decision()).toMatchObject({ lines: 1, windows: 1 })
  })
})
