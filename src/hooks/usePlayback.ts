import { isRomanizationOf } from '../lib/romaji-check'
import { useEffect, useState } from 'react'
import { useAppStore } from '../store/useAppStore'
import { alignSecondaryTrack, detectLyricsLanguage, makeRomanizedTrack, makeTrack } from '../lib/lyrics'
import { standingSungReadings, sungOfLine, sungReadingsOfSong, type SungReadings } from '../lib/sung-readings'
import type { LyricTrack, LyricsDocument, PlaybackSnapshot } from '../types'
import { isUserOwnedTrack } from '../lib/user-tracks'
import { isUnconfirmedSearchResult } from '../lib/unconfirmed-search-result'

const containsJapanese = (value: string) => /[\u3040-\u30ff\u3400-\u9fff]/.test(value)
// Revision 28 rechecks edition identity and monotonic supplemental alignment,
// and replaces automatic local-* tracks previously mistaken for user imports.
// Revision 27 lets a three-source timing quorum reject a globally shifted
// exact-metadata timeline and keeps partial provider generations retryable.
// Revision 26 adds a conservative artist/duration fallback for Spotify titles
// localized into a different script. Revision 25 rejects impossible recording-duration matches. Revision 24
// invalidated exact-provider timelines that silently omitted short repeated
// outro refrains; revision 23 covered translated rewrites and collaboration
// releases whose producer credit exists only in album aliases.
// Revision 38 rejects namesakes with conflicting artists and unrelated same-
// script titles that formerly entered a wide quality pool after long gaps.
// Revision 39 re-aligns translations across furigana, transcription variants,
// split/merged rows and interlude rows, and borrows a missing NetEase
// translation from a proven sibling entry of the same recording.
// Revision 40 verifies romanized titles against native kana and treats a
// disagreeing NetEase namesake as a miss for the lyric-text translation lookup.
// Revision 41 stages LRCLIB lookups and asks Kugou's lyric keyword search.
// Revision 42 prefers an equivalent, complete, same-clock NetEase timeline
// over a denser search-hit file, keeping its own translation rows.
// Revision 43 drops a timeline that two agreeing providers prove is shifted,
// instead of only reopening the quality race (where it could still win).
// Revision 44 re-aligns translations after the fifth review: a grouping must
// explain a row better than its own match, merged rows keep their translations,
// one long interlude admits only the same song, and a NetEase entry counts once.
// Revision 45: an unmatched provider row takes the free displayed row with
// identical words, and merged translation rows go to the nearer row start.
// Revision 46 fills untranslated rows from identical words (another row, another
// entry of the song), pairs rows spelled differently in the same place, and no
// longer counts staff credits as lyric rows when choosing the original.
// Revision 47: the automatic translation follows the provider of the timeline.
// Revision 48 asks QQ Music as well: saved songs are looked up once more, so that its rows of the source menu are known.
// Revision 49: an entry under another title of the artist is the song only on its album or on the recording's own
// length, a file listed several times by one provider is one witness, and a file for a shorter cut gives way to the
// complete one. Saved songs are looked up once more; a search result nothing confirmed goes when nothing is found.
// Revision 50: an English title is no longer read as romanized Japanese for having two consonants in a row, the
// recording's own length means within a hundredth of a second, and Chinese names are compared in one writing by
// every provider. Saved songs are looked up once more.
const LYRICS_PROVIDER_REVISION = 50
/**
 * Raised when translation matching learns to find more (0.4.68: entries of
 * another length with the same words). A saved song without a Chinese
 * translation is looked up once more at each new value; songs that have one,
 * Chinese songs and the user's own lyrics stay on the cached path, so this
 * does not re-fetch the whole library the way a provider revision would.
 */
export const TRANSLATION_RECHECK_REVISION = 1
export function needsTranslationRecheck(document: LyricsDocument): boolean {
  if (document.untimedOriginal || document.instrumental) return false
  const original = document.tracks.find(track => track.kind === 'original')
  if (!original || original.language.startsWith('zh') || isUserOwnedTrack(original, document)) return false
  if (document.tracks.some(track => track.kind === 'translation' && track.language.startsWith('zh'))) return false
  return document.translationRecheck !== TRANSLATION_RECHECK_REVISION
}
// A lookup whose answer was dropped because the document changed meanwhile is
// run again, at most three times per song in half a minute.
const discardedReruns = new Map<string, { count: number; since: number }>()
export function mayRerunDiscardedLookup(trackId: string, now = Date.now()) {
  const entry = discardedReruns.get(trackId)
  if (!entry || now - entry.since > 30_000) {
    if (discardedReruns.size >= 50) discardedReruns.delete(discardedReruns.keys().next().value!)
    discardedReruns.set(trackId, { count: 1, since: now })
    return true
  }
  if (entry.count >= 3) return false
  entry.count += 1
  return true
}
// Songs already looked up again in this run: a lookup that ends without a
// committed document (a definitive miss keeps the saved copy) is not repeated on every play.
const translationRechecked = new Set<string>()
/** Romaji made here, or completed here from a source's: its lines are the analysis, not what the source wrote. */
const isGeneratedRomanization = (romanization: LyricTrack) => romanization.generatedRomanizationRevision !== undefined
  || /Kuroshiro|Kuromoji|自动补全/i.test(romanization.source)
