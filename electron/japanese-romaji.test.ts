import { describe, expect, it } from 'vitest'
import { toRomaji } from 'wanakana'
import { applyFuriganaReadings, romanizeJapaneseWords } from './japanese-romaji'
import type { JapaneseWord } from './romanizer'
import { kanaOfMarked, rubyOfMarked, textOfMarked } from '../src/lib/reading-marks'

const word = (surface_form: string, pronunciation: string, pos = '名詞', pos_detail_1 = '一般'): JapaneseWord => ({ surface_form, pronunciation, pos, pos_detail_1 })

describe('Japanese readings composed before romanization', () => {
  it.each([
    [[word('待っ', 'マッ', '動詞'), word('て', 'テ', '助詞', '接続助詞')], 'matte'],
    [[word('なっ', 'ナッ', '動詞'), word('た', 'タ', '助動詞')], 'natta'],
    [[word('行っ', 'イッ', '動詞'), word('た', 'タ', '助動詞')], 'itta'],
    [[word('ずっ', 'ズッ', '副詞'), word('と', 'ト', '助詞', '格助詞')], 'zutto'],
  ] as Array<[JapaneseWord[], string]>)('preserves the closure across dictionary tokens: %j', (tokens, expected) => {
    expect(romanizeJapaneseWords(tokens, toRomaji)).toBe(expected)
  })
  it('keeps ordinary word boundaries, punctuation, Latin text and particle pronunciation', () => {
    expect(romanizeJapaneseWords([word('君', 'キミ'), word('は', 'ワ', '助詞'), word('君', 'キミ'),
      word('を', 'ヲ', '助詞'), word('待っ', 'マッ', '動詞'), word('て', 'テ', '助詞', '接続助詞'),
      word('。', '。', '記号'), word('Love', 'Love')], toRomaji)).toBe('kimi wa kimi wo matte. Love')
  })
  it('does not join an unfinished Japanese closure into unrelated Latin text', () => {
    const calls: string[] = []
    romanizeJapaneseWords([word('あっ', 'アッ'), word('Love', 'Love')], reading => { calls.push(reading); return reading })
    expect(calls).toEqual(['アッ', 'Love'])
  })
  it('uses reading/surface fallback without losing kanji or introducing undefined text', () => {
    expect(romanizeJapaneseWords([{ surface_form: '会い', reading: 'アイ' }, { surface_form: '🌸' }, { surface_form: ' ' }], toRomaji)).toBe('ai 🌸')
  })
  const read = (surface_form: string, reading: string, pronunciation = reading, pos = '名詞'): JapaneseWord => ({ surface_form, reading, pronunciation, pos })
  it('writes kanji long vowels from the reading, like human lyric romaji', () => {
    expect(romanizeJapaneseWords([read('太陽', 'タイヨウ', 'タイヨー'), read('を', 'ヲ', 'ヲ', '助詞'), read('見', 'ミ', 'ミ', '動詞')], toRomaji)).toBe('taiyou wo mi')
    expect(romanizeJapaneseWords([read('蝶', 'チョウ', 'チョー'), read('は', 'ハ', 'ワ', '助詞')], toRomaji)).toBe('chou wa')
  })
  it('reads number+counter words and other split compounds as one word', () => {
    expect(romanizeJapaneseWords([read('一', 'イチ'), read('人', 'ニン'), read('歩い', 'アルイ', 'アルイ', '動詞')], toRomaji)).toBe('hitori arui')
    expect(romanizeJapaneseWords([read('たった', 'タッタ', 'タッタ', '副詞'), read('二', 'ニ'), read('人', 'ニン')], toRomaji)).toBe('tatta futari')
    expect(romanizeJapaneseWords([read('もう', 'モウ', 'モー', '副詞'), read('一', 'イチ'), read('回', 'カイ')], toRomaji)).toBe('mou ikkai')
    expect(romanizeJapaneseWords([read('幽', 'カソケ'), read('体', 'タイ'), read('離脱', 'リダツ')], toRomaji)).toBe('yuutai ridatsu')
  })
  it('never prints the 々 iteration mark', () => {
    expect(romanizeJapaneseWords([read('精', 'キヨシ'), { surface_form: '々', pos: '記号' }, read('歌っ', 'ウタッ', 'ウタッ', '動詞'),
      { surface_form: 'て', reading: 'テ', pronunciation: 'テ', pos: '助詞', pos_detail_1: '接続助詞' }], toRomaji)).toBe('seizei utatte')
    expect(romanizeJapaneseWords([read('時', 'トキ'), { surface_form: '々', pos: '記号' }], toRomaji)).toBe('tokitoki')
    expect(romanizeJapaneseWords([read('日曜', 'ニチヨウ'), { surface_form: '々', pos: '記号' }], toRomaji)).not.toContain('々')
  })
  it('fixes standalone kanji and 風 after a demonstrative', () => {
    expect(romanizeJapaneseWords([read('波', 'ハ'), read('を', 'ヲ', 'ヲ', '助詞')], toRomaji)).toBe('nami wo')
    expect(romanizeJapaneseWords([read('土', 'ド'), read('を', 'ヲ', 'ヲ', '助詞')], toRomaji)).toBe('tsuchi wo')
    expect(romanizeJapaneseWords([read('あんな', 'アンナ', 'アンナ', '連体詞'), read('風', 'カゼ'), read('に', 'ニ', 'ニ', '助詞')], toRomaji)).toBe('anna fuu ni')
    expect(romanizeJapaneseWords([read('風', 'カゼ'), read('に', 'ニ', 'ニ', '助詞')], toRomaji)).toBe('kaze ni')
  })
  it('keeps inflections in one word and reads 何 before a copula as nan', () => {
    const suffix = (surface_form: string, reading: string): JapaneseWord => ({ surface_form, reading, pronunciation: reading, pos: '動詞', pos_detail_1: '接尾' })
    const aux = (surface_form: string, reading: string): JapaneseWord => ({ surface_form, reading, pronunciation: reading, pos: '助動詞' })
    expect(romanizeJapaneseWords([read('満たさ', 'ミタサ', 'ミタサ', '動詞'), suffix('れ', 'レ'), aux('ない', 'ナイ')], toRomaji)).toBe('mitasarenai')
    expect(romanizeJapaneseWords([read('なれ', 'ナレ', 'ナレ', '動詞'),
      { surface_form: 'ば', reading: 'バ', pronunciation: 'バ', pos: '助詞', pos_detail_1: '接続助詞' }], toRomaji)).toBe('nareba')
    expect(romanizeJapaneseWords([read('何', 'ナニ'), aux('だっ', 'ダッ'),
      { surface_form: 'け', reading: 'ケ', pronunciation: 'ケ', pos: '助詞', pos_detail_1: '終助詞' }], toRomaji)).toBe('nandakke')
    expect(romanizeJapaneseWords([read('何', 'ナニ'), aux('だ', 'ダ'),
      { surface_form: 'っけ', reading: 'ッケ', pronunciation: 'ッケ', pos: '助詞', pos_detail_1: '終助詞' }], toRomaji)).toBe('nandakke')
    expect(romanizeJapaneseWords([read('何', 'ナニ'), read('を', 'ヲ', 'ヲ', '助詞')], toRomaji)).toBe('nani wo')
  })
  it('joins contracted te-iru / te-iku forms into one word', () => {
    const v = (surface_form: string, reading: string, pos_detail_1 = '自立'): JapaneseWord => ({ surface_form, reading, pronunciation: reading, pos: '動詞', pos_detail_1 })
    const aux = (surface_form: string, reading: string): JapaneseWord => ({ surface_form, reading, pronunciation: reading, pos: '助動詞' })
    expect(romanizeJapaneseWords([v('広げ', 'ヒロゲ'), v('て', 'テ', '非自立'), aux('た', 'タ')], toRomaji)).toBe('hirogeteta')
    expect(romanizeJapaneseWords([v('歌っ', 'ウタッ'), v('てる', 'テル', '非自立')], toRomaji)).toBe('utatteru')
    expect(romanizeJapaneseWords([v('忘れ', 'ワスレ'), { surface_form: 'て', reading: 'テ', pronunciation: 'テ', pos: '助詞', pos_detail_1: '接続助詞' }, v('く', 'ク', '非自立')], toRomaji)).toBe('wasureteku')
    // An independent auxiliary verb such as いる stays a separate word.
    expect(romanizeJapaneseWords([v('見', 'ミ'), { surface_form: 'て', reading: 'テ', pronunciation: 'テ', pos: '助詞', pos_detail_1: '接続助詞' }, v('い', 'イ', '非自立'), aux('た', 'タ')], toRomaji)).toBe('mite ita')
  })
  it('keeps lexicalized particles, loanword digraphs and lyric readings readable', () => {
    expect(romanizeJapaneseWords([{ surface_form: '実は', reading: 'ジツハ', pronunciation: 'ジツワ', pos: '接続詞' }], toRomaji)).toBe('jitsuwa')
    expect(romanizeJapaneseWords([{ surface_form: 'ヴィヴァーチェ', pos: '名詞' }], toRomaji)).toBe('vivaache')
    expect(romanizeJapaneseWords([{ surface_form: 'ドゥドゥルルル', pos: '名詞' }, { surface_form: 'パーティー', reading: 'パーティー', pos: '名詞' }], toRomaji)).toBe('dudurururu paatii')
    expect(romanizeJapaneseWords([read('春風', 'シュンプウ', 'シュンプー'), read('の', 'ノ', 'ノ', '助詞')], toRomaji)).toBe('harukaze no')
    expect(romanizeJapaneseWords([read('夏', 'ナツ'), { surface_form: '風', reading: 'フウ', pronunciation: 'フー', pos: '名詞', pos_detail_1: '接尾' }], toRomaji)).toBe('natsukaze')
    expect(romanizeJapaneseWords([read('獣', 'シシ'), read('の', 'ノ', 'ノ', '助詞'), read('他', 'タ'), read('に', 'ニ', 'ニ', '助詞')], toRomaji)).toBe('kemono no hoka ni')
    // A kanji the dictionary cannot read is never printed inside the romaji line.
    expect(romanizeJapaneseWords([{ surface_form: '騒', pos: '名詞' }, read('めき', 'メキ', 'メキ', '動詞')], toRomaji)).not.toMatch(/\p{Script=Han}/u)
  })
  it('uses printed furigana as the reading of the preceding kanji', () => {
    expect(applyFuriganaReadings('翅（はね）を広げてた')).toBe('はねを広げてた')
    expect(applyFuriganaReadings('明日は辛(つら)くはないか')).toBe('明日はつらくはないか')
    // Lyric ateji: 本気（マジ） is sung "maji".
    expect(applyFuriganaReadings('本気（マジ）で好き')).toBe('マジで好き')
    expect(applyFuriganaReadings('ラララ (la la la)')).toBe('ラララ (la la la)')
    const isolated = new Function(`return (${applyFuriganaReadings.toString()})`)() as typeof applyFuriganaReadings
    expect(isolated('海月（くらげ）')).toBe('くらげ')
  })
  it('works as a serialized worker function without its module scope', () => {
    const isolated = new Function(`return (${romanizeJapaneseWords.toString()})`)() as typeof romanizeJapaneseWords
    expect(isolated([word('行っ', 'イッ', '動詞'), word('た', 'タ', '助動詞')], toRomaji)).toBe('itta')
    expect(isolated([read('行っ', 'イッ', 'イッ', '動詞'), read('た', 'タ', 'タ', '助動詞')], toRomaji, true)).toBe('いった')
  })
})

