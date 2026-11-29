import type { LyricsDocument, LyricTrack } from '../types'
import { kanaOfMarked, rubyOfMarked } from './reading-marks'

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
 * The document as it is shown with furigana: each line of the original carries
 * its stretches and the readings over them. A line keeps its plain text when
 * it has no kanji to read, is timed word by word (its words are drawn one by
 * one), or prints its readings itself (翅（はね）: the analysis took the
 * brackets for the reading, so what it read is no longer the line).
 */
export function withFurigana(document: LyricsDocument, original: LyricTrack, readings: readonly string[]): LyricsDocument {
  if (readings.length !== original.lines.length) return document
  let any = false
  const lines = original.lines.map((line, index) => {
    if (line.words?.length) return line
    const ruby = rubyOfMarked(readings[index] ?? '')
    if (!ruby.some(part => part.reading) || ruby.map(part => part.text).join('') !== analysed(line.text)) return line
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
