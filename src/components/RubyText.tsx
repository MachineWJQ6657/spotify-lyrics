import { Fragment } from 'react'
import type { RubyPart } from '../lib/reading-marks'

/**
 * A lyric line with furigana: each reading over the kanji it belongs to. In a
 * line timed word by word the stretches come in the pieces of its words, and
 * a piece is marked as sung from its time on, like the words of a line without
 * readings.
 */
export function RubyText({ parts, positionMs = 0 }: { parts: readonly RubyPart[]; positionMs?: number }) {
  return <>{parts.map((part, index) => {
    const body = part.words
      ? part.words.map((word, wordIndex) => <span className={positionMs >= word.startMs ? 'sung' : ''} key={wordIndex}>{word.text}</span>)
      : part.text
    return part.reading ? <ruby key={index}>{body}<rt>{part.reading}</rt></ruby> : <Fragment key={index}>{body}</Fragment>
  })}</>
}