/**
 * A song saved before 0.4.92 whose romaji came from a lyric source and was
 * written anew here: what the source's romaji said about how the kanji are
 * sung (lib/sung-readings.ts) went with it. Such a song is looked up once
 * more, the next time it plays; the lookup leaves `sungReadings` on the track
 * (empty when the source reads the song as the analysis does), so this asks
 * once. The user's own lyrics and romaji are not looked up for it.
 */
export function needsSungReadings(document: LyricsDocument): boolean {
  if (document.untimedOriginal || document.instrumental) return false
  const original = document.tracks.find(track => track.kind === 'original')
  const romanization = document.tracks.find(track => track.kind === 'romanization')
  if (original?.language !== 'ja' || !romanization || isUserOwnedTrack(original, document) || isUserOwnedTrack(romanization, document)) return false
  return /罗马音/.test(romanization.source) && /自动补全/.test(romanization.source) && romanization.sungReadings === undefined
}
const sungRechecked = new Set<string>()
// Separate from provider timing/content: repair old generated readings without
// refetching correct originals/translations or overwriting provider romaji.
// Revision 2: reading-based long vowels (taiyou), number+counter compounds
// (hitori), the 々 iteration mark and a few standalone kanji readings.
// Revision 3: lexicalized wa (jitsuwa), loanword digraphs (fa/ti/du/vi),
// common lyric readings (harukaze, karada, kemono) and no raw kanji in romaji.
// Revision 4: nan before the particle te, figures with 人 and 月 (hitori, 8 gatsu),
// kimi at the start of a phrase, radical look-alike characters read as their kanji;
// the kana row is made by the same rules, so the two rows agree.
export const ROMANIZATION_REVISION = 5
// Maps a provider context to the retry token of its one allowed automatic
// recovery generation. Token ownership prevents a stale async continuation
// from clearing (or re-arming) a newer generation's guard.
const transientRetryTokens = new Map<string, number>()
const lastRequestRetryTokenByTrack = new Map<string, number>()

export interface ProviderRequestIdentity {
  trackId: string
  durationBucket: number
  providerContext: string
  retryToken: number
}

export function lyricsProviderContext(connected: boolean, spotifyTrackId: string | undefined, durationBucket: number) {
  return `${connected ? 'spotify-oauth' : 'community'}:${connected ? spotifyTrackId ?? '' : ''}:${durationBucket}`
}

export function providerRequestMatches(request: ProviderRequestIdentity, current: ProviderRequestIdentity | null) {
  return Boolean(current
    && current.trackId === request.trackId
    && current.durationBucket === request.durationBucket
    && current.providerContext === request.providerContext
    && current.retryToken === request.retryToken)
}

export function shouldBypassProviderCache(previousRetryToken: number | undefined, currentRetryToken: number) {
  return previousRetryToken !== undefined && currentRetryToken > previousRetryToken
}

export { isUserOwnedTrack }

export function mergeUserEditedTracks(providerTracks: LyricTrack[], baseline?: LyricsDocument | null) {
  if (!baseline?.tracks.length) return providerTracks
  // A user-owned track without a single line (a file without timestamps,
  // imported by a version that accepted it) protects nothing: as an empty
  // "original" it displaced the provider's lyrics on every lookup.
  const preserved = baseline.tracks.filter(track => isUserOwnedTrack(track, baseline) && track.lines.length > 0)
  if (!preserved.length) return providerTracks
  const conflicts = new Set(preserved.map(track => `${track.kind}\0${track.language}`))
  return [...providerTracks.filter(track => !(track.kind === 'original' && preserved.some(item => item.kind === 'original'))
    && !conflicts.has(`${track.kind}\0${track.language}`)), ...preserved]
}

/** Partial provider responses must use the same calibration as final results. */
export function preserveLyricsCalibration(document: LyricsDocument, baseline?: LyricsDocument | null): LyricsDocument {
  if (baseline?.trackId !== document.trackId) return document
  // A listened offset carries its own timing key, so keeping it is safe even
  // when the provider returns a different file: it simply stops applying.
  return {
    ...document,
    ...(baseline.offsetMs != null ? { offsetMs: baseline.offsetMs } : {}),
    ...(baseline.listenedOffset ? { listenedOffset: baseline.listenedOffset } : {})
  }
}

