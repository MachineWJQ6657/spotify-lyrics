import type { LyricTrack } from '../types'
import { isLyricCredit } from './lyric-metadata'
import { makeTrack } from './lyrics'

/**
 * A translation copied from a web page, put on a song's timed lines.
 *
 * No source the app can ask carries English translations (measured
 * 2026-11-27: none of 283 library songs had one), and the sites that hold
 * them answer browsers, not programs. So the listener copies the translation
 * from the page and the app lines it up.
 *
 * A pasted translation has no times, and its lines are seldom broken where
 * the song's are. The two texts are aligned the way parallel texts are (Gale
 * and Church 1993, with a dictionary as in hunalign): the cheapest way to pair
 * rows with lines, letting one stand for two here and there, where a pair is
 * cheap when the line is about as long as the row would translate to and,
 * above all, when it uses words a dictionary gives for the row's words.
 * Lengths alone are not enough for lyrics, whose lines are all about as long
 * as each other: on 65 songs with a known line-for-line English translation,
 * re-broken at random, 81% of rows were placed right by length and 96% with
 * the dictionary.
 */

const TIMESTAMP = /^\s*(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*)+/
const SECTION_WORDS = 'verse|chorus|pre-?chorus|post-?chorus|bridge|intro|outro|hook|refrain|interlude|instrumental'
/** "[Verse 1]", "(Chorus)", "Bridge:" on a line of their own. */
const SECTION = new RegExp(`^(?:\\[[^\\]]*\\]|\\((?:${SECTION_WORDS})[^)]*\\)|(?:${SECTION_WORDS})\\s*\\d*\\s*:?)$`, 'i')
/** What a lyrics page puts around the words. */
const PAGE_NOISE = /^(?:\d+\s+contributors?\b.*|you might also like|\d*\s*embed|translations?)$/i
/** A link on a line of its own. */
const PAGE_LINK = /^(?:https?:\/\/|www\.)\S+$/i
/** What a page says about the text: "Translated by …", "Source: …", "English translation", "翻译：…". */
const PAGE_CREDIT = new RegExp('^(?:' + [
  '(?:translat(?:ed|ion)|lyrics|source|credits?|romani[sz]ation|romani[sz]ed|transliteration)\\s*(?:by\\b|from\\b|[:：]).*',
  '(?:english|chinese|japanese|korean|romaji|romani[sz]ed|original|kanji|hiragana)(?:\\s+(?:translation|lyrics|version|text))?\\s*[:：]?',
  '(?:中文|英文|日文|中文翻译|中文歌词|歌词翻译|翻译|译文|歌词|罗马音|原文)\\s*[:：]?', // i18n-ignore: headings of Chinese lyric pages
  '(?:翻译|译者?|译文|来源|出处|转自|转载)\\s*[:：].*' // i18n-ignore: credit lines of Chinese lyric pages
].join('|') + ')$', 'i')
/** Words that mark a page's heading over the text ("… English translation", "… 歌词"). */
const HEADING_WORDS = /translation|translated|lyrics|歌词|歌詞|翻译|翻譯|中译|和訳/i // i18n-ignore: words of a page heading

const KANA = /[぀-ヿ]/g
const HAN = /[㐀-鿿]/g
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/g
const LATIN = /[a-z]/gi
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0

/** The original's own script left in the paste (a page that shows both): not part of the translation. */
function inOriginalScript(line: string, language: string) {
  const kana = count(line, KANA), han = count(line, HAN), latin = count(line, LATIN), hangul = count(line, HANGUL)
  if (language === 'zh-Hans') return kana > 0 || hangul > 0
  return kana + han + hangul > latin
}

