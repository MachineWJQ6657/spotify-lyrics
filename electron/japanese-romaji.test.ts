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
    expect(kana([{ surface_form: '田中', reading: 'タナカ', pos: '名詞', pos_detail_1: '固有名詞' }, read('君', 'クン')])).toBe('たなかくん')
    // A common noun before it is no name.
    expect(kana([read('全部', 'ゼンブ'), read('君', 'クン'), read('の', 'ノ', 'ノ', '助詞')])).toBe('ぜんぶきみの')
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
    expect(kana([read('囀'), read('り', 'リ', 'リ', '動詞')])).toBe('囀り')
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
    expect(rubyOfMarked(marked([read('囀'), read('り', 'リ', 'リ', '動詞')]))).toEqual([{ text: '囀り' }])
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
    const tokens = [read('森', 'モリ'), read('も', 'モ', 'モ', '助詞'), read('囀'), read('る', 'ル', 'ル', '動詞')]
    expect(romaji(tokens)).toBe('mori mo ru')
    expect(romaji(tokens, [[2, '囀', 'さえず']])).toBe('mori mo saezuru')
    expect(kana(tokens, [[2, '囀', 'さえず']])).toBe('もりもさえずる')
    expect(rubyOfMarked(marked(tokens, [[2, '囀', 'さえず']]))).toEqual([{ text: '森', reading: 'もり' }, { text: 'も' }, { text: '囀', reading: 'さえず' }, { text: 'る' }])
    // A particle after such kanji is a word of its own.
    expect(romaji([read('寥'), read('の', 'ノ', 'ノ', '助詞'), read('色', 'イロ')], [[0, '寥', 'りょう']])).toBe('ryou no iro')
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

