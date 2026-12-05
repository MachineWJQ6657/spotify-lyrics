import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent as ReactWheelEvent } from 'react'
import { commandKeyHeld } from './lib/platform'
import { finishPointerDrag } from './lib/pointer-drag'
import { currentLanguage, t } from './lib/i18n'
import { usePlaybackConnection } from './hooks/usePlayback'
import { usePosition } from './hooks/usePosition'
import { useAppStore } from './store/useAppStore'
import { activeLineIndex, alignSecondaryTrack, visibleTracks } from './lib/lyrics'
import { useWindowSync } from './hooks/useWindowSync'
import { displayLyricsOffset } from './lib/listened-offset'
import { displayedLyricPosition } from './lib/session-calibration'
import { FIT_START, fitSearchStep, hidesWhilePaused, overlayContent, PAUSED_HIDE_DELAY_MS, upcomingLine, type FitSearch } from './lib/overlay-content'
import { languagePresentation, scriptPresentation } from './lib/script'
import { useKanaRow } from './hooks/useKanaRow'
import { RubyText } from './components/RubyText'
import { overlayColorVariables, overlayHex } from './lib/overlay-colors'
import { lineSweep, type LineSweep } from './lib/overlay-paint'
import { msUntilNextLyricChange, wallDelayMs } from './lib/lyric-clock'
import { activeAcousticAnchor } from './lib/clock'
import { RESIZE_EDGES, type ResizeEdge } from '../electron/overlay-resize'
import { OVERLAY_CONTROLS_WIDTH } from './lib/listen-bar'