/** One word spelt the way Japanese is in Latin letters: open syllables, a lone n, doubled consonants. */
const ROMAJI_WORD = /^(?:(?:[kgsztdnhbpmyrwfjv]|sh|ch|ts|[kgnhbpmr]y)?[aiueoāīūēō]|n(?![aiueoāīūēōy])|([kstpgzdbcmf])(?=\1)|t(?=ch)|m(?=[bp])|['’-])+$/i
/** A line that reads as romaji from its first word to its last. English seldom does for a whole line. */
export function looksLikeRomaji(line: string) {
  const words = line.normalize('NFKC').split(/[^\p{L}'’-]+/u).filter(word => /\p{L}/u.test(word))
  return words.length > 0 && count(line, LATIN) >= 4 && words.every(word => ROMAJI_WORD.test(word))
}

/** What is known of the song a translation is pasted for; it tells the page's own text from the translation. */
export interface PastedFor {
  /** The sung rows, and the language they are in. */
  rows?: readonly string[]
  original?: string
  title?: string
  artist?: string
}

export interface PastedText {
  /** Most lines carry an LRC time: the paste is a timed lyric file. */
  timed: boolean
  /** The translation's lines, grouped as the paste grouped them (blank lines between verses). */
  stanzas: string[][]
  /** The same lines with the times they came with, as a lyric file (for a timed paste). */
  lrc: string
}

/** A line of the page itself rather than of the song: furniture, a link, a credit. */
const pageLine = (words: string) => PAGE_NOISE.test(words) || PAGE_LINK.test(words) || PAGE_CREDIT.test(words) || isLyricCredit(words)

/**
 * The lines of a paste that are a second text beside the translation, when
 * the page shows the two together (line by line, or one block after the other):
 *  - for a Chinese translation, the lines without a Chinese character (the
 *    original in Latin letters, or romaji);
 *  - for an English translation of a Japanese song, the lines that read as romaji;
 *  - the song's own rows, when nearly all of them are there.
 * A few such lines are part of any translation ("Oh yeah", a name), so they
 * only count as a second text when they are a good share of the paste.
 */
function secondText(lines: string[], language: string, song: PastedFor): Set<string> {
  // Shown together, the two texts are about half of the paste each. In the translations measured (69 songs) at most 29% of one song's lines read as romaji.
  const share = (found: string[]) => found.length >= 4 && found.length >= lines.length * .4
  if (language === 'zh-Hans') {
    const plain = lines.filter(line => count(line, HAN) === 0)
    if (share(plain)) return new Set(plain)
  } else if (song.original === 'ja') {
    const romaji = lines.filter(looksLikeRomaji)
    if (share(romaji)) return new Set(romaji)
  }
  const rowKeys = new Set((song.rows ?? []).map(wordsOf).filter(Boolean))
  const own = lines.filter(line => rowKeys.has(wordsOf(line)))
  const ownKeys = new Set(own.map(wordsOf))
  if (rowKeys.size >= 4 && ownKeys.size >= rowKeys.size * .7 && lines.length - own.length >= own.length * .5) return new Set(own)
  return new Set()
}

/** A heading over the text: the song's name, its artist, or either with "lyrics" or "translation". */
function pageHeading(line: string, song: PastedFor) {
  const key = wordsOf(line), title = wordsOf(song.title ?? ''), artist = wordsOf(song.artist ?? '')
  if (!key) return false
  if (artist && key === artist) return true
  if (title && artist && (key === title + artist || key === artist + title)) return true
  // The name alone is a heading unless the song opens with it.
  if (title && key === title && wordsOf(song.rows?.[0] ?? '') !== title) return true
  return HEADING_WORDS.test(line) && Boolean((title && key.includes(title)) || (artist && key.includes(artist)))
}

export function readPastedText(text: string, language: string, song: PastedFor = {}): PastedText {
  const raw = text.replace(/\r\n?/g, '\n').split('\n').map(line => line.trim())
  const filled = raw.filter(Boolean)
  const timed = filled.length >= 3 && filled.filter(line => TIMESTAMP.test(line)).length >= filled.length * .6
  const kept = (line: string) => { const words = line.replace(TIMESTAMP, '').trim(); return words && !SECTION.test(words) && !pageLine(words) && !inOriginalScript(words, language) ? words : '' }
  const second = secondText(raw.map(kept).filter(Boolean), language, song)
  const stanzas: string[][] = []
  const lrc: string[] = []
  let open: string[] | null = null
  let heading = true
  for (const line of raw) {
    const words = line.replace(TIMESTAMP, '').trim()
    if (!words) { open = null; continue }
    // A section label starts a verse as a blank line does.
    if (SECTION.test(words)) { open = null; continue }
    if (!kept(line) || second.has(words)) continue
    // Headings stand before the first line of the text.
    if (heading && pageHeading(words, song)) continue
    heading = false
    if (!open) { open = []; stanzas.push(open) }
    open.push(words)
    if (TIMESTAMP.test(line)) lrc.push(line)
  }
  return { timed, stanzas: stanzas.filter(stanza => stanza.length), lrc: lrc.join('\n') }
}

// ---- Alignment

/** How much a line says: letters, a Han character counting double (it is about two kana, or a short word). */
function weight(text: string) {
  let total = 0
  for (const character of text.normalize('NFKC')) {
    if (/[㐀-鿿]/.test(character)) total += 2
    else if (/[\p{L}\p{N}]/u.test(character)) total += 1
  }
  return total
}
const latinOf = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '')
const wordsOf = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Upper tail of the standard normal distribution (Abramowitz and Stegun 26.2.17). */
function upperTail(z: number) {
  const t = 1 / (1 + .2316419 * z)
  const density = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI)
  return density * t * (.31938153 + t * (-.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
}

/** The weights of the pairing, set on the 65 songs named above. */
export interface PastedTuning {
  /** The spread of a translation's length around the expected one, per unit of length. */
  lengthVariance: number
  /** One line standing for two is rarer than line for line; a line with no partner rarer still. */
  twoForOne: number
  unpaired: number
  /** A repeated line facing one seen for the first time. */
  repeatMismatch: number
  /** Words the song has in Latin letters found in the translation line. */
  latinAnchor: number
  sameLatinLine: number
  /** A repeated row paired with the line its earlier occurrence got. */
  sameAsBefore: number
  /** Per word of the translation line that a dictionary gives for a word of the row (rare words count for more), up to a cap. */
  lexical: number
  lexicalCap: number
  /** In the reading "the paste stops before the song does": a row after the paste's last line (or before its first) that goes without one. */
  edgeGap: number
  /** Another reading of the paste than "the whole song, as it is sung" has to pair this much more cheaply, per row and line, to be taken. */
  otherReading: number
}
export const PASTED_TUNING: PastedTuning = {
  lengthVariance: 2.6, twoForOne: 2.3, unpaired: 4.6, repeatMismatch: .7, latinAnchor: 3, sameLatinLine: 5, sameAsBefore: 1.5, lexical: 3, lexicalCap: 3,
  edgeGap: 2.3, otherReading: .25
}

/** What the words of a row and of a translation line are about, as comparable sets (see ja-en-lexicon.ts). */
export interface LexicalReader { ofRow(text: string): Set<string>; ofLine(text: string): Set<string> }

function lengthCost(original: number, translated: number, ratio: number, variance: number) {
  if (!original && !translated) return 0
  const expected = translated / ratio
  const z = Math.abs(expected - original) / Math.sqrt(Math.max(original, expected, 1) * variance)
  return -Math.log(Math.max(2 * upperTail(z), 1e-9))
}

export interface PastedAlignment {
  /** The translation of each row, '' where it has none. */
  texts: string[]
  /** Every row got exactly one line of its own. */
  lineForLine: boolean
}

interface Pairing { texts: string[]; pairs: Array<[number, number]>; cost: number }

/**
 * The cheapest pairing of `rows` with `lines`, in order. `verseStart`: the
 * lines that begin a verse of the paste. `early`: the paste may stop before
 * the song does (or begin after it): rows beyond its ends go without a line
 * at a fixed price, and a line is as long for its row as the middle line is
 * for the middle row, when that pairs more cheaply than the totals do.
 */
function pairUp(rows: string[], lines: string[], verseStart: Set<number>, lexical: LexicalReader | undefined, tuning: PastedTuning, early: boolean): Pairing {
  const n = rows.length, m = lines.length
  const rowWeight = rows.map(weight), lineWeight = lines.map(weight)
  const sum = (values: number[]) => Math.max(1, values.reduce((total, value) => total + value, 0))
  const middle = (values: number[]) => { const sorted = values.filter(value => value > 0).sort((a, b) => a - b); return sorted.length ? sorted[sorted.length >> 1] : 1 }
  const ratios = [Math.max(.05, sum(lineWeight) / sum(rowWeight))]
  if (early) {
    const byMiddle = Math.max(.05, middle(lineWeight) / middle(rowWeight))
    if (Math.abs(byMiddle - ratios[0]) >= ratios[0] * .08) ratios.push(byMiddle)
  }
  const rowLatin = rows.map(latinOf), lineLatin = lines.map(latinOf)
  const rowKey = rows.map(wordsOf), lineKey = lines.map(wordsOf)
  const rowAllLatin = rows.map((_, index) => rowLatin[index].length >= 4 && rowLatin[index].length >= rowKey[index].length * .9)
  const repeats = (values: string[]) => { const seen = new Set<string>(); return values.map(value => { const again = seen.has(value); seen.add(value); return again }) }
  const rowRepeat = repeats(rowKey), lineRepeat = repeats(lineKey)

  // Shared meaning: a word of the line that the dictionary gives for a word of the row. A word found in
  // many lines of the translation says little about which line this is.
  const rowWords = lexical ? rows.map(row => lexical.ofRow(row)) : null
  const lineWords = lexical ? lines.map(line => lexical.ofLine(line)) : null
  const found = new Map<string, number>()
  for (const words of lineWords ?? []) for (const word of words) found.set(word, (found.get(word) ?? 0) + 1)
  const rarity = (word: string) => Math.log(1 + m / (found.get(word) ?? 1)) / Math.log(1 + m)
  const shared = (rowsOf: number[], linesOf: number[]) => {
    if (!rowWords || !lineWords) return 0
    let total = 0
    const counted = new Set<string>()
    for (const line of linesOf) for (const word of lineWords[line]) {
      if (counted.has(word) || !rowsOf.some(row => rowWords[row].has(word))) continue
      counted.add(word); total += rarity(word)
    }
    return Math.min(tuning.lexicalCap, total)
  }

  /** `before`: the lines each row text was paired with in an earlier pass. */
  const solve = (ratio: number, before?: Map<string, Set<string>>): Pairing => {
    const pair = (row: number, line: number, joined?: string) => {
      let cost = 0
      const latin = joined === undefined ? lineLatin[line] : latinOf(joined)
      if (rowLatin[row].length >= 4 && latin.includes(rowLatin[row])) cost -= rowAllLatin[row] && latin === rowLatin[row] ? tuning.sameLatinLine : tuning.latinAnchor
      if (rowRepeat[row] !== lineRepeat[line]) cost += tuning.repeatMismatch
      if (before && joined === undefined && before.get(rowKey[row])?.has(lineKey[line])) cost -= tuning.sameAsBefore
      return cost
    }
    const fit = (original: number, translated: number) => lengthCost(original, translated, ratio, tuning.lengthVariance)
    // best[i][j]: the cheapest pairing of the first i rows with the first j lines.
    const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity))
    const step = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1))
    best[0][0] = 0
    const offer = (i: number, j: number, cost: number, move: number) => { if (cost < best[i][j]) { best[i][j] = cost; step[i][j] = move } }
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= m; j++) {
        const here = best[i][j]
        if (here === Infinity) continue
        if (i < n && j < m) offer(i + 1, j + 1, here + fit(rowWeight[i], lineWeight[j]) + pair(i, j) - tuning.lexical * shared([i], [j]), 1)
        // One row, two lines of one verse.
        if (i < n && j + 1 < m && !verseStart.has(j + 1)) offer(i + 1, j + 2, here + tuning.twoForOne + fit(rowWeight[i], lineWeight[j] + lineWeight[j + 1]) + pair(i, j, `${lines[j]} ${lines[j + 1]}`) - tuning.lexical * shared([i], [j, j + 1]), 2)
        // Two rows, one line.
        if (i + 1 < n && j < m) offer(i + 2, j + 1, here + tuning.twoForOne + fit(rowWeight[i] + rowWeight[i + 1], lineWeight[j]) + pair(i, j) - tuning.lexical * shared([i, i + 1], [j]), 3)
        if (i < n) offer(i + 1, j, here + (early && (j === 0 || j === m) ? tuning.edgeGap : tuning.unpaired + fit(rowWeight[i], 0)), 4)
        if (j < m) offer(i, j + 1, here + tuning.unpaired + fit(0, lineWeight[j]), 5)
      }
    }
    const texts = rows.map(() => '')
    const pairs: Array<[number, number]> = []
    const orphans: Array<{ row: number; text: string; first: boolean }> = []
    for (let i = n, j = m; i > 0 || j > 0;) {
      const move = step[i][j]
      if (move === 1) { texts[i - 1] = lines[j - 1]; pairs.push([i - 1, j - 1]); i--; j-- }
      else if (move === 2) { texts[i - 1] = `${lines[j - 2]} ${lines[j - 1]}`; i--; j -= 2 }
      else if (move === 3) { texts[i - 2] = lines[j - 1]; i -= 2; j-- }
      else if (move === 4) i--
      else { orphans.push({ row: Math.max(0, i - 1), text: lines[j - 1], first: i === 0 }); j-- }
    }
    // A line no row took still belongs to the song: it joins the row before it (before the first row, the first).
    for (const orphan of orphans.filter(item => !item.first).reverse()) texts[orphan.row] = texts[orphan.row] ? `${texts[orphan.row]} ${orphan.text}` : orphan.text
    for (const orphan of orphans.filter(item => item.first)) texts[0] = texts[0] ? `${orphan.text} ${texts[0]}` : orphan.text
    return { texts, pairs, cost: best[n][m] }
  }

  // The ratio under which the two texts pair most cheaply is the one that describes this paste.
  const tried = ratios.map(ratio => ({ ratio, solution: solve(ratio) })).reduce((least, item) => item.solution.cost < least.solution.cost ? item : least)
  let solution = tried.solution
  // A chorus comes back with the same words in both texts. What the first pass paired
  // twice or more is taken as known in a second one, which pulls the other repeats into place.
  if (tuning.sameAsBefore > 0 && rowRepeat.some(Boolean) && lineRepeat.some(Boolean)) {
    const counts = new Map<string, number>()
    for (const [row, line] of solution.pairs) { const key = `${rowKey[row]}\u0000${lineKey[line]}`; counts.set(key, (counts.get(key) ?? 0) + 1) }
    const before = new Map<string, Set<string>>()
    for (const [row, line] of solution.pairs) {
      if ((counts.get(`${rowKey[row]}\u0000${lineKey[line]}`) ?? 0) < 2) continue
      if (!before.has(rowKey[row])) before.set(rowKey[row], new Set())
      before.get(rowKey[row])!.add(lineKey[line])
    }
    if (before.size) solution = solve(tried.ratio, before)
  }
  return solution
}