describe('a line as it is written in kana', () => {
  const read = (surface_form: string, reading?: string, pronunciation = reading, pos = '名詞'): JapaneseWord => ({ surface_form, reading, pronunciation, pos })
  const kana = (tokens: JapaneseWord[]) => romanizeJapaneseWords(tokens, toRomaji, true)
  it('replaces words with kanji by their reading and leaves kana, spaces and Latin text as they stand', () => {
    expect(kana([read('秋', 'アキ'), read('に', 'ニ', 'ニ', '助詞'), read('なっ', 'ナッ', 'ナッ', '動詞'), read('て', 'テ', 'テ', '助詞'),
      read(' '), read('冬', 'フユ'), read('に', 'ニ', 'ニ', '助詞'), read('なっ', 'ナッ', 'ナッ', '動詞'), read('て', 'テ', 'テ', '助詞')])).toBe('あきになって ふゆになって')
    expect(kana([read('君', 'キミ'), read('は', 'ハ', 'ワ', '助詞'), read(' '), read('Love'), read('。', '。', '。', '記号')])).toBe('きみは Love。')
  })
  it('writes particles and long vowels as they are written, not as they are spoken', () => {
    // は stays は; 太陽 is たいよう (the romaji row says "wa" and "taiyou").
    expect(kana([read('太陽', 'タイヨウ', 'タイヨー'), read('は', 'ハ', 'ワ', '助詞'), read('実は', 'ジツハ', 'ジツワ', '接続詞')])).toBe('たいようはじつは')
    expect(kana([read('東京', 'トウキョウ', 'トーキョー'), read('へ', 'ヘ', 'エ', '助詞')])).toBe('とうきょうへ')
  })
  it('keeps katakana words in katakana and replaces only the kanji of a word', () => {
    expect(kana([read('パーティー', 'パーティー'), read('の', 'ノ', 'ノ', '助詞'), read('思い出', 'オモイデ')])).toBe('パーティーのおもいで')
    // The kana inside a word stay as the lyric writes them.
    expect(kana([read('バス停', 'バステイ')])).toBe('バスてい')
    expect(kana([read('ド真ん中', 'ドマンナカ')])).toBe('ドまんなか')
    expect(kana([read('言い合い', 'イイアイ')])).toBe('いいあい')
    // A reading that does not spell the word's own kana is used whole.
    expect(kana([read('今日は', 'コンニチワ')])).toBe('こんにちわ')
  })
  it('reads look-alike radical characters as the kanji they stand for', () => {
    expect(applyFuriganaReadings('まだ\u2f92ていない景\u2f8a')).toBe('まだ見ていない景色')
  })
  it('uses the same corrected readings as the romaji row', () => {
    expect(kana([read('一', 'イチ'), read('人', 'ニン'), read('で', 'デ', 'デ', '助詞')])).toBe('ひとりで')
    expect(kana([read('春風', 'シュンプウ', 'シュンプー')])).toBe('はるかぜ')
    expect(kana([read('獣', 'シシ'), read('の', 'ノ', 'ノ', '助詞'), read('他', 'タ')])).toBe('けもののほか')
    expect(kana([read('何', 'ナニ'), read('で', 'デ', 'デ', '助詞')])).toBe('なんで')
    expect(kana([read('何', 'ナニ'), read('て', 'テ', 'テ', '助詞'), read('こと', 'コト')])).toBe('なんてこと')
    expect(kana([read('何', 'ナニ'), read('も', 'モ', 'モ', '助詞')])).toBe('なにも')
    expect(kana([read('精', 'キヨシ'), read('々')])).toBe('せいぜい')
  })
  it('reads 何 as nan before the particle て only, not before a word that begins with te', () => {
    // 0.4.87 looked at the next word's reading, so 何照らす became "nan terasu".
    expect(kana([read('何', 'ナニ'), read('照らす', 'テラス', 'テラス', '動詞'), read('の', 'ノ', 'ノ', '助詞')])).toBe('なにてらすの')
    expect(romanizeJapaneseWords([read('何', 'ナニ'), read('照らす', 'テラス', 'テラス', '動詞')], toRomaji)).toBe('nani terasu')
    expect(romanizeJapaneseWords([read('何', 'ナニ'), read('的', 'テキ')], toRomaji)).toBe('nani teki')
    expect(romanizeJapaneseWords([read('何', 'ナニ'), read('て', 'テ', 'テ', '助詞'), read('言え', 'イエ', 'イエ', '動詞')], toRomaji)).toBe('nan te ie')
  })
  it('reads a figure with 人 or 月, and 君 at the start of a phrase, as they are sung', () => {
    const figure = (text: string): JapaneseWord => ({ surface_form: text, pos: '名詞' })
    expect(kana([figure('1'), read('人', 'ニン'), read('で', 'デ', 'デ', '助詞')])).toBe('ひとりで')
    expect(kana([figure('2'), read('人', 'ニン')])).toBe('ふたり')
    expect(kana([figure('3'), read('人', 'ニン')])).toBe('3にん')
    expect(kana([figure('8'), read('月', 'ツキ'), read('の', 'ノ', 'ノ', '助詞')])).toBe('8がつの')
    expect(kana([read('月', 'ツキ'), read('の', 'ノ', 'ノ', '助詞')])).toBe('つきの')
    expect(kana([figure('('), read('君', 'クン'), read('を', 'ヲ', 'ヲ', '助詞'), figure(')')])).toBe('(きみを)')
    expect(kana([read('君', 'クン'), read('に', 'ニ', 'ニ', '助詞')])).toBe('きみに')
    expect(kana([read('田中', 'タナカ'), read('君', 'クン')])).toBe('たなかくん')
    expect(romanizeJapaneseWords([figure('1'), read('人', 'ニン')], toRomaji)).toBe('hitori')
  })
  it('takes a word named like a built-in of every object as a word', () => {
    // An unknown Latin word is a noun to the dictionary; "constructor" must not find Object's own.
    const latin = (text: string): JapaneseWord => ({ surface_form: text, pos: '名詞' })
    expect(kana([latin('constructor'), read('の', 'ノ', 'ノ', '助詞'), read('夢', 'ユメ')])).toBe('constructorのゆめ')
    expect(romanizeJapaneseWords([latin('toString'), read('の', 'ノ', 'ノ', '助詞'), read('夢', 'ユメ')], toRomaji)).toMatch(/^toString no yume$/)
    expect(romanizeJapaneseWords([latin('valueOf')], toRomaji)).toBe('valueOf')
  })
  it('repeats the reading of a single kanji for the iteration mark', () => {
    expect(kana([read('日', 'ヒ'), read('々')])).toBe('ひひ')
    expect(kana([read('時々', 'トキドキ')])).toBe('ときどき')
  })
  it('keeps the kanji of a word the dictionary cannot read', () => {
    expect(kana([read('騒'), read('めき', 'メキ', 'メキ', '動詞')])).toBe('騒めき')
    expect(kana([{ surface_form: '黄昏', reading: '*', pos: '名詞' }, read('に', 'ニ', 'ニ', '助詞')])).toBe('黄昏に')
  })
  it('gives nothing for an empty line', () => {
    expect(kana([])).toBe('')
  })
})

