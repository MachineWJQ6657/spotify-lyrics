import { describe, expect, it } from 'vitest'
import { deflateSync } from 'node:zlib'
import { describeAvailableSources, isLyricsSourceId, isTimelineCopy, kugouTranslationFromKrc, lyricsSourceId, mergeProviderSet, qqTranslationFrom, type LyricsResult } from './lyrics-provider'

const words = ['夜の底で歌う声が', '遠く響いていた', '君の名前を呼んで', '朝を待っていた', '変わらない景色の中', '僕らは歩いていた', '言葉にならないまま', '春が過ぎていった',
  '窓の外に降る雨が', '静かに止んでいた', '忘れかけた約束を', 'まだ覚えていた']
const lrc = (shiftMs: number, texts = words) => texts.map((text, index) => {
  const at = 12_000 + index * 9000 + shiftMs
  return `[${String(Math.floor(at / 60_000)).padStart(2, '0')}:${String(Math.floor(at % 60_000 / 1000)).padStart(2, '0')}.${String(Math.floor(at % 1000 / 10)).padStart(2, '0')}]${text}`
}).join('\n')
const result = (source: string, shiftMs: number, extra: Partial<LyricsResult> = {}): LyricsResult => ({
  syncedLyrics: lrc(shiftMs), plainLyrics: null, source, confidence: 90, matchedDurationMs: 130_000, ...extra })

