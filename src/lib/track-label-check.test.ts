import { describe, expect, it } from 'vitest'
import type { LyricsDocument, LyricTrack } from '../types'
import { isRomanizationOf, kanaRuns, plainLetters, romajiLineFit } from './romaji-check'
import { chineseShare, latinShare, trackFitsLabel } from './track-label-check'
import { visibleTracks } from './lyrics'
import { isForeignRomanization, romanizationNeedsRepair } from '../hooks/usePlayback'

// Sentences written for these tests, with their romaji and three translations of my own.
const JA = ['ゆっくりあるいていこう', 'あしたもきっとはれるだろう', 'コーヒーの湯気がゆれる', '小さな灯りをつけて', '駅までの道を歩いた', '今日は少し遠くまで']
const ROMAJI = ['yukkuri aruite ikou', 'ashita mo kitto hareru darou', 'koohii no yuge ga yureru', 'chiisana akari wo tsukete', 'eki made no michi wo aruita', 'kyou wa sukoshi tooku made']
const VIETNAMESE = ['Chúng ta hãy đi chậm thôi', 'Ngày mai chắc chắn trời sẽ nắng', 'Hơi nước của cà phê đang lay động', 'Bật một ngọn đèn nhỏ', 'Tôi đã đi bộ trên con đường đến nhà ga', 'Hôm nay đi xa hơn một chút']
const ENGLISH = ['Let us walk on slowly', 'Tomorrow will surely be clear', 'The steam of the coffee sways', 'Turn a small light on', 'I walked the road to the station', 'A little farther today']
const CHINESE = ['慢慢地走下去吧', '明天一定也会放晴', '咖啡的热气在摇晃', '点亮一盏小灯', '我走在去车站的路上', '今天要走得远一点']
const rows = (texts: string[]) => texts.map((text, index) => ({ startMs: 1000 + index * 4000, text }))
const track = (kind: LyricTrack['kind'], language: string, texts: string[], source = '网易云音乐 · 罗马音'): LyricTrack =>
  ({ id: `t-${kind}-${language}`, language, label: language, kind, source, lines: rows(texts) })
const original = track('original', 'ja', JA, 'LRCLIB')

describe('reading a line’s kana', () => {
  it('cuts runs of syllables at kanji, the small tsu and the long-vowel mark', () => {
    expect(kanaRuns('きょうは雨')).toEqual([[['kyo'], ['u'], ['ha', 'wa']]])
    expect(kanaRuns('ゆっくり').map(run => run.map(spelled => spelled[0]))).toEqual([['yu'], ['ku', 'ri']])
    expect(kanaRuns('コーヒー').map(run => run.map(spelled => spelled[0]))).toEqual([['ko'], ['hi']])
    expect(kanaRuns('窓 朝')).toEqual([])
  })

  it('takes the accents off a row and keeps its letters', () => {
    expect(plainLetters('Tōkyō e, ikō!')).toBe('tokyoeiko')
    expect(plainLetters('Đến giờ')).toBe('dengio')
  })

  it('finds the pairs of neighbouring kana in real romaji, in any usual spelling', () => {
    expect(romajiLineFit('あしたもきっとはれるだろう', 'ashita mo kitto hareru darou')).toEqual({ pairs: 10, found: 10 })
    expect(romajiLineFit('あしたもきっとはれるだろう', 'Asita mo kitto hareru darō')).toMatchObject({ pairs: 10, found: 9 })
    expect(romajiLineFit('小さな灯りをつけて', 'chiisana akari o tukete')).toEqual({ pairs: 5, found: 5 })
    expect(romajiLineFit('あしたもきっとはれるだろう', 'Ngày mai chắc chắn trời sẽ nắng').found).toBe(0)
  })
})

describe('is this row the romaji of the lines', () => {
  it('says yes to romaji and no to a translation in Latin letters', () => {
    expect(isRomanizationOf(rows(JA), rows(ROMAJI))).toBe(true)
    expect(isRomanizationOf(rows(JA), rows(VIETNAMESE))).toBe(false)
    expect(isRomanizationOf(rows(JA), rows(ENGLISH))).toBe(false)
    expect(isRomanizationOf(rows(JA), rows(CHINESE))).toBe(false)
  })

  it('matches rows to lines by their time when the row count differs', () => {
    const fewer = rows(ROMAJI).filter((_, index) => index !== 2)
    expect(isRomanizationOf(rows(JA), fewer)).toBe(true)
  })

  it('does not judge where the lines have too little kana', () => {
    expect(isRomanizationOf(rows(['窓', '朝', '道']), rows(['mado', 'asa', 'michi']))).toBeNull()
    expect(isRomanizationOf(rows(['Slow walk', 'Clear day']), rows(['whatever', 'else']))).toBeNull()
    expect(isRomanizationOf([], rows(ROMAJI))).toBeNull()
  })
})