/** Carries edit ownership only for tracks that survived the provider merge. */
export function preservedUserEditedTrackIds(tracks: LyricTrack[], baseline?: LyricsDocument | null) {
  if (!baseline?.userEditedTrackIds?.length) return undefined
  const retainedTrackIds = new Set(tracks.map(track => track.id))
  const retainedEdits = baseline.userEditedTrackIds.filter(trackId => retainedTrackIds.has(trackId))
  return retainedEdits.length ? retainedEdits : undefined
}
const needsRomanizationRepair = (value: string) => {
  if (containsJapanese(value)) return true
  const tokens = value.trim().split(/\s+/).filter(Boolean)
  return (tokens.length >= 5 && tokens.filter(token => /^[a-z]$/i.test(token)).length >= 2) || (tokens.length === 1 && tokens[0].length > 20)
}

/** A row a source gave as romaji whose text is not the romaji of the Japanese lines (lib/romaji-check.ts). */
export function isForeignRomanization(original: LyricTrack, romanization: LyricTrack | undefined) {
  return Boolean(romanization && original.language === 'ja' && !isGeneratedRomanization(romanization) && isRomanizationOf(original.lines, romanization.lines) === false)
}

export function romanizationNeedsRepair(original: LyricTrack, romanization?: LyricTrack) {
  if (!romanization?.lines.length || !original.lines.length) return true
  if (isGeneratedRomanization(romanization) && romanization.generatedRomanizationRevision !== ROMANIZATION_REVISION) return true
  // A source's row that does not read like the lines is no romaji (a translation in its place): make it here.
  if (isForeignRomanization(original, romanization)) return true
  const covered = matchedSupplementalLineCount(original, romanization, 1600)
  return covered / original.lines.length < .96 || romanization.lines.some(line => needsRomanizationRepair(line.text)
    || line.words?.some(word => needsRomanizationRepair(word.text)))
}

/**
 * Counts a monotonic one-to-one timestamp alignment. Independent nearest-line
 * checks let one sparse romanization row falsely "cover" several rapid source
 * rows, which is exactly how half-complete provider tracks escaped repair.
 */
export function matchedSupplementalLineCount(original: LyricTrack, supplemental: LyricTrack, toleranceMs: number) {
  let cursor = 0
  let matched = 0
  for (const sourceLine of original.lines) {
    while (cursor < supplemental.lines.length && supplemental.lines[cursor].startMs < sourceLine.startMs - toleranceMs) cursor += 1
    let bestIndex = -1
    let bestDistance = Number.POSITIVE_INFINITY
    for (let index = cursor; index < supplemental.lines.length; index += 1) {
      const candidate = supplemental.lines[index]
      if (candidate.startMs > sourceLine.startMs + toleranceMs) break
      const distance = Math.abs(candidate.startMs - sourceLine.startMs)
      if (distance < bestDistance) {
        bestIndex = index
        bestDistance = distance
      }
    }
    if (bestIndex < 0) continue
    matched += 1
    cursor = bestIndex + 1
  }
  return matched
}

/**
 * SMTC can publish a new title one event before its timeline end arrives. A
 * zero-duration provider request cannot be usefully version-matched and may
 * finish after the real request, so wait for the first positive duration.
 */
export function providerDurationBucket(durationMs: number | undefined, playbackSource?: PlaybackSnapshot['playbackSource'], transitionResolved?: boolean) {
  // Do not make network latency wait for Spotify's private transition-state
  // reader. A positive SMTC duration may begin the existing 320ms coalescing
  // window while transition discovery continues. If title/duration ownership
  // changes, trackId or this bucket changes and cancels the stale renderer
  // request; a newly discovered sourceDuration uses a different provider key.
  // Keep the parameters for the pure regression API and future source-specific
  // policy even though readiness now depends only on a usable duration.
  void playbackSource
  void transitionResolved
  if (!Number.isFinite(durationMs) || !durationMs || durationMs <= 0) return undefined
  return Math.max(2000, Math.round(durationMs / 2000) * 2000)
}

export function effectiveProviderDurationBucket(durationMs: number | undefined, allowDurationless: boolean, playbackSource?: PlaybackSnapshot['playbackSource'], transitionResolved?: boolean) {
  return providerDurationBucket(durationMs, playbackSource, transitionResolved) ?? (allowDurationless ? 0 : undefined)
}

/**
 * What a lyric source's own romaji says about how kanji of the song are sung,
 * read off before that romaji is replaced by the romaji made here. Undefined
 * when the readings of the lines cannot be had now (the song then keeps the
 * source's romaji and is completed the next time it is shown).
 */
async function sungReadingsFrom(original: LyricTrack, provided: LyricTrack, texts: string[]): Promise<SungReadings | undefined> {
  const ask = window.syllable.lyrics.readings
  if (!ask) return undefined
  // The romaji just made came out of the same analysis: the marked lines are remembered, no second dictionary.
  const marked = await ask(texts)
  if (!Array.isArray(marked) || marked.length !== texts.length) throw new Error('readings')
  return sungReadingsOfSong(texts, marked, alignSecondaryTrack(original.lines, provided.lines).map(row => row?.text))
}

/**
 * The sung readings a song already has, without those the reading rules have
 * made needless since they were taken (see standingSungReadings). As they are
 * where this build has no way to ask for the readings of the lines; an answer
 * that fails or is not one line for each throws, and the song is completed the
 * next time it is shown.
 */
