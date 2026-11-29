import type { LyricLine, LyricTrack } from '../types'
import { isRomanizationOf } from './romaji-check'

/**
 * Does a row hold what its label says?
 *
 * Lyric sources fill their slots with whatever their contributors gave them:
 * a "romaji" that is a Vietnamese translation, a "Chinese translation" that is
 * the Japanese text again. What a source calls a row is a claim, and a row is
 * shown under a label only when its text bears the claim out:
 *
 * - romaji of a Japanese song reads like its lines (lib/romaji-check.ts);
 * - a Chinese translation is written in Chinese characters, without kana;
 * - an English translation is in Latin letters, and is not the romaji of the
 *   Japanese lines.
 *
 * `false` only on clear evidence; a row with too little text to judge passes.
 * Rows the listener imported, pasted or edited are theirs and are not judged
 * here (the caller leaves them out).
 */

const HAN = /\p{Script=Han}/u
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const HANGUL = /\p{Script=Hangul}/u
const LETTER = /\p{L}/u
const LATIN_ONLY = /^[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Thai}\p{Script=Arabic}]*$/u

/** Rows with any text, of those the share that passes `ok`; null with fewer than `least` rows. */
function shareOf(lines: readonly Pick<LyricLine, 'text'>[], ok: (text: string) => boolean, least = 4): number | null {
  const rows = lines.map(line => line.text.trim()).filter(text => LETTER.test(text))
  return rows.length < least ? null : rows.filter(ok).length / rows.length
}

/** Written in Chinese: Chinese characters and no kana or hangul. Latin words inside a line (names, English hooks) do not count against it. */
export function chineseShare(lines: readonly Pick<LyricLine, 'text'>[]): number | null {
  return shareOf(lines, text => HAN.test(text) && !KANA.test(text) && !HANGUL.test(text))
}

/** Written in Latin letters. */
export function latinShare(lines: readonly Pick<LyricLine, 'text'>[]): number | null {
  return shareOf(lines, text => LATIN_ONLY.test(text))
}

const verdicts = new WeakMap<LyricTrack, WeakMap<LyricTrack, boolean>>()

/** Whether `track` may be shown under its label beside `original`. Remembered per pair of tracks. */
export function trackFitsLabel(original: LyricTrack | undefined, track: LyricTrack): boolean {
  if (!original || track === original || track.kind === 'original' || track.kind === 'kana') return true
  let known = verdicts.get(track)
  if (!known) { known = new WeakMap(); verdicts.set(track, known) }
  let verdict = known.get(original)
  if (verdict === undefined) { verdict = judge(original, track); known.set(original, verdict) }
  return verdict
}

function judge(original: LyricTrack, track: LyricTrack): boolean {
  if (track.kind === 'romanization') {
    if (original.language !== 'ja') return true
    return isRomanizationOf(original.lines, track.lines) !== false
  }
  if (track.kind !== 'translation') return true
  if (track.language.startsWith('zh')) {
    const share = chineseShare(track.lines)
    return share === null || share >= .5
  }
  if (track.language === 'en') {
    const share = latinShare(track.lines)
    if (share !== null && share < .5) return false
    // Romaji in the place of an English translation.
    return !(original.language === 'ja' && isRomanizationOf(original.lines, track.lines) === true)
  }
  return true
}
