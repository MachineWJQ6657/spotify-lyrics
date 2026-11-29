import type { LyricsDocument, LyricTrack, LyricWord } from '../types'
import { kanaOfMarked, rubyOfMarked, type RubyPart } from './reading-marks'

/**
 * The kana row: a Japanese lyric line as it is written in kana, shown under
 * the line like romaji. It is made from the original each time a song is shown
 * (the main process analyses the lines, see electron/romanizer.ts) and is not
 * part of the saved document: nothing to migrate, nothing a lookup can lose.
 *
 * The readings arrive marked on their kanji (lib/reading-marks.ts). Shown as a
 * row, they stand in place of the kanji; shown as furigana (`withFurigana`),
 * they go over the kanji of the line itself and there is no row.
 */
export const KANA_LANGUAGE = 'kana'

/** The Japanese original a kana row can be made for, when the listener asked for one. */
export function kanaSource(document: LyricsDocument | null | undefined, enabled: readonly string[]): LyricTrack | undefined {
  if (!document || document.untimedOriginal || !enabled.includes(KANA_LANGUAGE)) return undefined
  const original = document.tracks.find(track => track.kind === 'original')
  return original?.language === 'ja' && original.lines.length ? original : undefined
}

/** What the analysis is asked for: exactly the texts a romaji request sends, so both are answered by one analysis. */
export const kanaRequest = (original: LyricTrack) => original.lines.map(line => line.text)

const compact = (text: string) => text.replace(/\s+/g, '')

/**
 * The row for each line of the original, on the original's own times. A line
 * that reads the same in kana (no kanji in it) gets no row: it would only
 * repeat the line above it. Null when no line of the song differs.
 */
export function kanaTrack(original: LyricTrack, readings: readonly string[]): LyricTrack | null {
  if (readings.length !== original.lines.length) return null
  const lines = original.lines.map((line, index) => {
    const reading = kanaOfMarked(readings[index] ?? '').replace(/\s+/g, ' ').trim()
    return { startMs: line.startMs, endMs: line.endMs, text: reading && compact(reading) !== compact(line.text) ? reading : '' }
  })
  if (!lines.some(line => line.text)) return null
  return { id: `${original.id}-kana`, language: KANA_LANGUAGE, label: 'かな', kind: 'kana', source: 'Kuromoji', lines } // i18n-ignore: a track label in its own script
}

/** What the analysis reads: look-alike radical characters are the kanji they stand for, and the ends are trimmed. */
const analysed = (text: string) => text.replace(/[\u2e80-\u2fdf]/g, character => character.normalize('NFKC')).trim()

/**
 * The stretches of a line that is timed word by word, each in the pieces of
 * the words it is made of, so the line still lights up as it is sung. The
 * words are what such a line draws, and they stay exactly as they are: a
 * reading that belongs to kanji of two words (今|日 sung as two) stands over
 * both, and a word that holds more than one stretch (夜の) is drawn in as many
 * pieces with the one time. Null when the words do not spell what was
 * analysed; spaces do not count, the two texts keep them differently.
 */
export function rubyOverWords(ruby: readonly RubyPart[], words: readonly LyricWord[]): RubyPart[] | null {
  const read = ruby.flatMap((part, index) => Array.from(part.text, character => ({ character, part: index })))
  const stretches: Array<{ from: number; text: string; reading?: string; pieces: Array<{ text: string; startMs: number; word: number }> }> = []
  let at = 0
  for (const [word, { text, startMs }] of words.entries()) for (const character of text) {
    const written = analysed(character)
    // A space only the analysed text has is not drawn.
    while (written && at < read.length && !read[at].character.trim()) at += 1
    const next = read.at(at), last = stretches.at(-1)
    let from: number
    if (next && (written ? next.character === written : !next.character.trim())) { from = next.part; at += 1 }
    // A space only the words have stays where it is drawn: in the stretch it stands in, or between two stretches.
    else if (!written) from = last && (!last.reading || next?.part === last.from) ? last.from : -1
    else return null
    const stretch = last && last.from === from ? last : { from, text: '', reading: from < 0 ? undefined : ruby[from].reading, pieces: [] }
    if (stretch !== last) stretches.push(stretch)
    stretch.text += character
    const piece = stretch.pieces.at(-1)
    if (piece?.word === word) piece.text += character
    else stretch.pieces.push({ text: character, startMs, word })
  }
  if (read.slice(at).some(({ character }) => character.trim())) return null
  return stretches.map(({ text, reading, pieces }) => ({ text, ...(reading ? { reading } : {}), words: pieces.map(piece => ({ text: piece.text, startMs: piece.startMs })) }))
}

/**
 * The document as it is shown with furigana: each line of the original carries
 * its stretches and the readings over them; a line timed word by word carries
 * them in the pieces of its words (`rubyOverWords`). A line keeps what it
 * draws now when it has no kanji to read, or prints its readings itself
 * (翅（はね）: the analysis took the brackets for the reading, so what it read
 * is no longer the line).
 */
export function withFurigana(document: LyricsDocument, original: LyricTrack, readings: readonly string[]): LyricsDocument {
  if (readings.length !== original.lines.length) return document
  let any = false
  const lines = original.lines.map((line, index) => {
    const read = rubyOfMarked(readings[index] ?? '')
    if (!read.some(part => part.reading)) return line
    const ruby = line.words?.length ? rubyOverWords(read, line.words) : read.map(part => part.text).join('') === analysed(line.text) ? read : null
    if (!ruby) return line
    any = true
    return { ...line, ruby }
  })
  if (!any) return document
  return { ...document, tracks: document.tracks.filter(track => track.kind !== 'kana').map(track => track === original ? { ...original, lines } : track) }
}

/** A row that was shown: the song, the texts it was made for and their readings. */
export interface ShownKana { trackId: string; texts: readonly string[]; readings: readonly string[] }

/**
 * Readings to show while new ones are on their way for another text of the
 * same song (a line edited in the editor): the lines that did not change keep
 * theirs, a changed line has none for the moment. Only when the song has as
 * many lines as before; a line added or removed moves every row after it.
 */
export function keptKanaReadings(shown: ShownKana | null, trackId: string, texts: readonly string[]): string[] | undefined {
  if (!shown || !trackId || shown.trackId !== trackId || shown.texts.length !== texts.length) return undefined
  return texts.map((text, index) => text === shown.texts[index] ? shown.readings[index] ?? '' : '')
}

/** The document as it is shown: with the kana row next to the tracks it has. */
export function withKanaTrack(document: LyricsDocument, track: LyricTrack): LyricsDocument {
  return { ...document, tracks: [...document.tracks.filter(item => item.kind !== 'kana'), track] }
}
