import { describe, expect, it } from 'vitest'
import type { ListenedOffset } from '../types'
import { conditionOffset, knownUnder, needsVerification, settleListen } from './listen-verification'

const result = (offsetMs: number, more: Partial<ListenedOffset> = {}): ListenedOffset =>
  ({ timingKey: 'k', state: 'decided', offsetMs, measuredDeltaMs: offsetMs, lines: 9, measuredAt: 1, ...more })
const settle = (saved: ListenedOffset | undefined, measured: ListenedOffset, key = 'f7e', more: { fadeChanged?: boolean; confirmable?: boolean } = {}) =>
  settleListen({ saved, measured, key, fadeChanged: more.fadeChanged ?? false, confirmable: more.confirmable ?? true })

describe('whether a measured song is listened to again', () => {
  it('is, once, under conditions it has not been heard under', () => {
    const saved = result(200, { measuredUnder: 'f0p' })
    const ask = (key: string, measuredAt = 0, fadeChangedAt = 0) => needsVerification({ listened: saved, timingKey: 'k', key, measuredAt, fadeChangedAt })
    expect(ask('f0p')).toBe(false)
    expect(ask('f7e')).toBe(true)
    // Measured in this play already: not again.
    expect(ask('f7e', 5000)).toBe(false)
  })

  it('is after the crossfade setting changed in the play, whatever is known', () => {
    const saved = result(200, { measuredUnder: 'f0p' })
    expect(needsVerification({ listened: saved, timingKey: 'k', key: 'f0p', measuredAt: 0, fadeChangedAt: 9000 })).toBe(true)
    expect(needsVerification({ listened: saved, timingKey: 'k', key: 'f0p', measuredAt: 5000, fadeChangedAt: 9000 })).toBe(true)
    expect(needsVerification({ listened: saved, timingKey: 'k', key: 'f0p', measuredAt: 12_000, fadeChangedAt: 9000 })).toBe(false)
  })

  it('is not when nothing usable is saved, or what is saved is for other lyrics', () => {
    expect(needsVerification({ listened: undefined, timingKey: 'k', key: 'f7e', measuredAt: 0, fadeChangedAt: 0 })).toBe(false)
    expect(needsVerification({ listened: result(0, { state: 'inconsistent' }), timingKey: 'k', key: 'f7e', measuredAt: 0, fadeChangedAt: 0 })).toBe(false)
    // The listener reset this song to zero: their word stands.
    expect(needsVerification({ listened: result(300, { state: 'dismissed' }), timingKey: 'k', key: 'f7e', measuredAt: 0, fadeChangedAt: 9000 })).toBe(false)
    expect(needsVerification({ listened: result(300), timingKey: 'other', key: 'f7e', measuredAt: 0, fadeChangedAt: 0 })).toBe(false)
  })

  it('knows the conditions a result holds under', () => {
    const saved = result(200, { measuredUnder: 'f0p', conditions: ['f0e'], byCondition: { f7e: { offsetMs: 900 } } })
    expect(['f0p', 'f0e', 'f7e', 'f7p'].map(key => knownUnder(saved, key))).toEqual([true, true, true, false])
    // A result from before the conditions were kept is known under none: its next play checks it.
    expect(knownUnder(result(200), 'f0p')).toBe(false)
  })
})

