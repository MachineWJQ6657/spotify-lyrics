import { Fragment } from 'react'
import type { RubyPart } from '../lib/reading-marks'

/** A lyric line with furigana: each reading over the kanji it belongs to. */
export function RubyText({ parts }: { parts: readonly RubyPart[] }) {
  return <>{parts.map((part, index) => part.reading
    ? <ruby key={index}>{part.text}<rt>{part.reading}</rt></ruby>
    : <Fragment key={index}>{part.text}</Fragment>)}</>
}