describe('a line with its readings marked on the kanji (furigana)', () => {
  const read = (surface_form: string, reading?: string, pronunciation = reading, pos = '名詞'): JapaneseWord => ({ surface_form, reading, pronunciation, pos })
  const marked = (tokens: JapaneseWord[]) => romanizeJapaneseWords(tokens, toRomaji, 'ruby')
  const kana = (tokens: JapaneseWord[]) => romanizeJapaneseWords(tokens, toRomaji, true)

  it('puts each reading on the kanji it belongs to and leaves okurigana, kana and Latin text outside', () => {
    const tokens = [read('駅', 'エキ'), read('まで', 'マデ', 'マデ', '助詞'), read('歩い', 'アルイ', 'アルイ', '動詞'), read('て', 'テ', 'テ', '助詞'), read('行く', 'イク', 'イク', '動詞'), read(' '), read('Love')]
    expect(rubyOfMarked(marked(tokens))).toEqual([{ text: '駅', reading: 'えき' }, { text: 'まで' }, { text: '歩', reading: 'ある' }, { text: 'いて' }, { text: '行', reading: 'い' }, { text: 'く Love' }])
    expect(textOfMarked(marked(tokens))).toBe('駅まで歩いて行く Love')
  })

  it('splits a word of kanji and kana at its kana', () => {
    expect(rubyOfMarked(marked([read('バス停', 'バステイ')]))).toEqual([{ text: 'バス' }, { text: '停', reading: 'てい' }])
    expect(rubyOfMarked(marked([read('言い合い', 'イイアイ')]))).toEqual([{ text: '言', reading: 'い' }, { text: 'い' }, { text: '合', reading: 'あ' }, { text: 'い' }])
    // A reading that does not spell the word's own kana goes over the whole word.
    expect(rubyOfMarked(marked([read('今日は', 'コンニチワ')]))).toEqual([{ text: '今日は', reading: 'こんにちわ' }])
  })

  it('marks the iteration mark with the reading it repeats, and compounds as one word', () => {
    expect(rubyOfMarked(marked([read('日', 'ヒ'), read('々')]))).toEqual([{ text: '日', reading: 'ひ' }, { text: '々', reading: 'ひ' }])
    expect(rubyOfMarked(marked([read('一', 'イチ'), read('人', 'ニン'), read('で', 'デ', 'デ', '助詞')]))).toEqual([{ text: '一人', reading: 'ひとり' }, { text: 'で' }])
  })

  it('leaves a word the dictionary cannot read without a reading', () => {
    expect(rubyOfMarked(marked([read('騒'), read('めき', 'メキ', 'メキ', '動詞')]))).toEqual([{ text: '騒めき' }])
  })

  it('is the kana line once the readings stand in place of the kanji', () => {
    for (const tokens of [
      [read('秋', 'アキ'), read('に', 'ニ', 'ニ', '助詞'), read('なっ', 'ナッ', 'ナッ', '動詞'), read('て', 'テ', 'テ', '助詞'), read(' '), read('冬', 'フユ')],
      [read('バス停', 'バステイ'), read('で', 'デ', 'デ', '助詞'), read('時々', 'トキドキ')],
      [read('何', 'ナニ'), read('て', 'テ', 'テ', '助詞'), read('こと', 'コト')],
      [read('精', 'キヨシ'), read('々')], [read('騒'), read('めき', 'メキ', 'メキ', '動詞')], []
    ]) expect(kanaOfMarked(marked(tokens))).toBe(kana(tokens))
  })
})

