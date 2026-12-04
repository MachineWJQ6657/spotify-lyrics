import { describe, expect, it } from 'vitest'
import type { LyricsDocument, LyricTrack } from '../types'
import { isUnconfirmedSearchResult } from './unconfirmed-search-result'

const track = (id: string, kind: LyricTrack['kind'], source: string): LyricTrack =>
  ({ id, language: kind === 'original' ? 'ja' : 'zh-Hans', label: kind, kind, source, lines: [{ startMs: 1000, text: '試験の行' }] })
const saved = (changes: Partial<LyricsDocument> = {}): LyricsDocument => ({
  trackId: 'song', tracks: [track('song-original', 'original', '网易云音乐 · 搜索候选'), track('song-translation', 'translation', '网易云音乐 · 翻译')],
  providerRevision: 48, ...changes
})

describe('saved lyrics that were a search result and that nothing confirmed', () => {
  it('are the ones saved under older rules from a search entry, untouched and never heard in the audio', () => {
    expect(isUnconfirmedSearchResult(saved(), 49)).toBe(true)
    expect(isUnconfirmedSearchResult(saved({ tracks: [track('song-original', 'original', 'LRCLIB · 搜索候选 + 重复词补全')] }), 49)).toBe(true)
    expect(isUnconfirmedSearchResult(saved({ sourceTrials: { netease: 'unmeasurable' } }), 49)).toBe(true)
  })

  it('are not a confident match, which was saved with the length of its entry', () => {
    expect(isUnconfirmedSearchResult(saved({ sourceDurationMs: 201_000 }), 49)).toBe(false)
  })

  it('are not the exact record of the song, nor lyrics the listener brought', () => {
    expect(isUnconfirmedSearchResult(saved({ tracks: [track('song-original', 'original', 'LRCLIB · 精确匹配')] }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ tracks: [track('song-original', 'original', 'Spotify')] }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ tracks: [track('local-1', 'original', '本地 LRC')] }), 49)).toBe(false)
  })

  it('are not lyrics the listener has had a hand in', () => {
    expect(isUnconfirmedSearchResult(saved({ userEditedTrackIds: ['song-translation'] }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ sourcePreference: 'netease' }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ translationPreference: 'kugou' }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ offsetMs: -200 }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ tracks: [...saved().tracks, track('local-pasted', 'translation', '粘贴的翻译')] }), 49)).toBe(false)
  })

  it('are not lyrics whose lines listening found in the audio, in sync or not', () => {
    const heard = { timingKey: 'key', offsetMs: 0, lines: 7, measuredAt: 1 }
    expect(isUnconfirmedSearchResult(saved({ listenedOffset: { ...heard, state: 'decided' } }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ listenedOffset: { ...heard, state: 'inconsistent' } }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ sourceTrials: { netease: 'inconsistent' } }), 49)).toBe(false)
  })

  it('are not lyrics saved under the rules of today, an empty document, or none', () => {
    expect(isUnconfirmedSearchResult(saved({ providerRevision: 49 }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ providerRevision: undefined }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(saved({ tracks: [] }), 49)).toBe(false)
    expect(isUnconfirmedSearchResult(null, 49)).toBe(false)
  })
})
