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
    春風: 'ハルカゼ', 夏風: 'ナツカゼ', 秋風: 'アキカゼ', 冬風: 'フユカゼ', 潮風: 'シオカゼ', 身体: 'カラダ', 見惚れ: 'ミトレ'
  }
  // Single-kanji nouns that IPADIC reads with an uncommon reading when they stand alone.
  const standalone: Record<string, string> = { 波: 'ナミ', 土: 'ツチ', 獣: 'ケモノ', 他: 'ホカ', 詩: 'ウタ', 憂: 'ウレイ' }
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
    for (let width = 3; width >= 1 && !compound; width -= 1) {
      const slice = tokens.slice(index, index + width)
      const surface = slice.map(token => token.surface_form).join('')
      const reading = slice.length === width ? listed(compounds, surface) : undefined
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
  const correctedReading = (token: JapaneseWord, previous: JapaneseWord | undefined, next: JapaneseWord | undefined) => {
    if (token.surface_form === '風' && previous && demonstratives.has(previous.surface_form)) return 'フウ'
    // 何だ/何で/何の are sung "nan da", "nan de", "nan no"; so is 何て, before the particle only
    // (何照らす stays "nani terasu": a word that merely begins with "te").
    if (token.surface_form === '何' && (/^[ダデノド]/.test(next?.reading ?? next?.pronunciation ?? '') || /^て/.test(next?.surface_form ?? ''))) return 'ナン'
    // A month after a figure: 3月 is "san gatsu", not the moon.
    if (token.surface_form === '月' && previous && /^[0-9０-９]+$/.test(previous.surface_form)) return 'ガツ'
    // 君 opening a phrase is "kimi"; "kun" follows a name.
    if (token.surface_form === '君' && token.reading === 'クン' && !(previous && /[\p{L}]$/u.test(previous.surface_form))) return 'キミ'
    if (token.pos === '名詞') return listed(standalone, token.surface_form)
    return undefined
  }
  const kanji = /[\p{Script=Han}々]/u
  const kana = /^[\p{Script=Katakana}\p{Script=Hiragana}ー]+$/u
  const hiragana = (reading: string) => reading.replace(/[ァ-ヶ]/g, character => String.fromCharCode(character.charCodeAt(0) - 0x60))
  if (sung?.length) {
    // Kanji the dictionary does not know come one to a word (饕, 餮); a sung reading names the run of them.
    const unknown = (token: JapaneseWord) => /^\p{Script=Han}+$/u.test(token.surface_form) && !kana.test(token.reading ?? token.pronunciation ?? '') && !listed(standalone, token.surface_form)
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
      const reading = correctedReading(token, merged[index - 1], merged[index + 1]) ?? token.reading ?? token.pronunciation ?? ''
      // A word the dictionary does not know keeps its kanji: better than a row with a hole in it.
      if (!kana.test(reading)) { line += unread(surface, starts[index]).map(([text, own]) => own ? read(text, own) : text).join(''); continue }
      const made = stretches(surface, hiragana(reading), starts[index])
      // What a following 々 repeats: the word as it is read here.
      previousReading = made.length === 1 && made[0][1] ? made[0][1] : hiragana(reading)
      line += made.map(([text, own]) => own === undefined ? text : read(text, own)).join('')
    }
    return line.trim()
  }
  const readingOf = (token: JapaneseWord, previous: JapaneseWord | undefined, next: JapaneseWord | undefined, start: number) => {
    const corrected = correctedReading(token, previous, next)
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
  for (let index = 0; index < merged.length; index += 1) {
    const token = merged[index]
    const afterStem = stem && token.pos !== '助詞' && token.pos !== '記号' && /^\p{Script=Hiragana}/u.test(token.surface_form)
    stem = false
    if (token.surface_form === '々') {
      // The iteration mark repeats a preceding single kanji; never print it
      // raw. After a longer word its reading is unknown, so it is dropped.
      const previous = merged[index - 1]?.surface_form ?? ''
      const repeated = sungAt(starts[index], '々') ?? (previousReading && /^\p{Script=Han}$/u.test(previous) ? previousReading : '')
      if (words.length && repeated) words[words.length - 1] += repeated
      continue
    }
    const reading = readingOf(token, merged[index - 1], merged[index + 1], starts[index]).trim()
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
