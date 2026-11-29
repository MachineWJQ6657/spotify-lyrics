import { toHiragana, toRomaji } from 'wanakana'
import { READING_CLOSE, READING_MID, READING_OPEN, rubyOfMarked } from './reading-marks'

/**
 * Readings taken from the romaji a lyric source gives with a song: 君 as
 * "kimi" where the dictionary analysis reads "kun", 他人 as "hito", 今 as
 * "ima". The analysis (electron/japanese-romaji.ts) stays what reads a line;
 * the romaji is a second opinion, heard where it is the better witness (see
 * `sungReadingsOfLine`), because much of it was made by a converter and not
 * by ear.
 *
 * A reading is `[at, kanji, reading]`: where the kanji start in the line as it
 * was analysed (the text of the marked line, lib/reading-marks.ts), the kanji,
 * and their reading in hiragana. It is used only on a line that still has
 * those kanji at that place, so an edited line or another way of cutting the
 * line into words leaves it unused, never on the wrong kanji.
 */
export type SungReading = [at: number, kanji: string, reading: string]

const HAN = /[\p{Script=Han}々]/u
const HAN_RUNS = /[\p{Script=Han}々]+|[^\p{Script=Han}々]+/gu
const KANA_ONLY = /^[ぁ-ゖー]+$/
const letters = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '')

/** Loanword kana that wanakana spells letter by letter (ファ as "fua"), the way romaji writes them. */
const DIGRAPHS: Array<[RegExp, string]> = [
  [/[ヴゔ]ァ|ゔぁ/g, 'va'], [/[ヴゔ]ィ|ゔぃ/g, 'vi'], [/[ヴゔ]ェ|ゔぇ/g, 've'], [/[ヴゔ]ォ|ゔぉ/g, 'vo'],
  [/ファ|ふぁ/g, 'fa'], [/フィ|ふぃ/g, 'fi'], [/フェ|ふぇ/g, 'fe'], [/フォ|ふぉ/g, 'fo'],
  [/ティ|てぃ/g, 'ti'], [/ディ|でぃ/g, 'di'], [/トゥ|とぅ/g, 'tu'], [/ドゥ|どぅ/g, 'du'],
  [/ウィ|うぃ/g, 'wi'], [/ウェ|うぇ/g, 'we'], [/ウォ|うぉ/g, 'wo']
]
/** "shimbun": an n before b, m and p is often written m. The line's own letters are read the same way ("summer"), so the two still meet. */
const nasal = (text: string) => text.replace(/(^|[aeiou])m(?=[bmp])/g, '$1n')
const spelled = (kana: string) => nasal(letters(toRomaji(DIGRAPHS.reduce((value, [pattern, latin]) => value.replace(pattern, latin), kana))
  // A long-vowel mark the conversion left standing lengthens the vowel before it.
  .replace(/([aeiou])-/g, '$1$1')))

/** The same sounds, whatever the spelling of a long vowel or a doubled consonant. */
const sound = (text: string) => text.replace(/ou/g, 'o').replace(/(.)\1+/g, '$1')

interface Group { at: number; text: string; reading: string; own: string }
type Segment = { anchor: string[][]; closes: boolean } | { group: Group }

/** The line in stretches the romaji must spell (its kana and Latin letters) and stretches it may read its own way (its kanji). */
function segmentsOf(marked: string): Segment[] | null {
  const segments: Segment[] = []
  let at = 0
  for (const part of rubyOfMarked(marked)) {
    if (part.reading) { segments.push({ group: { at, text: part.text, reading: part.reading, own: spelled(part.reading) } }); at += part.text.length; continue }
    for (const run of part.text.match(HAN_RUNS) ?? []) {
      // Kanji the analysis could not read: the romaji may.
      if (HAN.test(run)) segments.push({ group: { at, text: run, reading: '', own: '' } })
      else {
        const plain = run.normalize('NFKC')
        // A figure is read out in romaji ("san"), and nothing here says how.
        if (/\d/.test(plain)) return null
        // は, へ and を are written one way and, as particles, said another.
        const anchor = (plain.match(/[はへを]|[^はへを]+/g) ?? []).map(piece => piece === 'は' ? ['wa', 'ha'] : piece === 'へ' ? ['e', 'he'] : piece === 'を' ? ['o', 'wo'] : [spelled(piece)])
          .filter(options => options[0])
        if (anchor.length) segments.push({ anchor, closes: /[っッ]\s*$/.test(plain) })
      }
      at += run.length
    }
  }
  return segments
}

