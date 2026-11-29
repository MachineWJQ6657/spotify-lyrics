import type { LyricLine } from '../types'

/**
 * The colour that runs through the line being sung on the desktop lyrics.
 *
 * The lyrics here are timed by the line, not by the word, so the sweep is even
 * over the time the line has: from its start to the next line (or its own end),
 * but never slower than a line of its length is sung at, or a line before an
 * interlude would crawl for half a minute.
 *
 * It moves in steps. Every frame of the transparent lyrics window is copied
 * back from the GPU, so a smooth sweep would cost a frame per screen refresh
 * for as long as music plays; ten steps a second are ten frames.
 */
export interface LineSweep { durationMs: number; elapsedMs: number; steps: number }

export const SWEEP_STEPS_PER_SECOND = 10
const SHORTEST_MS = 600
/** The longest a line is given: a breath, and so much for each character. */
const sungWithin = (characters: number) => 1500 + characters * 450

export function lineSweep(lines: readonly LyricLine[], index: number, positionMs: number): LineSweep | undefined {
  const line = lines[index]
  if (!line || !line.text.trim()) return undefined
  const until = Math.min(line.endMs ?? Number.POSITIVE_INFINITY, lines[index + 1]?.startMs ?? Number.POSITIVE_INFINITY)
  const characters = [...line.text.replace(/\s+/g, '')].length
  const longest = sungWithin(characters)
  const given = Number.isFinite(until) && until > line.startMs ? until - line.startMs : longest
  const durationMs = Math.round(Math.max(SHORTEST_MS, Math.min(given, longest)))
  return {
    durationMs,
    elapsedMs: Math.round(Math.max(0, Math.min(durationMs, positionMs - line.startMs))),
    steps: Math.max(1, Math.round(durationMs / 1000 * SWEEP_STEPS_PER_SECOND))
  }
}
