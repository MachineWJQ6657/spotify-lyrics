import type { AppSettings, LyricsCandidate, PlaybackSnapshot, TrackInfo } from './types'
import type { AppUpdateState } from './lib/app-update'

interface SyllableApi {
  audioSync: {
    prepare(mode?: 'reference' | 'vocal' | 'phoneme' | 'listen'): Promise<boolean>
    engineStatus(): Promise<import('../electron/audio-sync/local-asr').AsrStatus>
    phonemeStatus(): Promise<import('../electron/audio-sync/local-ctc').LocalCtcStatus>
    configureEngine(): Promise<import('../electron/audio-sync/local-asr').AsrStatus | null>
    vocal(value: import('./lib/vocal-sync-types').VocalCapture): Promise<import('./lib/vocal-sync-types').VocalResult>
    phoneme(value: import('./lib/vocal-sync-types').VocalCapture): Promise<import('./lib/phoneme-diagnostic-types').PhonemeDiagnosticResult>
    listen(value: import('./lib/vocal-sync-types').VocalCapture): Promise<import('../electron/audio-sync/lyric-offset-session').ListenResult>
    /** With a mode, clears only while that mode is the active one. */
    clear(mode?: 'listen'): Promise<boolean>
    /** The system-audio capture was refused: the main process forgets the screen it kept for it. */
    captureFailed(): void
    observation(value: import('../electron/audio-sync/acoustic-clock').AcousticObservation): Promise<'locked' | 'confirming' | 'rejected'>
  }
  auth: { status(): Promise<{ connected: boolean; localConnected?: boolean }>; login(clientId: string): Promise<{ connected: boolean }>; logout(): Promise<{ connected: boolean }> }
  playback: {
    current(): Promise<PlaybackSnapshot | null>
    exportDiagnostics(context: import('./lib/sync-diagnostics').LyricDiagnosticContext): Promise<boolean>
    command(command: 'play' | 'pause' | 'next' | 'previous'): Promise<{
      accepted: boolean
      action: 'play' | 'pause' | 'next' | 'previous' | 'seek-to-zero' | null
      pending: boolean
    }>
    seek(positionMs: number): Promise<void>
    onUpdate(callback: (value: PlaybackSnapshot | null | { error: string }) => void): () => void
  }
  lyrics: {
    fetch(track: TrackInfo, options?: { bypassCache?: boolean; preferredSource?: import('./types').LyricsSourceId; preferredTranslation?: import('./types').LyricsSourceId; reuseProviderResults?: boolean }): Promise<{
      syncedLyrics: string | null; plainLyrics: string | null; source: string; confidence?: number; matchedDurationMs?: number; transient?: boolean; instrumental?: boolean
      availableSources?: import('./types').LyricsDocument['availableSources']; preferredSourceUnavailable?: boolean
      availableTranslations?: import('./types').LyricsDocument['availableTranslations']; preferredTranslationUnavailable?: boolean
      textReference?: import('./types').LyricsDocument['textReference']
      additionalTracks?: Array<{ language: string; label: string; kind: 'translation' | 'romanization'; syncedLyrics: string; source: string }>
    } | null>
    search(query: { track: string; artist: string; album?: string; durationMs?: number }): Promise<LyricsCandidate[]>
    /** Songs matching free text (the search page). */
    findSongs(text: string): Promise<{ hits: import('./lib/song-reader').SongHit[]; failed: Array<'lrclib' | 'netease'> }>
    romanize(lines: string[], sung?: Array<Array<[number, string, string]> | null>): Promise<string[]>
    /** Each line with its readings marked on their kanji (lib/reading-marks.ts): the kana row and furigana are made from it. */
    readings?(lines: string[]): Promise<string[]>
    export(filename: string, content: string): Promise<string | null>
  }
  overlay: {
    ready(): Promise<boolean>
    restore(settings: Pick<AppSettings, 'overlayVisible' | 'clickThrough' | 'positionLocked' | 'overlayWidth' | 'overlayHeight'>): Promise<boolean>
    show(): Promise<boolean>; hide(): Promise<boolean>; setClickThrough(value: boolean): Promise<boolean>; setHitRegions(regions: Array<{ x: number; y: number; width: number; height: number }>, controlsAnchor?: { x: number; y: number }, layout?: { generation: number; viewport: { width: number; height: number } }): Promise<boolean>
    onLayoutReset(callback: (generation: number) => void): () => void
    setControlsHover(hovered: boolean): void
    pointerMoved(): void
      pointerCaptured(active: boolean): void
    getBounds(): Promise<{ x: number; y: number; width: number; height: number }>
    setSize(width: number, height: number): Promise<{ x: number; y: number; width: number; height: number }>
    beginMove(): void
    moveTo(x: number, y: number): void
    endMove(): void
    /** Resize by a handle drawn in the lyrics window; the main process follows the pointer itself. */
    beginResize(edge: import('../electron/overlay-resize').ResizeEdge): void
    resizeTo(): void
    endResize(): void
    /** When to draw the window's frame and handles (electron/main.ts publishOverlayFrame). */
    onFrameChanged(callback: (shown: boolean) => void): () => void
    setPosition(position: 'top' | 'center' | 'bottom'): Promise<{ x: number; y: number; width: number; height: number }>
    resetPosition(): Promise<{ x: number; y: number; width: number; height: number }>
    setMovable(value: boolean): Promise<boolean>
    onMovableChanged(callback: (value: boolean) => void): () => void
    onBoundsChanged(callback: (bounds: { x: number; y: number; width: number; height: number }) => void): () => void
    onVisibilityChanged(callback: (visible: boolean) => void): () => void
    onClickThroughChanged(callback: (value: boolean) => void): () => void
  }
  window: { show(section?: 'overlay-settings'): Promise<boolean>; onShowSection?(callback: (section: string) => void): () => void; minimize(): Promise<void>; maximize(): Promise<void>; setFullScreen?(on: boolean): Promise<boolean>; close(): Promise<void>;
    visibility(): Promise<boolean>; onVisibilityChanged(callback: (visible: boolean) => void): () => void }
  /** Windows login item (installed build only). */
  /** Listening calibration, as the bar over the desktop lyrics sees it (src/hooks/useListenBridge.ts). */
  listen?: {
    /** Asks the main window to listen to the current song again. False when it could not be asked. */
    relisten(): Promise<boolean>
    onRelistenRequest(callback: () => void): () => void
    publishState(state: import('./lib/listen-bar').ListenBarState): void
    state(): Promise<import('./lib/listen-bar').ListenBarState | null>
    onState(callback: (state: import('./lib/listen-bar').ListenBarState | null) => void): () => void
  }
  /** Small covers kept for songs played on this computer, by song id (electron/cover-store.ts). */
  library?: { covers(trackIds: string[]): Promise<Record<string, string>> }
  app?: { loginItem(): Promise<{ supported: boolean; enabled: boolean }>; setLoginItem(enabled: boolean): Promise<{ supported: boolean; enabled: boolean }>; setLanguage?(language: 'zh' | 'en'): Promise<boolean>; setIcon?(icon: 'dark' | 'light' | 'green'): Promise<boolean>; recentErrors?(): Promise<string[]>; revealErrorLog?(): Promise<boolean>; copyText?(text: string): Promise<boolean>; updateState?(): Promise<AppUpdateState>; checkUpdate?(): Promise<AppUpdateState>; installUpdate?(): Promise<boolean>; onUpdateState?(callback: (state: AppUpdateState) => void): () => void }
  meta: { redirectUri: string }
}

declare global { interface Window { syllable: SyllableApi } }
export {}