describe('choosing a lyrics source', () => {
  const lrclib = result('LRCLIB · 精确匹配', 0)
  const netease = result('网易云音乐 · 搜索候选', 300, { additionalTracks: [
    { language: 'zh-Hans', label: '中文', kind: 'translation', syncedLyrics: lrc(300, words.map((_, index) => `译文第${index + 1}句`)), source: '网易云音乐 · 翻译' }] })
  const kugou = result('酷狗音乐 · 搜索候选', -500)

  it('maps provider labels to ids', () => {
    expect(lyricsSourceId('LRCLIB · 搜索候选')).toBe('lrclib')
    expect(lyricsSourceId('网易云音乐 · 歌词匹配 + 重复词补全')).toBe('netease')
    expect(lyricsSourceId('酷狗音乐 · 搜索候选')).toBe('kugou')
    expect(lyricsSourceId('Spotify · Musixmatch')).toBe('spotify')
    expect(lyricsSourceId('歌词源暂时不可用')).toBeUndefined()
    expect(isLyricsSourceId('kugou')).toBe(true)
    expect(lyricsSourceId('QQ音乐 · 搜索候选')).toBe('qq')
    expect(isLyricsSourceId('qq')).toBe(true)
    expect(isLyricsSourceId('musixmatch')).toBe(false)
    expect(isLyricsSourceId(undefined)).toBe(false)
  })

  it('uses the chosen provider as the timed original, whatever the automatic choice is', () => {
    const automatic = mergeProviderSet([null, lrclib, netease, kugou], 130_000, 'ja')
    for (const [id, chosen] of [['lrclib', lrclib], ['netease', netease], ['kugou', kugou]] as const) {
      const forced = mergeProviderSet([null, lrclib, netease, kugou], 130_000, 'ja', id)
      expect(lyricsSourceId(forced?.source)).toBe(id)
      // The first line keeps that provider's own timestamp.
      expect(forced?.syncedLyrics?.split('\n')[0]).toBe(chosen.syncedLyrics!.split('\n')[0])
    }
    expect(automatic?.syncedLyrics).toBeTruthy()
  })

  describe('with a translation from two providers', () => {
    const translated = (prefix: string, count = words.length) => words.slice(0, count).map((_, index) => `${prefix}第${index + 1}句`)
    const neteaseTrack = (shiftMs: number, count?: number) => ({ language: 'zh-Hans', label: '中文', kind: 'translation' as const,
      syncedLyrics: lrc(shiftMs, translated('网易译文', count)), source: '网易云音乐 · 翻译' })
    const kugouTrack = (shiftMs: number, count?: number) => ({ language: 'zh-Hans', label: '中文', kind: 'translation' as const,
      syncedLyrics: lrc(shiftMs, translated('酷狗译文', count)), source: '酷狗音乐 · 翻译' })
    const both = (neteaseCount?: number, kugouCount?: number) => [null, lrclib,
      result('网易云音乐 · 搜索候选', 300, { additionalTracks: [neteaseTrack(300, neteaseCount)] }),
      result('酷狗音乐 · 搜索候选', -500, { additionalTracks: [kugouTrack(-500, kugouCount)] })]
    const chinese = (merged: LyricsResult | null) => merged?.additionalTracks?.find(track => track.language === 'zh-Hans')
    const rows = (merged: LyricsResult | null) => chinese(merged)!.syncedLyrics!.split('\n').map(row => row.replace(/^\[[^\]]+\]/, ''))

    it('lists the providers that have one, with the lines each translates', () => {
      expect(mergeProviderSet(both(12, 9), 130_000, 'ja')?.availableTranslations).toEqual([{ id: 'netease', lines: 12 }, { id: 'kugou', lines: 9 }])
      expect(mergeProviderSet([null, lrclib, kugou], 130_000, 'ja')?.availableTranslations).toBeUndefined()
    })

    it('keeps the automatic choice as it was when no source is chosen', () => {
      expect(rows(mergeProviderSet(both(), 130_000, 'ja')).every(row => row.startsWith('网易译文'))).toBe(true)
    })

    describe('when nobody chose the source', () => {
      // NetEase's version stops one line early; Kugou's has every line and gives the timeline.
      const versions = (neteaseCount: number, kugouCount: number) => [null, null,
        result('网易云音乐 · 搜索候选', 300, { syncedLyrics: lrc(300, words.slice(0, 11)), additionalTracks: [neteaseTrack(300, neteaseCount)] }),
        result('酷狗音乐 · 搜索候选', -500, { additionalTracks: [kugouTrack(-500, kugouCount)] })]

      it('lets the translation of the timeline\'s own provider lead when no other covers more', () => {
        const merged = mergeProviderSet(versions(11, 12), 130_000, 'ja')
        expect(lyricsSourceId(merged?.source)).toBe('kugou')
        expect(merged?.availableTranslations).toEqual([{ id: 'netease', lines: 11 }, { id: 'kugou', lines: 12 }])
        expect(rows(merged)).toHaveLength(12)
        expect(rows(merged).every(row => row.startsWith('酷狗译文'))).toBe(true)
        expect(lyricsSourceId(chinese(merged)?.source)).toBe('kugou')
      })

      it('keeps the fuller translation of another provider leading, with the gaps filled', () => {
        const merged = mergeProviderSet(versions(11, 9), 130_000, 'ja')
        expect(lyricsSourceId(merged?.source)).toBe('kugou')
        expect(rows(merged).slice(0, 9).every(row => row.startsWith('网易译文'))).toBe(true)
      })
    })

    it('lets the translation follow the chosen source: the wording changes with the version', () => {
      const withKugou = mergeProviderSet(both(), 130_000, 'ja', 'kugou')
      expect(rows(withKugou).every(row => row.startsWith('酷狗译文'))).toBe(true)
      expect(lyricsSourceId(chinese(withKugou)?.source)).toBe('kugou')
      expect(rows(mergeProviderSet(both(), 130_000, 'ja', 'netease')).every(row => row.startsWith('网易译文'))).toBe(true)
      // A source without a translation of its own leaves the automatic one.
      expect(rows(mergeProviderSet(both(), 130_000, 'ja', 'lrclib')).every(row => row.startsWith('网易译文'))).toBe(true)
    })

    it('fills the gaps of the chosen source\'s translation from the others, and does not follow a sparse one', () => {
      const partial = rows(mergeProviderSet(both(12, 8), 130_000, 'ja', 'kugou'))
      expect(partial).toHaveLength(12)
      expect(partial.slice(0, 8).every(row => row.startsWith('酷狗译文'))).toBe(true)
      expect(partial.slice(8).every(row => row.startsWith('网易译文'))).toBe(true)
      // Three lines of twelve is under half of the fullest: the automatic choice stays.
      expect(rows(mergeProviderSet(both(12, 3), 130_000, 'ja', 'kugou')).slice(0, 3).every(row => row.startsWith('网易译文'))).toBe(true)
    })

    it('shows a chosen translation source alone, whatever the source of the original', () => {
      for (const source of [undefined, 'lrclib', 'netease', 'kugou'] as const) {
        const chosen = mergeProviderSet(both(12, 8), 130_000, 'ja', source, 'kugou')
        expect(lyricsSourceId(chosen?.source)).toBe(source ?? lyricsSourceId(mergeProviderSet(both(12, 8), 130_000, 'ja')?.source))
        expect(rows(chosen)).toHaveLength(8)
        expect(rows(chosen).every(row => row.startsWith('酷狗译文'))).toBe(true)
        expect(chosen?.preferredTranslationUnavailable).toBeUndefined()
      }
      const sparse = mergeProviderSet(both(12, 3), 130_000, 'ja', undefined, 'kugou')
      expect(rows(sparse)).toEqual(['酷狗译文第1句', '酷狗译文第2句', '酷狗译文第3句'])
    })

    it('says so when the chosen translation source has none, and shows the automatic choice', () => {
      const chosen = mergeProviderSet([null, lrclib, netease, kugou], 130_000, 'ja', undefined, 'kugou')
      expect(chosen?.preferredTranslationUnavailable).toBe(true)
      expect(chinese(chosen)?.syncedLyrics).toContain('译文第1句')
      expect(mergeProviderSet([null, lrclib, netease, kugou], 130_000, 'ja', undefined, 'netease')?.preferredTranslationUnavailable).toBeUndefined()
    })
  })

  it('still attaches the translation from another provider to the chosen timeline', () => {
    const forced = mergeProviderSet([null, lrclib, netease, kugou], 130_000, 'ja', 'kugou')
    const translation = forced?.additionalTracks?.find(track => track.language === 'zh-Hans')
    expect(translation?.syncedLyrics).toContain('译文第1句')
  })

  it('falls back to the automatic choice when the chosen provider has nothing timed', () => {
    const untimed: LyricsResult = { syncedLyrics: null, plainLyrics: words.join('\n'), source: '酷狗音乐 · 搜索候选', confidence: 90 }
    const automatic = mergeProviderSet([null, lrclib, netease, untimed], 130_000, 'ja')
    const forced = mergeProviderSet([null, lrclib, netease, untimed], 130_000, 'ja', 'kugou')
    expect(forced?.source).toBe(automatic?.source)
    expect(mergeProviderSet([null, lrclib, null, null], 130_000, 'ja', 'netease')?.source).toBe(lrclib.source)
  })

  it('says which providers agree with the automatic choice', () => {
    const automatic = mergeProviderSet([null, lrclib, netease, kugou], 130_000, 'ja')
    // Same words, shifted timestamps: every provider is the same song.
    expect(describeAvailableSources({ lrclib, netease, kugou }, automatic, 130_000)).toEqual([
      { id: 'lrclib', lines: 12, agrees: true }, { id: 'netease', lines: 12, agrees: true }, { id: 'kugou', lines: 12, agrees: true }])
  })

  it('marks a provider with other words or another length, and lists nothing untimed', () => {
    const automatic = mergeProviderSet([null, lrclib, null, null], 130_000, 'ja')
    const english = result('酷狗音乐 · 搜索候选', 0, { syncedLyrics: lrc(0, words.map((_, index) => `Another song entirely, line number ${index + 1}`)) })
    const liveVersion = result('网易云音乐 · 搜索候选', 0, { matchedDurationMs: 260_000 })
    const untimed: LyricsResult = { syncedLyrics: null, plainLyrics: words.join('\n'), source: 'Spotify · Musixmatch', confidence: 90 }
    expect(describeAvailableSources({ spotify: untimed, lrclib, netease: liveVersion, kugou: english }, automatic, 130_000)).toEqual([
      { id: 'lrclib', lines: 12, agrees: true }, { id: 'netease', lines: 12, agrees: false }, { id: 'kugou', lines: 12, agrees: false }])
    // Nothing to compare with: nothing agrees.
    expect(describeAvailableSources({ lrclib }, null, 130_000)).toEqual([{ id: 'lrclib', lines: 12, agrees: false }])
  })

  it('takes the translation from an entry of another length when the words are the same', () => {
    // A music-video cut: 15 s longer, every line 15 s later, same words. The
    // translated entry is the album recording.
    const video = result('LRCLIB · 精确匹配', 15_000, { matchedDurationMs: 145_000 })
    const album = result('网易云音乐 · 搜索候选', 0, { matchedDurationMs: 130_000, additionalTracks: [
      { language: 'zh-Hans', label: '中文', kind: 'translation', syncedLyrics: lrc(0, words.map((_, index) => `译文第${index + 1}句`)), source: '网易云音乐 · 翻译' }] })
    const merged = mergeProviderSet([null, video, album, null], 145_000, 'ja')
    expect(merged?.source).toBe(video.source)
    const translation = merged?.additionalTracks?.find(track => track.language === 'zh-Hans')
    const rows = translation?.syncedLyrics?.split('\n') ?? []
    expect(rows).toHaveLength(words.length)
    // Re-timed onto the video's timeline, line by line.
    expect(rows[0]).toBe(`${video.syncedLyrics!.split('\n')[0].slice(0, 10)}译文第1句`)
    expect(rows[11]).toBe(`${video.syncedLyrics!.split('\n')[11].slice(0, 10)}译文第12句`)
  })

  it('does not take it from another song or from an impossible length', () => {
    const video = result('LRCLIB · 精确匹配', 15_000, { matchedDurationMs: 145_000 })
    const translationOf = (texts: string[]) => [{ language: 'zh-Hans', label: '中文', kind: 'translation' as const, syncedLyrics: lrc(0, texts.map((_, index) => `译文第${index + 1}句`)), source: '网易云音乐 · 翻译' }]
    // Half of the lines are other words: similar, not the same.
    const otherWords = words.map((text, index) => index % 2 ? `別の歌の別の言葉が並ぶ行${index}` : text)
    const arrangement = result('网易云音乐 · 搜索候选', 0, { matchedDurationMs: 130_000, syncedLyrics: lrc(0, otherWords), additionalTracks: translationOf(otherWords) })
    expect(mergeProviderSet([null, video, arrangement, null], 145_000, 'ja')?.additionalTracks?.some(track => track.language === 'zh-Hans')).toBeFalsy()
    // The same words in a 45 s clip: not the same song length.
    const clip = result('网易云音乐 · 搜索候选', 0, { matchedDurationMs: 45_000, additionalTracks: translationOf(words) })
    expect(mergeProviderSet([null, video, clip, null], 145_000, 'ja')?.additionalTracks?.some(track => track.language === 'zh-Hans')).toBeFalsy()
  })
})

