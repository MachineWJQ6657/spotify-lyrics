import { afterEach, describe, expect, it, vi } from 'vitest'
import { completeRomanization, needsSungReadings, preserveLyricsCalibration, ROMANIZATION_REVISION } from './usePlayback'
import type { LyricTrack } from '../types'
import { effectiveProviderDurationBucket, lyricsProviderContext, matchedSupplementalLineCount, mergeUserEditedTracks, preservedUserEditedTrackIds, providerDurationBucket, providerRequestMatches, romanizationNeedsRepair, shouldBypassProviderCache } from './usePlayback'

const original: LyricTrack = {
  id: 'ja', language: 'ja', label: '日本語', kind: 'original', source: 'test',
  lines: [0, 2000, 4000, 6000].map((startMs, index) => ({ startMs, text: `日本語${index}` }))
}

describe('romanization completeness', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('regenerates old automatic readings once without invalidating clean provider romanization', async () => {
    const input: LyricTrack = { ...original, lines: [{ startMs: 1000, text: '待って' }] }
    const stale: LyricTrack = { id: 'roma', kind: 'romanization', language: 'romaji', label: 'Romaji',
      source: 'Kuroshiro · Kuromoji', lines: [{ startMs: 1000, text: 'mate' }] }
    const romanize = vi.fn().mockResolvedValue(['matte'])
    vi.stubGlobal('window', { syllable: { lyrics: { romanize } } })
    expect(romanizationNeedsRepair(input, stale)).toBe(true)
    const repaired = await completeRomanization(input, [input, stale])
    expect(repaired[1]).toMatchObject({ generatedRomanizationRevision: ROMANIZATION_REVISION, lines: [{ text: 'matte' }] })
    expect(romanizationNeedsRepair(input, repaired[1])).toBe(false)
    expect(await completeRomanization(input, repaired)).toBe(repaired)
    expect(romanize).toHaveBeenCalledOnce()
    expect(romanizationNeedsRepair(input, { ...stale, source: 'provider' })).toBe(false)
    expect(stale.lines[0].text).toBe('mate')
  })

  it('throws out a source romaji that is a translation, and makes the romaji here with nothing taken from it', async () => {
    // Sentences written for this test; the second row is my own Vietnamese translation of them.
    const lines = ['ゆっくりあるいていこう', 'あしたもきっとはれるだろう', 'ちいさなあかりをつけて']
    const input: LyricTrack = { ...original, lines: lines.map((text, index) => ({ startMs: index * 3000, text })) }
    const foreign: LyricTrack = { id: 'roma', kind: 'romanization', language: 'romaji', label: 'Romaji', source: 'LRCLIB · 精确匹配 · 内嵌罗马音拆分',
      lines: ['Chúng ta hãy đi chậm thôi', 'Ngày mai chắc chắn trời sẽ nắng', 'Bật một ngọn đèn nhỏ'].map((text, index) => ({ startMs: index * 3000, text })) }
    const readings = vi.fn(async () => lines)
    vi.stubGlobal('window', { syllable: { lyrics: { romanize: async () => ['yukkuri aruite ikou', 'ashita mo kitto hareru darou', 'chiisana akari wo tsukete'], readings } } })
    expect(romanizationNeedsRepair(input, foreign)).toBe(true)
    const result = await completeRomanization(input, [input, foreign])
    const romaji = result.filter(track => track.kind === 'romanization')
    expect(romaji).toHaveLength(1)
    expect(romaji[0]).toMatchObject({ source: 'Kuroshiro · Kuromoji', generatedRomanizationRevision: ROMANIZATION_REVISION })
    expect(romaji[0].lines.map(line => line.text)).toEqual(['yukkuri aruite ikou', 'ashita mo kitto hareru darou', 'chiisana akari wo tsukete'])
    expect(romaji[0].sungReadings).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('Ngày')
    // What was made is good: nothing more to do.
    expect(await completeRomanization(input, result)).toBe(result)
  })

  it('does not retain stale kana-only word fragments after generating complete readings', async () => {
    const timed: LyricTrack = { ...original, lines: [{ startMs: 1000, endMs: 4000, text: '喜んで会いに行くから',
      words: [{ startMs: 1000, text: '喜んで' }, { startMs: 2000, text: '会いに' }, { startMs: 3000, text: '行くから' }] }] }
    vi.stubGlobal('window', { syllable: { lyrics: { romanize: async () => ['yorokonde ai ni iku kara'] } } })
    const result = await completeRomanization(timed, [timed])
    const romanized = result.find(track => track.kind === 'romanization')!
    expect(romanized.lines[0]).toMatchObject({ startMs: 1000, endMs: 4000, text: 'yorokonde ai ni iku kara' })
    expect(romanized.lines[0].words).toBeUndefined()
    expect(result[0]).toBe(timed)
    expect(timed.lines[0].words).toHaveLength(3)
  })
  it('repairs a provider track that omits original lines', () => {
    const partial: LyricTrack = {
      id: 'roma', language: 'romaji', label: 'Romaji', kind: 'romanization', source: 'test',
      lines: [{ startMs: 0, text: 'nihongo' }, { startMs: 2000, text: 'nihongo' }]
    }
    expect(romanizationNeedsRepair(original, partial)).toBe(true)
  })

  it('keeps a complete clean provider track', () => {
    const complete: LyricTrack = {
      id: 'roma', language: 'romaji', label: 'Romaji', kind: 'romanization', source: 'test',
      lines: original.lines.map(line => ({ startMs: line.startMs, text: 'nihongo desu' }))
    }
    expect(romanizationNeedsRepair(original, complete)).toBe(false)
    const staleWords: LyricTrack = { ...complete, lines: complete.lines.map(line => ({ ...line, words: [{ startMs: line.startMs, text: '日本語' }] })) }
    expect(romanizationNeedsRepair(original, staleWords)).toBe(true)
  })

  it('does not let one sparse row claim several rapid source lines', () => {
    const rapidOriginal: LyricTrack = {
      ...original,
      lines: [0, 1000, 2000, 3000].map((startMs, index) => ({ startMs, text: `日本語${index}` }))
    }
    const sparse: LyricTrack = {
      id: 'sparse', language: 'romaji', label: 'Romaji', kind: 'romanization', source: 'test',
      lines: [500, 2500].map(startMs => ({ startMs, text: 'nihongo desu' }))
    }
    expect(matchedSupplementalLineCount(rapidOriginal, sparse, 1600)).toBe(2)
    expect(romanizationNeedsRepair(rapidOriginal, sparse)).toBe(true)
  })
})

