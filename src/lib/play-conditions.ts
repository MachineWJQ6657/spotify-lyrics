import { fadeMemory, fadeTrimOfDrop } from './fade-trim'
import { onMac } from './platform'

/**
 * How the song on now is being played, as far as it matters for lyric timing.
 *
 * A listening calibration says how far a lyric file is off the audio. It is
 * measured through Spotify's playback position, and that position is not
 * always the same distance from the audio: after the crossfade setting was
 * changed in the middle of a song it ran 4.2 s ahead until the song ended
 * (measured 2026-11-22). So a measurement is kept together with the conditions
 * it was taken under, and a play under other conditions is listened to again
 * (lib/listen-verification.ts). The conditions:
 *
 * - the crossfade time Spotify is set to (0 when off), as last learned
 *   (lib/fade-trim.ts);
 * - how the song began: the previous one ran into it, or it was picked
 *   (a click, next/previous, a restart from the top).
 *
 * And one event: the crossfade setting changed while this song was playing.
 * It shows in the length Spotify reports for the song: it gets longer by the
 * crossfade time (turned off), or shorter at a moment a picked song's ordinary
 * shortening (about five seconds in) cannot explain (turned on, or changed).
 * A wrong guess costs one extra listen, which then agrees with what is saved.
 */

interface Reported {
  track: { id?: string; durationMs: number } | null
  positionMs: number
  isPlaying?: boolean
  playbackSource?: string
  fadeTrimMs?: number
  enteredAtEnd?: boolean
}

export interface PlayState {
  trackId: string
  /** Counts plays: another song, or this one started again from the top. */
  serial: number
  enteredAtEnd: boolean
  local: boolean
  /** When the crossfade setting was seen to change during this play; 0 when it was not. */
  fadeChangedAt: number
}

/** A song restarted: it was this far in and is now back near the top. */
const WAS_IN_MS = 15_000, NEAR_TOP_MS = 3000
/** A picked song's ordinary shortening comes about five seconds in; this much later it is something else. */
const ORDINARY_DROP_WITHIN_MS = 12_000
/** The lengths of two songs can be mixed up for a moment where one follows the other. */
const BOUNDARY_MS = 3000

let play: (PlayState & { firstSeenAt: number; durationMs: number; fadeTrimMs: number; lastPositionMs: number }) | null = null
let serial = 0
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(listener => listener())

/** Told of every playback report as the player gives it (before the store evens out its length). */
export function notePlayback(reported: Reported | null, now = Date.now()): void {
  const track = reported?.track
  if (!reported || !track) return
  const trackId = track.id ?? ''
  const restarted = play?.trackId === trackId && play.lastPositionMs >= WAS_IN_MS && reported.positionMs < NEAR_TOP_MS
  if (!play || play.trackId !== trackId || restarted) {
    const ranOut = restarted && play!.durationMs > 0 && play!.lastPositionMs >= play!.durationMs - 2500
    play = { trackId, serial: ++serial, local: reported.playbackSource === 'local', enteredAtEnd: restarted ? ranOut : reported.enteredAtEnd === true,
      fadeChangedAt: 0, firstSeenAt: now, durationMs: track.durationMs, fadeTrimMs: reported.fadeTrimMs ?? 0, lastPositionMs: reported.positionMs }
    changed()
    return
  }
  const age = now - play.firstSeenAt
  let fadeChanged = false
  if (play.local && age >= BOUNDARY_MS) {
    // Longer by a crossfade time: the crossfade was turned off (or shortened).
    if (track.durationMs > play.durationMs && fadeTrimOfDrop(track.durationMs, play.durationMs)) fadeChanged = true
    // Shortened where a picked song's ordinary shortening is long over, or in a song that began already short.
    const trimMs = reported.fadeTrimMs ?? 0
    if (trimMs && trimMs !== play.fadeTrimMs && (play.enteredAtEnd || age >= ORDINARY_DROP_WITHIN_MS)) fadeChanged = true
  }
  play.durationMs = track.durationMs
  play.fadeTrimMs = reported.fadeTrimMs ?? play.fadeTrimMs
  play.lastPositionMs = reported.positionMs
  if (reported.enteredAtEnd === true && !play.enteredAtEnd && age < BOUNDARY_MS) { play.enteredAtEnd = true; changed() }
  if (fadeChanged) { play.fadeChangedAt = now; changed() }
}

export function playState(): PlayState | null {
  return play && { trackId: play.trackId, serial: play.serial, enteredAtEnd: play.enteredAtEnd, local: play.local, fadeChangedAt: play.fadeChangedAt }
}


/**
 * The conditions of a play as a short key: "f7e" is a 7 s crossfade and a song
 * the previous one ran into, "f0p" no crossfade and a picked song, "w" playback
 * followed through the Web API (no crossfade is seen there).
 *
 * On a Mac the keys of the Spotify app begin with "m" ("mf0p"): the position comes from another source there and
 * the sound takes another way out, so its distance from the audio is not known to be the one measured on Windows.
 * A library brought over from the other system is therefore heard again once, and each system keeps its own result.
 */
export function conditionsKey(state: Pick<PlayState, 'enteredAtEnd' | 'local'> | null, fade = fadeMemory(), mac = onMac()): string {
  if (!state?.local) return 'w'
  const seconds = fade.on === true ? Math.round(fade.trimMs / 1000) : 0
  return `${mac ? 'm' : ''}f${seconds}${state.enteredAtEnd ? 'e' : 'p'}`
}

/** Called when a play begins, its beginning becomes known, or the crossfade setting changes in it. */
export function subscribePlayConditions(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** QA and tests: as if the crossfade setting had just changed in the song on now. */
export function markFadeChanged(now = Date.now()): boolean {
  if (!play) return false
  play.fadeChangedAt = now
  changed()
  return true
}

/** Test seam. */
export function resetPlayConditions() { play = null; serial = 0 }