async function sungReadingsStanding(texts: string[], sung: SungReadings | undefined): Promise<SungReadings | undefined> {
  const ask = window.syllable.lyrics.readings
  if (!sung || !ask || !texts.some(text => sungOfLine(sung, text)?.length)) return sung
  const marked = await ask(texts)
  if (!Array.isArray(marked) || marked.length !== texts.length) throw new Error('readings')
  const standing: SungReadings = {}
  texts.forEach((text, index) => {
    const kept = standingSungReadings(marked[index], sungOfLine(sung, text))
    if (kept.length) standing[text] = kept
  })
  return standing
}

/** The romaji of the lines, with the lines that have sung readings made once more with them. */
async function romajiWithSung(texts: string[], generated: string[], sung: SungReadings | undefined) {
  const changed = [...new Set(texts.filter(text => sungOfLine(sung, text)?.length))]
  if (!changed.length) return generated
  const again = await window.syllable.lyrics.romanize(changed, changed.map(text => sungOfLine(sung, text) ?? null))
  const made = new Map(changed.map((text, index) => [text, again[index]]))
  return texts.map((text, index) => made.get(text) || generated[index])
}

export async function completeRomanization(original: ReturnType<typeof makeTrack>, tracks: ReturnType<typeof makeTrack>[]) {
  const given = tracks.find(track => track.kind === 'romanization')
  // Not romaji at all: it goes, with nothing taken from it, and the romaji is made here as for a song that came without.
  const foreign = isForeignRomanization(original, given)
  if (foreign) tracks = tracks.filter(track => track !== given)
  const romanization = foreign ? undefined : given
  if (romanization && !romanizationNeedsRepair(original, romanization)) return tracks
  const texts = original.lines.map(line => line.text)
  const made = await window.syllable.lyrics.romanize(texts)
  // A source's own romaji is about to be replaced: what it says about the kanji is kept. Romaji made here before keeps what it had.
  const sung = romanization && !isGeneratedRomanization(romanization) ? await sungReadingsFrom(original, romanization, texts)
    : await sungReadingsStanding(texts, romanization?.sungReadings)
  const generated = await romajiWithSung(texts, made, sung)
  if (!romanization) {
    const fallback = makeRomanizedTrack(original)
    return [...tracks, { ...fallback, source: 'Kuroshiro · Kuromoji', generatedRomanizationRevision: ROMANIZATION_REVISION,
      lines: fallback.lines.map((line, index) => ({ ...line, words: undefined, text: generated[index]?.replace(/\s+/g, ' ').trim() || line.text })) }]
  }
  const repaired = original.lines.map((line, index) => ({
    ...line, words: undefined,
    text: generated[index]?.replace(/\s+/g, ' ').trim() || line.text
  }))
  return tracks.map(track => track.id === romanization.id ? { ...track,
    source: /自动补全/.test(track.source) ? track.source : `${track.source} · 自动补全`, // i18n-ignore: stored source label, localized where shown
    generatedRomanizationRevision: ROMANIZATION_REVISION, lines: repaired, ...(sung ? { sungReadings: sung } : {}) } : track)
}

