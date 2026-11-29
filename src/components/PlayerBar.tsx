import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Laptop2, LoaderCircle, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import type { PlaybackSnapshot } from '../types'
import { formatTime } from '../lib/clock'
import { useAppStore } from '../store/useAppStore'
import { hasKana, scriptPresentation } from '../lib/script'
import { BrandMark } from './BrandMark'
import { isShortcutTarget, seekPlayback } from '../lib/seek'
import { t } from '../lib/i18n'
import { toggleDesktopLyrics } from '../lib/desktop-lyrics'

export function PlayerBar({ playback, position, positionNow, demoMode, onTrackWidth }: { playback: PlaybackSnapshot | null; position: number; positionNow?: () => number; demoMode: boolean; onTrackWidth?: (width: number) => void }) {
  // Commands use the clock as it is now: the rendered position can be up to a second old.
  const currentPosition = () => positionNow?.() ?? position
  const track = playback?.track
  const title = track?.name ?? ''
  const artist = track?.artist ?? ''
  const japaneseContext = [title, artist, track?.album ?? ''].find(hasKana) ?? ''
  const originalLanguage = useAppStore(state => state.lyrics?.trackId === track?.id
    ? state.lyrics?.tracks.find(item => item.kind === 'original')?.language
    : undefined)
  const titlePresentation = scriptPresentation(title, japaneseContext, originalLanguage)
  const artistPresentation = scriptPresentation(artist, japaneseContext, originalLanguage)
  const duration = track?.durationMs ?? 1
  const [busy, setBusy] = useState(false)
  const [pendingSkipTrackId, setPendingSkipTrackId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [hoverMs, setHoverMs] = useState<{ ms: number; x: number } | null>(null)
  const commandLockUntil = useRef(0)
  const pendingReleaseTimer = useRef<number | undefined>(undefined)
  const setPlayback = useAppStore(state => state.setPlayback)
  const overlayVisible = useAppStore(state => state.settings.overlayVisible)
  const progressTrack = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = progressTrack.current
    if (!element || !onTrackWidth) return
    onTrackWidth(element.clientWidth)
    const observer = new ResizeObserver(() => onTrackWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [onTrackWidth])

  useEffect(() => {
    if (!pendingSkipTrackId || !track?.id || track.id === pendingSkipTrackId) return
    if (pendingReleaseTimer.current != null) window.clearTimeout(pendingReleaseTimer.current)
    pendingReleaseTimer.current = undefined
    setPendingSkipTrackId(null)
  }, [pendingSkipTrackId, track?.id])
  useEffect(() => () => {
    if (pendingReleaseTimer.current != null) window.clearTimeout(pendingReleaseTimer.current)
  }, [])

  const command = async (value: 'play' | 'pause' | 'next' | 'previous') => {
    const now = Date.now()
    if (!playback || busy || pendingSkipTrackId || now < commandLockUntil.current) return
    commandLockUntil.current = now + (value === 'next' || value === 'previous' ? 900 : 350)
    setError(''); setBusy(true)
    let optimisticObservedAt: number | undefined
    if (value === 'play' || value === 'pause') {
      const nextPlaying = value === 'play'
      optimisticObservedAt = Date.now()
      setPlayback({ ...playback, positionMs: currentPosition(), observedAtMs: optimisticObservedAt, isPlaying: nextPlaying })
    }
    try {
      if (!demoMode) {
        const result = await window.syllable.playback.command(value)
        if (!result.accepted && optimisticObservedAt != null) {
          const current = useAppStore.getState().playback
          const sourceTrackId = playback.track?.id
          if (sourceTrackId && current?.track?.id === sourceTrackId && current.observedAtMs === optimisticObservedAt) setPlayback(playback)
        }
        if (result.action === 'seek-to-zero') {
          const current = useAppStore.getState().playback
          const sourceTrackId = playback.track?.id
          if (sourceTrackId && current?.track?.id === sourceTrackId) setPlayback({ ...current, positionMs: 0, observedAtMs: Date.now() })
        }
        if ((value === 'next' || value === 'previous') && result.accepted && result.pending && playback.track?.id) {
          setPendingSkipTrackId(playback.track.id)
          if (pendingReleaseTimer.current != null) window.clearTimeout(pendingReleaseTimer.current)
          pendingReleaseTimer.current = window.setTimeout(() => {
            pendingReleaseTimer.current = undefined
            setPendingSkipTrackId(current => current === playback.track?.id ? null : current)
          }, 6500)
        }
      }
    }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      const current = useAppStore.getState().playback
      const sourceTrackId = playback.track?.id
      if (optimisticObservedAt != null && sourceTrackId && current?.track?.id === sourceTrackId && current.observedAtMs === optimisticObservedAt) setPlayback(playback)
    }
    finally { setBusy(false) }
  }
  const seekTo = async (target: number) => {
    setError('')
    try { await seekPlayback(target) }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
  }
  const pointerMs = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { ms: Math.max(0, Math.min(duration, ((event.clientX - rect.left) / rect.width) * duration)), x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)) }
  }
  const seek = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!playback?.track) return
    void seekTo(pointerMs(event).ms)
  }
  // Space plays/pauses, arrows skip 5 s, anywhere in the main window except
  // fields and focused controls. The editor dialog keeps its own keys.
  const shortcut = useRef<(event: KeyboardEvent) => void>(() => {})
  shortcut.current = event => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || (event.repeat && event.key === ' ')) return
    if (!playback?.track || useAppStore.getState().editorOpen || !isShortcutTarget(event.target)) return
    if (event.key === ' ') { event.preventDefault(); void command(playback.isPlaying ? 'pause' : 'play') }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      if (pendingSkipTrackId) return
      // An unknown length (0) must not clamp the target to the start of the song.
      const latest = duration > 1000 ? duration - 1000 : Number.POSITIVE_INFINITY
      void seekTo(Math.max(0, Math.min(latest, currentPosition() + (event.key === 'ArrowLeft' ? -5000 : 5000))))
    }
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => shortcut.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])
  return <footer className="player-bar">
    <div className="track-mini">
      <div className="mini-cover">{track?.coverUrl ? <img src={track.coverUrl} /> : <BrandMark size={34} title="Syllable" />}</div>
      <div><strong {...titlePresentation}>{track?.name ?? t('等待播放')}</strong><span {...artistPresentation}>{track?.artist ?? 'Spotify'}</span></div>
    </div>
    <div className="transport">
      <div className="transport-buttons"><button disabled={busy || Boolean(pendingSkipTrackId)} title={t('上一首（播放超过 3 秒时先回到开头）')} onClick={() => void command('previous')}><SkipBack size={19} /></button><button disabled={busy || Boolean(pendingSkipTrackId)} title={playback?.isPlaying ? t('暂停') : t('播放')} className="play-button" onClick={() => void command(playback?.isPlaying ? 'pause' : 'play')}>{busy ? <LoaderCircle className="spin-icon" size={16} /> : playback?.isPlaying ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button><button disabled={busy || Boolean(pendingSkipTrackId)} title={pendingSkipTrackId ? t('正在等待 Spotify 换曲…') : t('下一首')} onClick={() => void command('next')}><SkipForward size={19} /></button></div>
      <div className={`progress-row ${pendingSkipTrackId ? 'transport-pending' : ''}`}><span>{formatTime(position)}</span><div ref={progressTrack} className="progress-track" onClick={event => { if (!pendingSkipTrackId) seek(event) }}
        onMouseMove={event => { if (playback?.track) setHoverMs(pointerMs(event)) }} onMouseLeave={() => setHoverMs(null)}>
        <i style={{ width: `${Math.min(100, position / duration * 100)}%` }} />
        {hoverMs && <b className="progress-hover" style={{ left: hoverMs.x }}>{formatTime(hoverMs.ms)}</b>}
      </div><span>{formatTime(duration)}</span></div>
      {error && <div className="player-error"><AlertTriangle size={10} />{error}</div>}
    </div>
    <div className="bar-side">
      <div className="device" title={t('空格 播放/暂停 · ← → 快退/快进 5 秒')}><Laptop2 size={15} /><span>{playback?.deviceName ?? 'Spotify Connect'}</span></div>
      <label className="bar-overlay" title={overlayVisible ? t('隐藏桌面歌词') : t('显示桌面歌词')}><span>{t('桌面歌词')}</span><button aria-label={t('桌面歌词')} aria-pressed={overlayVisible} className={`switch ${overlayVisible ? 'on' : ''}`} onClick={() => void toggleDesktopLyrics()}><i /></button></label>
    </div>
  </footer>
}
