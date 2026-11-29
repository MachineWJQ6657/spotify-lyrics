import type { JapaneseWord } from './romanizer'

/** Lyrics sometimes print the sung reading of an unusual kanji in brackets:
 * 翅（はね）, 辛（つら）. That reading is authoritative for romanization, so the
 * kanji run plus its bracket is replaced by the kana before dictionary
 * analysis. Self-contained: serialized into the dictionary worker. */
export function applyFuriganaReadings(line: string): string {
  // Some lyric files write common kanji with the look-alike radical characters
  // (⾒ U+2F92 for 見, ⽇ for 日), which no dictionary knows: put the kanji back.
  return line.replace(/[\u2e80-\u2fdf]/g, character => character.normalize('NFKC')).replace(/[\p{Script=Han}々]+[（(]([\p{Script=Hiragana}\p{Script=Katakana}ー]+)[)）]/gu, '$1')
}

/** Keep readings together until conjugations have been joined. Romanizing
 * 待っ and て separately loses the pending small tsu before they can combine.
 * This function is also serialized into the dictionary worker, so it must
 * have no runtime dependencies other than the explicitly supplied converter
 * (every table below lives inside the function body for that reason).
 *
 * With `written` the line comes back as it is written in kana instead: every
 * word with kanji is replaced by its reading in hiragana, everything else
 * (kana, spaces, Latin text, punctuation) stays as it stands. Both outputs use
 * the same reading corrections, so the kana row and the romaji row agree.
 *
 * With `written` 'ruby' the same line comes back with each reading marked on
 * the kanji it belongs to: U+E000, the kanji, U+E001, their reading, U+E002
 * (private-use characters no lyric holds). Taking the readings out of the
 * marks gives the kana line; the marks are what furigana is drawn from.
 *
 * `sung` are readings the song's own romaji gives for kanji of this line
 * (src/lib/sung-readings.ts): where the kanji start in the line that comes
 * back for 'ruby', the kanji, their reading in hiragana. Each stands in place
 * of the dictionary's reading in every output; one that names kanji the line
 * does not have at that place as one stretch changes nothing. */