describe('a row is shown only under a label its text bears out', () => {
  it('accepts what is what it says', () => {
    expect(trackFitsLabel(original, track('romanization', 'romaji', ROMAJI))).toBe(true)
    expect(trackFitsLabel(original, track('translation', 'zh-Hans', CHINESE))).toBe(true)
    expect(trackFitsLabel(original, track('translation', 'en', ENGLISH))).toBe(true)
    expect(trackFitsLabel(original, original)).toBe(true)
  })

  it('refuses a translation in the place of the romaji', () => {
    expect(trackFitsLabel(original, track('romanization', 'romaji', VIETNAMESE))).toBe(false)
    expect(trackFitsLabel(original, track('romanization', 'romaji', ENGLISH))).toBe(false)
  })

  it('refuses a Chinese translation that is not Chinese', () => {
    expect(trackFitsLabel(original, track('translation', 'zh-Hans', VIETNAMESE))).toBe(false)
    // The Japanese text again.
    expect(trackFitsLabel(original, track('translation', 'zh-Hans', JA))).toBe(false)
    // English hooks inside a Chinese translation do not count against it.
    expect(chineseShare(rows([...CHINESE.slice(0, 4), 'la la la', 'oh yeah']))).toBeCloseTo(4 / 6)
    expect(trackFitsLabel(original, track('translation', 'zh-Hans', [...CHINESE.slice(0, 4), 'la la la', 'oh yeah']))).toBe(true)
  })

  it('refuses an English translation that is romaji, or is not in Latin letters', () => {
    expect(trackFitsLabel(original, track('translation', 'en', ROMAJI))).toBe(false)
    expect(trackFitsLabel(original, track('translation', 'en', CHINESE))).toBe(false)
    expect(latinShare(rows(ENGLISH))).toBe(1)
  })

  it('does not judge a row with hardly any text', () => {
    expect(trackFitsLabel(original, track('translation', 'zh-Hans', ['la', 'la']))).toBe(true)
  })
})

describe('where it takes effect', () => {
  const document = (extra: LyricTrack[], more: Partial<LyricsDocument> = {}): LyricsDocument => ({ trackId: 'song', tracks: [original, ...extra], ...more })
  const shown = (value: LyricsDocument) => visibleTracks(value, ['ja', 'romaji', 'zh-Hans', 'en'], true).map(item => `${item.kind}:${item.language}`)

  it('leaves a mislabelled row of a source out of what is shown', () => {
    expect(shown(document([track('romanization', 'romaji', ROMAJI), track('translation', 'zh-Hans', CHINESE)]))).toEqual(['original:ja', 'romanization:romaji', 'translation:zh-Hans'])
    expect(shown(document([track('romanization', 'romaji', VIETNAMESE), track('translation', 'zh-Hans', CHINESE)]))).toEqual(['original:ja', 'translation:zh-Hans'])
    expect(shown(document([track('romanization', 'romaji', ROMAJI), track('translation', 'zh-Hans', VIETNAMESE)]))).toEqual(['original:ja', 'romanization:romaji'])
  })

  it('shows the listener’s own rows whatever they hold', () => {
    const own = track('translation', 'zh-Hans', VIETNAMESE, '本地导入')
    expect(shown(document([own], { userEditedTrackIds: [own.id] }))).toEqual(['original:ja', 'translation:zh-Hans'])
  })

  it('has the romaji made here when a source’s romaji is no romaji', () => {
    const foreign = track('romanization', 'romaji', VIETNAMESE, 'LRCLIB · 精确匹配 · 内嵌罗马音拆分')
    expect(isForeignRomanization(original, foreign)).toBe(true)
    expect(romanizationNeedsRepair(original, foreign)).toBe(true)
    expect(isForeignRomanization(original, track('romanization', 'romaji', ROMAJI))).toBe(false)
    // Romaji made here is not judged as a source's.
    expect(isForeignRomanization(original, track('romanization', 'romaji', ROMAJI, 'Kuroshiro · Kuromoji'))).toBe(false)
    // Only Japanese lines have romaji to compare with.
    expect(isForeignRomanization({ ...original, language: 'zh-Hans' }, foreign)).toBe(false)
  })
})
