import type { LyricsDocument } from '../types'
import { isUserOwnedTrack } from './user-tracks'

/**
 * A saved song whose lyrics no lookup stands behind any more, and that nothing ever confirmed.
 *
 * A lookup that finds nothing leaves a saved song alone: a service that is down or has dropped a song must not cost
 * the listener lyrics that were right. One kind of saved song is different. Its lyrics were a search result (an
 * entry picked by title, artist and length, not the exact record of the song), they were saved under older matching
 * rules as a weak match, and the rules of today find nothing for the song at all. That is what an entry of another song looks like
 * once the rule that let it in has been tightened (0.5.5: an entry whose title shares no writing with the playing
 * one used to pass on the artist and a length within 2.5 s). Such lyrics are withdrawn, unless something says they
 * belong to the song: the listener's hand on them, or the song's own audio (listening located their lines in it).
 *
 * A song withdrawn by mistake is looked up again each time it plays, so it returns with the first lookup that
 * finds it.
 */
export function isUnconfirmedSearchResult(document: LyricsDocument | null | undefined, revision: number): boolean {
  if (!document?.tracks.length || document.providerRevision === undefined || document.providerRevision >= revision) return false
  const original = document.tracks.find(track => track.kind === 'original')
  if (!original || !/搜索候选/.test(original.source ?? '')) return false // i18n-ignore: stored source label
  // The length of the matched entry is saved with a confident match only (usePlayback: 78 points and more). An
  // ordinary match by title stays: a lookup can find nothing for reasons that have nothing to do with it (a length
  // reported for a transition, a service answering with an empty list).
  if (document.sourceDurationMs) return false
  if (document.tracks.some(track => isUserOwnedTrack(track, document)) || document.userEditedTrackIds?.length) return false
  if (document.sourcePreference || document.translationPreference || document.offsetMs) return false
  if (document.listenedOffset || document.playOffset) return false
  return !Object.values(document.sourceTrials ?? {}).some(verdict => verdict === 'consistent' || verdict === 'inconsistent')
}
