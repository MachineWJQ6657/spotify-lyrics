/**
 * When is a stretch of sound worth listening to?
 *
 * Listening calibration places the lines of the lyric file in what was
 * captured. A window of an intro or an instrumental break has no line to
 * place: running the recognizer on it costs a second of one processor core
 * and can only say "nothing yet". So a window is handed over only when the
 * lyric file has a line starting inside it, give or take the reach below (the
 * file may be off: that is what is being measured).
 *
 * The song decides when calibration happens, not the clock: a song with a
 * forty-second intro is first listened to as its singing starts, and a song
 * that starts singing at once is listened to at once.
 */

/** A file is rarely further off than this; one that is, is still caught by the windows around its other lines. */
export const LINE_REACH_MS = 4000

export interface WindowLine { startMs: number }

/**
 * Whether the window of sound from `startMs` to `endMs` (song positions) can
 * hold a line of the lyric file. `lines` are in the file's order.
 */
export function windowHasLines(lines: readonly WindowLine[], startMs: number, endMs: number, reachMs = LINE_REACH_MS): boolean {
  if (!(endMs > startMs)) return false
  const from = startMs - reachMs, to = endMs + reachMs
  // The lines are in order: a binary search for the first one at or after `from`.
  let low = 0, high = lines.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (lines[middle].startMs < from) low = middle + 1
    else high = middle
  }
  return low < lines.length && lines[low].startMs <= to
}

/** The song position at a moment, from a playback report (playing, and reported not long before). */
export function positionAt(playback: { positionMs: number; observedAtMs: number; isPlaying: boolean } | null | undefined, wallMs: number): number | null {
  if (!playback?.isPlaying || !Number.isFinite(playback.positionMs) || !Number.isFinite(playback.observedAtMs)) return null
  return playback.positionMs + (wallMs - playback.observedAtMs)
}