/** How far two spellings are apart: the letters to change, add or drop. */
function distance(left: string, right: string) {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= right.length; j += 1) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1)))
    row = next
  }
  return row[right.length]
}

/** The romaji as the letters it is spelled with, each with its place in the line it came from. */
function heard(romaji: string) {
  const text: string[] = [], from: number[] = []
  const plain = romaji.normalize('NFKD')
  for (let index = 0; index < plain.length; index += 1) {
    const character = plain[index].toLowerCase()
    if (character >= 'a' && character <= 'z') { text.push(character); from.push(index) }
  }
  return { text: nasal(text.join('')), from, plain }
}

/** At most this many letters for the reading of one kanji ("kokorozashi"), and for a run of them. */
const LETTERS_PER_KANJI = 12, LETTERS_PER_GROUP = 26
/** How many letters longer than the analysis's reading a sung one may be spelled, inside a line and at its ends. */
const LONGER = 4, LONGER_AT_THE_ENDS = 2

/**
 * What the romaji says for kanji of a line that the analysis reads otherwise,
 * and what is made of it: 'native' and 'unread' are taken (see
 * `sungReadingsOfLine`), 'kept' leaves the analysis its reading, 'unclear' is
 * a stretch of romaji that cannot be given to these kanji with confidence, and
 * 'more' says the romaji holds more words than the line.
 */
export interface SungCandidate { at: number; kanji: string; own: string; reading: string; verdict: 'native' | 'unread' | 'kept' | 'unclear' | 'more' }

/**
 * A reading in the shape of a borrowed, Chinese-derived one: for each kanji one
 * kana (きょ is one) and at most one of ん い う く き つ ち っ after it. Native
 * words of that shape exist (とき, まち) and count as borrowed here: the test
 * is used to be sure a reading is native, not that one is borrowed.
 */
const borrowed = (reading: string, kanji: number) => new RegExp(`^(?:[ぁ-ゖ][ゃゅょ]?[んいうくきつちっ]?){${kanji}}$`).test(reading)

/**
 * Whether the romaji gives a native word where the analysis read the borrowed
 * way. Each rule was measured on library songs before it was written here.
 */
function nativeOver(own: string, reading: string, kanji: number) {
  // One kanji read in two kana of which the second is く き つ ち may as well be a native word (ぬく of 温もり,
  // とき, まち): only きょく and its like, with a small ゃ ゅ ょ, are surely borrowed.
  if (kanji === 1 ? !/^[ぁ-ゖ](?:[ゃゅょ][んいうくきつちっ]?|[んいう])?$/.test(own) : !borrowed(own, kanji)) return false
  // A compound that keeps one half of its reading has only had the other kanji read another way (本音 as ほんおと).
  if (kanji > 1 && (reading.slice(0, 2) === own.slice(0, 2) || reading.slice(-2) === own.slice(-2))) return false
  if (!borrowed(reading, kanji)) return true
  // しゅ and こん can only be borrowed; one kana against them is a native word (手 as て, 場 as ば).
  if (kanji === 1) return /[ゃゅょ]|ん$/.test(own) && Array.from(reading).length === 1
  // A shorter word for a compound is its native name (他人 as ひと, 未来 as さき); another borrowed reading is as long.
  return Array.from(reading).length < Array.from(own).length
}

/**
 * The kana without voicing marks and with small kana written large: こえ and
 * ごえ are one reading said two ways, and ぎやく is ぎゃく spelled out kana by
 * kana ("gi ya ku"), not another reading.
 */
const evenly = (reading: string) => reading.normalize('NFD').replace(/\p{Mn}/gu, '').replace(/[ぁぃぅぇぉっゃゅょゎ]/g, small => String.fromCharCode(small.charCodeAt(0) + 1))

/**
 * Kanji that are read two ways in the same place, where the romaji is no
 * better a witness than the analysis: 何 (なに, なん), 様 (よう, さま) and 開
 * (開けて is あけて, and the converters write "hirakete").
 */
const TWO_WAYS = new Set(['何', '様', '開']) // i18n-ignore: kanji of lyrics, not interface text