describe('the translation inside a Kugou file', () => {
  const KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105]
  /** A file as Kugou sends it: "krc1", then the compressed text scrambled with the key, all as base64. */
  const krc = (text: string, magic = 'krc1') => Buffer.concat([Buffer.from(magic, 'latin1'),
    Buffer.from(deflateSync(Buffer.from(text, 'utf8')).map((byte, at) => byte ^ KEY[at % KEY.length]))]).toString('base64')
  const language = (content: unknown) => `[language:${Buffer.from(JSON.stringify({ content, version: 1 })).toString('base64')}]`
  const sung = ['夜の底で歌う声が', '遠く響いていた', '君の名前を呼んで', '朝を待っていた', '変わらない景色の中']
  const body = sung.map((line, index) => `[${12_000 + index * 9000},4000]<0,400,0>${line}`).join('\r\n')
  const translated = [['夜的深处有歌声'], ['远远地回响'], [''], ['等待着清晨'], ['在不变的风景里']]
  const romanised = sung.map(() => ['ro ', 'ma ', 'ji'])

  it('is read as timed lines, each at the start of the sung line it belongs to; empty ones are left out', () => {
    const file = krc(`[id:$00000000]\r\n[ti:stand-in]\r\n${language([{ type: 0, language: 0, lyricContent: romanised }, { type: 1, language: 0, lyricContent: translated }])}\r\n${body}\r\n`)
    expect(kugouTranslationFromKrc(file)?.split('\n')).toEqual([
      '[00:12.00]夜的深处有歌声', '[00:21.00]远远地回响', '[00:39.00]等待着清晨', '[00:48.00]在不变的风景里'])
  })

  it.each([
    ['there is no translation, only a romanisation', krc(`${language([{ type: 0, lyricContent: romanised }])}\n${body}`)],
    ['there is no language tag', krc(body)],
    ['the translation has another number of lines than the song', krc(`${language([{ type: 1, lyricContent: translated.slice(1) }])}\n${body}`)],
    ['the lines are not Chinese', krc(`${language([{ type: 1, lyricContent: sung.map(() => ['a line in English']) }])}\n${body}`)],
    ['fewer than four lines are translated', krc(`${language([{ type: 1, lyricContent: [['一'], ['二'], ['三'], [''], ['']] }])}\n${body}`)],
    ['the tag is not what it should be', krc(`[language:bm90IGpzb24=]\n${body}`)],
    ['the file is of another kind', krc(body, 'lrc0')],
    ['the file is the plain format', Buffer.from('[00:12.00]夜の底で歌う声が').toString('base64')],
    ['the file is nothing', '']
  ])('is nothing when %s', (_what, file) => {
    expect(kugouTranslationFromKrc(file)).toBeNull()
  })
})

