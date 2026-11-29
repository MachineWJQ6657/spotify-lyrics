/**
 * Is this row the romaji of the Japanese line it stands under?
 *
 * A lyric source's "romaji" is whatever its contributors put in that slot, and
 * a lyric file with a second row in Latin letters under each Japanese line may
 * carry a translation there. One song came with a Vietnamese translation as its
 * romaji, and it was shown as such. So a row is taken for romaji only when it
 * reads like the line: the kana of the line, two syllables at a time, have to
 * be found in it.
 *
 * Kana are read without a dictionary (kanji are skipped), which is enough:
 * real romaji contains nearly every pair of neighbouring kana of its line,
 * and a text in another language contains hardly any. The usual spellings of
 * a syllable are all accepted (shi/si, tsu/tu, fu/hu, ji/zi, the particles
 * wa/ha, o/wo, e/he, n/m before b and p).
 */

const BASE: Record<string, string[]> = {
  あ: ['a'], い: ['i'], う: ['u'], え: ['e'], お: ['o'],
  か: ['ka'], き: ['ki'], く: ['ku'], け: ['ke'], こ: ['ko'],
  さ: ['sa'], し: ['shi', 'si'], す: ['su'], せ: ['se'], そ: ['so'],
  た: ['ta'], ち: ['chi', 'ti'], つ: ['tsu', 'tu'], て: ['te'], と: ['to'],
  な: ['na'], に: ['ni'], ぬ: ['nu'], ね: ['ne'], の: ['no'],
  は: ['ha', 'wa'], ひ: ['hi'], ふ: ['fu', 'hu'], へ: ['he', 'e'], ほ: ['ho'],
  ま: ['ma'], み: ['mi'], む: ['mu'], め: ['me'], も: ['mo'],
  や: ['ya'], ゆ: ['yu'], よ: ['yo'],
  ら: ['ra'], り: ['ri'], る: ['ru'], れ: ['re'], ろ: ['ro'],
  わ: ['wa'], を: ['wo', 'o'], ん: ['n', 'm'],
  が: ['ga'], ぎ: ['gi'], ぐ: ['gu'], げ: ['ge'], ご: ['go'],
  ざ: ['za'], じ: ['ji', 'zi'], ず: ['zu'], ぜ: ['ze'], ぞ: ['zo'],
  だ: ['da'], ぢ: ['ji', 'di', 'zi'], づ: ['zu', 'du'], で: ['de'], ど: ['do'],
  ば: ['ba'], び: ['bi'], ぶ: ['bu'], べ: ['be'], ぼ: ['bo'],
  ぱ: ['pa'], ぴ: ['pi'], ぷ: ['pu'], ぺ: ['pe'], ぽ: ['po']
}
/** き + ゃ: the consonants a contracted syllable is written with. */
const CONTRACTED: Record<string, string[]> = {
  き: ['ky'], ぎ: ['gy'], し: ['sh', 'sy'], じ: ['j', 'jy', 'zy'], ち: ['ch', 'ty', 'cy'], ぢ: ['j', 'dy'], に: ['ny'], ひ: ['hy'],
  び: ['by'], ぴ: ['py'], み: ['my'], り: ['ry']
}
const SMALL: Record<string, string> = { ゃ: 'a', ゅ: 'u', ょ: 'o' }

/** Katakana as hiragana; everything else as it is. */
const hiragana = (character: string) => {
  const code = character.codePointAt(0)!
  return code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - 0x60) : character
}

/**
 * The line's kana as runs of syllables, each syllable with the ways it is
 * spelled. A run ends at anything that is not a plain kana: a kanji, a space,
 * a small っ (the next consonant is doubled), a long-vowel mark.
 */
export function kanaRuns(text: string): string[][][] {
  const runs: string[][][] = []
  let run: string[][] = []
  const end = () => { if (run.length) runs.push(run); run = [] }
  const characters = [...text].map(hiragana)
  for (let index = 0; index < characters.length; index++) {
    const character = characters[index]
    const vowel = SMALL[characters[index + 1] ?? '']
    if (vowel && CONTRACTED[character]) { run.push(CONTRACTED[character].map(start => start + vowel)); index++; continue }
    const spelled = BASE[character]
    if (spelled) run.push(spelled)
    else end()
  }
  end()
  return runs
}

/** Letters a to z only, accents taken off: "Tōkyō e" and "toukyou he" both come down to plain letters. */
export function plainLetters(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/đ/g, 'd').replace(/[^a-z]/g, '')
}

/** Of the pairs of neighbouring kana in the line, how many the row has (in any of their spellings). */
export function romajiLineFit(original: string, candidate: string): { pairs: number; found: number } {
  const letters = plainLetters(candidate)
  let pairs = 0, found = 0
  for (const run of kanaRuns(original)) {
    for (let index = 0; index + 1 < run.length; index++) {
      pairs++
      if (run[index].some(first => run[index + 1].some(second => letters.includes(first + second)))) found++
    }
  }
  return { pairs, found }
}

/** Fewer pairs of kana than this in the whole song say nothing either way. */
export const ROMAJI_MIN_PAIRS = 12
/** Real romaji has nearly all pairs (0.85 and up over a library of 68 songs); other languages have few. */
export const ROMAJI_MIN_SHARE = .5

interface TimedText { startMs: number; text: string }

/**
 * Whether the rows are the romaji of the lines: `true`, `false`, or `null`
 * when the lines have too little kana to tell (a song mostly in English, or
 * in kanji alone). Rows are matched to lines by their time, then by position.
 */
export function isRomanizationOf(original: readonly TimedText[], candidate: readonly TimedText[]): boolean | null {
  if (!original.length || !candidate.length) return null
  const byTime = new Map<number, string>()
  for (const row of candidate) if (!byTime.has(row.startMs)) byTime.set(row.startMs, row.text)
  const sameCount = original.length === candidate.length
  let pairs = 0, found = 0
  original.forEach((line, index) => {
    const row = byTime.get(line.startMs) ?? (sameCount ? candidate[index].text : undefined)
    if (row === undefined || !row.trim()) return
    const fit = romajiLineFit(line.text, row)
    pairs += fit.pairs
    found += fit.found
  })
  if (pairs < ROMAJI_MIN_PAIRS) return null
  return found / pairs >= ROMAJI_MIN_SHARE
}

/** The share itself, for evaluation. */
export function romanizationShare(original: readonly TimedText[], candidate: readonly TimedText[]): { pairs: number; found: number } {
  const byTime = new Map<number, string>()
  for (const row of candidate) if (!byTime.has(row.startMs)) byTime.set(row.startMs, row.text)
  const sameCount = original.length === candidate.length
  let pairs = 0, found = 0
  original.forEach((line, index) => {
    const row = byTime.get(line.startMs) ?? (sameCount ? candidate[index].text : undefined)
    if (row === undefined || !row.trim()) return
    const fit = romajiLineFit(line.text, row)
    pairs += fit.pairs
    found += fit.found
  })
  return { pairs, found }
}
