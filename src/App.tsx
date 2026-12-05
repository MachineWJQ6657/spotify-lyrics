import { memo, useCallback, useEffect, useState, useSyncExternalStore, type DragEvent } from 'react'
import './app.css'
import { localizeLabel, sourceLabel } from './lib/source-label'
import { t, tk } from './lib/i18n'
import { Maximize2, Minimize2, PencilLine, Radio, Search, SlidersHorizontal, Sparkles } from 'lucide-react'
import { Titlebar } from './components/Titlebar'
import { SETTINGS_VIEWS, Sidebar, type AppView } from './components/Sidebar'
import { ClockedLyricsStage, ClockedLyricsEditor, ClockedPlayerBar } from './components/PlaybackSurfaces'
import { PANEL_TAB_EVENT, SettingsPanel, TAB_KEY } from './components/SettingsPanel'
import { SourceMenu } from './components/SourceMenu'
import { LYRICS_SOURCES, lyricsSourceIdOf } from './lib/lyrics-source'
import { LibraryView } from './components/LibraryView'
import { BrowseView } from './components/BrowseView'
import { useBrowseStore } from './store/useBrowseStore'
import { InfoView } from './components/InfoView'
import { useAppStore } from './store/useAppStore'
import { usePlaybackConnection } from './hooks/usePlayback'
import { useWindowSync } from './hooks/useWindowSync'
import { useKanaRow } from './hooks/useKanaRow'
import { decodeLyricFile, importLyricFiles, importMessage } from './lib/lyrics-import'
import { hasKana, scriptPresentation } from './lib/script'
import { BrandMark } from './components/BrandMark'
import { recordSurfaceRender } from './lib/render-probe'
import { connectListener, listeningTrackId, subscribeListening } from './lib/listen-controller'
import { useListenBridge } from './hooks/useListenBridge'
import { displayLyricsOffset } from './lib/listened-offset'
import { overlayHex } from './lib/overlay-colors'
import { acousticController } from './lib/acoustic-controller'
import { currentSessionCalibration } from './lib/session-calibration'
import { timingStatus } from './lib/timing-status'
import { lyricSeekTarget, seekPlayback } from './lib/seek'
import { formatTime } from './lib/clock'
import { hasUnseenNews, markNewsSeen, readSeenVersion } from './lib/changelog'
import { version as appVersion } from '../package.json'
import type { LyricLine, LyricsDocument } from './types'

const VIEW_TITLES: Record<AppView, string> = { now: tk('正在播放'), browse: tk('查歌词'), library: tk('歌词资料库'), sources: tk('歌词源'), settings: tk('偏好设置'), help: tk('帮助与诊断') }
const PANEL_KEY = 'syllable-ui-panel-collapsed'
// The panel is opened when it is wanted: only a stored "open" shows it at start.
const readPanelCollapsed = () => { try { return localStorage.getItem(PANEL_KEY) !== '0' } catch { return true } }
const FOCUS_KEY = 'syllable-ui-focus'
const readFocus = () => { try { return localStorage.getItem(FOCUS_KEY) === '1' } catch { return false } }

/**
 * Blurred album art behind the whole window. The previous cover stays under
 * the new one while it fades in, so a song change never flashes to black.
 * A missing cover (thumbnail not delivered yet) keeps the last one.
 */
const Backdrop = memo(function Backdrop({ cover }: { cover?: string }) {
  const [layers, setLayers] = useState<string[]>(() => cover ? [cover] : [])
  useEffect(() => {
    if (cover) setLayers(current => current[current.length - 1] === cover ? current : [...current.slice(-1), cover])
  }, [cover])
  return <div className="app-backdrop" aria-hidden="true">
    {layers.map(url => <div key={url} className="app-backdrop-art" style={{ backgroundImage: `url(${JSON.stringify(url)})` }} />)}
  </div>
})

