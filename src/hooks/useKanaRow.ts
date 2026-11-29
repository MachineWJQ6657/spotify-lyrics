import { useEffect, useMemo, useRef, useState } from 'react'
import type { LyricsDocument } from '../types'
import { kanaRequest, kanaSource, kanaTrack, keptKanaReadings, withFurigana, withKanaTrack, type ShownKana } from '../lib/kana-row'
import { standingSungReadings, sungOfLine, withSungReadings } from '../lib/sung-readings'

/** Readings this window already has, by the lyric text they belong to: a song shown again has its row at once. */
const made = new Map<string, readonly string[]>()
const MADE_LIMIT = 24
const RETRY_MS = 5000
/** A line being typed in the editor changes the text at every key: the analysis is asked for once the typing pauses. */
const EDIT_PAUSE_MS = 700

export function rememberKana(key: string, readings: readonly string[]) {
  made.delete(key)
  made.set(key, readings)
  if (made.size > MADE_LIMIT) made.delete(made.keys().next().value!)
}

/** Test hook: forget the readings. */
export function forgetKana() { made.clear() }

/**
 * The document with its kana, when the "kana" lyric language is on and the
 * song is Japanese; otherwise the document itself. The kana is a row under
 * each line, or with `above` furigana over the kanji of the line itself. The row arrives a moment
 * after the lyrics the first time (the analysis runs in the main process) and
 * the lyrics are shown without it until then. Where the romaji a lyric source
 * gave with the song read kanji otherwise (lib/sung-readings.ts), that reading
 * is the one shown.
 *
 * While a line of the same song is being edited, the lines that did not change
 * keep their row and the analysis waits for a pause in the typing: each
 * request is a whole-song job on the one dictionary the romaji and the
 * listening analysis also wait for.
 */
export function useKanaRow(document: LyricsDocument | null, enabled: readonly string[], above = false): LyricsDocument | null {
  const original = useMemo(() => kanaSource(document, enabled), [document, enabled])
  const texts = useMemo(() => original ? kanaRequest(original) : [], [original])
  const key = useMemo(() => original ? texts.join('\n') : '', [original, texts])
  const trackId = document?.trackId ?? ''
  // The row shown last here, with the texts it was made for.
  const shown = useRef<ShownKana | null>(null)
  // One more try per song when the analyser was busy.
  const [retried, setRetried] = useState({ key: '', count: 0 })
  const attempt = retried.key === key ? retried.count : 0
  const [, setArrived] = useState(0)
  useEffect(() => {
    if (!original || !key || made.has(key)) return
    const ask = window.syllable?.lyrics?.readings
    if (!ask) return
    let current = true
    let retry: number | undefined
    const request = () => {
      ask(texts).then(readings => {
        if (!Array.isArray(readings) || readings.length !== texts.length) return
        rememberKana(key, readings)
        if (current) setArrived(count => count + 1)
      }).catch(() => {
        // The analyser was busy or slow: once more a little later, then leave the song without the row.
        if (current && attempt < 1) retry = window.setTimeout(() => setRetried({ key, count: attempt + 1 }), RETRY_MS)
      })
    }
    // Another text for the song on screen is an edit (or a new lookup of it); a new song is asked for at once.
    const pause = shown.current?.trackId === trackId ? window.setTimeout(request, EDIT_PAUSE_MS) : (request(), undefined)
    return () => { current = false; if (pause !== undefined) window.clearTimeout(pause); if (retry !== undefined) window.clearTimeout(retry) }
  }, [original, texts, key, trackId, attempt])
  const ready = key ? made.get(key) : undefined
  useEffect(() => { if (ready && trackId) shown.current = { trackId, texts, readings: ready } }, [ready, trackId, texts])
  const kept = useMemo(() => ready || !key ? undefined : keptKanaReadings(shown.current, trackId, texts), [ready, key, trackId, texts])
  // How the song's own romaji read some of the kanji (kept with the romaji track): those readings stand over the analysis's.
  const sung = useMemo(() => document?.tracks.find(track => track.kind === 'romanization')?.sungReadings, [document])
  const analysed = ready ?? kept
  const readings = useMemo(() => analysed && sung ? analysed.map((marked, index) => withSungReadings(marked, standingSungReadings(marked, sungOfLine(sung, texts[index])))) : analysed, [analysed, sung, texts])
  return useMemo(() => {
    if (!document || !original || !readings) return document
    if (above) return withFurigana(document, original, readings)
    const track = kanaTrack(original, readings)
    return track ? withKanaTrack(document, track) : document
  }, [document, original, readings, above])
}