describe('provider refresh preserves user tracks', () => {
  it('keeps calibration on partial responses, including an explicit zero offset', () => {
    const partial = { trackId: 'song', tracks: [original], providerRevision: undefined }
    expect(preserveLyricsCalibration(partial, { trackId: 'song', tracks: [], offsetMs: 2300 }).offsetMs).toBe(2300)
    expect(preserveLyricsCalibration({ ...partial, offsetMs: 1000 }, { trackId: 'song', tracks: [], offsetMs: 0 }).offsetMs).toBe(0)
    expect(preserveLyricsCalibration(partial, { trackId: 'previous-song', tracks: [], offsetMs: 2300 })).toBe(partial)
    expect(partial).not.toHaveProperty('offsetMs')
  })
  it('refreshes auto-generated local Spotify tracks but preserves explicit edits', () => {
    const trackId = 'local-1234567890abcdefabcd'
    const stale = { ...original, id: `${trackId}-original` }
    const fresh = { ...stale, lines: [{ startMs: 900, text: 'corrected timeline' }] }
    expect(mergeUserEditedTracks([fresh], { trackId, tracks: [stale] })).toEqual([fresh])
    expect(mergeUserEditedTracks([fresh], { trackId, tracks: [stale], userEditedTrackIds: [stale.id] })).toEqual([stale])
  })
  it('keeps a locally imported translation ahead of the provider equivalent', () => {
    const provider: LyricTrack[] = [
      original,
      { id: 'provider-zh', language: 'zh-Hans', label: '中文', kind: 'translation', source: 'provider', lines: [{ startMs: 0, text: 'provider' }] }
    ]
    const local: LyricTrack = {
      id: 'local-import', language: 'zh-Hans', label: '中文', kind: 'translation', source: 'mine.lrc', lines: [{ startMs: 0, text: 'user' }]
    }
    const merged = mergeUserEditedTracks(provider, { trackId: 'song', tracks: [local], userEditedTrackIds: [local.id] })
    expect(merged.find(track => track.language === 'zh-Hans')).toBe(local)
    expect(merged.some(track => track.id === 'provider-zh')).toBe(false)
    expect(merged.some(track => track.id === original.id)).toBe(true)
  })

  it('retains an explicitly edited provider timeline on refresh', () => {
    const edited = { ...original, id: 'edited-original', lines: [{ startMs: 750, text: 'edited' }] }
    const merged = mergeUserEditedTracks([original], { trackId: 'song', tracks: [edited], userEditedTrackIds: [edited.id] })
    expect(merged).toEqual([edited])
    expect(preservedUserEditedTrackIds(merged, { trackId: 'song', tracks: [edited], userEditedTrackIds: [edited.id, 'removed-track'] }))
      .toEqual([edited.id])
  })

  it('drops stale edit ownership when its track no longer exists', () => {
    expect(preservedUserEditedTrackIds([original], { trackId: 'song', tracks: [original], userEditedTrackIds: ['removed-track'] }))
      .toBeUndefined()
  })
})

