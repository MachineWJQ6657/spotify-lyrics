import type { ListenedOffset, PlayOffset } from '../types'
import { awaitsConfirmation, CONFIRM_AGREE_MS } from './listen-confirmation'

/**
 * A saved listening result is checked again when a song is played under
 * conditions it has not been heard under (lib/play-conditions.ts): another
 * crossfade setting, picked instead of run into, or the crossfade setting
 * changed while it plays.
 *
 * What a check does with its result:
 * - it agrees with the saved one (within what two plays of one file differ by):
 *   the conditions are noted as known and nothing changes;
 * - it differs: the new offset is used for this play only. Seen a second time
 *   under the same conditions it is kept for those conditions, and plays under
 *   them use it from their start without listening;
 * - the crossfade setting changed during the play: whatever is measured holds
 *   for this play and is never saved. The first measurement of a song taken in
 *   such a play is not saved either.
 */
export const VERIFY_AGREE_MS = CONFIRM_AGREE_MS

const deltaOf = (listened: Pick<ListenedOffset, 'measuredDeltaMs' | 'offsetMs'>) => listened.measuredDeltaMs ?? listened.offsetMs
const without = (record: Record<string, number> | undefined, key: string) => {
  if (!record || !(key in record)) return record
  const rest = Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))
  return Object.keys(rest).length ? rest : undefined
}

/** Whether the saved result is known to hold, or to be replaced by another offset, under these conditions. */
export function knownUnder(listened: ListenedOffset, key: string): boolean {
  return listened.measuredUnder === key || Boolean(listened.conditions?.includes(key)) || Boolean(listened.byCondition?.[key])
}

/** The offset saved for plays under these conditions, when they measure differently from the song's usual one. */
export function conditionOffset(listened: ListenedOffset | null | undefined, timingKey: string, key: string): PlayOffset | undefined {
  const kept = listened?.state === 'decided' && listened.timingKey === timingKey ? listened.byCondition?.[key] : undefined
  return kept && { timingKey, offsetMs: kept.offsetMs, measuredDeltaMs: kept.measuredDeltaMs, because: 'conditions', savedFor: key }
}

/** Whether the song on now, already measured, is to be listened to again in this play. */
export function needsVerification(input: { listened: ListenedOffset | null | undefined; timingKey: string; key: string
  /** When the crossfade setting changed in this play (0: it did not), and when this play was last measured (0: not yet). */
  fadeChangedAt: number; measuredAt: number }): boolean {
  const { listened } = input
  if (!listened || listened.state !== 'decided' || listened.timingKey !== input.timingKey) return false
  if (input.fadeChangedAt && input.measuredAt < input.fadeChangedAt) return true
  return !input.measuredAt && !knownUnder(listened, input.key)
}

export interface ListenOutcome {
  /** What to save as the song's listening result; absent: leave what is saved. */
  save?: ListenedOffset
  /** The offset for this play only; `null` clears one; absent: leave it. */
  playOffset?: PlayOffset | null
}

/**
 * What a finished listening session means, given what was saved for the same
 * timeline (`saved`, any state), the conditions of the play and whether the
 * crossfade setting changed in it.
 */
export function settleListen(input: { saved: ListenedOffset | null | undefined; measured: ListenedOffset; key: string; fadeChanged: boolean
  /** The saved result was not measured in this play (a large one may be confirmed or replaced by this one). */
  confirmable: boolean }): ListenOutcome {
  const { saved, measured, key, fadeChanged } = input
  const base = saved && saved.state === 'decided' && saved.timingKey === measured.timingKey ? saved : undefined
  const forThisPlay = (because: PlayOffset['because']): PlayOffset => ({ timingKey: measured.timingKey, offsetMs: measured.offsetMs, measuredDeltaMs: measured.measuredDeltaMs, because })
  if (!base) {
    // A play the crossfade setting changed in says nothing lasting about the file.
    if (fadeChanged) return measured.state === 'decided' ? { playOffset: forThisPlay('fade-changed') } : {}
    return { save: { ...measured, measuredUnder: key }, playOffset: null }
  }
  // One play in which the lines could not be placed does not undo a measured file.
  if (measured.state !== 'decided') return {}
  const agrees = Math.abs(deltaOf(base) - deltaOf(measured)) <= VERIFY_AGREE_MS
  if (fadeChanged) return { playOffset: agrees ? null : forThisPlay('fade-changed') }
  if (agrees) {
    const next: ListenedOffset = { ...base, pending: without(base.pending, key) }
    if (!base.measuredUnder) next.measuredUnder = key
    else if (!knownUnder(base, key)) next.conditions = [...(base.conditions ?? []), key]
    if (awaitsConfirmation(base) && input.confirmable) next.confirmed = true
    if (next.pending === undefined) delete next.pending
    return { save: next, playOffset: null }
  }
  // A large offset that no second play has agreed with yet: the newer measurement replaces it (listen-confirmation.ts).
  if (awaitsConfirmation(base) && input.confirmable) return { save: { ...measured, measuredUnder: key }, playOffset: null }
  const seen = base.pending?.[key]
  if (seen !== undefined && Math.abs(seen - deltaOf(measured)) <= VERIFY_AGREE_MS) {
    const next: ListenedOffset = { ...base, byCondition: { ...base.byCondition, [key]: { offsetMs: measured.offsetMs, measuredDeltaMs: measured.measuredDeltaMs } }, pending: without(base.pending, key) }
    if (next.pending === undefined) delete next.pending
    return { save: next, playOffset: { ...forThisPlay('conditions'), savedFor: key } }
  }
  return { save: { ...base, pending: { ...base.pending, [key]: deltaOf(measured) } }, playOffset: forThisPlay('conditions') }
}