describe('readings the song\'s own romaji gives for kanji (sung readings)', () => {
  const read = (surface_form: string, reading?: string, pronunciation = reading, pos = '名詞', pos_detail_1 = '一般'): JapaneseWord => ({ surface_form, reading, pronunciation, pos, pos_detail_1 })
  const romaji = (tokens: JapaneseWord[], sung?: Array<[number, string, string]>) => romanizeJapaneseWords(tokens, toRomaji, false, sung)
  const marked = (tokens: JapaneseWord[], sung?: Array<[number, string, string]>) => romanizeJapaneseWords(tokens, toRomaji, 'ruby', sung)
  const kana = (tokens: JapaneseWord[], sung?: Array<[number, string, string]>) => romanizeJapaneseWords(tokens, toRomaji, true, sung)

  it('stand in place of the dictionary\'s reading, in the words as the dictionary cut them', () => {
    // 今空の下: the dictionary read 今 as こん.
    const tokens = [read('今', 'コン'), read('空', 'ソラ'), read('の', 'ノ', 'ノ', '助詞'), read('下', 'シタ')]
    expect(romaji(tokens)).toBe('kon sora no shita')
    expect(romaji(tokens, [[0, '今', 'いま']])).toBe('ima sora no shita')
    expect(kana(tokens, [[0, '今', 'いま']])).toBe('いまそらのした')
    expect(rubyOfMarked(marked(tokens, [[0, '今', 'いま']]))[0]).toEqual({ text: '今', reading: 'いま' })
  })

  it('reach the kanji inside a word and leave its kana and the other kanji as they were', () => {
    // 抱いて as いだいて; 言い合い with only its second kanji named.
    const held = [read('腕', 'ウデ'), read('に', 'ニ', 'ニ', '助詞'), read('抱い', 'ダイ', 'ダイ', '動詞'), read('て', 'テ', 'テ', '助詞', '接続助詞')]
    expect(romaji(held, [[2, '抱', 'いだ']])).toBe('ude ni idaite')
    expect(kana(held, [[2, '抱', 'いだ']])).toBe('うでにいだいて')
    expect(rubyOfMarked(marked([read('言い合い', 'イイアイ')], [[2, '合', 'お']]))).toEqual([{ text: '言', reading: 'い' }, { text: 'い' }, { text: '合', reading: 'お' }, { text: 'い' }])
  })

  it('keep the particle after the word said as a particle', () => {
    const tokens = [read('君', 'クン', 'クン', '名詞', '接尾'), read('は', 'ハ', 'ワ', '助詞'), read('海', 'ウミ'), read('へ', 'ヘ', 'エ', '助詞')]
    // 君 after nothing is already きみ by the reading rules; a sung reading says so whatever stands before it.
    expect(romaji([read('夜', 'ヨル'), ...tokens], [[1, '君', 'きみ']])).toBe('yoru kimi wa umi e')
  })

  it('count the place from the line as it comes back, without the spaces before it', () => {
    const tokens = [read('　'), read('今', 'コン'), read('も', 'モ', 'モ', '助詞')]
    expect(textOfMarked(marked(tokens))).toBe('今も')
    expect(romaji(tokens, [[0, '今', 'いま']])).toBe('ima mo')
    expect(romaji(tokens, [[1, '今', 'いま']])).toBe('kon mo')
  })

  it('read kanji the dictionary does not know, written together with the ending they were cut from', () => {
    const tokens = [read('森', 'モリ'), read('も', 'モ', 'モ', '助詞'), read('騒'), read('めく', 'メク', 'メク', '動詞')]
    expect(romaji(tokens)).toBe('mori mo meku')
    expect(romaji(tokens, [[2, '騒', 'ざわ']])).toBe('mori mo zawameku')
    expect(kana(tokens, [[2, '騒', 'ざわ']])).toBe('もりもざわめく')
    expect(rubyOfMarked(marked(tokens, [[2, '騒', 'ざわ']]))).toEqual([{ text: '森', reading: 'もり' }, { text: 'も' }, { text: '騒', reading: 'ざわ' }, { text: 'めく' }])
    // A particle after such kanji is a word of its own.
    expect(romaji([read('哀'), read('の', 'ノ', 'ノ', '助詞'), read('色', 'イロ')], [[0, '哀', 'あい']])).toBe('ai no iro')
  })

  it('give the iteration mark its own reading, or the sung reading of the kanji it repeats', () => {
    const days = [read('日', 'ヒ'), read('々')]
    expect(romaji(days, [[1, '々', 'び']])).toBe('hibi')
    expect(kana(days, [[1, '々', 'び']])).toBe('ひび')
    expect(kana([read('時', 'ジ'), read('々')], [[0, '時', 'とき']])).toBe('ときとき')
  })

  it('change nothing when the kanji are not at that place as one stretch', () => {
    const tokens = [read('今', 'コン'), read('空', 'ソラ')]
    for (const sung of [[[1, '今', 'いま']], [[0, '今空', 'いまそら']], [[0, '僕', 'ぼく']], []] as Array<Array<[number, string, string]>>) {
      expect(romaji(tokens, sung)).toBe(romaji(tokens))
      expect(marked(tokens, sung)).toBe(marked(tokens))
    }
  })

  it('agree in every output', () => {
    const tokens = [read('他人', 'タニン'), read('の', 'ノ', 'ノ', '助詞'), read('庭', 'ニワ')]
    const sung: Array<[number, string, string]> = [[0, '他人', 'ひと']]
    expect(romaji(tokens, sung)).toBe('hito no niwa')
    expect(kanaOfMarked(marked(tokens, sung))).toBe(kana(tokens, sung))
    expect(kana(tokens, sung)).toBe('ひとのにわ')
  })
})