describe('the translation QQ Music sends beside an original', () => {
  const sung = ['夜の底で歌う声が', '遠く響いていた', '君の名前を呼んで', '朝を待っていた', '変わらない景色の中']
  const at = (index: number) => `[00:${String(12 + index * 9).padStart(2, '0')}.00]`
  const original = sung.map((line, index) => `${at(index)}${line}`).join('\n')
  const rows = (texts: string[]) => texts.map((text, index) => `${at(index)}${text}`).join('\n')

  it('is read as timed lines; the rows it marks as untranslated and the rows that repeat the original are left out', () => {
    const sent = `[ti:stand-in]\n[offset:0]\n${rows(['夜的深处有歌声', '//', '呼唤着你的名字', '朝を待っていた', '在不变的风景里'])}\n[01:10.00]\n[01:20.00]直到天亮`
    expect(qqTranslationFrom(original, sent)?.split('\n')).toEqual([
      '[00:12.00]夜的深处有歌声', '[00:30.00]呼唤着你的名字', '[00:48.00]在不变的风景里', '[01:20.00]直到天亮'])
  })

  it.each([
    ['nothing was sent', ''],
    ['every row is marked as untranslated', rows(sung.map(() => '//'))],
    ['fewer than four lines are translated', rows(['夜的深处有歌声', '远远地回响', '呼唤着你的名字', '//', '//'])],
    ['the lines are the original once more', original],
    ['the lines are Japanese in other words', rows(['夜の深いところで歌が', '遠くまで響いていく', '君の名を呼びながら', '朝が来るのを待つ', '同じ景色のなかで'])],
    ['the lines are not Chinese', rows(sung.map((_, index) => `A line in English, number ${index + 1}`))]
  ])('is nothing when %s', (_what, sent) => {
    expect(qqTranslationFrom(original, sent)).toBeNull()
  })

  it('gives QQ Music its own row in the lists of sources and of translations', () => {
    const lines = (prefix: string) => words.map((_, index) => `${prefix}第${index + 1}句`)
    const zh = (source: string, shiftMs: number, prefix: string) => ({ language: 'zh-Hans', label: '中文', kind: 'translation' as const, syncedLyrics: lrc(shiftMs, lines(prefix)), source })
    const netease = result('网易云音乐 · 搜索候选', 300, { additionalTracks: [zh('网易云音乐 · 翻译', 300, '网易译文')] })
    const qq = result('QQ音乐 · 搜索候选', -200, { additionalTracks: [zh('QQ音乐 · 翻译', -200, 'QQ译文')] })
    const automatic = mergeProviderSet([null, null, netease, null, qq], 130_000, 'ja')
    expect(describeAvailableSources({ netease, qq }, automatic, 130_000)).toEqual([{ id: 'netease', lines: 12, agrees: true }, { id: 'qq', lines: 12, agrees: true }])
    expect(automatic?.availableTranslations).toEqual([{ id: 'netease', lines: 12 }, { id: 'qq', lines: 12 }])
    // Chosen as the lyric source, its timeline and its own wording are shown.
    const chosen = mergeProviderSet([null, null, netease, null, qq], 130_000, 'ja', 'qq')
    expect(lyricsSourceId(chosen?.source)).toBe('qq')
    expect(chosen?.syncedLyrics?.split('\n')[0]).toBe(qq.syncedLyrics!.split('\n')[0])
    const translation = chosen?.additionalTracks?.find(track => track.language === 'zh-Hans')
    expect(lyricsSourceId(translation?.source)).toBe('qq')
    expect(translation?.syncedLyrics.split('\n').every(row => row.includes('QQ译文'))).toBe(true)
    // Chosen as the translation source alone, the timeline stays the automatic one.
    const translatedByQQ = mergeProviderSet([null, null, netease, null, qq], 130_000, 'ja', undefined, 'qq')
    expect(lyricsSourceId(translatedByQQ?.source)).toBe(lyricsSourceId(automatic?.source))
    expect(translatedByQQ?.additionalTracks?.find(track => track.language === 'zh-Hans')?.syncedLyrics.split('\n').every(row => row.includes('QQ译文'))).toBe(true)
  })
})