// Sentences written for these tests, not lyrics.
describe('words the dictionary reads another way than lyrics do', () => {
  const read = (surface_form: string, reading?: string, pos = '名詞', pos_detail_1 = '一般'): JapaneseWord => ({ surface_form, reading, pronunciation: reading, pos, pos_detail_1 })
  const particle = (surface_form: string, said = surface_form): JapaneseWord => ({ surface_form, reading: surface_form, pronunciation: said, pos: '助詞' })
  const romaji = (tokens: JapaneseWord[]) => romanizeJapaneseWords(tokens, toRomaji)
  const kana = (tokens: JapaneseWord[]) => romanizeJapaneseWords(tokens, toRomaji, true)
  const marked = (tokens: JapaneseWord[]) => romanizeJapaneseWords(tokens, toRomaji, 'ruby')

  it('read a verb the dictionary cut off from its ending, and write the two together', () => {
    // 失くした: 失 read as the noun "shitsu", くし as an adjective.
    const lost = [read('鍵', 'カギ'), particle('を', 'ヲ'), read('失', 'シツ'), read('くし', 'クシ', '形容詞', '自立'), read('た', 'タ', '助動詞', '*')]
    expect(romaji(lost)).toBe('kagi wo nakushita')
    expect(kana(lost)).toBe('かぎをなくした')
    expect(rubyOfMarked(marked(lost))).toEqual([{ text: '鍵', reading: 'かぎ' }, { text: 'を' }, { text: '失', reading: 'な' }, { text: 'くした' }])
    expect(romaji([read('失', 'シツ'), read('いたく', 'イタク', '形容詞', '自立'), read('ない', 'ナイ', '助動詞', '*')])).toBe('ushinaitakunai')
    expect(romaji([read('船', 'フネ'), particle('が'), read('征', 'セイ'), read('く', 'ク', '動詞', '非自立')])).toBe('fune ga yuku')
    expect(romaji([read('愛', 'アイ'), read('おしい', 'オシイ', '形容詞', '自立'), read('庭', 'ニワ')])).toBe('itooshii niwa')
    expect(romaji([read('道', 'ミチ'), particle('は', 'ワ'), read('変', 'ヘン'), read('われる', 'ワレル', '動詞', '自立')])).toBe('michi wa kawareru')
    // The noun itself, with nothing of a verb after it, stays.
    expect(romaji([read('愛', 'アイ'), particle('を', 'ヲ'), read('知る', 'シル', '動詞', '自立')])).toBe('ai wo shiru')
    expect(romaji([read('変', 'ヘン'), particle('な'), read('顔', 'カオ')])).toBe('hen na kao')
  })

  it('read a verb written with kanji the dictionary does not know', () => {
    const stir = [read('森', 'モリ'), particle('が'), read('騒'), read('めく', 'メク', '動詞', '自立')]
    expect(romaji(stir)).toBe('mori ga zawameku')
    expect(kana(stir)).toBe('もりがざわめく')
    expect(rubyOfMarked(marked(stir))).toEqual([{ text: '森', reading: 'もり' }, { text: 'が' }, { text: '騒', reading: 'ざわ' }, { text: 'めく' }])
    // 揺蕩う comes as 揺 (a name), 蕩 (unknown) and う.
    const drift = [read('舟', 'フネ'), particle('が'), read('揺', 'ユラ', '名詞', '固有名詞'), read('蕩'), read('う', 'ウ', '助動詞', '*')]
    expect(romaji(drift)).toBe('fune ga tayutau')
    expect(rubyOfMarked(marked(drift))).toEqual([{ text: '舟', reading: 'ふね' }, { text: 'が' }, { text: '揺蕩', reading: 'たゆた' }, { text: 'う' }])
    expect(romaji([read('思う', 'オモウ', '動詞', '自立'), particle('が'), read('儘'), particle('に')])).toBe('omou ga mama ni')
    // A kanji no rule names stays unread.
    expect(kana([read('囀'), read('る', 'ル', '動詞', '自立')])).toBe('囀る')
  })

  it('read the old attributive of a verb from the noun the dictionary found', () => {
    expect(romaji([read('流', 'ナガレ'), read('るる', 'ルル', '副詞', '一般'), read('川', 'カワ')])).toBe('nagaruru kawa')
    expect(romaji([read('流', 'ナガレ', '動詞', '自立'), read('るる', 'ルル', '助動詞', '*'), read('川', 'カワ')])).toBe('nagaruru kawa')
    expect(romaji([read('晴', 'ハレ'), read('る', 'ル', '助動詞', '*'), particle('の'), read('空', 'ソラ')])).toBe('haru no sora')
    // The dictionary's own entry for the old verb, read as the modern one.
    expect(romaji([read('流る', 'ナガレル', '動詞', '自立'), read('る', 'ル', '助動詞', '*'), read('川', 'カワ')])).toBe('nagaruru kawa')
    expect(kana([read('流る', 'ナガレル', '動詞', '自立'), read('夜', 'ヨル')])).toBe('ながるよる')
    expect(kana([read('流れる', 'ナガレル', '動詞', '自立')])).toBe('ながれる')
    expect(kana([read('月', 'ツキ'), read('冴', 'サエ', '名詞', '固有名詞'), read('ゆる', 'ユル', '動詞', '自立')])).toBe('つきさゆる')
    // Not a pronoun, not a noun whose reading does not end that way, not another word that begins the same.
    expect(romaji([read('誰', 'ダレ', '名詞', '代名詞'), read('る', 'ル', '助動詞', '*')])).toBe('dareru')
    expect(romaji([read('空', 'ソラ'), read('るる', 'ルル', '副詞', '一般')])).toBe('sora ruru')
    expect(romaji([read('前', 'マエ'), read('ゆるやか', 'ユルヤカ', '名詞', '形容動詞語幹')])).toBe('mae yuruyaka')
  })

  it('read a verb as the one lyrics mean where two are written alike', () => {
    expect(romaji([read('手', 'テ'), particle('を', 'ヲ'), read('叩け', 'ハタケ', '動詞', '自立')])).toBe('te wo tatake')
    expect(romaji([read('雪', 'ユキ'), particle('を', 'ヲ'), read('被っ', 'コウムッ', '動詞', '自立'), particle('て')])).toBe('yuki wo kabutte')
    expect(romaji([read('星', 'ホシ'), particle('が'), read('瞬く', 'マバタク', '動詞', '自立')])).toBe('hoshi ga matataku')
    expect(romaji([read('瞬き', 'マバタキ', '名詞', 'サ変接続'), particle('の'), read('間', 'マ')])).toBe('mabataki no ma')
    expect(romaji([read('上', 'ウエ'), particle('を', 'ヲ'), read('向い', 'ムカイ', '動詞', '自立'), read('て', 'テ', '助詞', '接続助詞')])).toBe('ue wo muite')
    expect(romaji([read('向い', 'ムカイ', '動詞', '自立'), particle('に')])).toBe('mukai ni')
    expect(romaji([read('刃', 'ハ'), particle('を', 'ヲ'), read('研い', 'ミガイ', '動詞', '自立'), read('で', 'デ', '助詞', '接続助詞')])).toBe('ha wo toide')
    expect(romaji([read('花', 'ハナ'), particle('を', 'ヲ'), read('摘む', 'ツマム', '動詞', '自立')])).toBe('hana wo tsumu')
    expect(romaji([read('一緒', 'イッショ'), particle('に'), read('居ら', 'オラ', '動詞', '自立'), read('れる', 'レル', '動詞', '接尾')])).toBe('issho ni irareru')
    expect(romaji([read('家', 'イエ'), particle('に'), read('居り', 'オリ', '動詞', '自立'), read('ます', 'マス', '助動詞', '*')])).toBe('ie ni orimasu')
  })

  it('read 空く by what is empty', () => {
    expect(romaji([read('席', 'セキ'), particle('が'), read('空く', 'スク', '動詞', '自立')])).toBe('seki ga aku')
    expect(romaji([read('お腹', 'オナカ'), particle('が'), read('空く', 'スク', '動詞', '自立')])).toBe('onaka ga suku')
  })

  it('give a kanji read as the end of a compound its own word where there is no compound', () => {
    const ending = (surface: string, reading: string) => read(surface, reading, '名詞', '接尾')
    expect(romaji([read('ただ', 'タダ', '副詞'), ending('音', 'オン'), particle('を', 'ヲ'), read('聴く', 'キク', '動詞', '自立')])).toBe('tada oto wo kiku')
    expect(romaji([read('透明', 'トウメイ'), ending('音', 'オン')])).toBe('toumei on')
    expect(romaji([read('もう', 'モウ', '副詞'), ending('時', 'ジ'), particle('が'), read('来る', 'クル', '動詞', '自立')])).toBe('mou toki ga kuru')
    expect(romaji([read('なん', 'ナン'), ending('時', 'ジ')])).toBe('nan ji')
    expect(romaji([read('置き', 'オキ', '動詞', '自立'), ending('場', 'ジョウ'), particle('が'), read('ない', 'ナイ', '形容詞', '自立')])).toBe('oki ba ga nai')
    expect(romaji([read('夏', 'ナツ'), ending('色', 'ショク'), particle('の'), read('空', 'ソラ')])).toBe('natsu iro no sora')
    expect(romaji([read('三', 'サン', '名詞', '数'), ending('色', 'ショク')])).toBe('san shoku')
    expect(romaji([read('花', 'ハナ'), ending('風', 'フウ')])).toBe('hana kaze')
    expect(romaji([read('雨', 'アメ'), particle('を', 'ヲ'), read('避け', 'サケ', '動詞', '自立'), ending('風', 'フウ'), particle('に')])).toBe('ame wo sake kaze ni')
    expect(romaji([read('こんな', 'コンナ', '連体詞'), ending('風', 'フウ'), particle('に')])).toBe('konna fuu ni')
    // The dictionary gives the wind after そういう; after な it may be the wind.
    expect(romaji([read('そういう', 'ソウイウ', '連体詞'), read('風', 'カゼ'), particle('に')])).toBe('souiu fuu ni')
    expect(romaji([read('静か', 'シズカ', '名詞', '形容動詞語幹'), read('な', 'ナ', '助動詞', '*'), read('風', 'カゼ'), particle('に')])).toBe('shizukana kaze ni')
    expect(romaji([read('酸性', 'サンセイ'), ending('雨', 'ウ')])).toBe('sansei u')
    expect(romaji([read('蛍光', 'ケイコウ'), ending('色', 'ショク')])).toBe('keikou shoku')
    expect(romaji([read('一人', 'ヒトリ'), ending('手', 'シュ'), particle('を', 'ヲ'), read('振る', 'フル', '動詞', '自立')])).toBe('hitori te wo furu')
    expect(romaji([read('運転', 'ウンテン', '名詞', 'サ変接続'), ending('手', 'シュ')])).toBe('unten shu')
    expect(romaji([read('桜', 'サクラ'), ending('雨', 'ウ')])).toBe('sakura ame')
    expect(romaji([read('商店', 'ショウテン'), ending('街', 'ガイ')])).toBe('shouten gai')
    expect(romaji([read('夜', 'ヨル'), ending('街', 'ガイ'), particle('を', 'ヲ'), read('歩く', 'アルク', '動詞', '自立')])).toBe('yoru machi wo aruku')
    // The same kanji read that way as a word of its own kind is left alone.
    expect(romaji([read('ただ', 'タダ', '副詞'), read('音', 'オン')])).toBe('tada on')
  })

  it('read 今, 大 and 小 before a noun as lyrics mean them', () => {
    const before = (surface: string, reading: string) => read(surface, reading, '接頭詞', '名詞接続')
    expect(romaji([before('今', 'コン'), read('窓', 'マド'), particle('を', 'ヲ'), read('開ける', 'アケル', '動詞', '自立')])).toBe('ima mado wo akeru')
    expect(romaji([before('今', 'コン'), read('世紀', 'セイキ')])).toBe('kon seiki')
    expect(romaji([before('大', 'ダイ'), read('泣き', 'ナキ')])).toBe('oo naki')
    expect(romaji([before('大', 'ダイ'), read('失敗', 'シッパイ')])).toBe('dai shippai')
    expect(romaji([before('大', 'ダイ'), read('嫌い', 'キライ')])).toBe('dai kirai')
    expect(romaji([before('小', 'ショウ'), read('窓', 'マド')])).toBe('ko mado')
    expect(romaji([before('小', 'ショウ'), read('宇宙', 'ウチュウ')])).toBe('shou uchuu')
  })

  it('read a figure with its counter, and 何にも', () => {
    const figure = (surface: string, reading?: string) => read(surface, reading, '名詞', '数')
    const counter = (surface: string, reading: string) => read(surface, reading, '名詞', '接尾')
    expect(romaji([figure('一', 'イチ'), counter('歩', 'ホ'), read('前', 'マエ'), particle('へ', 'エ')])).toBe('ippo mae e')
    expect(rubyOfMarked(marked([figure('一', 'イチ'), counter('歩', 'ホ')]))).toEqual([{ text: '一歩', reading: 'いっぽ' }])
    expect(romaji([figure('何', 'ナン'), figure('千', 'セン'), counter('回', 'カイ')])).toBe('nanzen kai')
    expect(romaji([figure('20'), counter('分', 'フン')])).toBe('20 pun')
    expect(romaji([figure('5'), counter('分', 'フン')])).toBe('5 fun')
    expect(romaji([figure('十', 'ジュウ'), counter('分', 'フン'), particle('だ')])).toBe('juubun da')
    expect(romaji([read('四', 'ヨン'), read('六', 'ロク'), counter('時', 'ジ'), counter('中', 'チュウ')])).toBe('shirokujichuu')
    expect(romaji([read('何', 'ナニ', '名詞', '代名詞'), particle('に'), particle('も'), read('ない', 'ナイ', '形容詞', '自立')])).toBe('nan ni mo nai')
    expect(romaji([read('何', 'ナニ', '名詞', '代名詞'), particle('に'), read('なる', 'ナル', '動詞', '自立')])).toBe('nani ni naru')
  })

  it('read 側 as the place beside someone, and as a side where a side is named', () => {
    const side = read('側', 'ガワ')
    expect(romaji([read('君', 'キミ'), particle('の'), side, particle('に')])).toBe('kimi no soba ni')
    expect(romaji([side, particle('に'), read('い', 'イ', '動詞', '自立'), read('て', 'テ', '助詞', '接続助詞')])).toBe('soba ni ite')
    expect(romaji([read('ずっと', 'ズット', '副詞'), side, particle('に')])).toBe('zutto soba ni')
    expect(romaji([read('向こう', 'ムコウ'), read('側', 'ガワ', '名詞', '接尾'), particle('へ', 'エ')])).toBe('mukou gawa e')
    expect(romaji([read('待つ', 'マツ', '動詞', '自立'), side, particle('の'), read('話', 'ハナシ')])).toBe('matsu gawa no hanashi')
    expect(romaji([read('右', 'ミギ'), read('側', 'ガワ', '名詞', '接尾')])).toBe('migi gawa')
  })

  it('read 金, 朝 and 笑 as the words they are, not as names', () => {
    expect(romaji([read('金', 'キム', '名詞', '固有名詞'), particle('が'), read('ない', 'ナイ', '形容詞', '自立')])).toBe('kane ga nai')
    expect(romaji([read('金', 'キン'), particle('に'), read('なら', 'ナラ', '動詞', '自立'), read('ない', 'ナイ', '助動詞', '*')])).toBe('kane ni naranai')
    expect(romaji([read('金', 'キン'), particle('の'), read('指輪', 'ユビワ')])).toBe('kin no yubiwa')
    expect(romaji([read('朝', 'チョウ', '名詞', '固有名詞'), read('目', 'メ'), particle('が'), read('覚める', 'サメル', '動詞', '自立')])).toBe('asa me ga sameru')
    expect(kana([read('正義', 'マサヨシ', '名詞', '固有名詞')])).toBe('せいぎ')
    expect(kana([read('奴', 'ヤッコ')])).toBe('やつ')
  })

  it('give the kana row, the furigana and the romaji the same reading', () => {
    const lines: JapaneseWord[][] = [
      [read('鍵', 'カギ'), particle('を', 'ヲ'), read('失', 'シツ'), read('くし', 'クシ', '形容詞', '自立'), read('た', 'タ', '助動詞', '*')],
      [read('森', 'モリ'), particle('が'), read('騒'), read('めく', 'メク', '動詞', '自立')],
      [read('夏', 'ナツ'), read('色', 'ショク', '名詞', '接尾'), particle('の'), read('空', 'ソラ')],
      [read('今', 'コン', '接頭詞', '名詞接続'), read('窓', 'マド')],
      [read('一', 'イチ', '名詞', '数'), read('歩', 'ホ', '名詞', '接尾')]
    ]
    for (const tokens of lines) {
      expect(kanaOfMarked(marked(tokens))).toBe(kana(tokens))
      expect(textOfMarked(marked(tokens))).toBe(tokens.map(token => token.surface_form).join(''))
      expect(toRomaji(kana(tokens)).replace(/\s/g, '')).toBe(romaji(tokens).replace(/\s/g, ''))
    }
  })

  it('leave the words that only look like the ones the rules name', () => {
    const verb = (surface: string, reading: string) => read(surface, reading, '動詞', '自立')
    // 敵 the noun, 愛 before another word, 飛沫 before one, 着 the counter, 悟 the name.
    expect(romaji([read('敵', 'テキ'), particle('って'), read('誰', 'ダレ', '名詞', '代名詞')])).toBe('tekitte dare')
    expect(romaji([read('敵', 'テキ'), verb('い', 'イ'), read('ない', 'ナイ', '助動詞', '*')])).toBe('teki inai')
    expect(romaji([read('敵', 'テキ'), read('わ', 'ワ', '助詞', '終助詞'), read('ない', 'ナイ', '形容詞', '自立')])).toBe('kanawanai')
    expect(romaji([read('愛', 'アイ'), verb('おしえ', 'オシエ'), read('て', 'テ', '助詞', '接続助詞')])).toBe('ai oshiete')
    expect(romaji([read('飛沫', 'シブキ'), verb('かかる', 'カカル')])).toBe('shibuki kakaru')
    expect(romaji([read('飛沫', 'シブキ'), read('く', 'ク', '動詞', '非自立'), read('波', 'ナミ')])).toBe('shibuku nami')
    expect(romaji([read('一', 'イチ', '名詞', '数'), read('着', 'チャク', '名詞', '接尾'), read('いくら', 'イクラ', '副詞')])).toBe('ichi chaku ikura')
    expect(romaji([read('悟', 'サトル', '名詞', '固有名詞'), read('さん', 'サン', '名詞', '接尾')])).toBe('satoru san')
    // おる stays where it is おる; 彷徨く is its own verb; a fool is not clowning.
    expect(romaji([read('誰', 'ダレ', '名詞', '代名詞'), particle('も'), verb('居ら', 'オラ'), read('ず', 'ズ', '助動詞', '*')])).toBe('dare mo orazu')
    expect(romaji([read('街', 'マチ'), particle('を', 'ヲ'), verb('彷徨く', 'ウロツク')])).toBe('machi wo urotsuku')
    expect(romaji([verb('彷徨い', 'ウロツイ'), read('て', 'テ', '助詞', '接続助詞')])).toBe('urotsuite')
    expect(romaji([verb('彷徨い', 'ウロツイ'), read('ながら', 'ナガラ', '助詞', '接続助詞')])).toBe('samayoi nagara')
    expect(kana([read('戯け者', 'タワケモノ')])).toBe('たわけもの')
    // Harm is 被る as "koumuru".
    expect(romaji([read('損害', 'ソンガイ'), particle('を', 'ヲ'), verb('被る', 'コウムル')])).toBe('songai wo koumuru')
    // 何にも before a verb that takes に; 金 that is gold; the name Kim before さん; France after a kanji.
    expect(romaji([read('何', 'ナニ', '名詞', '代名詞'), particle('に'), particle('も'), verb('なれ', 'ナレ'), read('ない', 'ナイ', '助動詞', '*')])).toBe('nani ni mo narenai')
    expect(romaji([read('金', 'キン'), particle('も'), read('銀', 'ギン'), particle('も')])).toBe('kin mo gin mo')
    expect(romaji([read('金', 'キン'), particle('を', 'ヲ'), verb('掘る', 'ホル')])).toBe('kin wo horu')
    expect(romaji([read('金', 'キム', '名詞', '固有名詞'), read('さん', 'サン', '名詞', '接尾')])).toBe('kimu san')
    expect(romaji([read('神', 'カミ'), particle('か'), read('仏', 'フツ', '名詞', '固有名詞'), particle('か')])).toBe('kami ka hotoke ka')
    expect(kana([read('日', 'ニチ'), read('仏', 'フツ', '名詞', '固有名詞')])).toBe('にちふつ')
    // Thirty minutes, and a person on someone's mind.
    expect(romaji([read('三', 'サン', '名詞', '数'), read('十', 'ジュウ', '名詞', '数'), read('分', 'フン', '名詞', '接尾')])).toBe('san juu pun')
    expect(romaji([read('あの', 'アノ', '連体詞'), read('ひと', 'ヒト'), read('気', 'キ'), particle('に'), verb('なる', 'ナル')])).toBe('ano hito ki ni naru')
    expect(romaji([read('ひと', 'ヒト'), read('気', 'キ'), particle('の'), read('ない', 'ナイ', '形容詞', '自立'), read('道', 'ミチ')])).toBe('hitoke no nai michi')
    // A side stays a side.
    const side = read('側', 'ガワ')
    expect(romaji([read('右', 'ミギ'), particle('の'), side])).toBe('migi no gawa')
    expect(romaji([read('私', 'ワタシ'), particle('の'), side, particle('から')])).toBe('watashi no gawa kara')
    expect(romaji([read('相手', 'アイテ'), particle('の'), side, particle('に'), verb('立つ', 'タツ')])).toBe('aite no gawa ni tatsu')
    // A name in katakana keeps its "kun"; a year of school is not a small three.
    expect(romaji([read('タロウ', 'タロウ'), read('君', 'クン', '名詞', '接尾')])).toBe('tarou kun')
    expect(romaji([read('小', 'ショウ', '接頭詞', '名詞接続'), read('三', 'サン', '名詞', '数')])).toBe('shou san')
    // A stomach is empty as "suita" even where the dictionary reads "aita".
    expect(romaji([read('お腹', 'オナカ'), particle('が'), verb('空い', 'アイ'), read('た', 'タ', '助動詞', '*')])).toBe('onaka ga suita')
  })

  it('write an ending that is itself unfinished together with what completes it', () => {
    expect(romaji([read('嫌', 'イヤ'), read('え', 'エ', '動詞', '自立'), read('ない', 'ナイ', '形容詞', '自立')])).toBe('kiraenai')
    expect(romaji([read('薪', 'マキ'), particle('を', 'ヲ'), read('焚'), read('べ', 'ベ', '名詞'), read('て', 'テ', '助詞', '格助詞')])).toBe('maki wo kubete')
    // A finished ending takes nothing more.
    expect(romaji([read('柔', 'ヤワラ'), read('い', 'イ', '動詞', '非自立'), particle('の'), particle('か')])).toBe('yawai no ka')
    expect(romaji([read('船', 'フネ'), particle('が'), read('征', 'セイ'), read('く', 'ク', '動詞', '非自立'), particle('の'), particle('は', 'ワ')])).toBe('fune ga yuku no wa')
  })
})
