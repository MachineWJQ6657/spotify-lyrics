/**
 * A Japanese line with its readings marked on the kanji they belong to, as the
 * analysis in the main process gives it (electron/japanese-romaji.ts, 'ruby'):
 * OPEN, the kanji, MID, their reading in hiragana, CLOSE; everything else of
 * the line stands as it is written. The marks are private-use characters.
 *
 * Both ways of showing kana come from it: the readings in place of the kanji
 * are the kana row, the readings over the kanji are furigana.
 */
export const READING_OPEN = '\ue000', READING_MID = '\ue001', READING_CLOSE = '\ue002'
const MARKED = /\ue000([^\ue000\ue001\ue002]*)\ue001([^\ue000\ue001\ue002]*)\ue002/g

/** The line written in kana: each reading in place of its kanji. */
export const kanaOfMarked = (marked: string) => marked.replace(MARKED, '$2')

/** The line as it is written: the kanji without their readings. */
export const textOfMarked = (marked: string) => marked.replace(MARKED, '$1')

/**
 * A stretch of a line: text, with the reading that goes over it when it is kanji.
 * In a line timed word by word, `words` is the stretch in the pieces that light
 * up one after another (lib/kana-row.ts, `rubyOverWords`).
 */
export interface RubyPart { text: string; reading?: string; words?: Array<{ text: string; startMs: number }> }

/** The line in stretches, kanji with their readings; no stretch has a reading when the line has no kanji that could be read. */
export function rubyOfMarked(marked: string): RubyPart[] {
  const parts: RubyPart[] = []
  let at = 0
  for (const match of marked.matchAll(MARKED)) {
    if (match.index > at) parts.push({ text: marked.slice(at, match.index) })
    parts.push(match[2] ? { text: match[1], reading: match[2] } : { text: match[1] })
    at = match.index + match[0].length
  }
  if (at < marked.length) parts.push({ text: marked.slice(at) })
  return parts
}