describe('what a finished session means', () => {
  it('saves the first measurement of a song with the conditions it was taken under', () => {
    expect(settle(undefined, result(240))).toEqual({ save: result(240, { measuredUnder: 'f7e' }), playOffset: null })
    // An inconsistent file is a verdict too.
    expect(settle(undefined, result(0, { state: 'inconsistent' })).save).toMatchObject({ state: 'inconsistent', measuredUnder: 'f7e' })
    // Saved for other lyrics of the song: this is a first measurement.
    expect(settle(result(900, { timingKey: 'old' }), result(240)).save).toEqual(result(240, { measuredUnder: 'f7e' }))
  })

  it('notes the conditions when a check agrees, and changes nothing else', () => {
    const saved = result(200, { measuredUnder: 'f0p' })
    expect(settle(saved, result(310))).toEqual({ save: { ...saved, conditions: ['f7e'] }, playOffset: null })
    // A result from before conditions were kept gets the first conditions it is checked under.
    expect(settle(result(200), result(150)).save).toEqual(result(200, { measuredUnder: 'f7e' }))
    // Known already: nothing to add.
    expect(settle({ ...saved, conditions: ['f7e'] }, result(210)).save).toEqual({ ...saved, conditions: ['f7e'] })
  })

  it('uses a check that differs for this play, and keeps it for the conditions once a second play agrees', () => {
    const saved = result(200, { measuredUnder: 'f0p' })
    const first = settle(saved, result(1100))
    expect(first.playOffset).toEqual({ timingKey: 'k', offsetMs: 1100, measuredDeltaMs: 1100, because: 'conditions' })
    expect(first.save).toEqual({ ...saved, pending: { f7e: 1100 } })
    // The song's own offset is untouched.
    expect(first.save!.offsetMs).toBe(200)
    const second = settle(first.save, result(1180))
    expect(second.save).toEqual({ ...saved, byCondition: { f7e: { offsetMs: 1180, measuredDeltaMs: 1180 } } })
    expect(second.playOffset).toMatchObject({ offsetMs: 1180, because: 'conditions', savedFor: 'f7e' })
    expect(conditionOffset(second.save, 'k', 'f7e')).toEqual({ timingKey: 'k', offsetMs: 1180, measuredDeltaMs: 1180, because: 'conditions', savedFor: 'f7e' })
    expect(conditionOffset(second.save, 'k', 'f7p')).toBeUndefined()
    expect(conditionOffset(second.save, 'other', 'f7e')).toBeUndefined()
  })

  it('starts over when the second play under the conditions says something else again', () => {
    const saved = result(200, { measuredUnder: 'f0p', pending: { f7e: 1100 } })
    expect(settle(saved, result(4200)).save).toEqual({ ...saved, pending: { f7e: 4200 } })
    // And forgets the one-off when that play agrees with the song's own offset after all.
    expect(settle(saved, result(180)).save).toEqual(result(200, { measuredUnder: 'f0p', conditions: ['f7e'] }))
  })

  it('keeps what is measured in a play the crossfade setting changed in for that play only', () => {
    const saved = result(200, { measuredUnder: 'f7e' })
    expect(settle(saved, result(4400), 'f7e', { fadeChanged: true })).toEqual({ playOffset: { timingKey: 'k', offsetMs: 4400, measuredDeltaMs: 4400, because: 'fade-changed' } })
    // It agrees after all: nothing for this play either.
    expect(settle(saved, result(260), 'f7e', { fadeChanged: true })).toEqual({ playOffset: null })
    // A song never measured before is not given its lasting result by such a play.
    expect(settle(undefined, result(4400), 'f7e', { fadeChanged: true })).toEqual({ playOffset: { timingKey: 'k', offsetMs: 4400, measuredDeltaMs: 4400, because: 'fade-changed' } })
    expect(settle(undefined, result(0, { state: 'inconsistent' }), 'f7e', { fadeChanged: true })).toEqual({})
  })

  it('does not undo a measured file because one play could not be placed', () => {
    const saved = result(200, { measuredUnder: 'f0p' })
    expect(settle(saved, result(0, { state: 'inconsistent', lines: 7 }))).toEqual({})
  })

  it('still confirms or replaces a large offset on its second play', () => {
    const large = result(4200, { measuredUnder: 'f7e' })
    expect(settle(large, result(4300), 'f7e').save).toEqual({ ...large, confirmed: true })
    expect(settle(large, result(200), 'f7e').save).toEqual(result(200, { measuredUnder: 'f7e' }))
    // In the play that measured it, it is not its own confirmation.
    expect(settle(large, result(4250), 'f7e', { confirmable: false }).save).toEqual(large)
    // Once confirmed, a play that differs is a matter of that play's conditions.
    const confirmed = { ...large, confirmed: true }
    expect(settle(confirmed, result(200), 'f0p').save).toEqual({ ...confirmed, pending: { f0p: 200 } })
  })
})