/**
 * Every place where the romaji reads the kanji of one line otherwise than the
 * analysis. The kana and the Latin letters of the line must be spelled out by
 * the romaji, in order and completely; what stands between them belongs to
 * the kanji. Empty when the romaji is not this line (another line, another
 * wording, kana left in it), or when it reads the line the same.
 */
export function sungCandidatesOfLine(marked: string, romaji: string): SungCandidate[] {
  if (!marked.includes(READING_OPEN) && !HAN.test(marked)) return []
  if (!romaji.trim() || /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(romaji)) return []
  const segments = segmentsOf(marked)
  if (!segments) return []
  const groups = segments.flatMap(segment => 'group' in segment ? [segment.group] : [])
  if (!groups.length) return []
  const said = heard(romaji)
  const H = said.text
  // Far longer than a line of lyrics: not looked at.
  if (H.length >= 4096 || segments.length > 200) return []
  // Read the same from end to end: nothing to learn (the usual case).
  if (groups.every(group => group.own) && sound(segments.map(segment => 'group' in segment ? segment.group.own : segment.anchor.map(options => options[0]).join('')).join('')) === sound(H)) return []

  // The cheapest way to lay the segments over the romaji: [cost, where each segment ends].
  const memo = new Map<number, [number, number[]] | null>()
  const anchorEnds = (anchor: string[][], from: number) => {
    let ends = [from]
    for (const options of anchor) {
      const next = new Set<number>()
      for (const end of ends) for (const option of options) if (H.startsWith(option, end)) next.add(end + option.length)
      ends = [...next]
      if (!ends.length) break
    }
    return ends
  }
  const lay = (index: number, from: number): [number, number[]] | null => {
    if (index === segments.length) return from === H.length ? [0, []] : null
    const key = index * 4096 + from
    const known = memo.get(key)
    if (known !== undefined) return known
    const segment = segments[index]
    let best: [number, number[]] | null = null
    if ('anchor' in segment) {
      for (const end of anchorEnds(segment.anchor, from)) {
        const rest = lay(index + 1, end)
        if (rest && (!best || rest[0] < best[0])) best = [rest[0], [end, ...rest[1]]]
      }
    } else {
      const { own, text } = segment.group
      const longest = Math.min(H.length, from + Math.min(LETTERS_PER_GROUP, LETTERS_PER_KANJI * Array.from(text).length))
      for (let end = from + 1; end <= longest; end += 1) {
        const rest = lay(index + 1, end)
        if (!rest) continue
        const piece = H.slice(from, end)
        const cost = own && sound(own) === sound(piece) ? 0 : 2 + (own ? distance(own, piece) : 1)
        if (!best || rest[0] + cost < best[0]) best = [rest[0] + cost, [end, ...rest[1]]]
      }
    }
    memo.set(key, best)
    return best
  }
  const laid = lay(0, 0)
  if (!laid) return []

  // What the romaji says for each group that it reads otherwise.
  const heardAs: Array<{ group: Group; reading: string | null; letters: number; edge: boolean; touchesPrevious: boolean }> = []
  let from = 0, previousSegment: Segment | undefined
  for (const [index, segment] of segments.entries()) {
    const end = laid[1][index]
    if ('anchor' in segment) { from = end; previousSegment = segment; continue }
    const piece = H.slice(from, end)
    let reading: string | null = null
    if (!(segment.group.own && sound(segment.group.own) === sound(piece))) {
      // The words as the romaji spaces them: "ko n ya" is こんや, which "konya" alone would not say.
      const raw = said.plain.slice(said.from[from], said.from[end - 1] + 1)
      reading = raw.split(/\s+/).map(word => toHiragana(word.toLowerCase().replace(/[^a-z']/g, ''))).join('')
      // A small っ the line itself writes before the kanji is not part of their reading.
      if (previousSegment && 'anchor' in previousSegment && previousSegment.closes) reading = reading.replace(/^っ/, '')
    }
    heardAs.push({ group: segment.group, reading, letters: piece.length, edge: from === 0 || end === H.length, touchesPrevious: Boolean(previousSegment && 'group' in previousSegment) })
    from = end
    previousSegment = segment
  }
  const candidates: SungCandidate[] = []
  const line = rubyOfMarked(marked).map(part => part.text).join('')
  for (const [index, { group, reading, letters: spelledWith, edge, touchesPrevious }] of heardAs.entries()) {
    if (reading === null || reading === group.reading) continue
    const kanji = Array.from(group.text).length
    // The old attributive of a verb (晴るる, 冴ゆる), which the reading rules read by its stem: a converter reads the
    // modern verb into it ("hareruru").
    const follows = line.slice(group.at + group.text.length)
    const oldVerb = kanji === 1 && ((/^る/.test(follows) && reading === `${group.reading}れ`) || (/^ゆ/.test(follows) && reading === `${group.reading}え`))
    const before = touchesPrevious ? heardAs[index - 1] : undefined, after = heardAs[index + 1]?.touchesPrevious ? heardAs[index + 1] : undefined
    const verdict: SungCandidate['verdict'] = !KANA_ONLY.test(reading) || /^[ぁぃぅぇぉゃゅょゎっんー]/.test(reading) ? 'unclear'
      // More than kanji are read with, or their own reading with words before or after it: the romaji holds more than this line.
      : Array.from(reading).length > (kanji === 1 ? 5 : 3 * kanji + 1)
        // A reading is a few letters longer than the one it stands for (つるぎ for けん), not a word longer; at the
        // ends of the line, where a row that holds two lines has the other line's words, hardly longer at all.
        || (group.own && spelledWith - group.own.length > (edge ? LONGER_AT_THE_ENDS : LONGER))
        // Kanji without a reading have nothing to be longer than: at the ends of the line they take three kana each at most.
        || (!group.own && edge && Array.from(reading).length > 3 * kanji)
        || (group.reading && reading.length >= group.reading.length + 2 && (reading.startsWith(group.reading) || reading.endsWith(group.reading))) ? 'more'
      // Kanji side by side: where one reading ends is known only when the other is read as expected, and by more than a letter.
      : [before, after].some(beside => beside && (beside.reading !== null || beside.letters < 2)) ? 'unclear'
      // Their reading with one kana more: a particle or the next word's first sound, taken in.
      : group.reading.length >= 2 && reading.length > group.reading.length && (reading.startsWith(group.reading) || reading.endsWith(group.reading)) ? 'unclear'
      : !group.reading ? 'unread'
      : TWO_WAYS.has(group.text) || oldVerb || evenly(reading) === evenly(group.reading) ? 'kept'
      : nativeOver(group.reading, reading, kanji) ? 'native'
      : 'kept'
    candidates.push({ at: group.at, kanji: group.text, own: group.reading, reading, verdict })
  }
  return candidates
}

/**
 * The readings a line takes from the romaji that came with the song.
 *
 * The romaji of the lyric sources is not all written by ear: much of it comes
 * out of a converter that reads 遮った as "sha tta". Measured on the romaji of
 * 174 library songs, it is right against the analysis in one kind of place:
 * where the analysis read kanji the borrowed, Chinese-derived way (今 as こん,
 * 色 as しょく, 他人 as たにん) and the romaji gives a native word (いま, いろ,
 * ひと). The other way round the analysis is right, and between two native
 * readings (開けば: あけば or ひらけば) nothing says which. So a reading is
 * taken only there, and for kanji the analysis could not read at all.
 *
 * None from a line where the romaji holds more than the line (two lines of
 * the song in one row of romaji): its kanji would be given the other words.
 */
export function sungReadingsOfLine(marked: string, romaji: string): SungReading[] {
  const candidates = sungCandidatesOfLine(marked, romaji)
  if (candidates.some(candidate => candidate.verdict === 'more')) return []
  // Within what the dictionary job accepts for a line (electron/romanizer.ts).
  return candidates.filter(candidate => (candidate.verdict === 'unread' || candidate.verdict === 'native') && candidate.kanji.length <= 20 && candidate.reading.length <= 40)
    .slice(0, 60).map(candidate => [candidate.at, candidate.kanji, candidate.reading])
}

/** The marked line with the sung readings on the kanji they name; a reading whose kanji are not there as one stretch is left out. */
export function withSungReadings(marked: string, sung: readonly SungReading[] | undefined): string {
  if (!sung?.length) return marked
  let at = 0, line = ''
  for (const part of rubyOfMarked(marked)) {
    const here = sung.find(([start, kanji]) => start === at && kanji === part.text)
    if (here) line += `${READING_OPEN}${part.text}${READING_MID}${here[2]}${READING_CLOSE}`
    else if (part.reading) line += `${READING_OPEN}${part.text}${READING_MID}${part.reading}${READING_CLOSE}`
    else {
      // Kanji without a reading stand inside plain text.
      let inner = at
      for (const run of part.text.match(HAN_RUNS) ?? []) {
        const read = HAN.test(run) ? sung.find(([start, kanji]) => start === inner && kanji === run) : undefined
        line += read ? `${READING_OPEN}${run}${READING_MID}${read[2]}${READING_CLOSE}` : run
        inner += run.length
      }
    }
    at += part.text.length
  }
  return line
}

/**
 * What is left of a line's sung readings when the analysis reads the line as
 * `marked`. A reading was taken against the analysis of its day; the reading
 * rules have since learned words (騒めく, 愛おしい) and a reading kept from
 * then would now stand over a better one. It stands where it would be taken
 * again: on kanji the analysis still cannot read, and where the analysis still
 * reads the borrowed way and the reading is a native word.
 */
export function standingSungReadings(marked: string, sung: readonly SungReading[] | undefined): SungReading[] {
  if (!sung?.length) return []
  const own = new Map<string, string>()
  let at = 0
  for (const part of rubyOfMarked(marked)) {
    if (part.reading) own.set(`${at}:${part.text}`, part.reading)
    else {
      let inner = at
      for (const run of part.text.match(HAN_RUNS) ?? []) {
        if (HAN.test(run)) own.set(`${inner}:${run}`, '')
        inner += run.length
      }
    }
    at += part.text.length
  }
  return sung.filter(([start, kanji, reading]) => {
    const mine = own.get(`${start}:${kanji}`)
    // Kanji that are not there as one stretch take no reading anyway.
    if (mine === undefined) return false
    return mine === '' || (!TWO_WAYS.has(kanji) && evenly(mine) !== evenly(reading) && nativeOver(mine, reading, Array.from(kanji).length))
  })
}

/** The sung readings of a song, under the text of the line they belong to: a line that is sung again reads the same. */
export type SungReadings = Record<string, SungReading[]>

/** The readings kept for one line of the song. */
export const sungOfLine = (song: SungReadings | undefined, text: string): SungReading[] | undefined =>
  song && Object.prototype.hasOwnProperty.call(song, text) && Array.isArray(song[text]) ? song[text] : undefined

/**
 * The sung readings of a whole song: its lines, the same lines as the analysis
 * marked them, and the row of romaji that goes with each (none where the
 * romaji has no row for the line). A line sung several times has several rows:
 * a reading is kept when most of them give it, so one row that slipped to
 * another line does not decide for the others.
 */
export function sungReadingsOfSong(texts: readonly string[], marked: readonly string[], romaji: ReadonlyArray<string | undefined>): SungReadings {
  const lines = new Map<string, { rows: number; given: Map<string, { times: number; reading: SungReading }> }>()
  texts.forEach((text, index) => {
    const row = romaji[index]
    if (!row?.trim() || !marked[index]) return
    const line = lines.get(text) ?? { rows: 0, given: new Map() }
    lines.set(text, line)
    line.rows += 1
    for (const reading of sungReadingsOfLine(marked[index], row)) {
      const key = JSON.stringify(reading), known = line.given.get(key)
      if (known) known.times += 1
      else line.given.set(key, { times: 1, reading })
    }
  })
  const song: SungReadings = {}
  for (const [text, { rows, given }] of lines) {
    const kept = [...given.values()].filter(({ times }) => times * 2 > rows).map(({ reading }) => reading)
    if (kept.length) song[text] = kept
  }
  return song
}

/**
 * The line as the analysis is to read it for its romaji: the kanji that are
 * sung otherwise written in kana, the way a reading printed in the lyrics
 * (翅（はね）) already reaches it. The same line when nothing is sung otherwise.
 */
export function sungText(marked: string, sung: readonly SungReading[] | undefined): string {
  let at = 0, line = ''
  for (const part of rubyOfMarked(withSungReadings(marked, sung))) {
    const here = sung?.find(([start, kanji, reading]) => start === at && kanji === part.text && reading === part.reading)
    line += here ? here[2] : part.text
    at += part.text.length
  }
  return line
}