/**
 * `rows`: the sung lines in order. `stanzas`: the translation as pasted.
 * `lexical`: the dictionary, when there is one for the two languages.
 *
 * A page seldom says how much of the song it holds, so the paste is read in
 * up to four ways and the one that pairs most cheaply is taken:
 *  - the whole song as it is sung (every chorus written out);
 *  - the song with what comes back written once: rows sung before and lines
 *    said before are set aside, the rest is paired, and a row sung again
 *    takes the line of its first time;
 *  - either of the two, stopping before the song does (a TV-size
 *    translation): the rows after its last line stay empty.
 * The first is what a complete translation is, however its lines are broken,
 * and stays unless another reading is clearly cheaper.
 */
export function alignPastedLines(rows: string[], stanzas: string[][], lexical?: LexicalReader, tuning: PastedTuning = PASTED_TUNING): PastedAlignment {
  const lines = stanzas.flat()
  const n = rows.length, m = lines.length
  // As many lines as rows is line for line, unless the meaning can be checked: one line merged
  // and another split leave the count as it was and every line between them one row off.
  if (m === n && !lexical) return { texts: [...lines], lineForLine: true }
  if (!n || !m) return { texts: rows.map(() => ''), lineForLine: false }

  const verseStart = new Set<number>()
  let at = 0
  for (const stanza of stanzas) { verseStart.add(at); at += stanza.length }
  const whole = pairUp(rows, lines, verseStart, lexical, tuning, false)

  // What is sung, and said, for the first time. Rows and lines without a word in them are nobody's repeat.
  const firsts = (values: string[]) => { const seen = new Set<string>(); return values.flatMap((value, index) => { const key = wordsOf(value); if (key && seen.has(key)) return []; seen.add(key); return [index] }) }
  const rowFirst = firsts(rows), lineFirst = firsts(lines)
  // A line starts a verse of what is left when it did, or when lines before it were set aside.
  const firstVerse = new Set(lineFirst.flatMap((line, index) => index === 0 || verseStart.has(line) || lineFirst[index - 1] !== line - 1 ? [index] : []))
  const once = (early: boolean) => {
    const pairing = pairUp(rowFirst.map(row => rows[row]), lineFirst.map(line => lines[line]), firstVerse, lexical, tuning, early)
    const lineOf = new Map(rowFirst.map((row, index) => [wordsOf(rows[row]), pairing.texts[index]]))
    const texts = rows.map(() => '')
    rowFirst.forEach((row, index) => { texts[row] = pairing.texts[index] })
    rows.forEach((row, index) => { if (!rowFirst.includes(index)) texts[index] = lineOf.get(wordsOf(row)) ?? '' })
    return { texts, cost: pairing.cost, size: rowFirst.length + lineFirst.length }
  }
  const price = (reading: { cost: number; size: number }) => reading.cost / Math.max(1, reading.size)
  const readings = [{ texts: whole.texts, cost: whole.cost, size: n + m }]
  const early = pairUp(rows, lines, verseStart, lexical, tuning, true)
  readings.push({ texts: early.texts, cost: early.cost, size: n + m })
  if (rowFirst.length < n) readings.push(once(false), once(true))
  let taken = readings[0]
  for (const reading of readings.slice(1)) if (price(reading) < price(readings[0]) - tuning.otherReading && price(reading) < price(taken)) taken = reading
  // Another reading that puts every line where the first does is the first.
  const asWhole = taken === readings[0] || taken.texts.every((text, index) => text === whole.texts[index])
  return { texts: taken.texts, lineForLine: asWhole && m === n && whole.pairs.length === n }
}