describe('sung readings for a run of kanji the dictionary does not know', () => {
  const read = (surface_form: string, reading?: string, pronunciation = reading, pos = '名詞'): JapaneseWord => ({ surface_form, reading, pronunciation, pos })
  // The dictionary gives unknown kanji one to a word.
  const tokens = [read('饕'), read('餮'), read('の', 'ノ', 'ノ', '助詞'), read('夜', 'ヨル')]
  it('are read as the run they name, in every output', () => {
    const sung: Array<[number, string, string]> = [[0, '饕餮', 'とうてつ']]
    expect(romanizeJapaneseWords(tokens, toRomaji, false, sung)).toBe('toutetsu no yoru')
    expect(romanizeJapaneseWords(tokens, toRomaji, true, sung)).toBe('とうてつのよる')
    expect(rubyOfMarked(romanizeJapaneseWords(tokens, toRomaji, 'ruby', sung))[0]).toEqual({ text: '饕餮', reading: 'とうてつ' })
  })
  it('stay unread without one, and a reading for one of them alone still finds it when it is the only one', () => {
    expect(romanizeJapaneseWords(tokens, toRomaji)).toBe('no yoru')
    expect(romanizeJapaneseWords(tokens, toRomaji, 'ruby')).toBe(romanizeJapaneseWords(tokens, toRomaji, 'ruby', []))
    expect(romanizeJapaneseWords([read('騒'), read('めく', 'メク', 'メク', '動詞')], toRomaji, false, [[0, '騒', 'ざわ']])).toBe('zawameku')
  })
})
