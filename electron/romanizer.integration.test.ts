import { describe, expect, it } from 'vitest'
import { clearRomanizedLineCache, kanaLines, readingLines, romanizeLines } from './romanizer'
import { rubyOfMarked, textOfMarked } from '../src/lib/reading-marks'

const runDictionary = process.env.SYLLABLE_DICTIONARY_QA === '1' ? describe : describe.skip

runDictionary('real Japanese dictionary worker', () => {
  it('produces Latin readings for kanji phrases across queued jobs', async () => {
    const [first, second] = await Promise.all([
      romanizeLines(['喜んで会いに行くから', '情けないなあ 本当に']),
      romanizeLines(['だから僕は音楽を辞めた'])
    ])
    expect(first).toHaveLength(2)
    expect(second).toHaveLength(1)
    for (const line of [...first, ...second]) {
      expect(line).not.toMatch(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u)
      expect(line).toMatch(/[a-z]/i)
    }
    expect(first[0]).toMatch(/yorokonde/i)
    expect(first[0]).toMatch(/iku/i)
    expect(first[1]).toMatch(/nasakenai/i)
    expect(second[0]).toMatch(/ongaku/i)
  }, 60_000)

  it('writes the same lines in kana, from one analysis with the romaji', async () => {
    clearRomanizedLineCache()
    // Sentences written for this test, not lyrics.
    const lines = ['今日は天気がいい', '駅まで歩いて行く Love', 'ねえ ねえ', '一人で映画を見た', '']
    const [kana, romaji] = await Promise.all([kanaLines(lines), romanizeLines(lines)])
    expect(kana).toEqual(['きょうはてんきがいい', 'えきまであるいていく Love', 'ねえ ねえ', 'ひとりでえいがをみた', ''])
    expect(romaji[0]).toMatch(/kyou wa tenki ga ii/i)
    // Both are remembered: asking again starts no dictionary.
    const started = Date.now()
    expect(await kanaLines(lines)).toEqual(kana)
    // The same analysis with each reading on its kanji: what furigana is drawn from.
    const marked = await readingLines(lines)
    expect(marked.map(textOfMarked)).toEqual(lines)
    expect(rubyOfMarked(marked[1])).toEqual([{ text: '駅', reading: 'えき' }, { text: 'まで' }, { text: '歩', reading: 'ある' }, { text: 'いて' }, { text: '行', reading: 'い' }, { text: 'く Love' }])
    expect(Date.now() - started).toBeLessThan(50)
  }, 60_000)

  it('makes the romaji with readings that are sung otherwise, in the words the dictionary cut', async () => {
    clearRomanizedLineCache()
    // Sentences written for this test, not lyrics: 明日 said あす, 行く said ゆく, a place that names other kanji.
    const lines = ['明日は駅まで行く', '今日は天気がいい']
    const sung = await romanizeLines(lines, [[[0, '明日', 'あす'], [6, '行', 'ゆ']], [[0, '明日', 'あす']]])
    expect(sung[0]).toMatch(/^asu wa eki made yuku$/i)
    expect(sung[1]).toMatch(/^kyou wa tenki ga ii$/i)
    // The marked lines and the romaji remembered for the lines are the dictionary's own.
    const marked = await readingLines(lines)
    expect(rubyOfMarked(marked[0])[0]).toEqual({ text: '明日', reading: 'あした' })
    expect((await romanizeLines(lines))[0]).toMatch(/^ashita wa eki made iku$/i)
  }, 60_000)

  it('reads the words the dictionary cuts or reads another way than lyrics do', async () => {
    clearRomanizedLineCache()
    // Sentences written for this test, not lyrics.
    const lines = ['鍵を失くした', '船は海へ征く', '森が騒めく', '愛おしい庭', '一歩前へ', '君の側にいる', '手を叩け', '何にもない', '川は流るる', '星が瞬く', '舟が揺蕩う', '夏色の空']
    const romaji = await romanizeLines(lines)
    expect(romaji.map(line => line.toLowerCase())).toEqual(['kagi wo nakushita', 'fune wa umi e yuku', 'mori ga zawameku', 'itooshii niwa', 'ippo mae e', 'kimi no soba ni iru',
      'te wo tatake', 'nan ni mo nai', 'kawa wa nagaruru', 'hoshi ga matataku', 'fune ga tayutau', 'natsu iro no sora'])
    // The kana row and the furigana say the same.
    expect(await kanaLines(lines)).toEqual(['かぎをなくした', 'ふねはうみへゆく', 'もりがざわめく', 'いとおしいにわ', 'いっぽまえへ', 'きみのそばにいる',
      'てをたたけ', 'なんにもない', 'かわはながるる', 'ほしがまたたく', 'ふねがたゆたう', 'なついろのそら'])
    const marked = await readingLines(lines)
    expect(marked.map(textOfMarked)).toEqual(lines)
    expect(rubyOfMarked(marked[0])).toEqual([{ text: '鍵', reading: 'かぎ' }, { text: 'を' }, { text: '失', reading: 'な' }, { text: 'くした' }])
    expect(rubyOfMarked(marked[10])).toEqual([{ text: '舟', reading: 'ふね' }, { text: 'が' }, { text: '揺蕩', reading: 'たゆた' }, { text: 'う' }])
  }, 60_000)
})