export interface PastedTranslation {
  track: LyricTrack
  /** Lines of the translation as pasted, and sung lines of the song. */
  lines: number
  rows: number
  /** Sung lines that carry a translation now. */
  filled: number
  /** How it was placed: by its own times, line for line, or by alignment. */
  placed: 'timed' | 'line-for-line' | 'aligned'
}
/** A paste that cannot be this song's translation: fewer than three lines or under a third of the song, or several times the song (a whole page). */
export interface PastedRefusal { refused: 'too-little' | 'too-much' }

/** Stored labels of the languages a translation can be pasted for. */
const LABELS: Record<string, string> = { en: 'English', 'zh-Hans': '中文' } // i18n-ignore: stored track labels, localized where shown
export const PASTED_SOURCE = '粘贴的翻译' // i18n-ignore: stored source label, localized where shown
export const pastedTrackId = (language: string) => `pasted-${language}`

/**
 * The track a pasted translation becomes for a song. `song`: its name and
 * artist, which a page prints above the text.
 */
export function pastedTranslationTrack(original: LyricTrack, text: string, language: string, lexical?: LexicalReader, song: { title?: string; artist?: string } = {}): PastedTranslation | PastedRefusal {
  const id = pastedTrackId(language)
  const label = LABELS[language] ?? language
  const sung = original.lines.map((line, index) => ({ line, index })).filter(item => item.line.text.trim() && !isLyricCredit(item.line.text))
  const read = readPastedText(text, language, { ...song, rows: sung.map(item => item.line.text), original: original.language })
  const lines = read.stanzas.reduce((sum, stanza) => sum + stanza.length, 0)
  if (lines < 3 || lines < sung.length / 3) return { refused: 'too-little' }
  // Not the translation alone but a page around it: nothing to line up, and far too much to try.
  if (lines > sung.length * 4 + 40) return { refused: 'too-much' }
  if (read.timed) {
    const track = makeTrack(id, language, label, 'translation', read.lrc, PASTED_SOURCE)
    if (track.lines.length >= 3) return { track, lines: track.lines.length, rows: sung.length, filled: Math.min(sung.length, track.lines.filter(line => line.text.trim()).length), placed: 'timed' }
  }
  const aligned = alignPastedLines(sung.map(item => item.line.text), read.stanzas, lexical)
  const texts = new Map(sung.map((item, position) => [item.index, aligned.texts[position]]))
  const track: LyricTrack = { id, language, label, kind: 'translation', source: PASTED_SOURCE,
    lines: original.lines.map((line, index) => ({ startMs: line.startMs, endMs: line.endMs, text: texts.get(index) ?? '' })) }
  return { track, lines, rows: sung.length, filled: aligned.texts.filter(Boolean).length, placed: aligned.lineForLine ? 'line-for-line' : 'aligned' }
}
