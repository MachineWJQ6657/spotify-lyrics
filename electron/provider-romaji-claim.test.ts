import { describe, expect, it } from 'vitest'
import { splitEmbeddedTranslation } from './lyrics-provider'

// Sentences written for this test, with their romaji and a translation of my own into Vietnamese.
const JA = ['ゆっくりあるいていこう', 'あしたもきっとはれるだろう', 'コーヒーの湯気がゆれる', '小さな灯りをつけて', '駅までの道を歩いた', '今日は少し遠くまで']
const ROMAJI = ['yukkuri aruite ikou', 'ashita mo kitto hareru darou', 'koohii no yuge ga yureru', 'chiisana akari wo tsukete', 'eki made no michi wo aruita', 'kyou wa sukoshi tooku made']
const VIETNAMESE = ['Chúng ta hãy đi chậm thôi', 'Ngày mai chắc chắn trời sẽ nắng', 'Hơi nước của cà phê đang lay động', 'Bật một ngọn đèn nhỏ', 'Tôi đã đi bộ trên con đường đến nhà ga', 'Hôm nay đi xa hơn một chút']
const stamp = (index: number) => `[00:${String(10 + index * 5).padStart(2, '0')}.00]`
const file = (second: string[]) => JA.flatMap((line, index) => [`${stamp(index)}${line}`, `${stamp(index)}${second[index]}`]).join('\n')
const split = (second: string[]) => splitEmbeddedTranslation({ syncedLyrics: file(second), plainLyrics: null, source: 'LRCLIB · 精确匹配', confidence: 90 })

describe('a lyric file with a second row in Latin letters under each line', () => {
  it('gives that row as romaji when it reads like the lines', () => {
    const result = split(ROMAJI)
    const romaji = result.additionalTracks?.find(track => track.kind === 'romanization')
    expect(romaji?.source).toContain('内嵌罗马音拆分')
    expect(romaji?.syncedLyrics).toContain('yukkuri aruite ikou')
    expect(result.syncedLyrics).not.toContain('yukkuri')
  })

  it('does not call a translation in another language romaji', () => {
    const result = split(VIETNAMESE)
    expect(result.additionalTracks?.some(track => track.kind === 'romanization') ?? false).toBe(false)
    // The Japanese lines are the song's lyrics all the same, without the second row among them.
    expect(result.syncedLyrics).toContain('ゆっくりあるいていこう')
    expect(result.syncedLyrics).not.toContain('Ngày mai')
  })
})
