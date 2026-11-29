import { beforeEach, describe, expect, it } from 'vitest'
import type { LyricsDocument, PlaybackSnapshot, PlayOffset } from '../types'
import { displayLyricsOffset, listenedLyricsOffset, listenTimingKey } from './listened-offset'
import { listenTarget } from './listen-controller'
import { listenStatus } from './listen-status'
import { useAppStore } from '../store/useAppStore'

const original = { id: 'o', language: 'ja', label: '日本語', kind: 'original' as const, source: 'LRCLIB',
  lines: Array.from({ length: 10 }, (_, index) => ({ startMs: 8000 + index * 4000, text: `行${index}` })) }
const timingKey = listenTimingKey(original)
const measured = (offsetMs: number, more: Partial<LyricsDocument> = {}): LyricsDocument => ({ trackId: 't', tracks: [original],
  listenedOffset: { timingKey, state: 'decided', offsetMs, measuredDeltaMs: offsetMs, lines: 9, measuredAt: 1, measuredUnder: 'f0p' }, ...more })
const forPlay = (offsetMs: number, more: Partial<PlayOffset> = {}): PlayOffset => ({ timingKey, offsetMs, measuredDeltaMs: offsetMs, because: 'fade-changed', ...more })
const playback: PlaybackSnapshot = { track: { id: 't', name: 'n', artist: 'a', album: '', coverUrl: '', durationMs: 200_000 }, positionMs: 30_000, observedAtMs: 1, isPlaying: true }

describe('the listened offset of the play going on', () => {
  it('comes before the song’s saved one while it is there', () => {
    expect(listenedLyricsOffset(measured(200))).toBe(200)
    expect(listenedLyricsOffset(measured(200, { playOffset: forPlay(4400) }))).toBe(4400)
    // A play that needs no shift although the song has one.
    expect(listenedLyricsOffset(measured(200, { playOffset: forPlay(0) }))).toBe(0)
    // A song never measured before, heard in a play the crossfade changed in.
    expect(listenedLyricsOffset({ trackId: 't', tracks: [original], playOffset: forPlay(4400) })).toBe(4400)
  })

  it('gives way to the listener’s own offset, to the switch, and to other lyrics', () => {
    expect(displayLyricsOffset(measured(200, { playOffset: forPlay(4400), offsetMs: -500 }), 0)).toBe(-500)
    expect(displayLyricsOffset(measured(200, { playOffset: forPlay(4400) }), 0, false)).toBe(0)
    expect(listenedLyricsOffset(measured(200, { playOffset: forPlay(4400, { timingKey: 'other' }) }))).toBe(200)
  })

  it('says in the sync tab what this play follows, and that the saved calibration stands', () => {
    const status = (playOffset: PlayOffset) => listenStatus({ document: measured(200, { playOffset }), listening: false, enabled: true, playing: true, reason: 'already-measured' })
    expect(status(forPlay(4400))).toEqual({ action: '立即重新校准', canRun: true,
      text: '淡入淡出的设置在这首歌播放时变了，这次播放按重新听到的时间显示：歌词延后 4.40 秒。这首歌保存的校准没有改。' })
    expect(status(forPlay(0)).text).toBe('淡入淡出的设置在这首歌播放时变了，这次播放重新听过：歌词不用调整。这首歌保存的校准没有改。')
    expect(status(forPlay(-900, { because: 'conditions' })).text).toBe('这次播放听到的时间和保存的校准不同，这次按听到的显示：歌词提前 0.90 秒。下次这样播放时再听到同样的结果，就会记下来。')
    // While a session is still listening: what its first lines agree on is said, with the session going on.
    const early = listenStatus({ document: measured(0, { playOffset: forPlay(890, { because: 'provisional' }) }), listening: true, enabled: true, playing: true })
    expect(early).toEqual({ action: '立即重新校准', canRun: false, text: '已按先听到的几句调整：歌词延后 0.89 秒。还在继续听，听够了再定下来。' })
    expect(status(forPlay(1100, { because: 'conditions', savedFor: 'f7e' })).text).toBe('这样播放时这首歌的时间和平时不同，已按以前两次听到的结果显示：歌词延后 1.10 秒。')
  })
})

describe('listening to a measured song again', () => {
  const decide = (lyrics: LyricsDocument, more: { verify?: boolean; settledThisPlay?: boolean } = {}) =>
    listenTarget({ playback, lyrics, enabled: true, demoMode: false, manualActive: false, ...more })

  it('happens only when this play calls for a check', () => {
    expect(decide(measured(200))).toEqual({ reason: 'already-measured' })
    expect(decide(measured(200), { verify: true })).toMatchObject({ target: { trackId: 't', timingKey } })
  })

  it('never overrides the listener’s own offset', () => {
    expect(decide(measured(200, { offsetMs: 300 }), { verify: true })).toEqual({ reason: 'manual-offset' })
  })

  it('does not go round again in a play that was measured and saved nothing', () => {
    expect(decide({ trackId: 't', tracks: [original] }, { settledThisPlay: true })).toEqual({ reason: 'play-settled' })
    expect(decide({ trackId: 't', tracks: [original] })).toMatchObject({ target: { trackId: 't' } })
  })
})

describe('keeping it out of what is saved', () => {
  beforeEach(() => useAppStore.setState({ lyrics: measured(200), library: { t: measured(200) }, playback, demoMode: false }))

  it('shows on the song on screen and never reaches the library', () => {
    useAppStore.getState().setPlayOffset('t', forPlay(4400))
    expect(useAppStore.getState().lyrics?.playOffset).toEqual(forPlay(4400))
    expect(useAppStore.getState().library.t.playOffset).toBeUndefined()
    // Saving the song for another reason does not take it along.
    useAppStore.getState().setListenedOffset('t', { ...measured(200).listenedOffset!, conditions: ['f7e'] })
    expect(useAppStore.getState().lyrics?.playOffset).toEqual(forPlay(4400))
    expect(useAppStore.getState().library.t.playOffset).toBeUndefined()
    expect(useAppStore.getState().library.t.listenedOffset?.conditions).toEqual(['f7e'])
  })

  it('is the same object until it changes, and is for the song on screen only', () => {
    useAppStore.getState().setPlayOffset('t', forPlay(4400))
    const before = useAppStore.getState().lyrics
    useAppStore.getState().setPlayOffset('t', forPlay(4400))
    expect(useAppStore.getState().lyrics).toBe(before)
    useAppStore.getState().setPlayOffset('another', forPlay(100))
    expect(useAppStore.getState().lyrics).toBe(before)
    useAppStore.getState().setPlayOffset('t', null)
    expect(useAppStore.getState().lyrics?.playOffset).toBeUndefined()
  })

  it('goes when the listener sets the song’s offset by hand or resets it', () => {
    useAppStore.getState().setPlayOffset('t', forPlay(4400))
    useAppStore.getState().setLyricsOffset(0)
    expect(useAppStore.getState().lyrics?.playOffset).toBeUndefined()
    expect(useAppStore.getState().lyrics?.listenedOffset?.state).toBe('dismissed')
  })
})
