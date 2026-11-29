import { describe, expect, it } from 'vitest'
import { kanaRequest, kanaSource, kanaTrack, keptKanaReadings, rubyOverWords, withFurigana, withKanaTrack } from './kana-row'
import { READING_CLOSE, READING_MID, READING_OPEN, rubyOfMarked } from './reading-marks'
import { alignSecondaryTrack, visibleTracks } from './lyrics'
import type { LyricsDocument, LyricTrack } from '../types'

// Sentences written for this test, not lyrics.
const TEXTS = ['今日は天気がいい', 'ねえ ねえ', '駅まで歩いて行く', 'Good morning', '作词 : someone']
const READINGS = ['きょうはてんきがいい', 'ねえ ねえ', 'えきまであるいていく', 'Good morning', '作词 : someone']
const track = (id: string, language: string, kind: LyricTrack['kind'], texts: string[]): LyricTrack =>
  ({ id, language, label: language, kind, source: 'test', lines: texts.map((text, index) => ({ startMs: index * 4000, text })) })
const original = track('o', 'ja', 'original', TEXTS)
const song = (...tracks: LyricTrack[]) => ({ trackId: 't', tracks } as LyricsDocument)

describe('the kana row', () => {
  it('is made for a Japanese original when the listener switched it on', () => {
    expect(kanaSource(song(original), ['ja', 'kana'])).toBe(original)
    expect(kanaSource(song(original), ['ja', 'romaji'])).toBeUndefined()
    expect(kanaSource(song(track('o', 'en', 'original', ['a'])), ['kana'])).toBeUndefined()
    expect(kanaSource(song(track('o', 'zh-Hans', 'original', ['今天天气很好'])), ['kana'])).toBeUndefined()
    expect(kanaSource({ ...song(original), untimedOriginal: { text: 'x', language: 'ja', source: 's' } }, ['kana'])).toBeUndefined()
    expect(kanaSource(null, ['kana'])).toBeUndefined()
  })

  it('asks for exactly the lines a romaji request sends', () => {
    expect(kanaRequest(original)).toEqual(TEXTS)
  })

  it('sits on the times of the original and skips lines that read the same in kana', () => {
    const row = kanaTrack(original, READINGS)!
    expect(row).toMatchObject({ id: 'o-kana', language: 'kana', kind: 'kana' })
    expect(row.lines.map(line => line.startMs)).toEqual(original.lines.map(line => line.startMs))
    expect(row.lines.map(line => line.text)).toEqual(['きょうはてんきがいい', '', 'えきまであるいていく', '', ''])
  })

  it('is not made from an answer of another length, or when nothing differs', () => {
    expect(kanaTrack(original, READINGS.slice(1))).toBeNull()
    expect(kanaTrack(track('o', 'ja', 'original', ['ねえ', 'ラララ']), ['ねえ', 'ラララ'])).toBeNull()
  })

  it('is shown under the original and above the romaji, by its own switch', () => {
    const romaji = track('r', 'romaji', 'romanization', ['kyou wa tenki ga ii', 'nee nee', 'eki made aruite iku', 'Good morning'])
    const chinese = track('z', 'zh-Hans', 'translation', ['今天天气很好', '喂 喂', '走到车站', '早上好'])
    const shown = withKanaTrack(song(original, chinese, romaji), kanaTrack(original, READINGS)!)
    expect(visibleTracks(shown, ['ja', 'kana', 'romaji', 'zh-Hans'], true).map(item => item.kind)).toEqual(['original', 'kana', 'romanization', 'translation'])
    // The romaji switch-row does not hide kana, and the kana switch does not show romaji.
    expect(visibleTracks(shown, ['ja', 'kana', 'romaji'], false).map(item => item.kind)).toEqual(['original', 'kana'])
    expect(visibleTracks(shown, ['ja', 'romaji', 'zh-Hans'], true).map(item => item.kind)).toEqual(['original', 'romanization', 'translation'])
  })

  it('leaves a row without kanji without a kana line, and the credit line too', () => {
    const shown = withKanaTrack(song(original), kanaTrack(original, READINGS)!)
    const [base, kana] = visibleTracks(shown, ['kana'], true)
    expect(alignSecondaryTrack(base.lines, kana.lines).map(line => line?.text)).toEqual(['きょうはてんきがいい', undefined, 'えきまであるいていく', undefined])
  })

  it('replaces an earlier kana row instead of adding a second one', () => {
    const first = withKanaTrack(song(original), kanaTrack(original, READINGS)!)
    const again = withKanaTrack(first, kanaTrack(original, READINGS)!)
    expect(again.tracks.filter(item => item.kind === 'kana')).toHaveLength(1)
  })

  it('keeps the rows of the lines that did not change while a line of the same song is being edited', () => {
    const shown = { trackId: 'song', texts: ['今日は晴れ', '駅まで歩く', ''], readings: ['きょうははれ', 'えきまであるく', ''] }
    expect(keptKanaReadings(shown, 'song', ['今日は晴れ', '駅まで走る', ''])).toEqual(['きょうははれ', '', ''])
    // Another song, a line added or removed, or nothing shown yet: no row until the new one arrives.
    expect(keptKanaReadings(shown, 'other', shown.texts)).toBeUndefined()
    expect(keptKanaReadings(shown, 'song', ['今日は晴れ', '駅まで歩く'])).toBeUndefined()
    expect(keptKanaReadings(null, 'song', shown.texts)).toBeUndefined()
    expect(keptKanaReadings({ ...shown, trackId: '' }, '', shown.texts)).toBeUndefined()
  })

  describe('as furigana', () => {
    const mark = (text: string, reading: string) => `${READING_OPEN}${text}${READING_MID}${reading}${READING_CLOSE}`
    const original = { id: 'original', language: 'ja', label: '', kind: 'original' as const, source: 's', lines: [
      { startMs: 0, text: '駅まで歩く' }, { startMs: 4000, text: 'ねえ ねえ' }, { startMs: 8000, text: ' 翅（はね）を広げて ' },
      { startMs: 12_000, text: '夜の街', words: [{ startMs: 12_000, text: '夜の' }, { startMs: 13_000, text: '街' }] }, { startMs: 16_000, text: '' }
    ] }
    const romaji = { id: 'r', language: 'romaji', label: '', kind: 'romanization' as const, source: 's', lines: [{ startMs: 0, text: 'eki made aruku' }] }
    const kanaRow = { id: 'k', language: 'kana', label: '', kind: 'kana' as const, source: 's', lines: [{ startMs: 0, text: 'えきまであるく' }] }
    const document = { trackId: 'song', offsetMs: 0, tracks: [original, romaji, kanaRow] }
    const readings = [`${mark('駅', 'えき')}まで${mark('歩', 'ある')}く`, 'ねえ ねえ', `はねを${mark('広', 'ひろ')}げて`, `${mark('夜', 'よる')}の${mark('街', 'まち')}`, '']

    it('puts the readings on the lines of the original and shows no kana row', () => {
      const shown = withFurigana(document, original, readings)
      expect(shown.tracks.map(track => track.kind)).toEqual(['original', 'romanization'])
      const lines = shown.tracks[0].lines
      expect(lines[0].ruby).toEqual([{ text: '駅', reading: 'えき' }, { text: 'まで' }, { text: '歩', reading: 'ある' }, { text: 'く' }])
      expect(lines[0]).toMatchObject({ startMs: 0, text: '駅まで歩く' })
      // No kanji: the line is drawn as it is.
      expect(lines[1].ruby).toBeUndefined()
      // The line prints its own reading in brackets: what was analysed is not the line.
      expect(lines[2].ruby).toBeUndefined()
      // Timed word by word: the stretches come in the pieces of its words, and the words stay as they are.
      expect(lines[3].ruby).toEqual([
        { text: '夜', reading: 'よる', words: [{ text: '夜', startMs: 12_000 }] },
        { text: 'の', words: [{ text: 'の', startMs: 12_000 }] },
        { text: '街', reading: 'まち', words: [{ text: '街', startMs: 13_000 }] }
      ])
      expect(lines[3].words).toHaveLength(2)
      // Nothing of the stored document is touched.
      expect(original.lines[0]).toEqual({ startMs: 0, text: '駅まで歩く' })
      expect(document.tracks).toHaveLength(3)
    })

    it('reads look-alike radical characters as the kanji they stand for', () => {
      const radical = { ...original, lines: [{ startMs: 0, text: 'まだ' + String.fromCharCode(0x2f92) + 'ていない' }] }
      const shown = withFurigana({ ...document, tracks: [radical] }, radical, [`まだ${mark('見', 'み')}ていない`])
      expect(shown.tracks[0].lines[0].ruby).toEqual([{ text: 'まだ' }, { text: '見', reading: 'み' }, { text: 'ていない' }])
    })

    it('is the document itself when no line has a reading, or the readings are for another text', () => {
      expect(withFurigana(document, original, ['駅まで歩く', 'ねえ ねえ', 'x', 'y', ''])).toBe(document)
      expect(withFurigana(document, original, readings.slice(1))).toBe(document)
    })

    describe('on a line timed word by word', () => {
      const pieces = (parts: ReturnType<typeof rubyOverWords>) => parts?.map(part => [part.reading ?? '', ...(part.words ?? []).map(word => `${word.text}@${word.startMs}`)])
      const drawn = (parts: ReturnType<typeof rubyOverWords>) => parts?.flatMap(part => part.words ?? []).map(word => word.text).join('')

      it('puts one reading over kanji that are sung as two words', () => {
        const words = [{ startMs: 0, text: '今' }, { startMs: 300, text: '日' }, { startMs: 600, text: 'は' }]
        expect(pieces(rubyOverWords(rubyOfMarked(`${mark('今日', 'きょう')}は`), words))).toEqual([['きょう', '今@0', '日@300'], ['', 'は@600']])
      })

      it('draws a word that holds a reading and kana in pieces with the one time', () => {
        const words = [{ startMs: 0, text: '駅まで' }, { startMs: 900, text: '歩いて' }]
        expect(pieces(rubyOverWords(rubyOfMarked(`${mark('駅', 'えき')}まで${mark('歩', 'ある')}いて`), words)))
          .toEqual([['えき', '駅@0'], ['', 'まで@0'], ['ある', '歩@900'], ['', 'いて@900']])
      })

      it('lets a reading end inside a word', () => {
        const words = [{ startMs: 0, text: '今' }, { startMs: 300, text: '日は' }]
        expect(pieces(rubyOverWords(rubyOfMarked(`${mark('今日', 'きょう')}は`), words))).toEqual([['きょう', '今@0', '日@300'], ['', 'は@300']])
      })

      it('draws the spaces the words have, and none that only the analysed line has', () => {
        const spaced = [{ startMs: 0, text: ' 夜 ' }, { startMs: 500, text: 'の ' }, { startMs: 900, text: '街 ' }]
        const parts = rubyOverWords(rubyOfMarked(`${mark('夜', 'よる')}の${mark('街', 'まち')}`), spaced)
        expect(drawn(parts)).toBe(' 夜 の 街 ')
        expect(parts?.filter(part => part.reading).map(part => part.text)).toEqual(['夜', '街'])
        const close = [{ startMs: 0, text: '夜の' }, { startMs: 500, text: '街' }]
        expect(drawn(rubyOverWords(rubyOfMarked(`${mark('夜', 'よる')}の ${mark('街', 'まち')}`), close))).toBe('夜の街')
      })

      it('keeps a look-alike radical as the word writes it', () => {
        const radical = String.fromCharCode(0x2f92)
        const parts = rubyOverWords(rubyOfMarked(`まだ${mark('見', 'み')}て`), [{ startMs: 0, text: 'まだ' }, { startMs: 400, text: `${radical}て` }])
        expect(parts?.find(part => part.reading)).toEqual({ text: radical, reading: 'み', words: [{ text: radical, startMs: 400 }] })
      })

      it('is not made when the words spell something else than what was analysed', () => {
        const read = rubyOfMarked(`はねを${mark('広', 'ひろ')}げて`)
        expect(rubyOverWords(read, [{ startMs: 0, text: '翅（はね）を' }, { startMs: 500, text: '広げて' }])).toBeNull()
        expect(rubyOverWords(read, [{ startMs: 0, text: 'はねを' }])).toBeNull()
        expect(rubyOverWords(read, [{ startMs: 0, text: 'はねを広げて' }, { startMs: 500, text: 'いく' }])).toBeNull()
        // Such a line keeps its words and gets no readings.
        const line = { startMs: 0, text: '翅（はね）を広げて', words: [{ startMs: 0, text: '翅（はね）を' }, { startMs: 500, text: '広げて' }] }
        const track = { ...original, lines: [line, original.lines[0]] }
        const shown = withFurigana({ ...document, tracks: [track] }, track, [`はねを${mark('広', 'ひろ')}げて`, readings[0]])
        expect(shown.tracks[0].lines[0]).toBe(line)
        expect(shown.tracks[0].lines[1].ruby).toBeDefined()
      })
    })

    it('makes the kana row from the same marked readings', () => {
      expect(kanaTrack(original, readings)?.lines.map(line => line.text)).toEqual(['えきまであるく', '', 'はねをひろげて', 'よるのまち', ''])
    })
  })
})
