import { describe, expect, it } from 'vitest'
import type { LyricsDocument } from '../types'
import { lyricsSourceIdOf, sourceOptions, translationOptions } from './lyrics-source'

const document = (source: string, extra: Partial<LyricsDocument> = {}): LyricsDocument => ({
  trackId: 't', tracks: [{ id: 'o', language: 'ja', label: '日本語', kind: 'original', source, lines: [{ startMs: 1, text: 'a' }] }], ...extra })

describe('lyrics source menu', () => {
  it('recognizes providers from decorated source labels', () => {
    expect(lyricsSourceIdOf('LRCLIB · 元数据匹配')).toBe('lrclib')
    expect(lyricsSourceIdOf('网易云音乐 · 搜索候选 + 酷狗音乐 补全')).toBe('netease')
    expect(lyricsSourceIdOf('酷狗音乐 · 搜索候选')).toBe('kugou')
    expect(lyricsSourceIdOf('QQ音乐 · 搜索候选')).toBe('qq')
    expect(lyricsSourceIdOf('Spotify · Musixmatch')).toBe('spotify')
    expect(lyricsSourceIdOf('song.zh.lrc')).toBeUndefined()
    expect(lyricsSourceIdOf(undefined)).toBeUndefined()
  })

  it('lists the community providers before a lookup, without Spotify', () => {
    const options = sourceOptions(document('LRCLIB · 元数据匹配'))
    expect(options.map(option => option.id)).toEqual(['lrclib', 'netease', 'kugou', 'qq'])
    expect(options.every(option => option.available)).toBe(true)
    expect(options.find(option => option.inUse)?.id).toBe('lrclib')
    expect(options.some(option => option.chosen)).toBe(false)
  })

  it('shows line counts, disables providers known to have nothing, and marks the choice', () => {
    const options = sourceOptions(document('网易云音乐 · 搜索候选', { sourcePreference: 'netease',
      availableSources: [{ id: 'lrclib', lines: 41 }, { id: 'netease', lines: 44 }, { id: 'spotify', lines: 40 }] }))
    expect(options.map(option => [option.id, option.available, option.lines])).toEqual([
      ['lrclib', true, 41], ['netease', true, 44], ['kugou', false, undefined], ['qq', false, undefined], ['spotify', true, 40]])
    expect(options.find(option => option.chosen)?.id).toBe('netease')
    expect(options.find(option => option.inUse)?.id).toBe('netease')
  })

  it('marks a provider whose lyrics differ from the automatic choice', () => {
    const options = sourceOptions(document('LRCLIB · 精确匹配', {
      availableSources: [{ id: 'lrclib', lines: 41, agrees: true }, { id: 'netease', lines: 60, agrees: false }, { id: 'kugou', lines: 41 }, { id: 'qq', lines: 39, agrees: false }] }))
    expect(options.map(option => [option.id, option.differs])).toEqual([['lrclib', false], ['netease', true], ['kugou', false], ['qq', true]])
    // It stays selectable: the user may want that version.
    expect(options.find(option => option.id === 'netease')?.available).toBe(true)
  })

  it('has no provider in use for untimed or missing lyrics', () => {
    expect(sourceOptions(null).some(option => option.inUse)).toBe(false)
    expect(sourceOptions({ trackId: 't', tracks: [], untimedOriginal: { text: 'x', language: 'ja', source: 'Spotify' } }).some(option => option.inUse)).toBe(false)
  })
})

describe('translation source rows of the menu', () => {
  const zh = (source: string, id = 't-zh') => ({ id, language: 'zh-Hans', label: '中文', kind: 'translation' as const, source, lines: [{ startMs: 1, text: '甲' }] })
  const withTranslation = (source: string, extra: Partial<LyricsDocument> = {}): LyricsDocument => {
    const base = document('LRCLIB · 元数据匹配', extra)
    return { ...base, tracks: [...base.tracks, zh(source)] }
  }

  it('lists the providers with their lines, marks the one in use and the choice, and never Spotify', () => {
    const options = translationOptions(withTranslation('酷狗音乐 · 翻译', { translationPreference: 'kugou',
      availableTranslations: [{ id: 'netease', lines: 40 }, { id: 'kugou', lines: 38 }, { id: 'qq', lines: 41 }] }))
    expect(options.map(option => [option.id, option.available, option.lines, option.inUse, option.chosen])).toEqual([
      ['lrclib', false, undefined, false, false], ['netease', true, 40, false, false], ['kugou', true, 38, true, true], ['qq', true, 41, false, false]])
  })

  it('offers every provider for a song looked up before translations were listed', () => {
    const options = translationOptions(withTranslation('网易云音乐 · 翻译 + 缺行补全'))
    expect(options.map(option => option.id)).toEqual(['lrclib', 'netease', 'kugou', 'qq'])
    expect(options.every(option => option.available)).toBe(true)
    expect(options.find(option => option.inUse)?.id).toBe('netease')
  })

  it('keeps the rows while a chosen source turned out to have nothing', () => {
    const options = translationOptions(document('LRCLIB · 元数据匹配', { translationPreference: 'kugou', translationUnavailable: true }))
    expect(options.find(option => option.chosen)?.id).toBe('kugou')
  })

  it('is empty where a translation source means nothing', () => {
    expect(translationOptions(null)).toEqual([])
    // No translation and none on offer.
    expect(translationOptions(document('LRCLIB · 元数据匹配'))).toEqual([])
    // Chinese lyrics.
    const chinese = withTranslation('网易云音乐 · 翻译')
    expect(translationOptions({ ...chinese, tracks: chinese.tracks.map(track => track.kind === 'original' ? { ...track, language: 'zh-Hans' } : track) })).toEqual([])
    // A translation the user supplied: no lookup replaces it.
    expect(translationOptions(withTranslation('song.zh.lrc', { userEditedTrackIds: ['t-zh'] }))).toEqual([])
  })
})