export function romanizeJapaneseWords(tokens: JapaneseWord[], convert: (reading: string) => string, written: boolean | 'ruby' = false,
  sung?: ReadonlyArray<readonly [at: number, kanji: string, reading: string]>): string {
  // IPADIC splits number+counter words and a few lyric words into pieces whose
  // isolated readings are wrong (一人 → イチ+ニン, 精々 → キヨシ+々). Checked
  // against NetEase's human romaji across a real 84-song playlist.
  const compounds: Record<string, string> = {
    一人: 'ヒトリ', 二人: 'フタリ', '1人': 'ヒトリ', '2人': 'フタリ', '１人': 'ヒトリ', '２人': 'フタリ', 一回: 'イッカイ', 一度: 'イチド', 一つ: 'ヒトツ', 二つ: 'フタツ',
    精々: 'セイゼイ', 幽体: 'ユウタイ', 夜風: 'ヨカゼ', 一杯: 'イッパイ', 目蓋: 'マブタ', 羊雲: 'ヒツジグモ', 雨音: 'アマオト',
    疾うに: 'トウニ',
    // Single dictionary words whose lyric reading differs from IPADIC's choice.
    春風: 'ハルカゼ', 夏風: 'ナツカゼ', 秋風: 'アキカゼ', 冬風: 'フユカゼ', 潮風: 'シオカゼ', 身体: 'カラダ', 見惚れ: 'ミトレ',
    // Read as a person's name, or the way the word is read after another noun (子沢山).
    正義: 'セイギ', 真下: 'マシタ', 沢山: 'タクサン',
    // A figure and its counter, with the sound change between them.
    一歩: 'イッポ', 百歩: 'ヒャッポ', 一分: 'イップン', 一本: 'イッポン', 一匹: 'イッピキ', 一発: 'イッパツ', 一個: 'イッコ', '１個': 'イッコ', 一句: 'イック', 一通: 'イッツウ',
    一週間: 'イッシュウカン', 一回分: 'イッカイブン', 十分: 'ジュウブン', 十回: 'ジュッカイ', 百回: 'ヒャッカイ', 何千: 'ナンゼン', 何百: 'ナンビャク', 何本: 'ナンボン',
    一房: 'ヒトフサ', 一吹き: 'ヒトフキ', 二吹き: 'フタフキ', 一粒: 'ヒトツブ', 一コマ: 'ヒトコマ', 七色: 'ナナイロ', 一輪草: 'イチリンソウ',
    一日中: 'イチニチジュウ', 四六時中: 'シロクジチュウ', 一生物: 'イッショウモノ', 身体中: 'カラダジュウ',
    // Words the dictionary does not have, cut into pieces that are each read as if they stood alone.
    他人事: 'ヒトゴト', 数瞬: 'スウシュン', 幼気: 'イタイケ', 其処: 'ソコ', 無謬: 'ムビュウ', 今世: 'コンセ', 首都高: 'シュトコウ', 高架下: 'コウカシタ',
    六畳間: 'ロクジョウマ', 姿形: 'スガタカタチ', 白百合: 'シラユリ', 白雪: 'シラユキ', 雨樋: 'アマドイ', 夏空: 'ナツゾラ', 祭囃子: 'マツリバヤシ', 片時雨: 'カタシグレ',
    夕暮れ: 'ユウグレ', 痛み止め: 'イタミドメ', 寝ぼけ眼: 'ネボケマナコ', 変わり映え: 'カワリバエ', ひと気: 'ヒトケ', 某日: 'ボウジツ', 無彩色: 'ムサイショク',
    取説: 'トリセツ', 高鳴り: 'タカナリ', 小焼け: 'コヤケ', 長廊下: 'ナガロウカ', 千切れ: 'チギレ', 千切れる: 'チギレル', 千切っ: 'チギッ', 千切る: 'チギル',
    // Verbs written with kanji the dictionary reads one by one: the stem, its ending follows (see `stems`).
    揺蕩: 'タユタ', 口遊: 'クチズサ', 覚束: 'オボツカ', 言勿れ: 'イウナカレ'
  }
  // Single-kanji nouns that IPADIC reads with an uncommon reading when they stand alone.
  const standalone: Record<string, string> = { 波: 'ナミ', 土: 'ツチ', 獣: 'ケモノ', 他: 'ホカ', 詩: 'ウタ', 憂: 'ウレイ', 傍: 'ソバ', 奴: 'ヤツ' }
  // Kanji the dictionary has no reading for when they stand as a word of their own.
  const unlisted: Record<string, string> = { 儘: 'ママ', 雹: 'ヒョウ', 霰: 'アラレ', 凜: 'リン', 爛: 'ラン', 哀: 'アイ' }
  // A verb or adjective the dictionary cut off from its ending, reading what is left as a noun (失 of 失くす as
  // "shitsu") or not at all (騒 of 騒めく): the word, how its ending begins, the reading. The ending is written
  // together with it.
  const stems: Array<[string, RegExp, string]> = [
    ['失', /^く[さしすせそ]/, 'ナ'], ['失', /^[いうえおわっ]/, 'ウシナ'], ['征', /^[かきくけこっ]/, 'ユ'], ['愛', /^お(?:し[いくかきさけ]|しむ|しん)/, 'イト'], ['願', /^わく/, 'ネガ'],
    ['変', /^わ[らりるれろっ]/, 'カ'], ['柔', /^い/, 'ヤワ'], ['嫌', /^え/, 'キラ'], ['掬', /^[いうえおわっ]/, 'スク'], ['盲', /^い/, 'メシ'], ['燻', /^ぶ/, 'クス'],
    ['飛沫', /^(?:く(?!ら)|[きけ](?![ぁ-ん])|い[てた])/, 'シブ'], ['彷徨', /^[いうえおわっ]/, 'サマヨ'], ['歩', /^け[どばる]/, 'アル'], ['小', /^かっ/, 'チイサ'], ['周', /^[らりるれっ]/, 'マワ'],
    ['悟', /^(?:す|した|して|さな|され|せば)/, 'サト'], ['咲', /^け/, 'サ'], ['想', /^[ひふへ]/, 'オモ'], ['翌', /^る/, 'アク'], ['終', /^い/, 'シマ'], ['敵', /^(?:う|わ[なぬず]|え[ばるな]|いま)/, 'カナ'],
    ['茹', /^だ/, 'ウ'], ['着', /^(?:い|く|かな|かず|かぬ)/, 'ツ'], ['気付', /^[かきくけこいっ]/, 'キヅ'],
    ['騒', /^[めつ][くきいけ]/, 'ザワ'], ['踠', /^[かきくけこい]/, 'モガ'], ['憑', /^[かきくけこい]/, 'ツ'], ['咥', /^え/, 'クワ'], ['曝', /^[けさしすせ]/, 'サラ'],
    ['煌', /^[くい]/, 'キラメ'], ['煌', /^め/, 'キラ'], ['昏', /^(?:い|く|かっ|がり)/, 'クラ'], ['溢', /^[さしすせ]/, 'コボ'], ['焚', /^べ/, 'ク'],
    ['憶', /^[いうえおわっ]/, 'オモ'], ['眺', /^む/, 'ナガ'], ['辨', /^え/, 'ワキマ'], ['勿', /^れ/, 'ナカ'],
    ['揺蕩', /^[いうえおわっ]/, 'タユタ'], ['口遊', /^[まみむめもん]/, 'クチズサ'], ['覚束', /^[なぬ]/, 'オボツカ']
  ]
  // A word the dictionary read as another word written the same way (叩く as "hataku"): the word, how the
  // dictionary's reading begins, how it begins in lyrics.
  const reread: Array<[RegExp, string, string]> = [
    [/^叩/, 'ハタ', 'タタ'], [/^被[らりるれろっ]/, 'コウム', 'カブ'], [/^歪/, 'イガ', 'ユガ'], [/^摘[むんみめも]/, 'ツマ', 'ツ'],
    [/^燻ん/, 'クスブ', 'クス'], [/^戯け(?!者)/, 'タワケ', 'オドケ'], [/^来ら/, 'キタラ', 'コラ'], [/^気付/, 'キツ', 'キヅ']
  ]
  // A kanji the dictionary read as the end of a compound (音 as "on", 時 as "ji", 場 as "jou"): that reading, and
  // the word it is when it stands on its own.
  const endings: Record<string, [string, string]> = {
    音: ['オン', 'オト'], 時: ['ジ', 'トキ'], 心: ['シン', 'ココロ'], 車: ['シャ', 'クルマ'], 場: ['ジョウ', 'バ'], 後: ['ゴ', 'アト'], 山: ['サン', 'ヤマ'],
    日: ['ビ', 'ヒ'], 雨: ['ウ', 'アメ'], 風: ['フウ', 'カゼ'], 街: ['ガイ', 'マチ'], 色: ['ショク', 'イロ'], 手: ['シュ', 'テ']
  }
  // wanakana writes extended katakana as ファ→fua, ティ→tei, ドゥ→dou. Spell
  // these loanword digraphs conventionally before conversion.
  const digraphs: Array<[RegExp, string]> = [
    [/ヴァ/g, 'va'], [/ヴィ/g, 'vi'], [/ヴェ/g, 've'], [/ヴォ/g, 'vo'], [/ヴュ/g, 'vyu'],
    [/ファ/g, 'fa'], [/フィ/g, 'fi'], [/フェ/g, 'fe'], [/フォ/g, 'fo'], [/フュ/g, 'fyu'],
    [/ティ/g, 'ti'], [/ディ/g, 'di'], [/トゥ/g, 'tu'], [/ドゥ/g, 'du'], [/テュ/g, 'tyu'], [/デュ/g, 'dyu'],
    [/ウィ/g, 'wi'], [/ウェ/g, 'we'], [/ウォ/g, 'wo'], [/ツァ/g, 'tsa'], [/ツィ/g, 'tsi'], [/ツェ/g, 'tse'], [/ツォ/g, 'tso'],
    [/イェ/g, 'ye'], [/クァ/g, 'kwa'], [/グァ/g, 'gwa']
  ]
  // A long-vowel mark after a respelled digraph lengthens its Latin vowel (ヴァー → vaa).
  const spell = (reading: string) => digraphs.reduce((value, [pattern, latin]) => value.replace(pattern, latin), reading)
    .replace(/([aeiou])ー/g, '$1$1')
  const demonstratives = new Set(['あんな', 'こんな', 'そんな', 'どんな'])
  // A word of the lyrics may be named like something every object has ("constructor"): only the tables' own entries count.
  const listed = (table: Record<string, string>, word: string) => Object.prototype.hasOwnProperty.call(table, word) ? table[word] : undefined
  const merged: JapaneseWord[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    let compound: JapaneseWord | undefined
    for (let width = 4; width >= 1 && !compound; width -= 1) {
      const slice = tokens.slice(index, index + width)
      const surface = slice.map(token => token.surface_form).join('')
      let reading = slice.length === width ? listed(compounds, surface) : undefined
      // 三十分 is thirty minutes, not "enough"; あのひと 気になる is a person and 気になる.
      if (surface === '十分' && index > 0 && /[0-9０-９一二三四五六七八九十百千]$/.test(tokens[index - 1].surface_form)) reading = undefined
      if (surface === 'ひと気' && tokens[index + width]?.surface_form === 'に') reading = undefined
      if (reading) {
        compound = { surface_form: surface, reading, pos: '名詞' }
        index += width - 1
      }
    }
    merged.push(compound ?? tokens[index])
  }
  // Reading (not pronunciation) keeps kanji long vowels as written: 太陽 is
  // "taiyou", not "taiyoo". Particles still follow pronunciation (は→wa, へ→e).
  // Readings the dictionary gets wrong in lyrics, whatever the output.
  const kanji = /[\p{Script=Han}々]/u
  const kana = /^[\p{Script=Katakana}\p{Script=Hiragana}ー]+$/u
  const one = /^\p{Script=Han}$/u
  // What a side is named by (向こう側); after anything else 側 is the place beside someone.
  const sides = new Set(['向こう', 'むこう', 'こちら', 'そちら', 'あちら', 'どちら', 'こっち', 'そっち', 'あっち', 'どっち', '向かい', 'むかい'])
  // Words whose ending is the word after them (see `stems`): the two are written together.
  const stemmed = new Set<JapaneseWord>()
  const correctedReading = (index: number): string | undefined => {
    const token = merged[index], previous = merged[index - 1], next = merged[index + 1]
    const surface = token.surface_form, own = token.reading ?? '', before = previous?.surface_form ?? '', after = next?.surface_form ?? ''
    // こんな風に, そういう風に: a way of doing, "fuu". After な alone it may as well be the wind (静かな風に).
    if (surface === '風' && previous && (demonstratives.has(before) || (/(?:^|そう|こう|ああ|どう|と)(?:いう|言う)$/.test(before) && /^[にがでだなも]/.test(after)))) return 'フウ'
    // 何だ/何で/何の are sung "nan da", "nan de", "nan no"; so is 何て, before the particle only
    // (何照らす stays "nani terasu": a word that merely begins with "te"). 何にも is "nan ni mo".
    // Not before a verb that takes に (何にもなれない, 何にも負けない: "nani ni mo").
    if (surface === '何' && (/^[ダデノド]/.test(next?.reading ?? next?.pronunciation ?? '') || /^て/.test(after)
      || (after === 'に' && merged[index + 2]?.surface_form === 'も' && !/^(?:な[らりるれろっ]|負|勝|代|替|変|染|頼|似|屈|縛|届|触)/.test(merged[index + 3]?.surface_form ?? '')))) return 'ナン'
    // A month after a figure: 3月 is "san gatsu", not the moon.
    if (surface === '月' && previous && /^[0-9０-９]+$/.test(before)) return 'ガツ'
    // 君 is "kimi"; "kun" follows a name, and only a name (結局君だけ, 全部君のせい are "kimi"). A name the
    // dictionary does not know is a word in katakana to it.
    if (surface === '君' && own === 'クン' && previous?.pos_detail_1 !== '固有名詞' && !/^[\p{Script=Katakana}ー]+$/u.test(before)) return 'キミ'
    // The ending may come in two words (敵|わ|ない).
    const ahead = after + (merged[index + 2]?.surface_form ?? '')
    for (const [stem, ending, reading] of stems) {
      // 着 after a figure counts clothes (一着).
      if (surface === stem && after && ending.test(ahead) && !(stem === '着' && token.pos !== '動詞')) { stemmed.add(token); return reading }
    }
    // The old attributive of a verb in -eru (流るる, 晴るる, 冴ゆる): the dictionary reads the stem as it is said
    // before other endings (流れ, 晴れ, 冴え), as a noun or as a verb, and leaves this ending over.
    if (one.test(surface) && (token.pos === '名詞' || token.pos === '動詞') && token.pos_detail_1 !== '代名詞' && own.length > 1
      && (((after === 'るる' || after === 'る') && own.endsWith('レ')) || ((after === 'ゆる' || after === 'ゆ') && own.endsWith('エ')))) {
      stemmed.add(token)
      return own.slice(0, -1)
    }
    // A verb of the old language that the dictionary has under its modern reading: 流る as "nagareru", with a れ the word does not have.
    if (token.pos === '動詞' && /^\p{Script=Han}る$/u.test(surface) && own.endsWith('レル')) return `${own.slice(0, -2)}ル`
    const lately = merged.slice(Math.max(0, index - 3), index).map(word => word.surface_form).join('')
    for (const [word, from, to] of reread) {
      // Harm and favours are 被る as "koumuru"; dust, hats and cats as "kaburu".
      if (word.test(surface) && own.startsWith(from) && !(from === 'コウム' && /害|損|恩|迷惑|影響|打撃/.test(lately))) return to + own.slice(from.length)
    }
    // 居られる is "irareru"; 居らず, 居らん, 居ります are the verb おる.
    if (surface === '居ら' && own === 'オラ' && /^れ/.test(after)) return 'イラ'
    // 彷徨い歩く, 彷徨いながら are "samayoi"; 彷徨いて, 彷徨く are "urotsuku".
    if (surface === '彷徨い' && own === 'ウロツイ' && !/^[てた]/.test(after)) return 'サマヨイ'
    // Stars and lights 瞬く as "matataku"; the noun 瞬き stays the blink of an eye.
    if (token.pos === '動詞' && /^瞬/.test(surface) && own.startsWith('マバタ')) return `マタタ${own.slice(3)}`
    // 向いて, 研いで, 塞いで: the form shows which verb it is (向く not 向かう, 研ぐ not 研く, 塞ぐ not 塞く).
    if (surface === '向い' && own === 'ムカイ' && /^[てた]/.test(after)) return 'ムイ'
    if (surface === '研い' && own === 'ミガイ' && /^[でだ]/.test(after)) return 'トイ'
    if (surface === '塞い' && own === 'セイ' && /^[でだ]/.test(after)) return 'フサイ'
    // A hole, a seat, a heart 空く as "aku"; only a stomach is "suku".
    if (/^空[かきくけ]$/.test(surface) && own.startsWith('ス') && !/腹|おなか|胸/.test(lately)) return `ア${own.slice(1)}`
    if (/^空[かきくけい]$/.test(surface) && own.startsWith('ア') && /腹|おなか/.test(lately)) return `ス${own.slice(1)}`
    if (surface === '得' && own === 'トク' && before === 'あり') return 'エ'
    // Money, where the dictionary reads the name Kim (not before さん) or gold (金がない, 金にならない; 金の, 金も銀も, 金を掘る stay gold).
    const then = merged[index + 2]?.surface_form ?? ''
    if (surface === '金' && token.pos === '名詞' && (token.pos_detail_1 === '固有名詞' ? !/^(?:さん|氏|君|くん|ちゃん|様)/.test(after)
      : own === 'キン' && (/^(?:じゃ|なんて|なんか)$/.test(after) || (after === 'が' && /^(?:な|無|足|要|欲|かか)/.test(then)) || (after === 'に' && /^(?:も|な[らりるれっ])/.test(then))))) return 'カネ'
    if (token.pos_detail_1 === '固有名詞' && ((surface === '朝' && own === 'チョウ') || (surface === '笑' && own === 'エミ'))) return surface === '朝' ? 'アサ' : 'ワライ'
    // 神か仏か: the country France only after another kanji (日仏).
    if (surface === '仏' && own === 'フツ' && token.pos === '名詞' && !/\p{Script=Han}$/u.test(before)) return 'ホトケ'
    // 側 beside someone is "soba"; "gawa" is a side, named by the word before it.
    // A side too: 右の側, 向こうの側, 私の側から見れば, 相手の側に立つ.
    if (surface === '側' && own === 'ガワ' && !sides.has(before)
      && (!previous || previous.pos === '助詞' || previous.pos === '副詞' || previous.pos === '記号' || before === 'ず' || /^\p{Script=Hiragana}+[にとも]$/u.test(before))
      && !(before === 'の' && (sides.has(merged[index - 2]?.surface_form ?? '') || /^[右左裏表外内上下両]$|^反対$/.test(merged[index - 2]?.surface_form ?? '')))
      && !/^から/.test(after) && !(after === 'に' && /^(?:立|つ[くいかけこ]|付|回|まわ)/.test(then))) return 'ソバ'
    // Minutes after a figure that closes on them: 一分 "ippun", 十分 "juppun", 何分 "nanpun".
    if (surface === '分' && own === 'フン' && /[13468０0１３４６８一三四六八十何]$/.test(before)) return 'プン'
    const ending = Object.prototype.hasOwnProperty.call(endings, surface) ? endings[surface] : undefined
    if (ending && own === ending[0] && token.pos_detail_1 === '接尾') {
      // Nothing before it that a compound could be made with, or one kanji that makes a native word with it (桜雨, 夜 街).
      const headless = !previous || !/[\p{Script=Han}々\p{Script=Katakana}ー0-9０-９A-Za-z]$/u.test(before)
      const lone = one.test(before)
      // 酸性雨, 暴風雨 are borrowed words to the end.
      if (surface === '雨') return /[性風豪]$/.test(before) ? undefined : ending[1]
      if (surface === '色') return /^(?:[0-9０-９一二三四五六八九十百千]+|国際|地方|郷土|保護|地域|政治|蛍光|警戒)$/.test(before) ? undefined : ending[1]
      if (surface === '手') return previous?.pos_detail_1 === 'サ変接続' ? undefined : ending[1]
      // みたいな風, という風 stay "fuu".
      if (surface === '風') return (headless && !/な$|^(?:いう|言う|ゆう)$/.test(before)) || (lone && !/^[今昔何洋和古]$/.test(before)) ? ending[1] : undefined
      if (surface === '街') return headless || lone ? ending[1] : undefined
      if (surface === '時') return headless && !/^(?:なん|いく)$/.test(before) ? ending[1] : undefined
      return headless ? ending[1] : undefined
    }
    if (token.pos === '接頭詞') {
      // 今 before a noun is "ima" (今 空の下); "kon" only in the words of a calendar.
      if (surface === '今' && own === 'コン' && !/^(?:世紀|シーズン|年度|学期|大会|国会|場所|回|季)/.test(after)) return 'イマ'
      // 大泣き, 大荒れ: "oo" before a native word, "dai" before a borrowed one.
      if (surface === '大' && own === 'ダイ' && /^\p{Script=Han}\p{Script=Hiragana}+$/u.test(after) && !/^[好嫌]/.test(after)) return 'オオ'
      if (surface === '小' && own === 'ショウ' && one.test(after) && !/[一二三四五六七八九十]/.test(after)) return 'コ'
    }
    // 胸ん中
    if (surface === '中' && own === 'チュウ' && before === 'ん') return 'ナカ'
    if (!kana.test(own) && !token.pronunciation) { const reading = listed(unlisted, surface); if (reading) return reading }
    if (token.pos === '名詞') return listed(standalone, surface)
    return undefined
  }
  const hiragana = (reading: string) => reading.replace(/[ァ-ヶ]/g, character => String.fromCharCode(character.charCodeAt(0) - 0x60))
  if (sung?.length) {
    // Kanji the dictionary does not know come one to a word (饕, 餮); a sung reading names the run of them.
    const unknown = (token: JapaneseWord) => /^\p{Script=Han}+$/u.test(token.surface_form) && !kana.test(token.reading ?? token.pronunciation ?? '')
      && !listed(standalone, token.surface_form) && !listed(unlisted, token.surface_form)
    for (let index = merged.length - 1; index > 0; index -= 1) {
      if (unknown(merged[index]) && unknown(merged[index - 1])) merged.splice(index - 1, 2, { ...merged[index - 1], surface_form: merged[index - 1].surface_form + merged[index].surface_form })
    }
  }
  // Where each word starts in the line as it comes back (its ends trimmed): a sung reading names its kanji by that place.
  const lead = /^\s*/.exec(merged.map(token => token.surface_form).join(''))?.[0].length ?? 0
  const starts: number[] = []
  merged.reduce((at, token) => { starts.push(at - lead); return at + token.surface_form.length }, 0)
  let sungUsed = false
  const sungAt = (at: number, text: string) => {
    for (const reading of sung ?? []) if (reading[0] === at && reading[1] === text) { sungUsed = true; return reading[2] }
    return undefined
  }
  // A word in stretches: its kanji with the reading that is theirs (the sung one where there is one), its kana as
  // the lyric writes them. Only the kanji of a word are read: バス停 is バスてい, and okurigana stays. The kana of
  // the word are found in its reading, and what lies between them is the reading of the kanji; one stretch, the
  // whole word, when they cannot be found.
  const stretches = (surface: string, reading: string, start: number): Array<[string, string | undefined]> => {
    const parts = surface.match(/[\p{Script=Han}々]+|[^\p{Script=Han}々]+/gu) ?? [surface]
    const spelled = parts.every(part => kanji.test(part) || kana.test(part))
      ? new RegExp(`^${parts.map(part => kanji.test(part) ? '(.+)' : hiragana(part)).join('')}$`, 'u').exec(reading) : null
    if (!spelled) return [[surface, sungAt(start, surface) ?? reading]]
    let group = 0, at = start
    return parts.map((part): [string, string | undefined] => {
      const here = at
      at += part.length
      if (!kanji.test(part)) return [part, undefined]
      const own = spelled[group += 1]
      return [part, sungAt(here, part) ?? own]
    })
  }
  // A word the dictionary cannot read: its kanji have a reading only where one is sung.
  const unread = (surface: string, start: number): Array<[string, string | undefined]> => {
    let at = start
    return (surface.match(/[\p{Script=Han}々]+|[^\p{Script=Han}々]+/gu) ?? [surface]).map((part): [string, string | undefined] => {
      const here = at
      at += part.length
      return [part, kanji.test(part) ? sungAt(here, part) : undefined]
    })
  }
  if (written) {
    // The reading in place of the kanji, or on them.
    const read = (base: string, reading: string) => written === 'ruby' ? `\ue000${base}\ue001${reading}\ue002` : reading
    let line = ''
    let previousReading = ''
    for (let index = 0; index < merged.length; index += 1) {
      const token = merged[index]
      const surface = token.surface_form
      if (surface === '々') {
        // Repeats a preceding single kanji; after anything else its reading is unknown and the mark stays.
        const repeated = sungAt(starts[index], surface) ?? (previousReading && /^\p{Script=Han}$/u.test(merged[index - 1]?.surface_form ?? '') ? previousReading : '')
        line += repeated ? read(surface, repeated) : surface
        continue
      }
      previousReading = ''
      // Kana is already kana: は stays は (not "wa"), カタカナ stays as the lyric has it.
      if (!kanji.test(surface)) { line += surface; continue }
      const reading = correctedReading(index) ?? token.reading ?? token.pronunciation ?? ''
      // A word the dictionary does not know keeps its kanji: better than a row with a hole in it.
      if (!kana.test(reading)) { line += unread(surface, starts[index]).map(([text, own]) => own ? read(text, own) : text).join(''); continue }
      const made = stretches(surface, hiragana(reading), starts[index])
      // What a following 々 repeats: the word as it is read here.
      previousReading = made.length === 1 && made[0][1] ? made[0][1] : hiragana(reading)
      line += made.map(([text, own]) => own === undefined ? text : read(text, own)).join('')
    }
    return line.trim()
  }
  const readingOf = (index: number) => {
    const token = merged[index], start = starts[index]
    const corrected = correctedReading(index)
    if (sung?.length && kanji.test(token.surface_form)) {
      // Kanji of this word are sung otherwise: the word as the dictionary cut it, with that reading in it.
      const own = corrected ?? token.reading ?? token.pronunciation ?? ''
      sungUsed = false
      const made = kana.test(own) ? stretches(token.surface_form, hiragana(own), start) : unread(token.surface_form, start)
      // A word the dictionary did not know is a stem cut off from its ending (騒 of 騒めく): they are written together.
      if (sungUsed) { stem = !kana.test(own); return made.map(([text, reading]) => reading ?? (kanji.test(text) ? '' : text)).join('') }
    }
    if (corrected) return corrected
    if (token.pos === '助詞') return token.pronunciation || token.reading || token.surface_form
    const reading = token.reading || token.pronunciation
    // A word without a dictionary reading that still contains kanji would print
    // the kanji inside the romaji line; leave only its kana part.
    if (!reading) return token.surface_form.replace(/[\p{Script=Han}々]/gu, '')
    // Lexicalized particles (実は, では, こんにちは) keep their spoken wa/e.
    const pronunciation = token.pronunciation ?? ''
    if (pronunciation.length !== reading.length) return reading
    return [...reading].map((character, index) => (character === 'ハ' && pronunciation[index] === 'ワ') || (character === 'ヘ' && pronunciation[index] === 'エ')
      ? pronunciation[index] : character).join('')
  }
  const words: string[] = []
  let previousReading = ''
  let stem = false
  let unfinished = false
  for (let index = 0; index < merged.length; index += 1) {
    const token = merged[index]
    // The ending of a stem: of one a sung reading named unless a particle follows, of one the reading rules know always.
    const ofStem = index > 0 && stemmed.has(merged[index - 1]) && /^\p{Script=Hiragana}/u.test(token.surface_form)
    // An ending that is itself unfinished (わ of 敵わない, え of 嫌えない, べ of 焚べて) takes what completes it.
    const completes = unfinished && /^(?:な[いかくけ]|ぬ|ず|て|た|ば|る|れ|られ|ます|ませ)/.test(token.surface_form)
    unfinished = ofStem && /^[わかがさたなばまらえけげせてねべめれっ]$/.test(token.surface_form)
    const afterStem = ofStem || completes || (stem && token.pos !== '助詞' && token.pos !== '記号' && /^\p{Script=Hiragana}/u.test(token.surface_form))
    stem = false
    if (token.surface_form === '々') {
      // The iteration mark repeats a preceding single kanji; never print it
      // raw. After a longer word its reading is unknown, so it is dropped.
      const previous = merged[index - 1]?.surface_form ?? ''
      const repeated = sungAt(starts[index], '々') ?? (previousReading && /^\p{Script=Han}$/u.test(previous) ? previousReading : '')
      if (words.length && repeated) words[words.length - 1] += repeated
      continue
    }
    const reading = readingOf(index).trim()
    if (!reading) continue
    previousReading = reading
    // Inflection stays in one word: 満たさ+れ+ない → mitasarenai, なれ+ば → nareba.
    // Contracted ている/ていく (広げ+て+た, 歌っ+てる, 忘れ+て+く) are one sung word.
    const contraction = token.pos === '動詞' && token.pos_detail_1 === '非自立'
      && (/^[てで]/.test(token.surface_form) || (/^[てで]$/.test(merged[index - 1]?.surface_form ?? '') && /^[くる]$/.test(token.surface_form)))
    const joinsConjugation = token.pos === '助動詞' || contraction
      || (token.pos === '動詞' && token.pos_detail_1 === '接尾')
      || (token.pos === '助詞' && token.pos_detail_1 === '接続助詞' && /^(て|で|ば)$/.test(token.surface_form))
    const punctuation = token.pos === '記号'
    // A token-final closure belongs with the following kana even when the
    // analyzer labels that following token as something other than a suffix;
    // a token that itself starts with a small tsu (っけ) closes the previous one.
    const pendingClosure = /[っッ]$/.test(words.at(-1) ?? '') && /^[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(reading)
    const leadingClosure = /^[っッ]/.test(reading)
    if ((joinsConjugation || punctuation || pendingClosure || leadingClosure || afterStem) && words.length) words[words.length - 1] += reading
    else words.push(reading)
  }
  return words.map(reading => convert(spell(reading)).trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}