describe('a QQ Music timeline that is the file of another provider', () => {
  const exact = result('LRCLIB · 精确匹配', 0, { plainLyrics: words.join('\n') })
  const late = result('网易云音乐 · 搜索候选', 3000)

  it('is told from a timeline of its own by its timestamps', () => {
    expect(isTimelineCopy(result('QQ音乐 · 搜索候选', 3000), late)).toBe(true)
    // One row fewer, as when one service drops the title row.
    expect(isTimelineCopy(result('QQ音乐 · 搜索候选', 3000, { syncedLyrics: lrc(3000).split('\n').slice(1).join('\n') }), late)).toBe(true)
    expect(isTimelineCopy(result('QQ音乐 · 搜索候选', 3070), late)).toBe(false)
    expect(isTimelineCopy(result('QQ音乐 · 搜索候选', 3000, { syncedLyrics: lrc(3000, words.map(word => `${word}の別の歌`)) }), late)).toBe(false)
  })

  it('is no second witness against an exact match: two names for one file do not outvote it', () => {
    // A timeline of its own that agrees with NetEase's does show that the exact match runs three seconds early.
    const independent = mergeProviderSet([null, exact, late, null, result('QQ音乐 · 搜索候选', 3070)], 130_000, 'ja')
    expect(lyricsSourceId(independent?.source)).not.toBe('lrclib')
    const copied = mergeProviderSet([null, exact, late, null, result('QQ音乐 · 搜索候选', 3000)], 130_000, 'ja')
    expect(copied?.source).toBe(mergeProviderSet([null, exact, late, null, null], 130_000, 'ja')?.source)
    expect(lyricsSourceId(copied?.source)).toBe('lrclib')
  })

  it('still gives its translation, and can still be chosen', () => {
    const zh = { language: 'zh-Hans', label: '中文', kind: 'translation' as const, syncedLyrics: lrc(3000, words.map((_, index) => `QQ译文第${index + 1}句`)), source: 'QQ音乐 · 翻译' }
    const copy = result('QQ音乐 · 搜索候选', 3000, { additionalTracks: [zh] })
    const merged = mergeProviderSet([null, exact, late, null, copy], 130_000, 'ja')
    expect(lyricsSourceId(merged?.source)).toBe('lrclib')
    expect(merged?.availableTranslations).toEqual([{ id: 'qq', lines: 12 }])
    expect(lyricsSourceId(merged?.additionalTracks?.find(track => track.language === 'zh-Hans')?.source)).toBe('qq')
    expect(describeAvailableSources({ lrclib: exact, netease: late, qq: copy }, merged, 130_000).map(item => item.id)).toEqual(['lrclib', 'netease', 'qq'])
    expect(lyricsSourceId(mergeProviderSet([null, exact, late, null, copy], 130_000, 'ja', 'qq')?.source)).toBe('qq')
  })
})