describe('lyrics request stabilization', () => {
  it('waits through the zero-duration snapshot emitted at a track boundary', () => {
    expect(providerDurationBucket(undefined)).toBeUndefined()
    expect(providerDurationBucket(0)).toBeUndefined()
    expect(providerDurationBucket(Number.NaN)).toBeUndefined()
    expect(effectiveProviderDurationBucket(0, false)).toBeUndefined()
    expect(effectiveProviderDurationBucket(0, true)).toBe(0)
  })

  it('lets a positive local duration begin lookup while transition metadata resolves', () => {
    expect(providerDurationBucket(242_182, 'local', false)).toBe(242_000)
    expect(providerDurationBucket(242_182, 'local', undefined)).toBe(242_000)
    expect(providerDurationBucket(242_182, 'local', true)).toBe(242_000)
  })

  it('coalesces a valid duration into a two-second provider bucket', () => {
    expect(providerDurationBucket(234_741)).toBe(234_000)
    expect(providerDurationBucket(235_120)).toBe(236_000)
  })

  it('rejects stale results after any request-identity component changes', () => {
    const request = {
      trackId: 'song-a', durationBucket: 242_000,
      providerContext: lyricsProviderContext(true, 'spotify-a', 242_000), retryToken: 7
    }
    expect(providerRequestMatches(request, { ...request })).toBe(true)
    expect(providerRequestMatches(request, { ...request, trackId: 'song-b' })).toBe(false)
    expect(providerRequestMatches(request, { ...request, durationBucket: 244_000 })).toBe(false)
    expect(providerRequestMatches(request, { ...request, providerContext: lyricsProviderContext(false, undefined, 242_000) })).toBe(false)
    expect(providerRequestMatches(request, { ...request, retryToken: 8 })).toBe(false)
    expect(providerRequestMatches(request, null)).toBe(false)
  })

  it('bypasses stable provider cache only after a retry token advances', () => {
    expect(shouldBypassProviderCache(undefined, 0)).toBe(false)
    expect(shouldBypassProviderCache(3, 3)).toBe(false)
    expect(shouldBypassProviderCache(3, 4)).toBe(true)
  })
})