export function App() {
  recordSurfaceRender('shell')
  usePlaybackConnection()
  useWindowSync()
  useEffect(() => acousticController.connect(), [])
  useEffect(() => connectListener(), [])
  useListenBridge()
  const { playback, lyrics, settings, demoMode, localConnected, editorOpen, setEditorOpen, setLyrics, patchSettings, retryCurrentLyrics, setLyricsSource, setTranslationSource, sessionCalibration } = useAppStore()
  const activeLyrics = !playback?.track || lyrics?.trackId === playback.track.id ? lyrics : null
  const lyricOffset = displayLyricsOffset(activeLyrics, demoMode ? settings.offsetMs : 0, settings.listenOffset !== false)
  // What the lyric list shows: the document plus the kana row made for the view (hooks/useKanaRow.ts). Everything that edits or saves keeps using the document itself.
  const shownLyrics = useKanaRow(activeLyrics, settings.enabledLanguages, settings.kanaAbove)
  const manual = currentSessionCalibration(sessionCalibration, playback, activeLyrics)
  const [view, setView] = useState<AppView>('now')
  // A dot on the help page until the list of recent updates there has been opened.
  const [news, setNews] = useState(() => hasUnseenNews(readSeenVersion(), appVersion))
  useEffect(() => {
    if (view !== 'help' || !news) return
    markNewsSeen(appVersion)
    setNews(false)
  }, [view, news])
  const [panelCollapsed, setPanelCollapsed] = useState(readPanelCollapsed)
  const togglePanel = useCallback(() => setPanelCollapsed(value => {
    try { localStorage.setItem(PANEL_KEY, value ? '0' : '1') } catch { /* view-only preference */ }
    return !value
  }), [])
  // The immersive page (0.5.0; "focus mode" before): the window fills the screen
  // with the song's cover behind large lyrics in the cover's colour. The song
  // header and the player bar come with the pointer and go again. F11 toggles
  // it; Esc leaves it when nothing else is open to close first.
  const [focus, setFocus] = useState(readFocus)
  const toggleFocus = useCallback(() => setFocus(value => {
    try { localStorage.setItem(FOCUS_KEY, value ? '0' : '1') } catch { /* view-only preference */ }
    return !value
  }), [])
  const focusActive = focus && view === 'now'
  useEffect(() => { void window.syllable.window.setFullScreen?.(focusActive) }, [focusActive])
  // The header and the player bar of the immersive page: shown while the pointer moves, gone 2.5 s after it rests.
  const [chromeShown, setChromeShown] = useState(true)
  useEffect(() => {
    if (!focusActive) { setChromeShown(true); return }
    let timer = window.setTimeout(() => setChromeShown(false), 2500)
    const wake = () => {
      setChromeShown(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setChromeShown(false), 2500)
    }
    window.addEventListener('mousemove', wake)
    window.addEventListener('keydown', wake)
    return () => { window.clearTimeout(timer); window.removeEventListener('mousemove', wake); window.removeEventListener('keydown', wake) }
  }, [focusActive])
  const coverColor = overlayHex(playback?.coverAccent)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'F11') { event.preventDefault(); if (view === 'now') toggleFocus(); return }
      if (event.key !== 'Escape' || !focusActive || event.defaultPrevented) return
      if (document.querySelector('.editor-backdrop, .lyrics-find, .lyric-menu, .source-popover')) return
      toggleFocus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view, focusActive, toggleFocus])
  // "悬浮窗设置" on the overlay's control bar: expand the panel at its overlay tab.
  useEffect(() => window.syllable.window.onShowSection?.(section => {
    if (section !== 'overlay-settings') return
    try { localStorage.setItem(TAB_KEY, 'overlay'); localStorage.setItem(PANEL_KEY, '0') } catch { /* view-only preference */ }
    setPanelCollapsed(false)
    // The panel is hidden in focus mode: leave it so the settings asked for are visible.
    try { localStorage.setItem(FOCUS_KEY, '0') } catch { /* view-only preference */ }
    setFocus(false)
    window.dispatchEvent(new CustomEvent(PANEL_TAB_EVENT, { detail: 'overlay' }))
  }), [])
  const listening = useSyncExternalStore(subscribeListening, listeningTrackId) === (playback?.track?.id ?? null) && Boolean(playback?.track)
  const durationMs = playback?.track?.durationMs
  const seekLine = useCallback((line: LyricLine) => { void seekPlayback(lyricSeekTarget(line.startMs, lyricOffset, durationMs)).catch(() => {}) }, [lyricOffset, durationMs])
  const seekLabel = useCallback((line: LyricLine) => formatTime(lyricSeekTarget(line.startMs, lyricOffset, durationMs)), [lyricOffset, durationMs])
  const status = timingStatus({
    document: activeLyrics, sessionCalibrated: Boolean(manual), listening, listenEnabled: settings.listenOffset !== false,
    acousticAnchor: Boolean(playback?.isPlaying && playback.acousticAnchor && Date.now() < playback.acousticAnchor.expiresAtMs)
  })
  const [dropMessage, setDropMessage] = useState('')
  const openEditor = useCallback(() => setEditorOpen(true), [setEditorOpen])
  // A song of the library is read on the search page, whatever is playing.
  const readSaved = useCallback((document: LyricsDocument) => { useBrowseStore.getState().openSaved(document); setView('browse') }, [])
  const headingTitle = playback?.track?.name ?? ''
  const headingArtist = playback?.track?.artist ?? ''
  const headingAlbum = playback?.track?.album ?? ''
  const originalLanguage = activeLyrics?.tracks.find(track => track.kind === 'original')?.language
  const japaneseContext = [headingTitle, headingArtist, headingAlbum].find(hasKana) ?? ''
  const titlePresentation = scriptPresentation(headingTitle, japaneseContext, originalLanguage)
  const artistPresentation = scriptPresentation(headingArtist, japaneseContext, originalLanguage)
  const albumPresentation = scriptPresentation(headingAlbum, japaneseContext, originalLanguage)
  const mixLabel = playback?.transition ? 'MIX' : ''
  // Singles often repeat the title as the album name; say it once.
  const showAlbum = Boolean(headingAlbum) && headingAlbum.trim().toLowerCase() !== headingTitle.trim().toLowerCase()
  // The badge names the provider on screen ("网易云音乐"); imported or edited lyrics keep their own label.
  const shownSource = (activeLyrics?.tracks.find(track => track.kind === 'original') ?? activeLyrics?.tracks[0])?.source
  const shownProvider = LYRICS_SOURCES.find(item => item.id === lyricsSourceIdOf(shownSource))?.label
  // sourceLabel() answers in the interface language; tk() only marks the texts it is given.
  const sourceText = shownProvider ? localizeLabel(shownProvider) : sourceLabel(shownSource ?? (activeLyrics?.instrumental ? tk('纯音乐') : activeLyrics?.lookupFailed ? tk('歌词源暂时不可用') : activeLyrics?.providerRevision !== undefined && !activeLyrics.untimedOriginal ? tk('未找到歌词') : tk('正在搜索歌词…')))

  const importDroppedLyrics = async (event: DragEvent<HTMLDivElement>) => {
    // Text dragged into a text field (the paste box, the editor) is the field's own business.
    if (!event.dataTransfer.files.length && (event.target as HTMLElement).closest?.('textarea, input')) return
    event.preventDefault()
    // A dropped file belongs to the playing song. On the search page another
    // song is on screen, and the file would silently go to the wrong one.
    if (view === 'browse') {
      setDropMessage(t('歌词文件是导入给正在播放的歌的：请拖到「正在播放」页'))
      window.setTimeout(() => setDropMessage(''), 4000)
      return
    }
    const files = [...event.dataTransfer.files].filter(file => /\.(?:lrc|txt)$/i.test(file.name))
    if (!files.length) { setDropMessage(t('只支持 LRC 或 TXT 歌词文件')); return }
    const texts = await Promise.all(files.map(async file => ({ name: file.name, text: decodeLyricFile(await file.arrayBuffer()) })))
    const state = useAppStore.getState()
    const result = importLyricFiles(state.lyrics, state.playback?.track ?? undefined, texts)
    if (result.document) {
      setLyrics(result.document)
      patchSettings({ enabledLanguages: [...new Set([...state.settings.enabledLanguages, ...result.imported.map(track => track.language)])] })
    }
    setDropMessage(importMessage(result))
    window.setTimeout(() => setDropMessage(''), result.document ? 2400 : 5000)
  }

  useEffect(() => {
    // Restore native behavior as one transaction, before making the overlay
    // visible. The auxiliary renderer separately acknowledges its styled DOM.
    void window.syllable.overlay.restore(useAppStore.getState().settings)
  }, [])

  useEffect(() => {
    if (!demoMode) return
    const resetDemo = setInterval(() => {
      const state = useAppStore.getState()
      if (state.demoMode && state.playback?.track && Date.now() - state.playback.observedAtMs > state.playback.track.durationMs) state.startDemo()
    }, 1000)
    return () => clearInterval(resetDemo)
  }, [demoMode])

  const panelButton = <button className="header-icon header-panel" aria-pressed={!panelCollapsed} aria-label={panelCollapsed ? t('展开设置面板') : t('收起设置面板')} title={panelCollapsed ? t('显示与同步：语言、校准、悬浮窗') : t('收起设置面板')} onClick={togglePanel}><SlidersHorizontal size={16} /></button>
  const settingsView = SETTINGS_VIEWS.includes(view)
  return <div className={`app-shell view-${view}${focusActive ? ' immersive' : ''}${focusActive && !chromeShown && !editorOpen ? ' chrome-hidden' : ''}`} onDragOver={event => event.preventDefault()} onDrop={event => void importDroppedLyrics(event)} style={{ '--lyric-size': `${settings.fontSize}px`, ...(coverColor ? { '--sy-cover': coverColor } : {}) } as React.CSSProperties}>
    <Backdrop cover={playback?.track?.coverUrl || undefined} />
    <Titlebar title={t(VIEW_TITLES[view])} />
    <div className={`body-grid ${panelCollapsed ? 'panel-collapsed' : ''} ${focusActive ? 'focus-mode' : ''}`}>
      <Sidebar active={view} onChange={setView} news={news} />
      <main className="main-content">
        {settingsView && <div className="page-tabs" role="tablist" aria-label={t('设置')}>{SETTINGS_VIEWS.map(item => <button key={item} role="tab" aria-selected={view === item} onClick={() => setView(item)}>{t(VIEW_TITLES[item])}{item === 'help' && news && <i className="nav-news" />}</button>)}<span />{panelButton}</div>}
        {view === 'browse' ? <BrowseView panelButton={panelButton} /> : view === 'library' || view === 'sources' ? <LibraryView mode={view} openEditor={openEditor} onRead={readSaved} /> : view === 'settings' || view === 'help' ? <InfoView mode={view} openEditor={openEditor} /> : <>
        <div className="now-header">
          <div className="now-track-heading">
            <div className="header-cover">{playback?.track?.coverUrl ? <img src={playback.track.coverUrl} /> : <BrandMark size={40} title="Syllable" />}</div>
            <div>
            <span className={`eyebrow ${demoMode ? 'demo' : ''}`} title={demoMode ? t('演示模式，尚未同步 Spotify') : localConnected ? t('已连接本机 Spotify 媒体会话') : t('已连接 Spotify Web API')}><Radio size={12} /><span>{demoMode ? t('演示模式 · 未连接') : localConnected ? t('Spotify 桌面端') : 'Spotify Web API'}</span></span>
            <h1 {...titlePresentation}>{playback?.track?.name ?? t('等待 Spotify 播放')}</h1>
            <p><span {...artistPresentation}>{playback?.track?.artist ?? t('连接 Spotify 后自动开始')}</span>{(showAlbum || !playback?.track) && <><i /><span {...albumPresentation}>{playback?.track?.album ?? 'Syllable'}</span></>}</p>
            </div>
          </div>
          <div className="source-badges">{status.tone !== 'neutral' && <span className={`timing-chip tone-${status.tone}`} title={status.title}>{status.tone === 'listening' && <span className="listen-pulse" />}{status.label}</span>}{demoMode && <span className="not-connected">{t('打开 Spotify 桌面端并播放歌曲')}</span>}{(demoMode || !playback?.track) && <button className="header-browse" title={t('不用播放，搜索一首歌看歌词')} onClick={() => setView('browse')}><Search size={13} />{t('查歌词')}</button>}{mixLabel && <span title={t('这首歌带有 Spotify 自定义转场')}><Sparkles size={13} />{mixLabel}</span>}<SourceMenu document={activeLyrics} label={sourceText} disabled={demoMode || !playback?.track} onSelect={setLyricsSource} onSelectTranslation={setTranslationSource} onSearch={openEditor} /><button className="header-icon header-focus" aria-pressed={focusActive} aria-label={t('沉浸模式')} title={focusActive ? t('退出沉浸模式（Esc 或 F11）') : t('沉浸模式：全屏大字歌词（F11）')} onClick={toggleFocus}>{focusActive ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button><button className="header-icon header-edit" aria-label={t('编辑')} title={t('搜索歌词、编辑与逐行校时')} onClick={openEditor}><PencilLine size={15} /></button>{panelButton}</div>
        </div>
        <div className={`lyric-card ${settings.mainAlignment === 'center' ? 'lyrics-centered' : ''}`}>
        <ClockedLyricsStage playback={playback} document={shownLyrics} offsetMs={lyricOffset} sessionCalibration={sessionCalibration} enabled={settings.enabledLanguages} romanization={settings.romanization} onRetry={retryCurrentLyrics}
          onSeekLine={seekLine} seekLabel={seekLabel} onSearch={openEditor} />
        </div>
        </>}
      </main>
      {!panelCollapsed && <SettingsPanel onCollapse={togglePanel} />}
    </div>
    <ClockedPlayerBar playback={playback} demoMode={demoMode} />
    {editorOpen && <ClockedLyricsEditor playback={playback} document={activeLyrics} offsetMs={lyricOffset} sessionCalibration={sessionCalibration} />}
    {dropMessage && <div className="drop-toast">{dropMessage}</div>}
  </div>
}
