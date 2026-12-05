import { useEffect, useSyncExternalStore } from 'react'
import { useAppStore } from '../store/useAppStore'
import { currentListenDecision, listeningTrackId, relistenCurrentSong, subscribeListening } from '../lib/listen-controller'
import { listenStatus } from '../lib/listen-status'
import { listenBarState } from '../lib/listen-bar'

/**
 * The main window's side of "立即重新校准" on the bar over the desktop lyrics: it tells the bar what listening
 * calibration did or is doing for the current song (the status of the 同步 tab), and listens again when the bar asks.
 * Called by App, which renders on every change of the store, so the status is never older than the store.
 */
export function useListenBridge() {
  const playback = useAppStore(state => state.playback)
  const lyrics = useAppStore(state => state.lyrics)
  const enabled = useAppStore(state => state.settings.listenOffset !== false)
  const trackId = playback?.track?.id ?? null
  const listeningNow = useSyncExternalStore(subscribeListening, listeningTrackId, listeningTrackId) === trackId && Boolean(trackId)
  const activeLyrics = !trackId || lyrics?.trackId === trackId ? lyrics : null
  const decision = currentListenDecision(true)
  const status = listenStatus({ document: activeLyrics, listening: listeningNow, enabled, playing: Boolean(playback?.isPlaying),
    reason: 'reason' in decision ? decision.reason : undefined })
  // No song: nothing to calibrate, whatever the status of the last one said.
  const state = JSON.stringify(listenBarState(trackId ? status : { ...status, canRun: false }, listeningNow))
  useEffect(() => { window.syllable.listen?.publishState(JSON.parse(state)) }, [state])
  useEffect(() => window.syllable.listen?.onRelistenRequest(() => { relistenCurrentSong() }), [])
}