describe('what a lyric source\'s romaji says about the kanji, kept when the romaji is written anew', () => {
  afterEach(() => vi.unstubAllGlobals())
  const OPEN = String.fromCharCode(0xe000), MID = String.fromCharCode(0xe001), CLOSE = String.fromCharCode(0xe002)
  const mark = (kanji: string, reading: string) => `${OPEN}${kanji}${MID}${reading}${CLOSE}`
  const song: LyricTrack = { id: 'ja', language: 'ja', label: '日本語', kind: 'original', source: '网易云音乐',
    lines: [{ startMs: 0, text: 'あの夜君がいた' }, { startMs: 4000, text: '笑ってた' }, { startMs: 8000, text: 'あの夜君がいた' }] }
  // The source's romaji, kana by kana: it is written anew, and it reads 君 as "kimi".
  const provided: LyricTrack = { id: 'roma', language: 'romaji', label: 'Romaji', kind: 'romanization', source: '网易云音乐 · 罗马音',
    lines: [{ startMs: 0, text: 'a no yo ru ki mi ga i ta' }, { startMs: 4000, text: 'wa ra tte ta' }, { startMs: 8000, text: 'a no yo ru ki mi ga i ta' }] }
  const analysed = [`あの${mark('夜', 'よる')}${mark('君', 'くん')}がいた`, `${mark('笑', 'わら')}ってた`, `あの${mark('夜', 'よる')}${mark('君', 'くん')}がいた`]

  it('keeps the readings on the track and makes the romaji of those lines with them', async () => {
    const romanize = vi.fn(async (lines: string[], sung?: unknown) => sung ? lines.map(() => 'ano yoru kimi ga') : lines.map(line => line === '笑ってた' ? 'waratteta' : 'ano yoru kun ga'))
    const readings = vi.fn(async () => analysed)
    vi.stubGlobal('window', { syllable: { lyrics: { romanize, readings } } })
    expect(romanizationNeedsRepair(song, provided)).toBe(true)
    const tracks = await completeRomanization(song, [song, provided])
    expect(tracks[1]).toMatchObject({ source: '网易云音乐 · 罗马音 · 自动补全', generatedRomanizationRevision: ROMANIZATION_REVISION,
      sungReadings: { あの夜君がいた: [[3, '君', 'きみ']] },
      lines: [{ startMs: 0, text: 'ano yoru kimi ga' }, { startMs: 4000, text: 'waratteta' }, { startMs: 8000, text: 'ano yoru kimi ga' }] })
    // The line that is sung twice is asked for once, with its readings.
    expect(romanize).toHaveBeenCalledTimes(2)
    expect(romanize).toHaveBeenLastCalledWith(['あの夜君がいた'], [[[3, '君', 'きみ']]])
    expect(needsSungReadings({ trackId: 'song', tracks, updatedAt: 1 })).toBe(false)
    expect(await completeRomanization(song, tracks)).toBe(tracks)
  })

  it('keeps an empty record when the source reads the song as the analysis does', async () => {
    const same: LyricTrack = { ...provided, lines: provided.lines.map(line => ({ ...line, text: line.text.replace('ki mi', 'ku n') })) }
    const romanize = vi.fn(async (lines: string[]) => lines.map(() => 'romaji'))
    vi.stubGlobal('window', { syllable: { lyrics: { romanize, readings: async () => analysed } } })
    const tracks = await completeRomanization(song, [song, same])
    expect(tracks[1].sungReadings).toEqual({})
    expect(romanize).toHaveBeenCalledOnce()
    expect(needsSungReadings({ trackId: 'song', tracks, updatedAt: 1 })).toBe(false)
  })

  it('makes romaji written here before again with the readings it had', async () => {
    const stale: LyricTrack = { ...provided, source: '网易云音乐 · 罗马音 · 自动补全', generatedRomanizationRevision: ROMANIZATION_REVISION - 1,
      sungReadings: { あの夜君がいた: [[3, '君', 'きみ']] }, lines: song.lines.map(line => ({ startMs: line.startMs, text: 'old' })) }
    const romanize = vi.fn(async (lines: string[], sung?: unknown) => lines.map(() => sung ? 'ano yoru kimi ga' : 'made'))
    const readings = vi.fn(async () => analysed)
    vi.stubGlobal('window', { syllable: { lyrics: { romanize, readings } } })
    const tracks = await completeRomanization(song, [song, stale])
    // Its lines are not a source's romaji any more: nothing is read off them. The analysis still reads 君 as "kun", so the reading stands.
    expect(tracks[1]).toMatchObject({ sungReadings: { あの夜君がいた: [[3, '君', 'きみ']] }, generatedRomanizationRevision: ROMANIZATION_REVISION,
      lines: [{ text: 'ano yoru kimi ga' }, { text: 'made' }, { text: 'ano yoru kimi ga' }] })
  })

  it('drops a reading it had once the reading rules read those kanji themselves', async () => {
    // Taken when the analysis could not read 騒 and the source's romaji said "sou"; the rules now read 騒めく.
    const noisy: LyricTrack = { ...song, lines: [{ startMs: 0, text: '森が騒めく' }, { startMs: 4000, text: 'あの夜君がいた' }] }
    const stale: LyricTrack = { ...provided, source: '网易云音乐 · 罗马音 · 自动补全', generatedRomanizationRevision: ROMANIZATION_REVISION - 1,
      sungReadings: { 森が騒めく: [[2, '騒', 'そう']], あの夜君がいた: [[3, '君', 'きみ']] }, lines: noisy.lines.map(line => ({ startMs: line.startMs, text: 'old' })) }
    const romanize = vi.fn(async (lines: string[], sung?: unknown) => lines.map(() => sung ? 'with the reading' : 'made'))
    const readings = vi.fn(async () => [`${mark('森', 'もり')}が${mark('騒', 'ざわ')}めく`, analysed[0]])
    vi.stubGlobal('window', { syllable: { lyrics: { romanize, readings } } })
    const tracks = await completeRomanization(noisy, [noisy, stale])
    expect(tracks[1].sungReadings).toEqual({ あの夜君がいた: [[3, '君', 'きみ']] })
    expect(romanize).toHaveBeenLastCalledWith(['あの夜君がいた'], [[[3, '君', 'きみ']]])
    expect(tracks[1].lines.map(line => line.text)).toEqual(['made', 'with the reading'])
    // Nothing left of a record is still a record: the song is not looked up again for one.
    readings.mockResolvedValue([`${mark('森', 'もり')}が${mark('騒', 'ざわ')}めく`, `あの${mark('夜', 'よる')}${mark('君', 'きみ')}がいた`])
    const none = await completeRomanization(noisy, [noisy, stale])
    expect(none[1].sungReadings).toEqual({})
    expect(needsSungReadings({ trackId: 'song', tracks: none, updatedAt: 1 })).toBe(false)
  })

  it('leaves the source\'s romaji for the next time when the readings cannot be had', async () => {
    vi.stubGlobal('window', { syllable: { lyrics: { romanize: async (lines: string[]) => lines.map(() => 'made'), readings: async () => { throw new Error('busy') } } } })
    await expect(completeRomanization(song, [song, provided])).rejects.toThrow('busy')
    vi.stubGlobal('window', { syllable: { lyrics: { romanize: async (lines: string[], sung?: unknown) => { if (sung) throw new Error('busy'); return lines.map(() => 'made') }, readings: async () => analysed } } })
    await expect(completeRomanization(song, [song, provided])).rejects.toThrow('busy')
  })

  it('looks a saved song up once more when its source romaji was replaced before its readings were kept', () => {
    const replaced: LyricTrack = { ...provided, source: '网易云音乐 · 罗马音 · 对齐主歌词时轴 · 自动补全', generatedRomanizationRevision: ROMANIZATION_REVISION }
    const saved = (tracks: LyricTrack[], extra: object = {}) => ({ trackId: 'song', tracks, updatedAt: 1, ...extra })
    expect(needsSungReadings(saved([song, replaced]))).toBe(true)
    expect(needsSungReadings(saved([song, { ...replaced, sungReadings: {} }]))).toBe(false)
    // Romaji made here from the start, a source's romaji that was kept, and songs that are not Japanese have nothing to ask for.
    expect(needsSungReadings(saved([song, { ...replaced, source: 'Kuroshiro · Kuromoji' }]))).toBe(false)
    expect(needsSungReadings(saved([song, { ...replaced, source: 'Kuroshiro · Kuromoji · 自动补全' }]))).toBe(false)
    expect(needsSungReadings(saved([song, provided]))).toBe(false)
    expect(needsSungReadings(saved([song]))).toBe(false)
    expect(needsSungReadings(saved([{ ...song, language: 'en' }, replaced]))).toBe(false)
    // The user's own lyrics or romaji are theirs.
    expect(needsSungReadings(saved([song, replaced], { userEditedTrackIds: ['roma'] }))).toBe(false)
    expect(needsSungReadings(saved([song, replaced], { userEditedTrackIds: ['ja'] }))).toBe(false)
    expect(needsSungReadings(saved([], { untimedOriginal: { text: 'x', language: 'ja', source: 'Spotify' } }))).toBe(false)
  })
})