export function usePlaybackConnection(loadLyrics = true, hydrateCachedLyrics = true) {
  const {
    connected, demoMode, setConnected, setLocalConnected, setDemoMode, setPlayback,
    setLyrics, setTransientLyrics, retryTransientLyrics, rerunLyricsLookup
  } = useAppStore()

  useEffect(() => {
    let alive = true
    window.syllable.auth.status().then(async ({ connected, localConnected }) => {
      if (!alive) return
      setConnected(connected)
      setLocalConnected(Boolean(localConnected))
      if (connected || localConnected) {
        setDemoMode(false)
        setPlayback(await window.syllable.playback.current())
      }
    })
    const unsubscribe = window.syllable.playback.onUpdate(value => {
      if (!alive || (value && 'error' in value)) return
      if (window.__syllableQa && window.__syllablePlaybackHold) return
      if (value?.playbackSource === 'local') {
        setLocalConnected(true); setDemoMode(false); setPlayback(value); return
      }
      if (value === null) { setLocalConnected(false); if (!demoMode) setPlayback(null); return }
      if (demoMode) return
      setPlayback(value as PlaybackSnapshot | null)
    })
    return () => { alive = false; unsubscribe() }
  }, [demoMode, setConnected, setLocalConnected, setPlayback])

  const trackId = useAppStore(state => state.playback?.track?.id)
  const spotifyTrackId = useAppStore(state => state.playback?.track?.spotifyId)
  const lyricsDurationMs = useAppStore(state => state.playback?.track
    ? state.playback.track.sourceDurationMs ?? state.playback.track.durationMs
    : undefined)
  const playbackSource = useAppStore(state => state.playback?.playbackSource)
  const transitionResolved = useAppStore(state => state.playback?.transitionResolved)
  const lyricsRetryToken = useAppStore(state => state.lyricsRetryToken)
  // Community providers never use Spotify's internal track id. Keeping that
  // id out of the dependency prevents transition discovery from cancelling
  // and restarting the same network request a few milliseconds after launch.
  const providerSpotifyId = connected ? spotifyTrackId : undefined
  const nativeLyricsDurationBucket = providerDurationBucket(lyricsDurationMs, playbackSource, transitionResolved)
  const [durationlessTrackId, setDurationlessTrackId] = useState<string | null>(null)
  useEffect(() => {
    // Readiness belongs to this continuous zero-duration observation, not just
    // the text identity. Clear a stale allowance when playback disappears,
    // changes, or regains a real duration so revisiting the same song cannot
    // inherit an old immediate durationless request.
    setDurationlessTrackId(null)
    if (!loadLyrics || !trackId || nativeLyricsDurationBucket != null) return
    const timer = window.setTimeout(() => setDurationlessTrackId(trackId), 4_000)
    return () => window.clearTimeout(timer)
  }, [loadLyrics, trackId, nativeLyricsDurationBucket])
  const lyricsDurationBucket = effectiveProviderDurationBucket(
    lyricsDurationMs,
    durationlessTrackId === trackId,
    playbackSource,
    transitionResolved
  )
  useEffect(() => {
    const state = useAppStore.getState()
    if (!loadLyrics) {
      if (hydrateCachedLyrics) setLyrics(trackId ? state.library[trackId] ?? null : null)
      return
    }
    const track = state.playback?.track
    if (state.demoMode || !track) return
    // A title-only SMTC transition snapshot commonly reports duration=0 for
    // a few hundred milliseconds. Waiting here prevents a second full
    // three-provider request and guarantees that only the version-matched
    // result can populate the library.
    if (lyricsDurationBucket == null) {
      const cached = state.library[track.id]
      if (cached?.tracks.length) setTransientLyrics({ ...cached })
      return
    }
    // Community lyrics still use Spotify's zero-based transport. Transition
    // discovery may later refine sourceDuration; its bucket change cancels this
    // effect and starts the correctly keyed lookup without allowing the stale
    // result to populate the document.
    let cancelled = false
    // A short quiet period also coalesces the final native duration event. Any
    // intervening track/duration/transition update cancels this callback, so a
    // stale request cannot win even on Spotify builds with an unusual event
    // order.
    let transientRetryTimer: number | undefined
    let scheduledTransientRetry: { key: string; token: number } | undefined
    let inheritedTransientRetry: { key: string; token: number } | undefined
    // The song whose one lookup for sung readings is on its way: given back when the answer never counts.
    let sungAsked: string | undefined
    const settleTimer = setTimeout(() => {
      const latest = useAppStore.getState()
      const latestTrack = latest.playback?.track
      const latestDuration = latestTrack?.sourceDurationMs ?? latestTrack?.durationMs
      const latestBucket = effectiveProviderDurationBucket(
        latestDuration,
        durationlessTrackId === latestTrack?.id,
        latest.playback?.playbackSource,
        latest.playback?.transitionResolved
      )
      if (cancelled || latest.demoMode || !latestTrack || latestTrack.id !== trackId || latestBucket !== lyricsDurationBucket
        || latest.connected !== connected || latest.lyricsRetryToken !== lyricsRetryToken) return
      const providerContext = lyricsProviderContext(connected, providerSpotifyId, lyricsDurationBucket)
      const requestIdentity: ProviderRequestIdentity = {
        trackId: latestTrack.id,
        durationBucket: lyricsDurationBucket,
        providerContext,
        retryToken: lyricsRetryToken
      }
      const currentRequestIdentity = (): ProviderRequestIdentity | null => {
        const current = useAppStore.getState()
        const currentTrack = current.playback?.track
        const duration = currentTrack?.sourceDurationMs ?? currentTrack?.durationMs
        const durationBucket = effectiveProviderDurationBucket(
          duration,
          durationlessTrackId === currentTrack?.id,
          current.playback?.playbackSource,
          current.playback?.transitionResolved
        )
        if (current.demoMode || !currentTrack || durationBucket == null) return null
        return {
          trackId: currentTrack.id,
          durationBucket,
          providerContext: lyricsProviderContext(current.connected, current.connected ? currentTrack.spotifyId : undefined, durationBucket),
          retryToken: current.lyricsRetryToken
        }
      }
      const requestIsCurrent = () => !cancelled && providerRequestMatches(requestIdentity, currentRequestIdentity())
      const previousRequestRetryToken = lastRequestRetryTokenByTrack.get(latestTrack.id)
      const bypassProviderCache = shouldBypassProviderCache(previousRequestRetryToken, lyricsRetryToken)
      lastRequestRetryTokenByTrack.set(latestTrack.id, lyricsRetryToken)
      if (lastRequestRetryTokenByTrack.size > 80) lastRequestRetryTokenByTrack.delete(lastRequestRetryTokenByTrack.keys().next().value!)
      const cached = latest.library[latestTrack.id]
      const recheckTranslation = Boolean(cached && needsTranslationRecheck(cached) && !translationRechecked.has(latestTrack.id))
      if (recheckTranslation) {
        translationRechecked.add(latestTrack.id)
        if (translationRechecked.size > 500) translationRechecked.delete(translationRechecked.values().next().value!)
      }
      // The same for a song whose source romaji was replaced before its readings were kept.
      const recheckSung = Boolean(cached && needsSungReadings(cached) && !sungRechecked.has(latestTrack.id))
      if (recheckSung) {
        sungRechecked.add(latestTrack.id)
        sungAsked = latestTrack.id
        if (sungRechecked.size > 500) sungRechecked.delete(sungRechecked.values().next().value!)
      }
      // A lookup made for those readings alone: the saved copy is good, and an answer without timed lyrics does not replace it.
      const sungLookupOnly = Boolean(recheckSung && !recheckTranslation && cached?.tracks.length
        && cached.providerRevision === LYRICS_PROVIDER_REVISION && cached.providerContext === providerContext)
      if (cached?.tracks.length && cached.providerRevision === LYRICS_PROVIDER_REVISION && cached.providerContext === providerContext && !recheckTranslation && !recheckSung) {
        // Render the known-good original immediately. Romanizer startup can
        // take seconds and must never blank an otherwise valid cached lyric.
        const cachedView = { ...cached }
        setTransientLyrics(cachedView)
        const cachedGeneration = useAppStore.getState().lyrics
        const original = cached.tracks.find(item => item.kind === 'original')
        const romanization = cached.tracks.find(item => item.kind === 'romanization')
        if (original?.language === 'ja' && !(romanization && isUserOwnedTrack(romanization, cached)) && romanizationNeedsRepair(original, romanization)) {
          void completeRomanization(original, cached.tracks).then(tracks => {
            const current = useAppStore.getState()
            if (!requestIsCurrent() || current.lyrics !== cachedGeneration || current.library[latestTrack.id] !== cached) return
            setLyrics({ ...cached, tracks, updatedAt: Date.now(), providerRevision: LYRICS_PROVIDER_REVISION })
          }).catch(() => { /* keep the already-rendered original */ })
        }
        return
      }
      const retryKey = `${latestTrack.id}\0${providerContext}`
      if (transientRetryTokens.get(retryKey) === requestIdentity.retryToken) {
        inheritedTransientRetry = { key: retryKey, token: requestIdentity.retryToken }
      }
      // Preserve a usable same-song view during refresh. This is especially
      // important for a user-imported translation when one provider times out.
      const existingView = latest.lyrics?.trackId === latestTrack.id && latest.lyrics.tracks.length
        ? latest.lyrics
        : cached?.tracks.length ? cached : null
      setTransientLyrics(existingView)
      const requestBaseline = useAppStore.getState().lyrics
      let transientGeneration: LyricsDocument | null = null
      const releaseInheritedRetry = () => {
        if (!inheritedTransientRetry) return
        if (transientRetryTokens.get(inheritedTransientRetry.key) === inheritedTransientRetry.token) {
          transientRetryTokens.delete(inheritedTransientRetry.key)
        }
        inheritedTransientRetry = undefined
      }
      /** Schedules the one automatic retry; false when it has already been used and nothing is pending. */
      const scheduleTransientRetry = () => {
        if (transientRetryTokens.get(retryKey) === requestIdentity.retryToken) {
          // This was the one bounded retry. Release the session guard so a
          // later revisit can recover, but do not start an immediate loop.
          releaseInheritedRetry()
          return false
        }
        if (transientRetryTokens.size >= 80) transientRetryTokens.delete(transientRetryTokens.keys().next().value!)
        const expectedRetryToken = requestIdentity.retryToken + 1
        transientRetryTokens.set(retryKey, expectedRetryToken)
        scheduledTransientRetry = { key: retryKey, token: expectedRetryToken }
        transientRetryTimer = window.setTimeout(() => {
          transientRetryTimer = undefined
          scheduledTransientRetry = undefined
          const current = useAppStore.getState()
          if (!requestIsCurrent() || current.lyrics !== transientGeneration) {
            if (transientRetryTokens.get(retryKey) === expectedRetryToken) transientRetryTokens.delete(retryKey)
            return
          }
          // Keep both the last-good library entry and the visible partial
          // generation while the retry runs.
          retryTransientLyrics()
        }, 12_000)
        return true
      }
      const commit = (document: LyricsDocument, transient: boolean) => {
        const current = useAppStore.getState()
        if (!requestIsCurrent() || current.lyrics !== requestBaseline) {
          releaseInheritedRetry()
          // The answer is dropped: the song has not had its lookup for sung readings.
          if (recheckSung) sungRechecked.delete(latestTrack.id)
          // The song is the same but its document changed under the lookup (an
          // offset nudge, a dropped LRC, "立即重新校准"): this answer was built
          // against the old one. Dropping it left a chosen source unapplied, and
          // listening waiting for it, for the rest of the song; ask again.
          if (requestIsCurrent() && current.lyrics?.trackId === latestTrack.id && mayRerunDiscardedLookup(latestTrack.id)) rerunLyricsLookup()
          return null
        }
        const calibrated = preserveLyricsCalibration(document, requestBaseline)
        if (!transient) {
          setLyrics(calibrated)
          releaseInheritedRetry()
          return useAppStore.getState().lyrics
        }
        // Never persist a transient empty/partial generation over a usable
        // library entry. Empty failures retain the previous visible lyrics.
        const visibleDocument = document.tracks.length || document.untimedOriginal || !requestBaseline?.tracks.length ? calibrated : requestBaseline
        // A network outage cannot invalidate good cache, but actual original
        // words disproving it can. Persist the quarantine without a revision
        // so reopening never resurrects a known-wrong automatic original.
        if (calibrated.untimedOriginal && calibrated.textReference?.status === 'conflict') setLyrics(calibrated)
        else setTransientLyrics(visibleDocument)
        transientGeneration = useAppStore.getState().lyrics
        // The retry was already used: say so instead of "searching" with nothing pending.
        if (!scheduleTransientRetry() && transientGeneration && !transientGeneration.tracks.length && !transientGeneration.untimedOriginal) {
          setTransientLyrics({ ...transientGeneration, lookupFailed: true })
          transientGeneration = useAppStore.getState().lyrics
        }
        return transientGeneration
      }
      // The song's saved source choice, and whether this lookup is that choice
      // being changed (then the providers' known results are re-ranked).
      const sourceBaseline = requestBaseline?.trackId === latestTrack.id ? requestBaseline : cached
      const preferredSource = sourceBaseline?.sourcePreference
      const preferredTranslation = sourceBaseline?.translationPreference
      const reuseProviderResults = latest.sourceSwitchToken === lyricsRetryToken
      const sourceFields = (result: { availableSources?: LyricsDocument['availableSources']; preferredSourceUnavailable?: boolean; availableTranslations?: LyricsDocument['availableTranslations']; preferredTranslationUnavailable?: boolean; transient?: boolean } | null) => ({
        ...(result && !result.transient ? { translationRecheck: TRANSLATION_RECHECK_REVISION } : {}),
        ...(preferredSource ? { sourcePreference: preferredSource } : {}),
        ...(preferredSource && sourceBaseline?.sourceChosenBy ? { sourceChosenBy: sourceBaseline.sourceChosenBy } : {}),
        ...(sourceBaseline?.sourceTrials ? { sourceTrials: sourceBaseline.sourceTrials } : {}),
        ...(result?.availableSources?.length ? { availableSources: result.availableSources } : {}),
        ...(result?.preferredSourceUnavailable ? { sourceUnavailable: true } : {}),
        ...(preferredTranslation ? { translationPreference: preferredTranslation } : {}),
        ...(result?.availableTranslations?.length ? { availableTranslations: result.availableTranslations } : {}),
        ...(result?.preferredTranslationUnavailable ? { translationUnavailable: true } : {})
      })
      window.syllable.lyrics.fetch(latestTrack, { bypassCache: bypassProviderCache && !reuseProviderResults, preferredSource, preferredTranslation, reuseProviderResults }).then(async result => {
        if (!requestIsCurrent()) return
        sungAsked = undefined
        if (!result?.syncedLyrics) {
          if (sungLookupOnly) { releaseInheritedRetry(); return }
          if (result?.source.startsWith('Spotify') && result.plainLyrics?.trim()) {
            const tracks = mergeUserEditedTracks([], requestBaseline)
            const keepsUserOriginal = tracks.some(track => track.kind === 'original')
            commit({ trackId: latestTrack.id, track: latestTrack, tracks,
              untimedOriginal: keepsUserOriginal ? undefined : { text: result.plainLyrics, source: result.source, language: detectLyricsLanguage(result.plainLyrics) },
              textReference: keepsUserOriginal ? undefined : result.textReference,
              userEditedTrackIds: preservedUserEditedTrackIds(tracks, requestBaseline),
              // Untimed text must not suppress a later timing lookup.
              updatedAt: Date.now(), providerContext, providerRevision: undefined, ...sourceFields(result)
            }, Boolean(result.transient))
            return
          }
          const emptyDocument: LyricsDocument = {
            trackId: latestTrack.id, track: latestTrack, tracks: [], updatedAt: Date.now(),
            providerRevision: result?.transient ? undefined : LYRICS_PROVIDER_REVISION, providerContext,
            ...(result?.instrumental && !result.transient ? { instrumental: true } : {}), ...sourceFields(result)
          }
          if (result?.transient) commit(emptyDocument, true)
          else {
            const current = useAppStore.getState()
            if (!requestIsCurrent() || current.lyrics !== requestBaseline) return
            // A definitive miss is view state, not a reason to destroy a
            // previously useful or user-edited library document. The exception
            // is a search result of older rules that nothing ever confirmed: with
            // no lookup behind it now, it is most likely another song's lyrics.
            const withdrawn = isUnconfirmedSearchResult(requestBaseline, LYRICS_PROVIDER_REVISION)
            if (withdrawn) useAppStore.getState().withdrawLibraryDocument(latestTrack.id)
            setTransientLyrics(!withdrawn && requestBaseline?.tracks.length ? requestBaseline : emptyDocument)
            releaseInheritedRetry()
          }
          return
        }
        const language = detectLyricsLanguage(result.syncedLyrics)
        const label = language === 'ja' ? '日本語' : language === 'ko' ? '한국어' : language === 'zh-Hans' ? '中文原文' : language === 'en' ? 'English' : 'Original' // i18n-ignore: stored track label, localized where shown
        const original = makeTrack(`${latestTrack.id}-original`, language, label, 'original', result.syncedLyrics, result.source)
        let providerTracks = [original, ...(result.additionalTracks ?? []).map((item, index) =>
          makeTrack(`${latestTrack.id}-${item.language}-${index}`, item.language, item.label, item.kind, item.syncedLyrics, item.source)
        )]
        let tracks = mergeUserEditedTracks(providerTracks, requestBaseline)
        const providerDocument: LyricsDocument = {
          trackId: latestTrack.id, track: latestTrack, tracks,
          textReference: tracks.find(track => track.kind === 'original') === original ? result.textReference : undefined,
          sourceDurationMs: (result.confidence ?? 0) >= 78 ? result.matchedDurationMs : undefined,
          updatedAt: Date.now(), providerRevision: result.transient ? undefined : LYRICS_PROVIDER_REVISION, providerContext,
          userEditedTrackIds: preservedUserEditedTrackIds(tracks, requestBaseline), ...sourceFields(result)
        }
        // Show/persist the original and provider translations before the
        // Japanese analyzer finishes. A slow worker no longer creates a
        // 20-second blank screen.
        const committedGeneration = commit(providerDocument, Boolean(result.transient))
        if (!committedGeneration || language !== 'ja') return
        const keepsUserRomanization = requestBaseline?.tracks.some(track => track.kind === 'romanization'
          && isUserOwnedTrack(track, requestBaseline))
        if (keepsUserRomanization) return
        try {
          providerTracks = await completeRomanization(original, providerTracks)
          tracks = mergeUserEditedTracks(providerTracks, requestBaseline)
        } catch {
          if (!tracks.some(item => item.kind === 'romanization')) tracks = [...tracks, makeRomanizedTrack(original)]
        }
        const current = useAppStore.getState()
        if (!requestIsCurrent()) return
        if (current.lyrics !== committedGeneration) {
          // Something other than the tracks changed while the readings were
          // generated (an offset, a listening result, a source verdict): keep
          // that and add the romaji. Edited tracks are left alone.
          const latest = current.lyrics
          if (!latest || latest.trackId !== latestTrack.id || result.transient
            || latest.tracks.length !== committedGeneration.tracks.length
            || latest.tracks.some((track, index) => track !== committedGeneration.tracks[index])) return
          setLyrics({ ...latest, tracks, updatedAt: Date.now() })
          return
        }
        const enriched = {
          ...providerDocument,
          ...(committedGeneration.offsetMs != null ? { offsetMs: committedGeneration.offsetMs } : {}),
          ...(committedGeneration.listenedOffset ? { listenedOffset: committedGeneration.listenedOffset } : {}),
          tracks,
          updatedAt: Date.now()
        }
        if (result.transient) {
          setTransientLyrics(enriched)
          transientGeneration = useAppStore.getState().lyrics
        } else setLyrics(enriched)
      }).catch(() => {
        if (requestIsCurrent()) sungAsked = undefined
        // IPC/main-process failures are transient too. Marking this empty
        // document as the current revision would permanently suppress retry.
        commit({ trackId: latestTrack.id, track: latestTrack, tracks: [], updatedAt: Date.now(), providerRevision: undefined, providerContext }, true)
      })
    }, 320)
    return () => {
      cancelled = true
      clearTimeout(settleTimer)
      // Cancelled before an answer (the song was skipped, its length settled late): it is asked for again.
      if (sungAsked) { sungRechecked.delete(sungAsked); sungAsked = undefined }
      if (transientRetryTimer != null) {
        clearTimeout(transientRetryTimer)
        transientRetryTimer = undefined
        if (scheduledTransientRetry && transientRetryTokens.get(scheduledTransientRetry.key) === scheduledTransientRetry.token) {
          transientRetryTokens.delete(scheduledTransientRetry.key)
        }
      }
      if (inheritedTransientRetry && transientRetryTokens.get(inheritedTransientRetry.key) === inheritedTransientRetry.token) {
        transientRetryTokens.delete(inheritedTransientRetry.key)
      }
    }
  }, [trackId, providerSpotifyId, lyricsDurationBucket, lyricsRetryToken, connected, loadLyrics, hydrateCachedLyrics, setLyrics, setTransientLyrics, setDemoMode, retryTransientLyrics])
}
