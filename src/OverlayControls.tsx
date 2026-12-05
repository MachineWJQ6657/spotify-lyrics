import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { AudioLines, GripVertical, Lock, Pause, Play, SkipBack, SkipForward, SlidersHorizontal, Unlock, X } from 'lucide-react'
import { useAppStore } from './store/useAppStore'
import { useWindowSync } from './hooks/useWindowSync'
import { usePlaybackConnection } from './hooks/usePlayback'
import { BrandMark } from './components/BrandMark'
import { finishPointerDrag } from './lib/pointer-drag'
import { t } from './lib/i18n'
import { listenBarTitle, parseListenBarState, type ListenBarState } from './lib/listen-bar'

export function OverlayControls() {
  usePlaybackConnection(false, false)
  useWindowSync(false)
  const { settings, playback, patchSettings, setPlayback } = useAppStore()
  const [transportPending, setTransportPending] = useState(false)
  const [pendingSkipTrackId, setPendingSkipTrackId] = useState<string | null>(null)
  const transportPendingRef = useRef(false)
  const pendingReleaseTimer = useRef<number | undefined>(undefined)
  const dragPointer = useRef<{ pointerId: number; startX: number; startY: number; active: boolean } | null>(null)
  useEffect(() => {
    const cancel = () => finishPointerDrag(dragPointer, () => window.syllable.overlay.endMove())
    window.addEventListener('blur', cancel)
    return () => { window.removeEventListener('blur', cancel); cancel() }
  }, [settings.positionLocked])
  useEffect(() => {
    // Spotify briefly publishes no media session between queue items. Keep the
    // skip lock through that gap and release it only after a real replacement
    // track arrives, otherwise a pointer bounce can issue another next command.
    if (pendingSkipTrackId && playback?.track?.id && playback.track.id !== pendingSkipTrackId) {
      if (pendingReleaseTimer.current != null) window.clearTimeout(pendingReleaseTimer.current)
      pendingReleaseTimer.current = undefined
      setPendingSkipTrackId(null)
    }
  }, [pendingSkipTrackId, playback?.track?.id])
  useEffect(() => () => {
    if (pendingReleaseTimer.current != null) window.clearTimeout(pendingReleaseTimer.current)
  }, [])
  const sendTransport = async (command: 'play' | 'pause' | 'next' | 'previous') => {
    if (transportPendingRef.current || pendingSkipTrackId || !playback) return
    transportPendingRef.current = true
    setTransportPending(true)
    try {
      const result = await window.syllable.playback.command(command)
      if (result.action === 'seek-to-zero') {
        const current = useAppStore.getState().playback
        const sourceTrackId = playback.track?.id
        if (sourceTrackId && current?.track?.id === sourceTrackId) setPlayback({ ...current, positionMs: 0, observedAtMs: Date.now() })
      }
      if ((command === 'next' || command === 'previous') && result.accepted && result.pending && playback.track?.id) {
        setPendingSkipTrackId(playback.track?.id ?? null)
        if (pendingReleaseTimer.current != null) window.clearTimeout(pendingReleaseTimer.current)
        pendingReleaseTimer.current = window.setTimeout(() => {
          pendingReleaseTimer.current = undefined
          setPendingSkipTrackId(current => current === playback.track?.id ? null : current)
        }, 6500)
      }
    } catch {
      setPendingSkipTrackId(null)
    } finally {
      transportPendingRef.current = false
      setTransportPending(false)
    }
  }
  // Listening calibration for the song, as the main window reports it (hooks/useListenBridge.ts).
  const [listen, setListen] = useState<ListenBarState | null>(null)
  useEffect(() => {
    let current = true
    void window.syllable.listen?.state().then(state => { if (current) setListen(previous => previous ?? parseListenBarState(state)) })
    const unsubscribe = window.syllable.listen?.onState(state => setListen(parseListenBarState(state)))
    return () => { current = false; unsubscribe?.() }
  }, [])
  const togglePositionLock = () => {
    const next = !settings.positionLocked
    patchSettings({ positionLocked: next, clickThrough: next })
    void window.syllable.overlay.setMovable(!next)
  }
  const close = () => {
    patchSettings({ overlayVisible: false })
    void window.syllable.overlay.hide()
  }
  const beginDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (dragPointer.current) return
    if (settings.positionLocked || event.button !== 0) return
    dragPointer.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  const continueDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = dragPointer.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return
      drag.active = true
      window.syllable.overlay.beginMove()
    }
    window.syllable.overlay.moveTo(event.screenX, event.screenY)
  }
  const endDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!finishPointerDrag(dragPointer, () => window.syllable.overlay.endMove(), event.pointerId)) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const playLabel = playback?.isPlaying ? t('暂停') : t('播放')
  const transportBlocked = transportPending || Boolean(pendingSkipTrackId)
  // Only what works in the current state: a locked overlay cannot be dragged
  // and has nothing to toggle but the lock itself.
  return <div className={`overlay-controls-shell ${settings.positionLocked ? 'position-locked' : ''}`} onPointerEnter={() => window.syllable.overlay.setControlsHover(true)} onPointerLeave={() => window.syllable.overlay.setControlsHover(false)}>
    {!settings.positionLocked && <span className="controls-drag" title={t('拖动悬浮窗')} onPointerDown={beginDrag} onPointerMove={continueDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}><GripVertical size={15} /></span>}
    <button type="button" title={t('上一首（播放超过 3 秒时先回到开头）')} aria-label={t('上一首')} disabled={transportBlocked} onClick={() => void sendTransport('previous')}><SkipBack size={15} fill="currentColor" /></button>
    <button type="button" className="controls-play" title={playLabel} aria-label={playLabel} disabled={transportBlocked} onClick={() => void sendTransport(playback?.isPlaying ? 'pause' : 'play')}>{playback?.isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button>
    <button type="button" title={pendingSkipTrackId ? t('正在等待 Spotify 换曲…') : t('下一首')} aria-label={t('下一首')} disabled={transportBlocked} onClick={() => void sendTransport('next')}><SkipForward size={15} fill="currentColor" /></button>
    <i className="controls-divider" aria-hidden="true" />
    <button type="button" className={`controls-listen${listen?.listening ? ' listening' : ''}`} title={listen ? listenBarTitle(listen) : t('立即重新校准')} aria-label={listen?.action ?? t('立即重新校准')}
      aria-busy={listen?.listening === true} disabled={!listen?.canRun} onClick={() => { void window.syllable.listen?.relisten() }}><AudioLines size={15} /></button>
    <button type="button" title={settings.positionLocked ? t('解锁：可拖动、缩放（Ctrl+Alt+M）') : t('锁定：歌词不挡鼠标，点击穿透到下面的窗口（Ctrl+Alt+M）')} aria-label={settings.positionLocked ? t('解锁悬浮窗位置') : t('锁定悬浮窗位置')} aria-pressed={settings.positionLocked} onClick={togglePositionLock}>{settings.positionLocked ? <Lock size={15} /> : <Unlock size={15} />}</button>
    <button type="button" title={t('悬浮窗设置（字号、颜色、背景…）')} aria-label={t('悬浮窗设置')} onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); void window.syllable.window.show('overlay-settings') }}><SlidersHorizontal size={15} /></button>
    <button type="button" className="controls-open" title={t('打开 Syllable 客户端（Ctrl+Alt+S）')} aria-label={t('打开 Syllable 客户端')} onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); void window.syllable.window.show() }}><BrandMark size={18} /></button>
    <button type="button" title={t('关闭桌面歌词（Ctrl+Alt+L 重新打开）')} aria-label={t('关闭桌面歌词')} onClick={close}><X size={16} /></button>
  </div>
}