export function Overlay() {
  usePlaybackConnection(false, false)
  const settingsReady = useWindowSync()
  const { playback, lyrics, settings, patchSettings, sessionCalibration } = useAppStore()
  useLayoutEffect(() => {
    if (settingsReady) void window.syllable.overlay.ready()
  }, [settingsReady])
  const activeLyrics = !playback?.track || lyrics?.trackId === playback.track.id ? lyrics : null
  const offsetMs = displayLyricsOffset(activeLyrics, playback?.playbackSource === 'demo' ? settings.offsetMs : 0, settings.listenOffset !== false)
  // The kana row is made for the view, not kept in the document (hooks/useKanaRow.ts).
  const shownLyrics = useKanaRow(activeLyrics, settings.enabledLanguages, settings.kanaAbove)
  const tracks = useMemo(() => visibleTracks(shownLyrics, settings.enabledLanguages, settings.romanization), [shownLyrics, settings.enabledLanguages, settings.romanization])
  const base = tracks.find(track => track.kind === 'original') ?? tracks[0]
  // Wake when the next line or word starts (at most 500 ms apart), not on a
  // fixed 80 ms tick: lines switch on time and idle lines cost ~2 renders/s.
  const nextDue = (clockMs: number) => base ? wallDelayMs(msUntilNextLyricChange(base.lines,
    displayedLyricPosition(clockMs, playback, activeLyrics, offsetMs, sessionCalibration)), activeAcousticAnchor(playback)?.rate) : undefined
  const position = displayedLyricPosition(usePosition(playback, 500, nextDue), playback, activeLyrics, offsetMs, sessionCalibration)
  const baseClass = base?.language === 'ja' ? 'japanese-grid' : base?.language === 'zh-Hans' ? 'chinese-text' : 'latin-text'
  const index = base ? activeLineIndex(base.lines, position) : -1
  // Nothing playing (Spotify closed, no media session): the last song's
  // document is still in the store and the clock reads 0, so a first line
  // stamped 0 ms was shown instead of the idle mark.
  const line = playback?.track ? base?.lines[index] : undefined
  const alignedSecondaries = useMemo(() => base ? tracks.filter(track => track.id !== base.id).map(track => ({ track, lines: alignSecondaryTrack(base.lines, track.lines) })) : [], [base, tracks])
  const secondaries = line ? alignedSecondaries.map(({ track, lines }) => ({ track, line: lines[index] })).filter(item => item.line) : []
  const content = overlayContent(playback, activeLyrics, line)
  const upcoming = settings.overlayNextLine && content.kind !== 'idle' && !activeLyrics?.untimedOriginal ? upcomingLine(base?.lines, index) : undefined
  const titlePresentation = content.kind === 'title' ? scriptPresentation(content.title, `${playback?.track?.artist ?? ''} ${playback?.track?.album ?? ''}`, base?.language) : null
  // The colour of the song's cover (lib/overlay-paint.ts, electron/cover-accent.ts): the reading rows take it, and the
  // line being sung runs into it from its own colour. A row the listener gave a colour keeps that colour.
  const accent = settings.overlayCoverTint !== false ? overlayHex(playback?.coverAccent) : undefined
  const tint = accent && !overlayHex(settings.overlayColors?.original) ? accent : undefined
  // The sweep through the line. A line timed word by word lights its words itself.
  const wordTimed = Boolean(line?.words?.length || line?.ruby?.some(part => part.words))
  const sweeps = settings.overlayLineProgress === true && content.kind === 'lyric' && !wordTimed && !activeLyrics?.untimedOriginal
  // Started again whenever the player reports (a seek, a pause, every poll), from where the song is then;
  // in between it runs by itself, so nothing here is drawn more often than the sweep's own steps.
  const sweepKey = `${playback?.track?.id ?? ''}|${line?.startMs ?? -1}|${playback?.observedAtMs ?? 0}|${playback?.isPlaying ? 1 : 0}|${offsetMs}`
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the position is read when the key changes, not followed
  const sweep = useMemo(() => sweeps && base ? lineSweep(base.lines, index, position) : undefined, [sweeps, sweepKey])
  const painted = (children: ReactNode, sweeping?: LineSweep) => tint || sweeping
    ? <div className="overlay-paint" aria-hidden="true"><em key={sweeping ? sweepKey : 'still'} className={`overlay-paint-run${sweeping ? ' sweeping' : ''}${sweeping && !playback?.isPlaying ? ' held' : ''}`}
      style={sweeping ? { animationDuration: `${sweeping.durationMs}ms`, animationDelay: `${-sweeping.elapsedMs}ms`, animationTimingFunction: `steps(${sweeping.steps}, end)` } : undefined}>{children}</em></div>
    : null
  const hitRegionText = JSON.stringify([Boolean(activeLyrics?.untimedOriginal), content.kind, content.kind === 'title' ? [content.title, content.subtitle] : line?.text, ...secondaries.map(item => [item.track.id, item.line?.text]), upcoming?.text])
  // Optional: a locked overlay leaves the desktop after playback has been
  // paused for a while and returns the moment it plays again.
  const playing = Boolean(playback?.isPlaying)
  const pauseHiding = settings.overlayHideWhenPaused === true && settings.positionLocked
  const [pausedLong, setPausedLong] = useState(false)
  useEffect(() => {
    if (!pauseHiding || playing) { setPausedLong(false); return }
    const timer = window.setTimeout(() => setPausedLong(true), PAUSED_HIDE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [pauseHiding, playing])
  const hiddenWhilePaused = hidesWhilePaused({ enabled: settings.overlayHideWhenPaused === true, locked: settings.positionLocked, playing, pausedForMs: pausedLong ? PAUSED_HIDE_DELAY_MS : 0 })
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; active: boolean } | null>(null)
  // The window's frame and its eight resize handles. The main process says when they show: the pointer inside the
  // unlocked window after reaching the words or an edge, a move or resize in progress, the moments after an unlock.
  const [framed, setFramed] = useState(false)
  useEffect(() => window.syllable.overlay.onFrameChanged(setFramed), [])
  const resizeRef = useRef<{ pointerId: number; active: boolean } | null>(null)
  const [resizing, setResizing] = useState(false)
  const layoutGeneration = useRef(0)
  const [layoutRevision, setLayoutRevision] = useState(0)
  // Shrink a line that does not fit the window (a long line wrapping to three
  // rows plus romaji and translation) instead of clipping its first and last
  // rows. Re-measured whenever the text, type settings, window or fonts change.
  const lyricsRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState(() => `${window.innerWidth}x${window.innerHeight}`)
  const [fontsRevision, setFontsRevision] = useState(0)
  useEffect(() => {
    const resize = () => setViewport(`${window.innerWidth}x${window.innerHeight}`)
    const fonts = () => setFontsRevision(value => value + 1)
    window.addEventListener('resize', resize)
    document.fonts.addEventListener('loadingdone', fonts)
    void document.fonts.ready.then(fonts)
    return () => { window.removeEventListener('resize', resize); document.fonts.removeEventListener('loadingdone', fonts) }
  }, [])
  const fitKey = `${hitRegionText}|${settings.fontSize}|${settings.fontWeight}|${settings.lineHeight}|${viewport}|${fontsRevision}|${layoutRevision}`
  const [fitState, setFitState] = useState<{ key: string; search: FitSearch }>({ key: '', search: FIT_START })
  const fitSearch = fitState.key === fitKey ? fitState.search : FIT_START
  const fit = fitSearch.value
  useLayoutEffect(() => {
    const box = lyricsRef.current, inner = contentRef.current
    if (!box || !inner || fitSearch.done) return
    const style = getComputedStyle(box)
    const available = box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
    const needed = inner.scrollHeight
    if (!(available > 0) || !(needed > 0)) return
    const fits = needed <= available + .5
    // The common case (fits at full size) costs no extra render.
    if (fits && fitSearch === FIT_START) return
    setFitState({ key: fitKey, search: fitSearchStep(fitSearch, fits) })
  }, [fitKey, fitSearch])
  // The preview of the next line never shrinks the line being sung: it is
  // shown only when it fits under it at full size. Set on the element itself
  // (before paint), so deciding it costs no extra render.
  useLayoutEffect(() => {
    const box = lyricsRef.current, inner = contentRef.current, next = nextRef.current
    if (!box || !inner || !next) return
    next.style.display = ''
    const style = getComputedStyle(box)
    const available = box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
    const needed = inner.scrollHeight + next.offsetHeight + parseFloat(getComputedStyle(next).marginTop)
    if (fit < 1 || !(available > 0) || needed > available + .5) next.style.display = 'none'
  }, [fitKey, fit])
  useEffect(() => {
    let frame = 0
    let pending = false
    const publish = () => {
      frame = 0
      if (pending) { pending = false; window.syllable.overlay.pointerMoved() }
    }
    const move = () => {
      if (frame) { pending = true; return }
      // Do not delay the first entry behind a frame: a quick click/drag must
      // acquire input before the next native fallback sample.
      window.syllable.overlay.pointerMoved()
      frame = requestAnimationFrame(publish)
    }
    // Arrives only while the window takes input; while it lets input through,
    // the main process samples the cursor instead (no movement is forwarded).
    // The main process reads the real cursor; no renderer coordinates are trusted.
    window.addEventListener('mousemove', move, { passive: true })
    window.addEventListener('mouseleave', move, { passive: true })
    return () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseleave', move)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])
  useEffect(() => {
    const cancel = () => {
      finishPointerDrag(dragRef, () => window.syllable.overlay.endMove())
      if (finishPointerDrag(resizeRef, () => window.syllable.overlay.endResize())) setResizing(false)
      window.syllable.overlay.pointerCaptured(false)
    }
    window.addEventListener('blur', cancel)
    return () => { window.removeEventListener('blur', cancel); cancel() }
  }, [settings.positionLocked])
  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current) return
    if (settings.positionLocked || event.button !== 0 || event.clientX < 9 || event.clientY < 9 || event.clientX > window.innerWidth - 9 || event.clientY > window.innerHeight - 9) return
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false }
    window.syllable.overlay.pointerCaptured(true)
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  const continueDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return
      drag.active = true
      window.syllable.overlay.beginMove()
    }
    window.syllable.overlay.moveTo(event.screenX, event.screenY)
  }
  // A handle on an edge or a corner: the main process follows the pointer and sizes the window (overlay-resize.ts).
  const beginResize = (edge: ResizeEdge) => (event: ReactPointerEvent<HTMLElement>) => {
    if (resizeRef.current || dragRef.current || settings.positionLocked || event.button !== 0) return
    resizeRef.current = { pointerId: event.pointerId, active: true }
    window.syllable.overlay.pointerCaptured(true)
    window.syllable.overlay.beginResize(edge)
    event.currentTarget.setPointerCapture(event.pointerId)
    setResizing(true)
    event.preventDefault()
    event.stopPropagation()
  }
  const continueResize = (event: ReactPointerEvent<HTMLElement>) => {
    if (resizeRef.current?.pointerId === event.pointerId) window.syllable.overlay.resizeTo()
  }
  const endResize = (event: ReactPointerEvent<HTMLElement>) => {
    if (!finishPointerDrag(resizeRef, () => window.syllable.overlay.endResize(), event.pointerId)) return
    window.syllable.overlay.pointerCaptured(false)
    setResizing(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  // Unlocked: Ctrl + wheel over the lyrics resizes the text in 2 px steps.
  const adjustFontSize = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (settings.positionLocked || !commandKeyHeld(event) || !event.deltaY) return
    const fontSize = Math.max(34, Math.min(88, settings.fontSize + (event.deltaY < 0 ? 2 : -2)))
    if (fontSize !== settings.fontSize) patchSettings({ fontSize })
  }
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!finishPointerDrag(dragRef, () => window.syllable.overlay.endMove(), event.pointerId)) return
    window.syllable.overlay.pointerCaptured(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  useLayoutEffect(() => {
    let frame = 0
    let settleTimer = 0
    let disposed = false
    let previousPayload = ''
    const publishHitRegions = () => {
      const readRegions = (selectors: string[]) => selectors.flatMap(selector => [...document.querySelectorAll(selector)]).map(element => {
        const rect = element.getBoundingClientRect()
        const pixel = (value: number) => Math.round(value * 2) / 2
        return { x: pixel(rect.x), y: pixel(rect.y), width: pixel(rect.width), height: pixel(rect.height) }
      }).filter(rect => rect.width > 0 && rect.height > 0)
      // Hidden while paused: nothing to hover or click, the whole window passes input through.
      const textRegions = hiddenWhilePaused ? [] : readRegions(['.overlay-primary', '.overlay-secondary'])
      const regions = hiddenWhilePaused ? [] : settings.backgroundEnabled ? readRegions(['.overlay-surface']) : textRegions
      const controlsAnchor = textRegions.length ? (() => {
        const left = Math.min(...textRegions.map(rect => rect.x))
        const right = Math.max(...textRegions.map(rect => rect.x + rect.width))
        const width = OVERLAY_CONTROLS_WIDTH
        const padding = 8
        const preferredX = settings.alignment === 'center' ? (left + right - width) / 2 : left
        return {
          x: Math.max(padding, Math.min(window.innerWidth - width - padding, preferredX)),
          y: 0
        }
      })() : undefined
      const layout = { generation: layoutGeneration.current, viewport: { width: window.innerWidth, height: window.innerHeight } }
      const payload = JSON.stringify({ regions, controlsAnchor, layout })
      if (payload === previousPayload) return
      previousPayload = payload
      void window.syllable.overlay.setHitRegions(regions, controlsAnchor, layout)
    }
    const refreshLayout = () => {
      previousPayload = ''
      schedulePublish()
      window.clearTimeout(settleTimer)
      // ResizeObserver does not report a position-only or completed transform
      // change. Measure again after monitor/font/line animation has settled.
      settleTimer = window.setTimeout(() => { previousPayload = ''; schedulePublish() }, 300)
    }
    const unsubscribeLayout = window.syllable.overlay.onLayoutReset(generation => {
      if (!Number.isSafeInteger(generation) || generation < layoutGeneration.current) return
      layoutGeneration.current = generation
      setLayoutRevision(generation)
      refreshLayout()
    })
    window.addEventListener('resize', refreshLayout)
    window.addEventListener('pageshow', refreshLayout)
    document.fonts.addEventListener('loadingdone', refreshLayout)
    void document.fonts.ready.then(() => { if (!disposed) refreshLayout() })
    const schedulePublish = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => { frame = 0; publishHitRegions() })
    }
    schedulePublish()
    const observer = new ResizeObserver(schedulePublish)
    const surface = document.querySelector('.overlay-surface')
    if (surface) observer.observe(surface)
    // The fixed-width surface can keep the same size while an inline lyric
    // becomes shorter or a translation/romanization arrives asynchronously.
    // Observe the actual hit targets too, including late font metric changes.
    document.querySelectorAll('.overlay-primary, .overlay-secondary').forEach(element => observer.observe(element))
    return () => {
      disposed = true
      unsubscribeLayout()
      window.removeEventListener('resize', refreshLayout)
      window.removeEventListener('pageshow', refreshLayout)
      document.fonts.removeEventListener('loadingdone', refreshLayout)
      window.clearTimeout(settleTimer)
      if (frame) window.cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [settings.backgroundEnabled, settings.positionLocked, settings.fontSize, settings.fontWeight, settings.lineHeight, settings.alignment, line?.startMs, hitRegionText, layoutRevision, fit, hiddenWhilePaused])
  const overlayStyle = {
    '--overlay-blur': `${settings.blur}px`, '--overlay-size': `${Math.max(34, settings.fontSize)}px`,
    '--overlay-bg-opacity': settings.backgroundOpacity / 100, '--overlay-text-opacity': settings.textOpacity / 100,
    '--overlay-radius': `${settings.cornerRadius}px`, '--overlay-line-height': settings.lineHeight / 100,
    '--overlay-font-weight': settings.fontWeight, '--overlay-fit': fit,
    // One variable per row the listener gave a colour; the style sheet falls back to each row's own colour.
    ...overlayColorVariables(settings.overlayColors),
    // The swept part of the line is the same hue a step deeper, so it stands out from the part still to come.
    ...(accent ? { '--overlay-accent': accent, '--overlay-accent-deep': `oklch(from ${accent} calc(l - .09) calc(c + .08) h)` } : {}),
    '--overlay-paint-tint': tint ?? 'transparent'
  } as React.CSSProperties

  return <div className={`overlay-shell ${settings.alignment} effect-${settings.textEffect} ${settings.backgroundEnabled ? 'has-background' : 'no-background'} ${settings.positionLocked ? 'position-locked' : ''} ${hiddenWhilePaused ? 'idle-hidden' : ''} ${framed && !settings.positionLocked ? 'framed' : ''} ${resizing ? 'resizing' : ''}`} style={overlayStyle} onPointerEnter={() => window.syllable.overlay.setControlsHover(true)} onPointerLeave={() => window.syllable.overlay.setControlsHover(false)}>
    <div className="overlay-surface">
      <div ref={lyricsRef} className="overlay-lyrics" onPointerDown={beginDrag} onPointerMove={continueDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
        onWheel={adjustFontSize} onDoubleClick={() => { if (!settings.positionLocked) void window.syllable.window.show() }}
        title={settings.positionLocked ? undefined : t('拖动移动 · 拖边角缩放 · Ctrl+滚轮调字号 · 双击打开客户端')}>
        <div ref={contentRef} className="overlay-line-content" key={`${layoutRevision}-${playback?.track?.id ?? 'none'}-${line?.startMs ?? -1}-${content.kind}`}>
          {content.kind === 'title' ? <>
            <div lang={titlePresentation!.lang} className={`overlay-primary title-card ${titlePresentation!.className}`}>{content.title}{painted(content.title)}</div>
            {content.subtitle && <div lang={scriptPresentation(content.subtitle).lang} className={`overlay-secondary artist ${scriptPresentation(content.subtitle).className}`}>{content.subtitle}</div>}
          </> : <div lang={base?.language === 'ja' ? 'ja' : base?.language === 'zh-Hans' ? 'zh-CN' : 'en'} className={`overlay-primary karaoke-line ${baseClass}`}>{line?.ruby ? <RubyText parts={line.ruby} positionMs={position} /> : line?.words?.length ? line.words.map((word, wordIndex) => <span className={position >= word.startMs ? 'sung' : ''} key={`${word.startMs}-${wordIndex}`}>{word.text}</span>) : line?.text?.trim() || '♪'}{!wordTimed && painted(line?.ruby ? <RubyText parts={line.ruby} /> : line?.text?.trim() || '♪', sweep)}</div>}
          {content.kind !== 'title' && secondaries.map(({ track, line: sibling }) => {
            const shown = languagePresentation(track.language)
            return <div lang={shown.lang} className={`overlay-secondary ${track.kind} ${shown.className}`} key={track.id}>{sibling?.text}</div>
          })}
          {activeLyrics?.untimedOriginal && <div className={`overlay-secondary ${currentLanguage() === 'en' ? 'latin-text' : 'chinese-text'}`} lang={currentLanguage() === 'en' ? 'en' : 'zh-CN'}>{t('暂无可信时间轴 · 原文可在客户端查看')}</div>}
        </div>
        {upcoming && <div ref={nextRef} lang={base?.language === 'ja' ? 'ja' : base?.language === 'zh-Hans' ? 'zh-CN' : 'en'} className={`overlay-secondary next-line ${baseClass}`}>{upcoming.text}</div>}
      </div>
    </div>
    {!settings.positionLocked && RESIZE_EDGES.map(edge => <span key={edge} className={`overlay-handle edge-${edge}`} aria-hidden="true"
      onPointerDown={beginResize(edge)} onPointerMove={continueResize} onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize} />)}
  </div>
}
