import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, powerMonitor, screen, shell, systemPreferences, Tray } from 'electron'
import { OVERLAY_GRIP_PX, visibleOverlayPlacement } from './overlay-placement'
import path from 'node:path'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SpotifyRateLimitError, SpotifyService } from './spotify'
import { isLyricsSourceId, timedLyricsStats } from './lyrics-provider'
import { fetchLyrics, lyricsThread, onLyricsWorkerReport, searchLyrics, stopLyricsWorker } from './lyrics-client'
import { romanizeLines, kanaLines, readingLines, analyzeJapaneseLines } from './romanizer'
import type { LocalPlaybackSource } from './local-playback'
import type { AppUpdater, UpdateRelaunch, UpdateState } from './app-updater'
import { WindowBoundsStore, type StoredWindowBounds } from './store'
import { enforceWindowsToolWindow, type ToolWindowStyleResult } from './windows-tool-window'
import { inspectWindowRegion } from './windows-window-region'
import { TransportGate, type TransportBackend } from './transport-gate'
import { createErrorLog, recentErrorEntries } from './error-log'
import { CoverStore } from './cover-store'
import { accentFromPixels } from './cover-accent'
import { trayTooltipText } from './tray-tooltip'
import { MAC_TRAY_POINTS, macTrayBitmap } from './mac-tray-icon'
import { MacLoginItem } from './mac-login-item'
import { createMainWindowStateWriter, fitWindowToWorkArea, readMainWindowState } from './main-window-state'
import { PlaybackRequestGate } from './playback-request-gate'
import { PlaybackRefreshGate } from './playback-refresh-gate'
import { PlaybackDiagnostics } from './playback-diagnostics'
import { DiagnosticExporter } from './diagnostic-export'
import { sanitizeLyricDiagnosticContext } from '../src/lib/sync-diagnostics'
import { createQaChecks } from './qa-checks'
import { overlayInputState } from './overlay-input'
import { OVERLAY_CONTROLS_WIDTH, parseListenBarState, type ListenBarState } from '../src/lib/listen-bar'
import { isResizeEdge, OVERLAY_MIN_HEIGHT, OVERLAY_MIN_WIDTH, resizedOverlayBounds, type ResizeEdge } from './overlay-resize'
import { OverlayLayoutGate } from './overlay-layout'
import { isOverOverlayRegion } from './overlay-hover'
import { searchSongs } from './song-search'
import { setLanguage, t } from '../src/lib/i18n'
import { appIconFile, appIconOf, type AppIcon } from '../src/lib/app-icon'
import { readAppIcon, writeAppIcon } from './app-icon-state'
import { advanceHoverIntent, HOVER_OUTSIDE, HOVER_REST_MS, type HoverIntent } from './overlay-hover-intent'
import { AcousticClock, type AcousticObservation } from './audio-sync/acoustic-clock'
import { LocalAsr } from './audio-sync/local-asr'
import { VocalSync } from './audio-sync/vocal-sync'
import { LocalCtc } from './audio-sync/local-ctc'
import { PhonemeSession } from './audio-sync/phoneme-session'
import { LyricOffsetSession } from './audio-sync/lyric-offset-session'
import { readPronunciations } from './audio-sync/pronunciation-client'
import { matchPhonemeInWorker } from './audio-sync/ctc-worker-client'
import { watchWindowVisibility, windowVisible } from './window-visibility'
import { paintRecovery, waitForFirstPaint, waitForLoad } from './first-paint'
import { NextTrackPrefetcher } from './next-track-prefetch'
import { parseLrc } from '../src/lib/lyrics'
import type { VocalCapture } from '../src/lib/vocal-sync-types'

// All three windows load the same trusted local renderer. Reusing one renderer
// process removes most of the per-window Chromium overhead while preserving GPU
// acceleration for smooth lyric animation.
app.commandLine.appendSwitch('process-per-site')
if (process.platform === 'win32') app.setAppUserModelId('studio.syllable.desktop')

const directory = path.dirname(fileURLToPath(import.meta.url))
const spotify = new SpotifyService()
const acousticClock = new AcousticClock()
const audioSyncRoots = [path.join(process.resourcesPath, 'audio-sync'),
  path.resolve(app.getAppPath(), '.tools/audio-sync'), path.resolve(app.getAppPath(), '../../../../.tools/audio-sync'),
  path.resolve(app.getAppPath(), '../../../../../.tools/audio-sync'),
  // macOS: an installed app is replaced as a whole by an update, so the runtime and the model live in the profile.
  ...(process.platform === 'darwin' ? [path.join(app.getPath('userData'), 'audio-sync')] : [])]
const vocalSync = new VocalSync(new LocalAsr(path.join(app.getPath('userData'), 'local-asr.json'),
  path.join(app.getPath('temp'), 'syllable-local-asr'), audioSyncRoots))
const localCtc = new LocalCtc({ roots: audioSyncRoots, runnerPath: app.isPackaged
  ? path.join(process.resourcesPath, 'audio-sync/romaji-ctc-runner.py')
  : path.join(app.getAppPath(), 'scripts/audio-sync/romaji-ctc-runner.py') })
const phonemeSession = new PhonemeSession(localCtc, matchPhonemeInWorker)
const lyricOffsetSession = new LyricOffsetSession(localCtc, analyzeJapaneseLines, undefined, readPronunciations)
let activeAudioMode: 'reference' | 'vocal' | 'phoneme' | 'listen' | null = null
let audioCaptureGrantUntil = 0
/**
 * The screen named as the video half of a system-audio capture (the page
 * stops that half at once; Chromium grants no capture without one). Asking
 * Windows for the screen list blocks this thread, 458 ms measured, and
 * listening asks at every song, so the answer is kept until the displays
 * change or a capture fails.
 */
let captureScreenSource: Electron.DesktopCapturerSource | null = null
let localSpotify: LocalPlaybackSource | null = null
let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let overlayControlsWindow: BrowserWindow | null = null
let overlayControlsHideTimer: NodeJS.Timeout | null = null
// A pointer merely crossing the lyrics, or parked on them while the user
// works underneath, should not pop up the control bar: it opens when the
// pointer comes to rest on them after moving there (overlay-hover-intent.ts).
let overlayHoverIntent: HoverIntent = HOVER_OUTSIDE
let overlayHoverReady = false
let overlayHovered = false
let overlayControlsHovered = false
let transparentHoverTimer: NodeJS.Timeout | null = null
let controlsRecoveryUntil = 0
let overlayDragSettleTimer: NodeJS.Timeout | null = null
let overlayControlsRaisePending = false
let overlayControlsSuppressedUntil = 0
let overlayControlsAnchor: Electron.Point | null = null
let pollTimer: NodeJS.Timeout | null = null
let lastPlayback: Awaited<ReturnType<typeof spotify.getPlayback>> = null
let tray: Tray | null = null
let quitting = false
let boundsSaveTimer: NodeJS.Timeout | null = null
let boundsPublishTimer: NodeJS.Timeout | null = null
let pendingBoundsShapeUpdate = false
let applyingOverlayBounds = false
let overlayBoundsOperation = 0
let overlayBoundsReady: Promise<void> = Promise.resolve()
let overlayBoundsRestored = false
let hadStoredOverlayBounds = false
let overlayRestoreStarted = false
let overlayNativeRestored = false
let overlayShowRequested = false
let acknowledgeOverlayRenderer!: () => void
let acknowledgeOverlaySettings!: () => void
const overlayRendererReady = new Promise<void>(resolve => { acknowledgeOverlayRenderer = resolve })
const overlaySettingsReady = new Promise<void>(resolve => { acknowledgeOverlaySettings = resolve })
let quitFlushed = false
let firstOverlayPresentation: { bounds: Electron.Rectangle; movable: boolean; clickThrough: boolean; ignored: boolean } | null = null
const transportGate = new TransportGate()
const playbackRequests = new PlaybackRequestGate()
const playbackRefreshes = new PlaybackRefreshGate()
const playbackDiagnostics = new PlaybackDiagnostics()
const diagnosticExporter = new DiagnosticExporter()
let overlayClickThrough = false
let overlayMouseIgnored = false
let overlayMovable = true
/** What the main window last said about listening calibration for the current song. */
let listenBarState: ListenBarState | null = null
/** A move of the lyrics by pointer, or with `edge` a resize by one of the handles the lyrics page draws. */
let overlayPointerDrag: { cursor: Electron.Point; bounds: Electron.Rectangle; fromControls: boolean; controlsWereVisible: boolean; edge?: ResizeEdge; target?: Electron.Rectangle } | null = null
/** The pointer reached the unlocked lyrics and is still inside their window: all of it takes input (overlay-input.ts). */
let overlayEngaged = false
/** Whether the lyrics page has been told to draw the window's frame and handles. */
let overlayFrameShown = false
/** The frame is drawn until then after an unlock, wherever the pointer is: it shows what was unlocked. */
let overlayFrameUntil = 0
/** Self-tests only (--syllable-qa-view): where the pointer is taken to be, so no test moves the user's mouse. */
let qaCursor: Electron.Point | null = null
/** The pointer, for everything that asks whether it is over the lyrics. */
const cursorPoint = () => qaCursor ?? screen.getCursorScreenPoint()
let overlayNativeGesture = false
let overlayPointerCaptured = false
let overlayFirstPaintReady: Promise<boolean> = Promise.resolve(false)
let lastOverlayDragEndedAt = 0
let overlayHitRegions: Array<{ x: number; y: number; width: number; height: number }> = []
const overlayLayout = new OverlayLayoutGate()
let overlayShapeKey = ''
let overlayShapeTimer: NodeJS.Timeout | null = null
let overlayLayoutRetry: NodeJS.Timeout | null = null
let displayRecoveryTimer: NodeJS.Timeout | null = null
let displayRecoveryBounds: StoredWindowBounds | null = null
let stableOverlayBounds: StoredWindowBounds | null = null
let displayRecoveryRevision = 0
let pendingDisplayRecoveryReason = ''
let overlayRemapPending = false
let lastOverlayViewportKey = ''
let lastBroadcastCoverTrackId = ''
const windowBoundsStore = new WindowBoundsStore()
const hasSingleInstanceLock = app.requestSingleInstanceLock()
const qaCapturePath = process.argv.find(value => value.startsWith('--syllable-qa-capture='))?.slice('--syllable-qa-capture='.length)
const qaView = process.argv.find(value => value.startsWith('--syllable-qa-view='))?.slice('--syllable-qa-view='.length)
const qaLogPath = process.argv.find(value => value.startsWith('--syllable-qa-log='))?.slice('--syllable-qa-log='.length)
const forceOverlayForQa = process.argv.includes('--syllable-force-overlay')
const secondaryMonitorQa = process.argv.includes('--syllable-secondary-test') || process.env.SYLLABLE_SECONDARY_TEST === '1'
/** Started by the Windows login item: stay in the tray, show only the desktop lyrics. */
const startedAtLogin = process.argv.includes('--syllable-autostart')
const LOGIN_ITEM_ARGS = ['--syllable-autostart']
const liveAudioQa = qaView === 'audio-sync-live' || qaView === 'audio-phoneme-live'
// Offscreen audio-panel checks must not interrupt the user's active desktop.
// This mode requires explicit QA capture arguments and an isolated profile.
/**
 * A test instance with no window on any screen, for checks while the computer
 * has a single display: the pages load and run, nothing is ever shown, and
 * there is no tray icon and no global shortcut. Needs an isolated profile.
 */
const hiddenTestInstance = process.argv.includes('--syllable-hidden-test') && process.argv.some(value => value.startsWith('--user-data-dir='))
const headlessAudioQa = hiddenTestInstance || (process.argv.includes('--syllable-qa-headless') && Boolean(qaCapturePath)
  && (qaView === 'audio-sync' || liveAudioQa || qaView === 'performance')
  && process.argv.some(value => value.startsWith('--user-data-dir=')))
const qaLog = (message: string) => { if (qaLogPath) void appendFile(qaLogPath, `${new Date().toISOString()} ${message}\n`, 'utf8') }
/**
 * An installed copy keeps itself up to date from the releases on GitHub (app-updater.ts; on Windows a copy the
 * installer put in place, not one unpacked from the zip). A test
 * instance without windows may be pointed at a folder address of its own instead, to rehearse an update.
 */
let updater: AppUpdater | null = null
const updateFeedForQa = hiddenTestInstance ? process.argv.find(value => value.startsWith('--syllable-update-feed='))?.slice('--syllable-update-feed='.length) : undefined
const UPDATE_FIRST_CHECK_MS = 20_000
const UPDATE_CHECK_EVERY_MS = 6 * 60 * 60_000
/** How often a version that is ready looks for a quiet moment to install itself. */
const UPDATE_QUIET_LOOK_MS = 60_000
onLyricsWorkerReport(message => { qaLog(message); console.warn(message) })
// Main-process errors go to <userData>/error.log instead of Electron's modal
// "A JavaScript error occurred" dialog: a timer that throws (for example on a
// window destroyed during quit) must not interrupt the desktop, and a crash
// the user notices must leave a trace to diagnose.
const writeErrorLog = createErrorLog(() => { try { return path.join(app.getPath('userData'), 'error.log') } catch { return null } })
const logMainError = (kind: string, error: unknown) => {
  console.error(`[${kind}]`, error)
  qaLog(`main error: ${kind}: ${error instanceof Error ? error.message : String(error)}`)
  void writeErrorLog(kind, error)
}
process.on('uncaughtException', error => logMainError('uncaughtException', error))
process.on('unhandledRejection', reason => logMainError('unhandledRejection', reason))
app.on('child-process-gone', (_event, details) => {
  if (details.reason !== 'clean-exit') logMainError('child-process-gone', `${details.type} ${details.reason} exitCode=${details.exitCode}${details.name ? ` name=${details.name}` : ''}`)
})
app.on('render-process-gone', (_event, contents, details) => {
  if (details.reason !== 'clean-exit') logMainError('render-process-gone', `${contents.getURL().split('#')[1] || 'main'} ${details.reason} exitCode=${details.exitCode}`)
})
let qaVocalCaptures = 0
let qaVocalAnalyses = 0
const loggedToolWindowStyles = new Set<string>()

function formatHexStyle(style: number | undefined) {
  return style === undefined ? 'unknown' : `0x${style.toString(16).padStart(8, '0')}`
}

function logToolWindowStyleOnce(label: string, result: ToolWindowStyleResult) {
  if (!qaLogPath || loggedToolWindowStyles.has(label)) return
  qaLog(`native tool window ${label}: ok=${result.ok}; changed=${result.changed}; before=${formatHexStyle(result.before)}; after=${formatHexStyle(result.after)}${result.error ? `; error=${result.error}` : ''}`)
  // A failed early attempt can recover after Chromium finishes creating the
  // native window, so only suppress later diagnostics after a verified result.
  if (result.ok) loggedToolWindowStyles.add(label)
}

function applyToolWindowStyle(window: BrowserWindow, label: string) {
  if (window.isDestroyed()) return
  window.setSkipTaskbar(true)
  logToolWindowStyleOnce(label, enforceWindowsToolWindow(window))
}

function bindToolWindowStyle(window: BrowserWindow, label: string) {
  const apply = () => applyToolWindowStyle(window, label)
  apply()
  window.on('ready-to-show', apply)
  window.on('show', apply)
  window.webContents.on('did-finish-load', apply)
}

function rendererUrl(route = '') {
  if (process.env.ELECTRON_RENDERER_URL) return `${process.env.ELECTRON_RENDERER_URL}${route}`
  return `${pathToFileURL(path.join(directory, '../renderer/index.html')).toString()}${route}`
}

function controlsRendererUrl() {
  return rendererUrl('#/overlay-controls')
}

// The colouring of the icon the user chose (settings.appIcon), read from a file of the main process before the
// first window and the tray are made (app-icon-state.ts).
let chosenIcon: AppIcon | null = null
const appIconStateFile = () => path.join(app.getPath('userData'), 'app-icon.json')
function chosenAppIcon() {
  chosenIcon ??= readAppIcon(appIconStateFile())
  return chosenIcon
}
function appIconPath(extension: 'ico' | 'png') {
  const name = appIconFile(chosenAppIcon(), extension)
  return app.isPackaged ? path.join(process.resourcesPath, name) : path.join(directory, '../../build', name)
}

function appIcon() {
  return nativeImage.createFromPath(appIconPath('ico'))
}

/**
 * macOS: the Dock shows the app's own icon, the dark colouring. Another colouring is put there while the app runs,
 * from pictures drawn with the free room a Dock icon has (build/dock, scripts/generate-mac-icon.mjs). The dark one
 * is only set on a change back to it, so that an untouched Dock icon stays the system's own rendering.
 */
function applyDockIcon(changed = false) {
  if (process.platform !== 'darwin' || !app.dock || (chosenAppIcon() === 'dark' && !changed)) return
  const name = appIconFile(chosenAppIcon(), 'png')
  const image = nativeImage.createFromPath(app.isPackaged ? path.join(process.resourcesPath, 'dock', name) : path.join(directory, '../../build/dock', name))
  if (!image.isEmpty()) app.dock.setIcon(image)
}

/**
 * macOS: the desktop lyrics and their toolbar are panels, the kind of window that may lie over an app in full
 * screen, and they are on every desktop. The panel type spares the change of the whole app's kind that
 * setVisibleOnAllWorkspaces would otherwise make (it hides the Dock icon and the windows for a moment).
 */
const MAC_FLOATING_WINDOW = process.platform === 'darwin' ? { type: 'panel' } : {}
function floatOnEveryDesktop(window: BrowserWindow) {
  if (process.platform === 'darwin') window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
}

function defaultOverlayBounds(width = 820, height = 220, display = secondaryMonitorQa ? secondaryDisplay() : screen.getPrimaryDisplay()): StoredWindowBounds {
  const area = display.workArea
  const safeWidth = Math.min(width, area.width)
  const safeHeight = Math.min(height, area.height)
  return { width: safeWidth, height: safeHeight, x: Math.round(area.x + (area.width - safeWidth) / 2), y: area.y + area.height - safeHeight - 40 }
}

function visibleOverlayBounds(bounds: StoredWindowBounds) {
  // A place the drag allows stays; only an overlay out of reach is brought back (overlay-placement.ts).
  return visibleOverlayPlacement(bounds, screen.getDisplayMatching(bounds).workArea)
}

function publishOverlayVisibility(visible: boolean) {
  for (const window of [mainWindow, overlayWindow, overlayControlsWindow]) if (window && !window.isDestroyed()) window.webContents.send('overlay:visibility-changed', visible)
}

const overlayControlsSize = { width: OVERLAY_CONTROLS_WIDTH, height: 40 }

/** Shown and not destroyed. Never throws for a window torn down under a pending timer. */
function isShown(window: BrowserWindow | null | undefined): window is BrowserWindow {
  return Boolean(window && !window.isDestroyed() && window.isVisible())
}

function hideIfAlive(window: BrowserWindow | null | undefined) {
  if (window && !window.isDestroyed()) window.hide()
}

function secondaryDisplay() {
  const primary = screen.getPrimaryDisplay()
  return screen.getAllDisplays().find(display => display.id !== primary.id) ?? primary
}

/** Whether the window's title bar is on a connected display, so it can be seen and grabbed. */
function mainWindowReachable(bounds: Electron.Rectangle) {
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + 20 }
  return screen.getAllDisplays().some(display => {
    const area = display.workArea
    return point.x >= area.x && point.x < area.x + area.width && point.y >= area.y && point.y < area.y + area.height
  })
}
// A window that was maximized when the app last quit, but started hidden at login (maximize() would show it).
let mainWindowMaximizePending = false

function revealMainWindow(preferredDisplay: 'preserve' | 'cursor' | 'overlay' = 'preserve') {
  if (headlessAudioQa) return false
  if (!mainWindow || mainWindow.isDestroyed()) return false
  // The window opens where it was left: its place and size are remembered
  // (main-window-state). Centring it on every reveal overwrote that memory and
  // un-maximized a maximized window. It moves only when it is no longer on a
  // connected display, or in the secondary-display test mode.
  const stranded = !mainWindow.isMaximized() && !mainWindowMaximizePending && !mainWindowReachable(mainWindow.getNormalBounds())
  if (preferredDisplay !== 'preserve' && (secondaryMonitorQa || stranded)) {
    const display = secondaryMonitorQa ? secondaryDisplay() : preferredDisplay === 'overlay' && overlayWindow && !overlayWindow.isDestroyed()
      ? screen.getDisplayMatching(overlayWindow.getBounds())
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const area = display.workArea
    const current = mainWindow.getNormalBounds()
    const width = Math.min(current.width, area.width)
    const height = Math.min(current.height, area.height)
    mainWindow.setBounds({
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + (area.height - height) / 2),
      width,
      height
    })
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  if (mainWindowMaximizePending) { mainWindowMaximizePending = false; mainWindow.maximize() }
  mainWindow.focus()
  return true
}

function overlayControlsTarget(overlay: Electron.Rectangle) {
  const padding = 8
  const relativeX = overlayControlsAnchor?.x ?? 20
  const area = screen.getDisplayMatching(overlay).workArea
  const desiredX = overlay.x + relativeX
  const aboveY = overlay.y - overlayControlsSize.height - padding
  const belowY = overlay.y + overlay.height + padding
  const desiredY = aboveY >= area.y + padding
    ? aboveY
    : belowY + overlayControlsSize.height <= area.y + area.height - padding
      ? belowY
      : overlay.y + padding
  return {
    x: Math.max(area.x + padding, Math.min(Math.round(desiredX), area.x + area.width - overlayControlsSize.width - padding)),
    y: Math.round(desiredY),
    ...overlayControlsSize
  }
}

function raiseOverlayControls() {
  if (!overlayControlsWindow || overlayControlsWindow.isDestroyed() || !overlayControlsWindow.isVisible() || overlayControlsRaisePending) return
  overlayControlsRaisePending = true
  overlayControlsWindow.moveTop()
  // setPosition() may finish its native Z-order work after Electron emits the
  // move event. Re-raise once on the next task to keep controls above lyrics.
  setTimeout(() => {
    overlayControlsRaisePending = false
    if (overlayControlsWindow && !overlayControlsWindow.isDestroyed() && overlayControlsWindow.isVisible()) overlayControlsWindow.moveTop()
  }, 0)
}

function startOverlayControlsVisibilityTracking() {
  if (overlayControlsHideTimer) clearTimeout(overlayControlsHideTimer)
  overlayControlsHideTimer = null
  overlayHovered = false
  overlayControlsHovered = false
  overlayHoverIntent = HOVER_OUTSIDE
  overlayHoverReady = false
  refreshTransparentHoverTracking()
}

let overlayControlsResumeTimer: NodeJS.Timeout | null = null
/**
 * A suppression (after a drag, after a click on the bar) ends without a hover
 * edge when the pointer simply stays on the lyrics, so nothing would show the
 * bar again until the pointer left and came back. Look again when it ends.
 */
function resumeControlsAfterSuppression() {
  if (overlayControlsResumeTimer) return
  overlayControlsResumeTimer = setTimeout(() => {
    overlayControlsResumeTimer = null
    if (!quitting) updateControlsVisibility()
  }, Math.max(0, overlayControlsSuppressedUntil - Date.now()) + 20)
}

function stopOverlayControlsVisibilityTracking() {
  if (overlayControlsResumeTimer) clearTimeout(overlayControlsResumeTimer)
  overlayControlsResumeTimer = null
  if (transparentHoverTimer) clearTimeout(transparentHoverTimer)
  transparentHoverTimer = null
  if (overlayControlsHideTimer) clearTimeout(overlayControlsHideTimer)
  overlayControlsHideTimer = null
  overlayHovered = false
  overlayControlsHovered = false
  overlayHoverIntent = HOVER_OUTSIDE
  overlayHoverReady = false
  hideIfAlive(overlayControlsWindow)
}

function updateOverlayControlsHover(sender: Electron.WebContents, hovered: boolean) {
  // Native cursor sampling owns hover independently of paint/input state.
  if (transparentHoverTimer) return
  if (sender === overlayWindow?.webContents) overlayHovered = hovered
  else if (sender === overlayControlsWindow?.webContents) overlayControlsHovered = hovered
  else return
  updateControlsVisibility()
}

function refreshTransparentHoverTracking() {
  if (transparentHoverTimer) clearTimeout(transparentHoverTimer)
  transparentHoverTimer = null
  if (quitting || !isShown(overlayWindow)) return
  // The only source of hover over input-transparent lyrics: mouse movement is
  // not forwarded to the window (see applyOverlayMouseIgnore).
  const tick = () => {
    transparentHoverTimer = null
    if (quitting || !isShown(overlayWindow)) return
    const cursor = cursorPoint()
    sampleTransparentHover(cursor)
    const pollMs = overlayInputState({ bounds: overlayWindow.getBounds(), cursor, regions: overlayHitRegions,
      layoutReady: overlayLayout.ready, movable: overlayMovable, clickThrough: overlayClickThrough }).pollMs
    transparentHoverTimer = setTimeout(tick, pollMs)
  }
  transparentHoverTimer = setTimeout(tick, 0)
}

function sampleTransparentHover(cursor: Electron.Point) {
    if (quitting || !isShown(overlayWindow) || !overlayControlsWindow || overlayControlsWindow.isDestroyed()) return
    applyOverlayMouseIgnore(overlayInputTransparent(cursor))
    publishOverlayFrame()
    const lyricBounds = overlayWindow.getBounds()
    // Engaged, the whole window is the lyrics: the bar stays while the pointer is on its way to a handle.
    const overLyrics = isOverOverlayRegion(cursor, lyricBounds, overlayEngaged
      ? [{ x: 0, y: 0, width: lyricBounds.width, height: lyricBounds.height }] : overlayHitRegions)
    const intent = advanceHoverIntent(overlayHoverIntent, Date.now(), cursor, overLyrics)
    overlayHoverIntent = intent.state
    // Over the lyrics keeps an open bar open, unless the pointer has been parked there.
    const lyricsHover = overLyrics && !intent.idle
    const controlsBounds = overlayControlsWindow.getBounds()
    const controlsHover = isShown(overlayControlsWindow) && isOverOverlayRegion(cursor, controlsBounds,
      [{ x: 0, y: 0, width: controlsBounds.width, height: controlsBounds.height }])
    if (lyricsHover === overlayHovered && controlsHover === overlayControlsHovered && intent.ready === overlayHoverReady) return
    overlayHovered = lyricsHover
    overlayControlsHovered = controlsHover
    overlayHoverReady = intent.ready
    updateControlsVisibility()
}

function updateControlsVisibility() {
  if (overlayControlsHideTimer) clearTimeout(overlayControlsHideTimer)
  overlayControlsHideTimer = null
  if (headlessAudioQa) return
  if (!isShown(overlayWindow) || !overlayControlsWindow || overlayControlsWindow.isDestroyed()) return
  if (overlayHovered || overlayControlsHovered) {
    // A drag ends with its own settle step, which looks again.
    if (overlayPointerDrag) return
    if (Date.now() < overlayControlsSuppressedUntil) { resumeControlsAfterSuppression(); return }
    if (!overlayControlsWindow.isVisible()) {
      // Opening needs intent: the pointer at rest on the lyrics after moving
      // there, locked or not. An explicit unlock/recovery opens it at once.
      if (!overlayControlsHovered && !overlayHoverReady && Date.now() >= controlsRecoveryUntil) return
      syncOverlayControlsBounds()
      overlayControlsWindow.showInactive()
      raiseOverlayControls()
      qaLog(`overlay controls shown: ${overlayHovered ? 'lyrics' : 'controls'}`)
    }
    return
  }
  // The pill lives in a separate HWND with a small visual gap above the lyric
  // text. Keep it alive long enough for the pointer to cross that gap, then
  // hide it without flickering while the pointer crosses the gap.
  overlayControlsHideTimer = setTimeout(() => {
    overlayControlsHideTimer = null
    if (!overlayHovered && !overlayControlsHovered && !overlayPointerDrag) hideIfAlive(overlayControlsWindow)
  }, Math.max(600, controlsRecoveryUntil - Date.now()))
}

async function recoverOverlayControls() {
  if (headlessAudioQa) return false
  if (!await overlayFirstPaintReady) return false
  await Promise.all([overlayBoundsReady, overlayRendererReady, overlaySettingsReady])
  if (quitting) return false
  setOverlayMovable(true)
  await showOverlay()
  if (!overlayControlsWindow || overlayControlsWindow.isDestroyed()) return false
  overlayControlsWindow.setOpacity(1)
  controlsRecoveryUntil = Date.now() + 4000
  overlayFrameUntil = controlsRecoveryUntil
  publishOverlayFrame()
  overlayControlsSuppressedUntil = 0
  syncOverlayControlsBounds()
  overlayControlsWindow.showInactive()
  raiseOverlayControls()
  updateControlsVisibility()
  return true
}

function suppressOverlayControls(durationMs = 180) {
  overlayControlsSuppressedUntil = Math.max(overlayControlsSuppressedUntil, Date.now() + durationMs)
  if (!overlayPointerDrag) hideIfAlive(overlayControlsWindow)
}

function syncOverlayControlsBounds() {
  if (!overlayWindow || overlayWindow.isDestroyed() || !overlayControlsWindow || overlayControlsWindow.isDestroyed()) return
  const target = overlayControlsTarget(overlayWindow.getBounds())
  const current = overlayControlsWindow.getBounds()
  let changed = false
  if (current.x !== target.x || current.y !== target.y) {
    // setPosition() alone repeatedly rescales a transparent child window on
    // mixed-DPI Windows. Supplying the logical size in the same native update
    // makes each move idempotent instead of growing by one pixel per anchor.
    overlayControlsWindow.setBounds(target, false)
    changed = true
  }
  if (changed) raiseOverlayControls()
  if (changed) qaLog(`controls anchored: ${JSON.stringify(overlayControlsWindow.getBounds())}`)
}

async function showOverlay() {
  if (headlessAudioQa) return
  overlayShowRequested = true
  const painted = await overlayFirstPaintReady
  if (!painted) { qaLog('overlay show failed: no first painted frame'); return false }
  await Promise.all([overlayBoundsReady, overlayRendererReady, overlaySettingsReady])
  if (!overlayShowRequested || quitting) return false
  if (!overlayWindow || overlayWindow.isDestroyed()) return false
  const current = overlayWindow.getBounds()
  const visible = visibleOverlayBounds(current)
  if (current.x !== visible.x || current.y !== visible.y) overlayWindow.setPosition(visible.x, visible.y)
  const positioned = overlayWindow.getBounds()
  if (positioned.width !== visible.width || positioned.height !== visible.height) setExactOverlaySize(visible.width, visible.height)
  overlayWindow.setAlwaysOnTop(true, 'screen-saver')
  applyToolWindowStyle(overlayWindow, 'overlay')
  // A transparent window opened with showInactive() can be hit-tested by
  // Windows without Chromium receiving the first pointer sequence. Keep the
  // overlay focusable and show it normally; subsequent clicks then reach the
  // toolbar reliably. This only activates when the overlay is explicitly
  // shown, never during playback polling.
  overlayWindow.setFocusable(true)
  overlayWindow.setOpacity(1)
  startOverlayMouseTracking()
  firstOverlayPresentation ??= { bounds: overlayWindow.getBounds(), movable: overlayMovable, clickThrough: overlayClickThrough, ignored: overlayMouseIgnored }
  overlayWindow.showInactive()
  applyToolWindowStyle(overlayWindow, 'overlay')
  startOverlayMouseTracking()
  publishOverlayBounds()
  syncOverlayControlsBounds()
  startOverlayControlsVisibilityTracking()
  publishOverlayVisibility(true)
  qaLog(`overlay shown: ${JSON.stringify(overlayWindow.getBounds())}`)
  return true
}

function hideOverlay() {
  overlayShowRequested = false
  overlayRemapPending = false
  if (!overlayWindow || overlayWindow.isDestroyed()) return false
  cancelOverlayGesture()
  if (overlayDragSettleTimer) clearTimeout(overlayDragSettleTimer)
  overlayDragSettleTimer = null
  overlayControlsWindow?.setOpacity(1)
  overlayWindow.hide()
  overlayEngaged = false
  publishOverlayFrame()
  stopOverlayControlsVisibilityTracking()
  stopOverlayMouseTracking()
  publishOverlayVisibility(false)
  qaLog('overlay hidden')
  return true
}

function setOverlayClickThrough(value: boolean) {
  overlayClickThrough = !overlayMovable || value
  if (overlayClickThrough) cancelOverlayGesture()
  qaLog(`overlay click-through=${overlayClickThrough}`)
  applyOverlayShape()
  // Ignore input across the entire HWND, including its resize frame. Toggling
  // the native thick-frame style itself changes DIP geometry on mixed-DPI
  // Windows desktops and gradually grows the saved window by a pixel.
  applyOverlayMouseIgnore(overlayInputTransparent())
  refreshTransparentHoverTracking()
  for (const window of [mainWindow, overlayWindow, overlayControlsWindow]) if (window && !window.isDestroyed()) window.webContents.send('overlay:click-through-changed', overlayClickThrough)
  return overlayClickThrough
}

/** Lock (click-through, not movable) <-> unlock (draggable, controls shown). */
function toggleOverlayLock() {
  if (!overlayMovable) void recoverOverlayControls()
  else setOverlayMovable(false)
}

function setOverlayMovable(value: boolean) {
  // Unlocked while on screen (the bar's lock button, the shortcut, the tray): show the window that can now be moved.
  overlayFrameUntil = value && !overlayMovable && isShown(overlayWindow) ? Date.now() + 4000 : 0
  overlayMovable = value
  if (!value) cancelOverlayGesture()
  overlayWindow?.setMovable(value)
  overlayControlsWindow?.setMovable(value)
  // Lock passes every pixel through; explicit unlock restores drag/resize.
  setOverlayClickThrough(!value)
  for (const window of [mainWindow, overlayWindow, overlayControlsWindow]) if (window && !window.isDestroyed()) window.webContents.send('overlay:movable-changed', value)
  publishOverlayFrame()
  return value
}

/** A handle of the lyrics page was pressed: the window's size follows the pointer from here until release. */
function beginOverlayResize(edge: unknown, cursor: Electron.Point) {
  if (overlayPointerDrag || !isResizeEdge(edge) || !overlayMovable || overlayClickThrough || !overlayWindow || overlayWindow.isDestroyed()) return false
  cancelOverlayDisplayRecovery()
  const controlsWereVisible = isShown(overlayControlsWindow)
  overlayPointerDrag = { cursor, bounds: overlayWindow.getBounds(), fromControls: false, controlsWereVisible, edge }
  applyOverlayMouseIgnore(false)
  // The bar hangs on the window's top edge and would trail behind it.
  if (controlsWereVisible) hideIfAlive(overlayControlsWindow)
  publishOverlayFrame()
  qaLog(`overlay resize start: ${JSON.stringify(overlayPointerDrag)}`)
  return true
}

function continueOverlayResize(cursor: Electron.Point) {
  const origin = overlayPointerDrag
  if (!origin?.edge || !overlayMovable || !overlayWindow || overlayWindow.isDestroyed()) return
  const target = resizedOverlayBounds(origin.bounds, origin.edge, cursor.x - origin.cursor.x, cursor.y - origin.cursor.y,
    screen.getDisplayMatching(origin.bounds).workArea)
  const wanted = origin.target ?? origin.bounds
  if (wanted.x === target.x && wanted.y === target.y && wanted.width === target.width && wanted.height === target.height) return
  origin.target = target
  overlayWindow.setBounds(target, false)
}

function endOverlayResize() {
  const origin = overlayPointerDrag
  if (!origin?.edge) return
  if (origin.target && overlayWindow && !overlayWindow.isDestroyed()) {
    // The size asked for, to the pixel (a scaled screen rounds), with the edge that was not pressed where it was.
    setExactOverlaySize(origin.target.width, origin.target.height)
    const actual = overlayWindow.getBounds()
    const x = origin.edge.includes('w') ? origin.bounds.x + origin.bounds.width - actual.width : origin.bounds.x
    const y = origin.edge.includes('n') ? origin.bounds.y + origin.bounds.height - actual.height : origin.bounds.y
    if (actual.x !== x || actual.y !== y) overlayWindow.setPosition(x, y, false)
  }
  finishOverlayPointerGesture('resize')
}

/** The end of a move or a resize by pointer: input goes back to the policy, the bar may return, the bounds are saved. */
function finishOverlayPointerGesture(kind: 'drag' | 'resize') {
  overlayPointerDrag = null
  applyOverlayMouseIgnore(overlayInputTransparent())
  publishOverlayFrame()
  lastOverlayDragEndedAt = Date.now()
  if (overlayControlsWindow && !overlayControlsWindow.isDestroyed()) {
    overlayControlsWindow.setOpacity(1)
    // Do not materialize a button underneath the pointer-up that finishes a
    // lyric drag. On Windows that cross-HWND sequence can synthesize a click
    // on the newly appeared open-client button. The hover tracker may show
    // the controls again after the pointer sequence is safely over.
    overlayControlsWindow.hide()
  }
  overlayControlsSuppressedUntil = Math.max(overlayControlsSuppressedUntil, lastOverlayDragEndedAt + 500)
  if (overlayDragSettleTimer) clearTimeout(overlayDragSettleTimer)
  overlayDragSettleTimer = setTimeout(() => {
    overlayDragSettleTimer = null
    if (overlayPointerDrag || !overlayWindow || overlayWindow.isDestroyed()) return
    applyOverlayShape()
    syncOverlayControlsBounds()
    // The pointer usually still rests on the lyrics it just dragged.
    updateControlsVisibility()
  }, 520)
  publishOverlayBounds()
  qaLog(`overlay pointer ${kind} end: ${JSON.stringify(overlayWindow?.getBounds())}`)
}

function cancelOverlayGesture() {
  overlayPointerDrag = null
  overlayNativeGesture = false
  overlayPointerCaptured = false
  // A handle drag keeps the controls HWND alive at opacity zero to preserve
  // pointer capture. Every forced cancellation must restore those pixels.
  if (overlayControlsWindow && !overlayControlsWindow.isDestroyed()) overlayControlsWindow.setOpacity(1)
}

function applyOverlayMouseIgnore(value: boolean) {
  if (!overlayWindow || overlayWindow.isDestroyed() || overlayMouseIgnored === value) return
  overlayMouseIgnored = value
  // Never with `forward: true`. Forwarding makes Electron install a system-wide
  // low-level mouse hook that runs on this process's main thread: every mouse
  // movement on the whole desktop then waits for this thread, and each time it
  // was busy for a moment (up to 469 ms measured at a song change) the cursor
  // stuttered in every application, also with Syllable in the background.
  // Hover over input-transparent lyrics is found by sampling the cursor
  // (refreshTransparentHoverTracking), which needs no hook.
  overlayWindow.setIgnoreMouseEvents(value)
  qaLog(`overlay mouse ignored=${value}; regions=${overlayHitRegions.length}`)
}

function overlayInputTransparent(cursor = cursorPoint()) {
  if (!overlayMovable || overlayClickThrough) { overlayEngaged = false; return true }
  // Keep an already accepted drag/resize captured even beyond its initial
  // target, until release. A layout invalidation must not lose that gesture.
  if (overlayPointerDrag || overlayNativeGesture || overlayPointerCaptured) return false
  if (!overlayWindow || overlayWindow.isDestroyed()) return true
  const state = overlayInputState({ bounds: overlayWindow.getBounds(), cursor, regions: overlayHitRegions,
    layoutReady: overlayLayout.ready, movable: overlayMovable, clickThrough: overlayClickThrough, engaged: overlayEngaged })
  // Reaching the words or an edge engages the window; leaving its rectangle lets go again.
  overlayEngaged = state.overInteractive
  return state.ignoreMouse
}

/**
 * Tells the lyrics page when to draw the window's frame and its resize handles: while the pointer is inside the
 * unlocked window after reaching the words or an edge, during a move or a resize, and for the moments after an
 * unlock, so it is plain what was unlocked. A locked window never draws them.
 */
function publishOverlayFrame() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return
  const shown = overlayMovable && !overlayClickThrough && isShown(overlayWindow)
    && (overlayEngaged || Boolean(overlayPointerDrag) || overlayNativeGesture || overlayPointerCaptured || Date.now() < overlayFrameUntil)
  if (shown === overlayFrameShown) return
  overlayFrameShown = shown
  overlayWindow.webContents.send('overlay:frame-changed', shown)
}

function applyOverlayShape() {
  // Each BrowserWindow starts without a native region. Do not even call
  // setShape([]): SetWindowRgn is unnecessary for input and can invalidate a
  // layered surface during its initial mixed-DPI bounds restoration.
  overlayShapeKey = '[]'
}

function requestOverlayLayout(reason: string) {
  const generation = overlayLayout.requestLayout()
  overlayShapeKey = ''
  overlayHitRegions = []
  hideIfAlive(overlayControlsWindow)
  if (!overlayWindow || overlayWindow.isDestroyed()) return
  applyOverlayShape()
  applyOverlayMouseIgnore(overlayInputTransparent())
  const send = () => {
    if (!overlayWindow || overlayWindow.isDestroyed() || generation !== overlayLayout.generation) return
    overlayWindow.webContents.send('overlay:layout-reset', generation)
  }
  send()
  if (overlayLayoutRetry) clearTimeout(overlayLayoutRetry)
  overlayLayoutRetry = setTimeout(() => { overlayLayoutRetry = null; if (!overlayLayout.ready) send() }, 600)
  qaLog(`overlay layout reset: reason=${reason}; generation=${generation}`)
}

function recoverOverlayDisplay(reason: string) {
  captureScreenSource = null
  if (quitting || !overlayWindow || overlayWindow.isDestroyed()) return
  if (!overlayBoundsRestored || !overlayNativeRestored) {
    pendingDisplayRecoveryReason = reason
    return
  }
  const revision = ++displayRecoveryRevision
  // Keep the last stable logical size, not a transient DPI-scaled size emitted
  // while an external panel is disconnecting/waking. Coalesce the event burst.
  displayRecoveryBounds ??= stableOverlayBounds ?? overlayWindow.getBounds()
  cancelOverlayGesture()
  requestOverlayLayout(reason)
  if (boundsSaveTimer) { clearTimeout(boundsSaveTimer); boundsSaveTimer = null }
  if (displayRecoveryTimer) clearTimeout(displayRecoveryTimer)
  displayRecoveryTimer = setTimeout(() => {
    displayRecoveryTimer = null
    const saved = displayRecoveryBounds
    if (!saved || revision !== displayRecoveryRevision || quitting || !overlayWindow || overlayWindow.isDestroyed()) return
    void applyOverlayBounds(visibleOverlayBounds(saved), false, () => revision === displayRecoveryRevision).then(async () => {
      if (revision !== displayRecoveryRevision || quitting) return
      displayRecoveryBounds = null
      requestOverlayLayout(`${reason}-settled`)
      // The native layered surface must rejoin the new display compositor.
      // A showInactive on an already visible HWND is a no-op; actually unmap
      // for one compositor frame. Preserve hide/close intent during that gap.
      const reshow = (isShown(overlayWindow) || overlayRemapPending) && overlayShowRequested
      if (reshow) {
        overlayRemapPending = true
        overlayWindow?.hide()
        await new Promise(resolve => setTimeout(resolve, 50))
        if (revision === displayRecoveryRevision && overlayShowRequested && !quitting && overlayWindow && !overlayWindow.isDestroyed()) {
          overlayWindow.showInactive()
          overlayWindow.setIgnoreMouseEvents(overlayMouseIgnored)
          overlayRemapPending = false
        }
      }
      refreshTransparentHoverTracking()
    }).catch(error => { if (revision === displayRecoveryRevision) displayRecoveryBounds = null; console.error('Overlay display recovery failed:', error) })
  }, 900)
}

function cancelOverlayDisplayRecovery() {
  ++displayRecoveryRevision
  ++overlayBoundsOperation
  applyingOverlayBounds = false
  if (displayRecoveryTimer) clearTimeout(displayRecoveryTimer)
  displayRecoveryTimer = null
  displayRecoveryBounds = null
  if (overlayRemapPending && overlayShowRequested && overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.showInactive()
  overlayRemapPending = false
}

function startOverlayMouseTracking() {
  applyOverlayShape()
  applyOverlayMouseIgnore(overlayInputTransparent())
}

function stopOverlayMouseTracking() {
  // Hidden windows retain the intended native policy for their next show.
  applyOverlayMouseIgnore(overlayInputTransparent())
}

function publishOverlayBounds(updateShape = true) {
  if (!overlayWindow || overlayWindow.isDestroyed()) return
  // Never publish default/half-restored dimensions back into persisted UI state.
  if (!overlayBoundsRestored || !overlayNativeRestored || applyingOverlayBounds || displayRecoveryBounds || !overlayLayout.ready) return
  const bounds = overlayWindow.getBounds()
  stableOverlayBounds = { ...bounds }
  if (updateShape && !overlayDragSettleTimer) applyOverlayShape()
  if (!overlayPointerDrag && Date.now() >= overlayControlsSuppressedUntil) syncOverlayControlsBounds()
  overlayWindow.webContents.send('overlay:bounds-changed', bounds)
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('overlay:bounds-changed', bounds)
  if (boundsSaveTimer) clearTimeout(boundsSaveTimer)
  boundsSaveTimer = setTimeout(() => {
    boundsSaveTimer = null
    void windowBoundsStore.set(bounds).catch(error => console.error('Overlay bounds save failed:', error))
  }, 220)
}

function setExactOverlaySize(width: number, height: number, animate = false) {
  if (!overlayWindow || overlayWindow.isDestroyed()) return
  let requestedWidth = Math.round(width)
  let requestedHeight = Math.round(height)
  // Electron/Windows can round a requested DIP size one pixel upward at 150%
  // scale. Feed the measured error back a few times so loading or moving the
  // window never accumulates one extra pixel per run.
  for (let attempt = 0; attempt < 3; attempt++) {
    overlayWindow.setSize(requestedWidth, requestedHeight, animate && attempt === 0)
    const actual = overlayWindow.getBounds()
    const widthError = actual.width - width
    const heightError = actual.height - height
    if (!widthError && !heightError) break
    requestedWidth = Math.max(OVERLAY_MIN_WIDTH, requestedWidth - widthError)
    requestedHeight = Math.max(OVERLAY_MIN_HEIGHT, requestedHeight - heightError)
  }
}

function queueOverlayBounds(updateShape = true) {
  // A custom pointer drag publishes its final bounds on release. Broadcasting
  // every native move event makes all renderer contexts wake up and can force
  // transparent-window composition work even though width/height did not
  // change.
  if (overlayPointerDrag && !updateShape) return
  pendingBoundsShapeUpdate ||= updateShape
  if (boundsPublishTimer) return
  boundsPublishTimer = setTimeout(() => {
    boundsPublishTimer = null
    const shouldUpdateShape = pendingBoundsShapeUpdate
    pendingBoundsShapeUpdate = false
    publishOverlayBounds(shouldUpdateShape)
  }, 16)
}

async function applyOverlayBounds(bounds: StoredWindowBounds, animate = false, isCurrent = () => true) {
  if (!overlayWindow || overlayWindow.isDestroyed()) return bounds
  const operation = ++overlayBoundsOperation
  applyingOverlayBounds = true
  try {
    // Moving a window between displays with different DPI in one setBounds()
    // call lets Windows rescale its size (for example 1280 -> 1707). Let the
    // DPI transition finish first, then re-assert the saved logical size.
    overlayWindow.setPosition(bounds.x, bounds.y, animate)
    await new Promise(resolve => setTimeout(resolve, 100))
    if (!overlayWindow || overlayWindow.isDestroyed() || operation !== overlayBoundsOperation || !isCurrent()) return bounds
    setExactOverlaySize(bounds.width, bounds.height, animate)
    await new Promise(resolve => setTimeout(resolve, 40))
    if (!overlayWindow || overlayWindow.isDestroyed()) return bounds
    return overlayWindow.getBounds()
  } finally {
    if (operation === overlayBoundsOperation) {
      applyingOverlayBounds = false
      publishOverlayBounds()
    }
  }
}

function bindRenderVisibility(window: BrowserWindow) {
  watchWindowVisibility(window, visible => {
    if (!window.webContents.isDestroyed()) window.webContents.send('window:visibility-changed', visible)
  })
}

function createWindows() {
  const testArea = secondaryMonitorQa ? secondaryDisplay().workArea : null
  const mainWidth = testArea ? Math.min(1120, testArea.width) : 1120
  const mainHeight = testArea ? Math.min(720, testArea.height) : 720
  // Reopen where the user left the window. Tests always use the secondary
  // display and never restore or save a position.
  const mainStateFile = path.join(app.getPath('userData'), 'main-window.json')
  const savedMain = testArea || headlessAudioQa ? null : readMainWindowState(mainStateFile)
  const restoredMain = savedMain ? fitWindowToWorkArea(savedMain, screen.getDisplayMatching(savedMain).workArea, { width: 1024, height: 680 }) : null
  mainWindow = new BrowserWindow({
    // A login-item start stays in the tray: only the desktop lyrics appear.
    show: !headlessAudioQa && !startedAtLogin,
    width: mainWidth, height: mainHeight,
    ...(restoredMain ?? {}),
    ...(testArea ? {
      x: Math.round(testArea.x + (testArea.width - mainWidth) / 2),
      y: Math.round(testArea.y + (testArea.height - mainHeight) / 2)
    } : {}),
    minWidth: 1024, minHeight: 680,
    // macOS keeps its own three buttons, set into the page's title bar at the left; the page draws none there.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 12 } }
      : { frame: false, titleBarStyle: 'hidden' as const }),
    backgroundColor: '#000000', icon: appIcon(),
    webPreferences: { preload: path.join(directory, '../preload/preload.cjs'), contextIsolation: true, sandbox: true, spellcheck: false, backgroundThrottling: !headlessAudioQa, offscreen: headlessAudioQa }
  })
  if (savedMain?.maximized && !startedAtLogin) mainWindow.maximize()
  mainWindowMaximizePending = Boolean(savedMain?.maximized && startedAtLogin)
  if (!testArea && !headlessAudioQa) {
    const writeMainState = createMainWindowStateWriter(mainStateFile)
    let mainStateTimer: NodeJS.Timeout | null = null
    const saveMainState = () => {
      if (mainStateTimer) clearTimeout(mainStateTimer)
      mainStateTimer = setTimeout(() => {
        mainStateTimer = null
        if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return
        // Hidden since a login start: the remembered maximized state has not been applied yet.
        void writeMainState({ ...mainWindow.getNormalBounds(), maximized: mainWindow.isMaximized() || mainWindowMaximizePending })
      }, 400)
    }
    for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) mainWindow.on(event as 'resize', saveMainState)
  }
  bindRenderVisibility(mainWindow)
  void mainWindow.loadURL(rendererUrl())
  mainWindow.webContents.on('render-process-gone', () => {
    audioCaptureGrantUntil = 0; activeAudioMode = null
    acousticClock.clear(); vocalSync.clear(); phonemeSession.clear(); lyricOffsetSession.clear()
  })
  mainWindow.webContents.session.setDisplayMediaRequestHandler((request, callback) => {
    // A short, one-use grant from the visible main renderer. Auxiliary windows
    // cannot start capture. This prototype reads system output, never a mic.
    if (!mainWindow || request.frame !== mainWindow.webContents.mainFrame || Date.now() > audioCaptureGrantUntil) {
      callback({}); return
    }
    audioCaptureGrantUntil = 0
    // macOS: the sound of the system comes through a tap of its own (macOS 14.2 and later), which asks for the
    // "System Audio Recording" permission only. Naming a screen as the picture would ask for Screen Recording as
    // well, so the picture, which the page drops at once, is this window's own frame.
    if (process.platform === 'darwin') { callback(request.frame ? { video: request.frame, audio: 'loopback' } : {}); return }
    if (captureScreenSource) { callback({ video: captureScreenSource, audio: 'loopback' }); return }
    void desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then(sources => {
        const source = sources.find(item => item.display_id === String(secondaryDisplay().id)) ?? sources[0]
        captureScreenSource = source ?? null
        callback(source ? { video: source, audio: 'loopback' } : {})
      }).catch(() => callback({}))
  })
  // Windows logoff/shutdown kills the process soon after: persist now and
  // let the close below go through instead of hiding to the tray.
  mainWindow.on('session-end', () => {
    quitting = true
    mainWindow?.webContents.session.flushStorageData()
    app.quit()
  })
  mainWindow.on('close', event => {
    if (quitting) return
    event.preventDefault()
    // Hidden diagnostic windows must never create a tray entry as a side
    // effect of closing. Leave the renderer alive for its bounded QA checks.
    if (headlessAudioQa) { mainWindow?.hide(); return }
    // Close dismisses the client immediately, without the minimize animation
    // or a lingering taskbar button. The tray and lyrics stay available.
    // Never strand the user in the background if tray creation failed.
    if ((!tray || tray.isDestroyed()) && !createTray()) return
    mainWindow?.hide()
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) void shell.openExternal(url); return { action: 'deny' } })
  if (qaCapturePath) {
    const qaWatchdog = setTimeout(() => {
      qaLog(`qa watchdog forced exit: view=${qaView ?? 'main'}`)
      quitting = true
      app.exit(2)
    }, qaView === 'overlay-click-through-physical' ? 180_000 : liveAudioQa ? 100_000 : 20_000)
    setTimeout(async () => {
      if (!mainWindow) return
      if (qaView === 'overlay-click-through-physical' && overlayWindow) {
        const area = secondaryDisplay().workArea
        await applyOverlayBounds({ x: area.x + 200, y: area.y + 350, width: 820, height: 220 })
        setOverlayMovable(false)
        await showOverlay()
        mainWindow.hide()
        const bounds = overlayWindow.getBounds()
        const probe = new BrowserWindow({ x: bounds.x - 40, y: bounds.y - 70, width: 900, height: 370,
          frame: false, title: 'Syllable click-through QA', webPreferences: { sandbox: true, contextIsolation: true } }) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        await probe.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><meta charset="utf-8"><title>Syllable click-through QA</title>
          <style>body{margin:0;background:#e8eef2;font:18px sans-serif;color:#102030}h3{margin:16px}button{position:absolute;height:80px;font:18px sans-serif;background:#fff;border:2px solid #369;border-radius:12px}#center{left:200px;top:105px;width:300px}#edge{left:10px;top:215px;width:150px;height:50px}#finish{left:670px;top:300px;width:190px;height:44px}#state{position:absolute;top:300px;left:20px}</style>
          <h3>本地鼠标穿透验证（副屏；无网络和播放操作）</h3>
          <button id="center">点击歌词下面：0</button><button id="edge">窗口边缘：0</button><button id="finish">结束测试</button><div id="state">滚轮：0</div>
          <script>window.probe={center:0,edge:0,wheel:0,trusted:true,finished:false};for(const id of ['center','edge'])document.getElementById(id).onclick=e=>{probe[id]++;probe.trusted&&=e.isTrusted;e.currentTarget.textContent=id+': '+probe[id]};document.onwheel=e=>{probe.wheel++;probe.trusted&&=e.isTrusted;document.getElementById('state').textContent='滚轮：'+probe.wheel};document.getElementById('finish').onclick=()=>probe.finished=true;</script>`))
        probe.show()
        qaLog(`physical lock test ready: overlay=${JSON.stringify(bounds)}, probe=${JSON.stringify(probe.getBounds())}`)
        let finished = false
        while (!finished && !probe.isDestroyed()) {
          await new Promise(resolve => setTimeout(resolve, 250))
          const state = await probe.webContents.executeJavaScript('window.probe')
          finished = Boolean(state?.finished)
          if (finished) {
            const passed = state.center > 0 && state.edge > 0 && state.wheel > 0 && state.trusted && overlayMouseIgnored && !overlayMovable && overlayWindow.isVisible()
            qaLog(`physical lock acceptance: ${JSON.stringify({ passed, state })}`)
            process.exitCode = passed ? 0 : 1
          }
        }
        clearTimeout(qaWatchdog)
        quitting = true
        app.quit()
        return
      }
      if (qaView?.startsWith('overlay-restore')) {
        mainWindow.showInactive()
        await new Promise(resolve => setTimeout(resolve, 150))
      }
      const checks = createQaChecks(qaView === 'overlay-controls'
        ? ['hover', 'leave', 'open', 'close', 'reopen']
        : qaView === 'overlay-drag-open-guard' ? ['guarded', 'deliberate']
        : qaView === 'audio-sync' ? ['panel', 'off', 'controls', 'visible', ...(headlessAudioQa ? ['hidden', 'controls-hidden', 'tray-absent', 'shortcuts-absent', 'headless-close', 'dictionary', 'romaji', 'kana'] : [])]
        : liveAudioQa ? ['enabled', 'captures', 'analyses', 'stopped', ...(qaView === 'audio-phoneme-live' ? ['diagnostic-only', 'hidden'] : [])]
        : qaView === 'performance' ? ['isolated', 'hidden-clock', 'fresh-samples', 'visible-clock', 'rehidden-clock', 'restore-projection', 'hidden-surfaces']
        : qaView === 'reopen' ? ['tray', 'close', 'overlay-preserved', 'reopen', 'repeat-close']
        : qaView?.startsWith('overlay-restore-check') ? ['bounds', 'visibility', 'appearance', 'preferences', 'native-lock', 'first-presentation', 'reopen-restored', 'unlock']
        : qaView === 'overlay-unlock' ? ['locked-poll', 'hover-dwell', 'hover', 'pass-through', 'bridge', 'hidden-stop', 'recover', 'state', 'shortcut', 'bounds']
        : qaView === 'overlay-resize' ? ['locked-frame', 'unlock-frame', 'blank-passes', 'engage', 'engaged-interior', 'drawn', 'leave', 'resize-se', 'resize-nw', 'smallest', 'restored', 'measured', 'lock-cancels']
        : qaView === 'overlay-startup' ? ['restored', 'visible', 'unclipped', 'measured', 'native-input', 'uncloaked']
        : qaView === 'overlay-display-recovery' ? ['initial-layout', 'invalidated', 'fresh-layout', 'stale-rejected', 'locked-paint', 'native-coverage', 'bounds-preserved', 'visible', 'bounded-resets'] : [])
      if (qaView === 'overlay-startup' && overlayWindow) {
        // Do not show/remap/resize first: inspect the actual cold-start state
        // restored from this profile, not a state repaired by the test itself.
        const bounds = overlayWindow.getBounds()
        const native = inspectWindowRegion(overlayWindow)
        checks.record('restored', Boolean(firstOverlayPresentation && overlayBoundsRestored && overlayNativeRestored))
        checks.record('visible', overlayWindow.isVisible())
        // The window region and the cloak are read from Windows; elsewhere the checks keep the part every system has.
        checks.record('unclipped', process.platform === 'win32' ? native.ok && !native.hasCustomRegion && overlayShapeKey === '[]' : overlayShapeKey === '[]')
        checks.record('measured', overlayLayout.ready && overlayHitRegions.length > 0)
        checks.record('native-input', overlayMouseIgnored === overlayInputTransparent())
        checks.record('uncloaked', process.platform === 'win32' ? native.cloaked === 0 : overlayWindow.isVisible())
        const display = screen.getDisplayMatching(bounds)
        if (secondaryMonitorQa && display.id === screen.getPrimaryDisplay().id) throw new Error('Startup QA must stay on secondary display')
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: {
          width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) } })
        const scene = sources.find(source => source.display_id === String(display.id))?.thumbnail
        if (!scene || scene.isEmpty()) throw new Error('Startup compositor capture unavailable')
        const size = scene.getSize()
        const sx = size.width / display.bounds.width, sy = size.height / display.bounds.height
        const crop = { x: Math.round((bounds.x - display.bounds.x) * sx), y: Math.round((bounds.y - display.bounds.y) * sy),
          width: Math.round(bounds.width * sx), height: Math.round(bounds.height * sy) }
        if (crop.x < 0 || crop.y < 0 || crop.x + crop.width > size.width || crop.y + crop.height > size.height) throw new Error('Startup capture crosses display boundary')
        // Capture composition before capturePage can request a new renderer frame.
        await writeFile(`${qaCapturePath}.composed.png`, scene.crop(crop).toPNG())
        qaLog(`startup paint: ${JSON.stringify({ bounds, native, regions: overlayHitRegions, firstOverlayPresentation })}`)
        for (let sample = 1; sample <= 2; sample++) {
          await new Promise(resolve => setTimeout(resolve, 600))
          const dom = await overlayWindow.webContents.executeJavaScript(`(() => ({visibility:document.visibilityState,
            rows:[...document.querySelectorAll('.overlay-primary,.overlay-secondary')].map(node=>({text:node.textContent,
              opacity:getComputedStyle(node).opacity,parentOpacity:getComputedStyle(node.parentElement).opacity}))}))()`)
          const fresh = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: {
            width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) } }))
            .find(source => source.display_id === String(display.id))?.thumbnail
          if (!fresh || fresh.isEmpty()) throw new Error('Startup follow-up capture unavailable')
          await writeFile(`${qaCapturePath}.composed-${sample}.png`, fresh.crop(crop).toPNG())
          qaLog(`startup paint sample ${sample}: ${JSON.stringify({ dom, native: inspectWindowRegion(overlayWindow) })}`)
        }
      }
      if (qaView === 'overlay-display-recovery' && overlayWindow) {
        const waitForLayout = async () => {
          for (let i = 0; i < 80 && (!overlayLayout.ready || displayRecoveryBounds || overlayRemapPending); i++) await new Promise(resolve => setTimeout(resolve, 50))
          return overlayLayout.ready && !displayRecoveryBounds && !overlayRemapPending
        }
        const record = (name: string, passed: boolean) => { checks.record(name, passed); qaLog(`display recovery check: ${name}=${passed}`) }
        await showOverlay()
        record('initial-layout', await waitForLayout())
        const before = overlayWindow.getBounds()
        const generationBefore = overlayLayout.generation
        // Exercise actual production recovery twice, including an event arriving
        // after the first timer began its asynchronous native bounds operation.
        recoverOverlayDisplay('qa-monitor-wake')
        record('invalidated', !overlayLayout.ready && overlayMouseIgnored && overlayShapeKey === '[]')
        await new Promise(resolve => setTimeout(resolve, 940))
        recoverOverlayDisplay('qa-metrics-burst')
        record('fresh-layout', await waitForLayout())
        const currentGeneration = overlayLayout.generation
        const stale = await overlayWindow.webContents.executeJavaScript(`window.syllable.overlay.setHitRegions([], undefined, {generation:${overlayLayout.generation - 1},viewport:{width:innerWidth,height:innerHeight}})`)
        // A current layout/lyric can legitimately finish publishing while the
        // IPC reply is in flight; compare ownership, not an old shape string.
        record('stale-rejected', stale === false && overlayLayout.ready && currentGeneration === overlayLayout.generation && overlayHitRegions.length > 0)
        setOverlayMovable(false)
        const locked = inspectWindowRegion(overlayWindow)
        record('locked-paint', locked.ok && !locked.hasCustomRegion && overlayShapeKey === '[]' && overlayMouseIgnored)
        setOverlayMovable(true)
        await new Promise(resolve => setTimeout(resolve, 350))
        const regions = overlayHitRegions.map(rect => ({ ...rect }))
        const native = inspectWindowRegion(overlayWindow)
        // Native state is only an architecture check. Actual paint coverage
        // is separately checked by the compositor-first pixel fixture.
        record('native-coverage', native.ok && !native.hasCustomRegion && regions.length > 0 && overlayShapeKey === '[]')
        const after = overlayWindow.getBounds()
        record('bounds-preserved', Object.entries(before).every(([key, value]) => Math.abs(after[key as keyof Electron.Rectangle] - value) <= 1))
        record('visible', overlayWindow.isVisible())
        record('bounded-resets', overlayLayout.generation - generationBefore < 24)
        qaLog(`display recovery native: ${JSON.stringify({ before, after, regions, locked, native })}`)
      }
      if (qaView === 'overlay-unlock' && overlayWindow && overlayControlsWindow) {
        await showOverlay()
        const initialBounds = overlayWindow.getBounds()
        setOverlayMovable(false)
        checks.record('locked-poll', transparentHoverTimer !== null)
        // Exercise the exact native sampler with deterministic screen points,
        // without injecting mouse input into the user's other applications.
        if (transparentHoverTimer) clearTimeout(transparentHoverTimer)
        transparentHoverTimer = null
        overlayHitRegions = [{ x: 28, y: 40, width: 400, height: 90 }]
        overlayHovered = false; overlayControlsHovered = false
        overlayHoverIntent = HOVER_OUTSIDE; overlayHoverReady = false
        overlayControlsWindow.hide()
        const resting = { x: initialBounds.x + 100, y: initialBounds.y + 70 }
        // The pointer comes from outside the lyrics, as a real one does.
        sampleTransparentHover({ x: initialBounds.x - 100, y: initialBounds.y - 100 })
        sampleTransparentHover(resting)
        checks.record('hover-dwell', !overlayControlsWindow.isVisible())
        // Still there after the rest time: the next sample opens the bar.
        await new Promise(resolve => setTimeout(resolve, HOVER_REST_MS + 80))
        sampleTransparentHover(resting)
        checks.record('hover', overlayControlsWindow.isVisible())
        const native = enforceWindowsToolWindow(overlayWindow)
        // 0x20 is WS_EX_TRANSPARENT, a style of a Windows window.
        checks.record('pass-through', overlayMouseIgnored && !overlayMovable && (process.platform !== 'win32' || Boolean((native.after ?? 0) & 0x20)))
        sampleTransparentHover({ x: initialBounds.x - 100, y: initialBounds.y - 100 })
        const toolbar = overlayControlsWindow.getBounds()
        sampleTransparentHover({ x: toolbar.x + 100, y: toolbar.y + 20 })
        await new Promise(resolve => setTimeout(resolve, 700))
        checks.record('bridge', overlayControlsWindow.isVisible())
        hideOverlay()
        checks.record('hidden-stop', transparentHoverTimer === null && !overlayControlsWindow.isVisible())
        const recovered = await recoverOverlayControls()
        await new Promise(resolve => setTimeout(resolve, 900))
        checks.record('recover', recovered && overlayWindow.isVisible() && overlayControlsWindow.isVisible() && overlayMovable && overlayMouseIgnored === overlayInputTransparent() && transparentHoverTimer !== null)
        const saved = await mainWindow.webContents.executeJavaScript(`JSON.parse(localStorage.getItem('syllable-preferences')).state.settings`)
        qaLog(`unlock saved state: positionLocked=${saved.positionLocked}; clickThrough=${saved.clickThrough}; overlayVisible=${saved.overlayVisible}`)
        checks.record('state', saved.positionLocked === false && saved.clickThrough === false && saved.overlayVisible === true)
        checks.record('shortcut', globalShortcut.isRegistered('CommandOrControl+Alt+U'))
        checks.record('bounds', JSON.stringify(initialBounds) === JSON.stringify(overlayWindow.getBounds()))
      }
      if (qaView === 'overlay-resize' && overlayWindow && overlayControlsWindow) {
        // The frame, the engaged window and a resize by handle, with the pointer given as screen points:
        // nothing is injected into the user's mouse.
        const area = secondaryDisplay().workArea
        await applyOverlayBounds({ x: area.x + 200, y: area.y + 300, width: 760, height: 220 })
        await showOverlay()
        await new Promise(resolve => setTimeout(resolve, 600))
        const page = (code: string) => overlayWindow!.webContents.executeJavaScript(code)
        const settle = (ms = 250) => new Promise(resolve => setTimeout(resolve, ms))
        const near = (a: Electron.Rectangle, b: Electron.Rectangle) => (['x', 'y', 'width', 'height'] as const).every(key => Math.abs(a[key] - b[key]) <= 1)
        setOverlayMovable(false)
        await settle()
        checks.record('locked-frame', !overlayFrameShown && !await page(`document.querySelector('.overlay-shell').classList.contains('framed')`)
          && await page(`document.querySelectorAll('.overlay-handle').length`) === 0)
        const start = overlayWindow.getBounds()
        const at = (x: number, y: number) => ({ x: start.x + x, y: start.y + y })
        // The pointer of this test: the sampler reads it wherever it reads the real one.
        const point = (x: number, y: number) => { qaCursor = at(x, y); sampleTransparentHover(qaCursor) }
        point(-100, -100)
        setOverlayMovable(true)
        const unlockedFrame = overlayFrameShown
        overlayFrameUntil = 0
        await settle(400)
        // The words as the page measured them (the idle mark when nothing plays), and a spot well away from them and from the edges.
        const words = overlayHitRegions[0]
        const blank = { x: start.width - 60, y: start.height - 40 }
        qaLog(`overlay resize regions: ${JSON.stringify(overlayHitRegions)}`)
        point(-100, -100)
        point(blank.x, blank.y)
        // An unlock draws the frame for a while by itself; with that over, only the pointer does.
        checks.record('unlock-frame', unlockedFrame)
        checks.record('blank-passes', Boolean(words) && overlayMouseIgnored && !overlayEngaged && !overlayFrameShown)
        if (words) point(words.x + words.width / 2, words.y + words.height / 2)
        checks.record('engage', !overlayMouseIgnored && overlayEngaged && overlayFrameShown)
        point(blank.x, blank.y)
        await settle()
        checks.record('engaged-interior', !overlayMouseIgnored && overlayEngaged && overlayFrameShown)
        const drawn = await page(`(() => {
          const shell = document.querySelector('.overlay-shell');
          const handles = [...document.querySelectorAll('.overlay-handle')].map(element => { const r = element.getBoundingClientRect(); return [element.className.replace('overlay-handle edge-', ''), Math.round(r.width), Math.round(r.height), getComputedStyle(element, '::before').display]; });
          return { framed: shell.classList.contains('framed'), handles, width: innerWidth, height: innerHeight };
        })()`)
        qaLog(`overlay frame drawn: ${JSON.stringify(drawn)}`)
        checks.record('drawn', drawn.framed && drawn.handles.length === 8
          && drawn.handles.every(([edge, width, height, display]: [string, number, number, string]) => display === 'block'
            && (edge.length === 2 ? width === 28 && height === 28 : edge === 'n' || edge === 's' ? height === 12 && width === drawn.width - 56 : width === 12 && height === drawn.height - 56)))
        point(-100, -100)
        await settle()
        checks.record('leave', overlayMouseIgnored && !overlayEngaged && !overlayFrameShown && !await page(`document.querySelector('.overlay-shell').classList.contains('framed')`))
        // Bottom right corner: the size follows the pointer, the top left corner stays.
        const press = at(start.width - 6, start.height - 6)
        beginOverlayResize('se', press)
        for (const step of [30, 60, 90, 120]) { continueOverlayResize({ x: press.x + step, y: press.y + step / 2 }); await settle(40) }
        endOverlayResize()
        await settle()
        const grown = overlayWindow.getBounds()
        checks.record('resize-se', near(grown, { x: start.x, y: start.y, width: start.width + 120, height: start.height + 60 }) && !overlayPointerDrag)
        // Top left corner: the bottom right corner stays.
        beginOverlayResize('nw', { x: grown.x + 5, y: grown.y + 5 })
        continueOverlayResize({ x: grown.x + 5 - 50, y: grown.y + 5 - 30 })
        await settle(60)
        endOverlayResize()
        await settle()
        const widened = overlayWindow.getBounds()
        checks.record('resize-nw', near(widened, { x: grown.x - 50, y: grown.y - 30, width: grown.width + 50, height: grown.height + 30 }))
        beginOverlayResize('se', { x: 0, y: 0 })
        continueOverlayResize({ x: -5000, y: -5000 })
        await settle(60)
        endOverlayResize()
        await settle()
        const smallest = overlayWindow.getBounds()
        checks.record('smallest', near(smallest, { x: widened.x, y: widened.y, width: OVERLAY_MIN_WIDTH, height: OVERLAY_MIN_HEIGHT }))
        beginOverlayResize('se', { x: 0, y: 0 })
        continueOverlayResize({ x: start.x + start.width - (smallest.x + smallest.width), y: start.y + start.height - (smallest.y + smallest.height) })
        endOverlayResize()
        beginOverlayResize('nw', { x: 0, y: 0 })
        continueOverlayResize({ x: start.x - smallest.x, y: start.y - smallest.y })
        endOverlayResize()
        await settle(900)
        checks.record('restored', near(overlayWindow.getBounds(), start))
        // The lyrics were measured again at the new size: the window answers to its text, not to an old layout.
        const viewport = await page(`[innerWidth, innerHeight]`)
        checks.record('measured', overlayLayout.ready && overlayHitRegions.length > 0 && Math.abs(viewport[0] - start.width) <= 1 && Math.abs(viewport[1] - start.height) <= 1)
        beginOverlayResize('e', { x: 0, y: 0 })
        const held = Boolean(overlayPointerDrag?.edge) && !overlayMouseIgnored && overlayFrameShown
        setOverlayMovable(false)
        continueOverlayResize({ x: 300, y: 0 })
        await settle()
        checks.record('lock-cancels', held && !overlayPointerDrag && overlayMouseIgnored && !overlayFrameShown && near(overlayWindow.getBounds(), start))
        qaLog(`overlay resize: ${JSON.stringify({ start, grown, widened, smallest, end: overlayWindow.getBounds(), regions: overlayHitRegions })}`)
        qaCursor = null
        hideOverlay()
      }
      if (qaView?.startsWith('overlay-restore-check') && overlayWindow) {
        const area = secondaryDisplay().workArea
        const expected = { x: area.x + 137, y: area.y + area.height - 286, width: 704, height: 196 }
        const matches = (bounds: Electron.Rectangle) => Object.entries(expected).every(([key, value]) => Math.abs(bounds[key as keyof Electron.Rectangle] - value) <= 1)
        const initiallyVisible = qaView !== 'overlay-restore-check-hidden'
        checks.record('bounds', matches(overlayWindow.getBounds()))
        checks.record('visibility', overlayWindow.isVisible() === initiallyVisible)
        checks.record('first-presentation', initiallyVisible ? Boolean(firstOverlayPresentation && matches(firstOverlayPresentation.bounds) && !firstOverlayPresentation.movable && firstOverlayPresentation.ignored) : firstOverlayPresentation === null)
        const style = await overlayWindow.webContents.executeJavaScript(`(() => {
          const shell = document.querySelector('.overlay-shell'); if (!shell) return null;
          const s = getComputedStyle(shell);
          return { className: shell.className, size: s.getPropertyValue('--overlay-size').trim(),
            opacity: s.getPropertyValue('--overlay-text-opacity').trim(), bg: s.getPropertyValue('--overlay-bg-opacity').trim() };
        })()`)
        checks.record('appearance', Boolean(style?.className.includes('position-locked') && style.className.includes('has-background') && style.className.includes('center') && style.size === '64px' && style.opacity === '0.93' && style.bg === '0.34'))
        const preferences = await mainWindow.webContents.executeJavaScript(`JSON.parse(localStorage.getItem('syllable-preferences')).state.settings`)
        checks.record('preferences', preferences.romanization === false && JSON.stringify(preferences.enabledLanguages) === JSON.stringify(['ja', 'zh-Hans']) && preferences.positionLocked === true && preferences.clickThrough === true)
        const native = enforceWindowsToolWindow(overlayWindow)
        checks.record('native-lock', !overlayMovable && overlayClickThrough && overlayMouseIgnored && Boolean((native.after ?? 0) & 0x20))
        hideOverlay()
        await showOverlay()
        checks.record('reopen-restored', overlayWindow.isVisible() && matches(overlayWindow.getBounds()) && overlayMouseIgnored)
        setOverlayMovable(true)
        checks.record('unlock', overlayMovable && !overlayClickThrough && overlayMouseIgnored === overlayInputTransparent() && overlayWindow.isResizable() && matches(overlayWindow.getBounds()))
        setOverlayMovable(false)
        hideOverlay()
        await new Promise(resolve => setTimeout(resolve, 180))
        qaLog(`overlay restoration: ${JSON.stringify({ bounds: overlayWindow.getBounds(), firstOverlayPresentation, style, native })}`)
      }
      if (qaView === 'audio-sync') { // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        const result = await mainWindow.webContents.executeJavaScript(`(async () => {
          [...document.querySelectorAll('.nav-item')].find(item => item.textContent === '偏好设置')?.click();
          await new Promise(resolve => setTimeout(resolve, 200));
          const panel = document.querySelector('.audio-sync-panel');
          panel?.scrollIntoView({ block: 'end' });
          await new Promise(resolve => setTimeout(resolve, 300));
          const buttons = panel?.querySelectorAll('button');
          const rect = panel?.getBoundingClientRect();
          const viewport = document.querySelector('.content-page')?.getBoundingClientRect();
          return { panel: Boolean(panel?.textContent.includes('本地人声对齐')),
            off: Boolean(panel?.querySelector('[role="status"]')?.textContent.includes('未启用')),
            controls: buttons?.length === 6 && [...buttons].find(item => item.textContent === '关闭声音同步')?.disabled
              && [...buttons].find(item => item.textContent === '用参考音频校准')?.disabled,
            visible: Boolean(rect && viewport && rect.top >= viewport.top && rect.bottom <= viewport.bottom + 1) };
        })()`)
        for (const name of ['panel', 'off', 'controls', 'visible']) checks.record(name, result?.[name] === true)
        qaLog(`audio sync UI: ${JSON.stringify(result)}`)
        if (headlessAudioQa) {
          checks.record('hidden', !mainWindow.isVisible() && !overlayWindow?.isVisible())
          checks.record('controls-hidden', Boolean(overlayControlsWindow && !overlayControlsWindow.isVisible()))
          checks.record('tray-absent', !tray)
          checks.record('shortcuts-absent', ['CommandOrControl+Alt+L', 'CommandOrControl+Alt+M', 'CommandOrControl+Alt+U', 'CommandOrControl+Alt+S']
            .every(shortcut => !globalShortcut.isRegistered(shortcut)))
          mainWindow.close()
          checks.record('headless-close', !mainWindow.isDestroyed() && !mainWindow.isVisible()
            && !overlayWindow?.isVisible() && !overlayControlsWindow?.isVisible() && !tray)
          const readings = await analyzeJapaneseLines(['思い出を届ける', '想い出を届ける']) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
          const pronounce = (words: typeof readings[number]) => words.map(word => word.pronunciation ?? word.reading ?? word.surface_form).join('')
          const dictionary = readings.length === 2 && readings[0].length > 1 && pronounce(readings[0]) === pronounce(readings[1])
          checks.record('dictionary', dictionary)
          qaLog(`packaged dictionary: ${dictionary}; headless=${!mainWindow.isVisible()}`)
          const romaji = await romanizeLines(['待って', 'なっていく', '行った', 'ずっと']) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
          checks.record('romaji', JSON.stringify(romaji) === JSON.stringify(['matte', 'natte iku', 'itta', 'zutto']))
          qaLog(`packaged romaji: ${JSON.stringify(romaji)}`)
          const kana = await kanaLines(['待って', '思い出を届ける', '君は Love']) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
          checks.record('kana', JSON.stringify(kana) === JSON.stringify(['まって', 'おもいでをとどける', 'きみは Love'])) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
          qaLog(`packaged kana: ${JSON.stringify(kana)}`)
        }
      }
      if (liveAudioQa) {
        // Explicit diagnostic only, on an isolated test profile. Exercise the
        // real visible controls and PCM -> IPC -> local model path. A passing
        // liveness check does not assert a correct audible lyric lock. // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        const enabled = await mainWindow.webContents.executeJavaScript(`(async () => {
          [...document.querySelectorAll('.nav-item')].find(item => item.textContent === '偏好设置')?.click();
          await new Promise(resolve => setTimeout(resolve, 600));
          const panel = document.querySelector('.audio-sync-panel');
          panel?.scrollIntoView({ block: 'end' });
          const start = [...(panel?.querySelectorAll('button') ?? [])].find(item => item.textContent === ${JSON.stringify(qaView === 'audio-phoneme-live' ? '开启音素校验（不接管）' : '开启自动声音同步')}); // i18n-ignore: QA automation (scripts and test lyrics), not interface text
          if (!start || start.disabled) return false;
          start.click();
          await new Promise(resolve => setTimeout(resolve, 500));
          return start.disabled;
        })()`)
        checks.record('enabled', enabled === true)
        await new Promise(resolve => setTimeout(resolve, 65_000))
        checks.record('captures', qaVocalCaptures >= 3)
        checks.record('analyses', qaVocalAnalyses >= 2) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        const stopped = await mainWindow.webContents.executeJavaScript(`(async () => {
          const stop = [...document.querySelectorAll('.audio-sync-panel button')].find(item => item.textContent === '关闭声音同步');
          stop?.click();
          await new Promise(resolve => setTimeout(resolve, 400));
          return Boolean(stop?.disabled);
        })()`)
        checks.record('stopped', stopped === true)
        if (qaView === 'audio-phoneme-live') {
          checks.record('diagnostic-only', !vocalSync.clock.decorate<import('../src/types').PlaybackSnapshot>(acousticClock.decorate(lastPlayback))?.acousticAnchor)
          checks.record('hidden', headlessAudioQa && !mainWindow.isVisible() && !overlayWindow?.isVisible() && !overlayControlsWindow?.isVisible() && !tray)
        }
        qaLog(`audio sync live: ${JSON.stringify({ enabled, captures: qaVocalCaptures, analyses: qaVocalAnalyses, stopped })}`)
      }
      if (qaView === 'performance') {
        checks.record('isolated', headlessAudioQa && secondaryMonitorQa && screen.getAllDisplays().length > 1)
        const snapshot = async () => ({
          renderer: await mainWindow!.webContents.executeJavaScript(`({ probe: window.__syllablePositionProbe,
            renders: window.__syllableRenderProbe, documentVisible: document.visibilityState,
            time: document.querySelector('.progress-row span')?.textContent,
            heapBytes: performance.memory?.usedJSHeapSize ?? null })`),
          processes: app.getAppMetrics().map(item => ({ type: item.type, pid: item.pid,
            cpu: item.cpu.percentCPUUsage, workingSetKiB: item.memory.workingSetSize }))
        })
        await mainWindow.webContents.executeJavaScript('window.__syllablePositionProbe = {ticks:0,samples:0}; window.__syllableRenderProbe = {}')
        await new Promise(resolve => setTimeout(resolve, 2400))
        const hidden = await snapshot()
        checks.record('hidden-clock', hidden.renderer.probe?.ticks === 0)
        checks.record('fresh-samples', hidden.renderer.probe?.samples > 0 && Boolean(lastPlayback?.isPlaying))
        // Explicit secondary-only fixture: showInactive must not steal focus.
        if (secondaryMonitorQa && screen.getAllDisplays().length > 1) mainWindow.showInactive()
        await new Promise(resolve => setTimeout(resolve, 2000))
        const shown = await snapshot()
        checks.record('visible-clock', shown.renderer.probe?.ticks - hidden.renderer.probe?.ticks >= 12)
        mainWindow.hide()
        await new Promise(resolve => setTimeout(resolve, 120))
        const hiddenAgain = await snapshot()
        await new Promise(resolve => setTimeout(resolve, 2000))
        const settled = await snapshot()
        checks.record('rehidden-clock', settled.renderer.probe?.ticks === hiddenAgain.renderer.probe?.ticks)
        if (secondaryMonitorQa && screen.getAllDisplays().length > 1) mainWindow.showInactive()
        await new Promise(resolve => setTimeout(resolve, 120))
        const restored = await snapshot()
        const clockText = String(restored.renderer.time ?? '').match(/^(\d+):(\d+)$/)
        const displayedSeconds = clockText ? Number(clockText[1]) * 60 + Number(clockText[2]) : NaN
        const expectedSeconds = lastPlayback ? (lastPlayback.positionMs + (lastPlayback.isPlaying ? Math.max(0, Date.now() - lastPlayback.observedAtMs) : 0)) / 1000 : NaN
        checks.record('restore-projection', Math.abs(displayedSeconds - expectedSeconds) <= 1.2)
        mainWindow.hide()
        checks.record('hidden-surfaces', !mainWindow.isVisible() && !overlayWindow?.isVisible() && !overlayControlsWindow?.isVisible() && !tray)
        qaLog(`performance phases: ${JSON.stringify({hidden, shown, hiddenAgain, settled, restored})}`)
        await mainWindow.webContents.executeJavaScript('delete window.__syllablePositionProbe; delete window.__syllableRenderProbe')
      }
      if (qaView === 'render-isolation') {
        const playingAtStart = Boolean(lastPlayback?.isPlaying)
        await mainWindow.webContents.executeJavaScript('window.__syllableRenderProbe = {}')
        await new Promise(resolve => setTimeout(resolve, 2400))
        const counts = await mainWindow.webContents.executeJavaScript('JSON.stringify(window.__syllableRenderProbe)')
        await mainWindow.webContents.executeJavaScript('delete window.__syllableRenderProbe')
        const renders = JSON.parse(counts) as Record<string, number>
        const passed = playingAtStart && Boolean(lastPlayback?.isPlaying)
          && (renders.lyrics ?? 0) >= 8 && (renders.player ?? 0) >= 8
          && (renders.shell ?? 0) < Math.min(renders.lyrics, renders.player) / 2
        qaLog(`render isolation: ${JSON.stringify({ passed, playingAtStart, renders })}`)
        if (!passed) process.exitCode = 1
      }
      if (qaView === 'editor') {
        await mainWindow.webContents.executeJavaScript(`document.querySelector('[title="搜索、编辑与校时"]')?.click()`) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        await new Promise(resolve => setTimeout(resolve, 500))
      }
      if (qaView === 'help') {
        await mainWindow.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(button => button.textContent?.includes('帮助与诊断'))?.click()`) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        await new Promise(resolve => setTimeout(resolve, 350))
      }
      if (qaView === 'controls') {
        const wasPlaying = lastPlayback?.isPlaying ?? false
        qaLog(`control test start: ${wasPlaying ? 'playing' : 'paused'}`)
        await mainWindow.webContents.executeJavaScript(`document.querySelector('.play-button')?.click()`)
        await new Promise(resolve => setTimeout(resolve, 1800))
        await mainWindow.webContents.executeJavaScript(`document.querySelector('.play-button')?.click()`)
        await new Promise(resolve => setTimeout(resolve, 1800))
        qaLog('control test restored')
      }
      if (qaView === 'skip-once' && localSpotify?.hasTrack()) {
        const initialTrack = localSpotify.current()?.track
        const initialWasPlaying = localSpotify.current()?.isPlaying ?? false
        const initialPositionMs = localSpotify.current()?.positionMs ?? 0
        qaLog(`skip test initial: ${initialTrack?.artist} - ${initialTrack?.name}`)
        await localSpotify.control('next')
        const nextDeadline = Date.now() + 7000
        let nextTrack = localSpotify.current()?.track
        while (Date.now() < nextDeadline && (!nextTrack?.id || nextTrack.id === initialTrack?.id)) {
          await new Promise(resolve => setTimeout(resolve, 150))
          nextTrack = localSpotify.current()?.track
        }
        qaLog(`skip test next: ${nextTrack?.artist} - ${nextTrack?.name}`)
        if (nextTrack?.id && nextTrack.id !== initialTrack?.id) {
          await localSpotify.control('previous')
          const restoreDeadline = Date.now() + 7000
          while (Date.now() < restoreDeadline && localSpotify.current()?.track?.id !== initialTrack?.id) await new Promise(resolve => setTimeout(resolve, 150))
          const restoredTrack = localSpotify.current()?.track
          qaLog(`skip test restored: ${restoredTrack?.artist} - ${restoredTrack?.name}`)
          if (restoredTrack?.id === initialTrack?.id) await localSpotify.seek(initialPositionMs)
          if (!initialWasPlaying) await localSpotify.control('pause')
        } else qaLog('skip test aborted: Spotify did not publish a replacement track before timeout')
      }
      if (qaView === 'reopen') {
        let minimizeEvents = 0
        const onMinimize = () => { minimizeEvents += 1 }
        mainWindow.on('minimize', onMinimize)
        const overlayWasVisible = overlayWindow?.isVisible()
        checks.record('tray', Boolean(tray && !tray.isDestroyed()))
        const closeFound = await mainWindow.webContents.executeJavaScript(`(() => {
          const button = document.querySelector('.window-close'); button?.click(); return Boolean(button);
        })()`)
        await new Promise(resolve => setTimeout(resolve, 180))
        const closed = !mainWindow.isVisible() && !mainWindow.isMinimized() && !mainWindow.isDestroyed() && minimizeEvents === 0
        checks.record('close', closeFound && closed)
        checks.record('overlay-preserved', overlayWasVisible === overlayWindow?.isVisible())
        qaLog(`close-to-tray: hidden=${!mainWindow.isVisible()}, minimized=${mainWindow.isMinimized()}, minimizeEvents=${minimizeEvents}`)
        tray?.emit('click')
        await new Promise(resolve => setTimeout(resolve, 180))
        checks.record('reopen', mainWindow.isVisible() && !mainWindow.isMinimized())
        mainWindow.close()
        checks.record('repeat-close', !mainWindow.isVisible() && minimizeEvents === 0)
        mainWindow.removeListener('minimize', onMinimize)
        revealMainWindow()
      }
      if (qaView === 'overlay-sync') {
        await mainWindow.webContents.executeJavaScript(`[...document.querySelectorAll('.language-grid button')].find(button => button.textContent?.includes('中文'))?.click()`) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        await new Promise(resolve => setTimeout(resolve, 350))
      }
      if (qaView === 'overlay-custom') { // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        await mainWindow.webContents.executeJavaScript(`
          [...document.querySelectorAll('button')].find(button => button.textContent?.trim() === '宽屏')?.click();
          document.querySelector('.position-presets button:nth-child(2)')?.click();
          [...document.querySelectorAll('button')].find(button => button.textContent?.includes('清晰描边'))?.click();
          const background = document.querySelector('button[aria-label="显示悬浮窗背景"]');
          if (background?.getAttribute('aria-pressed') === 'true') background.click();
        `)
        await new Promise(resolve => setTimeout(resolve, 500))
      }
      if (qaView === 'overlay-hit-regions') {
        if (!overlayWindow) process.exitCode = 1
        else {
          const before = overlayHitRegions.map(region => ({ ...region }))
          const mutation = await overlayWindow.webContents.executeJavaScript(`(() => {
            const primary = document.querySelector('.overlay-primary');
            const surface = document.querySelector('.overlay-surface');
            if (!primary || !surface) return null;
            const oldStyle = primary.getAttribute('style');
            const surfaceWidth = surface.getBoundingClientRect().width;
            const surfaceHeight = surface.getBoundingClientRect().height;
            primary.style.height = primary.getBoundingClientRect().height + 'px';
            primary.style.overflow = 'hidden';
            primary.style.width = '180px';
            return { oldStyle, surfaceWidth, surfaceHeight };
          })()`)
          await new Promise(resolve => setTimeout(resolve, 350))
          const surfaceWidth = await overlayWindow.webContents.executeJavaScript(`document.querySelector('.overlay-surface')?.getBoundingClientRect().width`)
          const surfaceHeight = await overlayWindow.webContents.executeJavaScript(`document.querySelector('.overlay-surface')?.getBoundingClientRect().height`)
          const after = overlayHitRegions.map(region => ({ ...region }))
          const passed = Boolean(mutation && before[0] && after[0]
            && Math.abs(surfaceWidth - mutation.surfaceWidth) < 1
            && Math.abs(surfaceHeight - mutation.surfaceHeight) < 1
            && Math.abs(after[0].width - 180) < 2 && Math.abs(before[0].width - after[0].width) > 20)
          qaLog(`overlay hit-region resize: ${JSON.stringify({ passed, before, after, surfaceWidth, surfaceHeight })}`)
          if (!passed) process.exitCode = 1
          if (mutation) await overlayWindow.webContents.executeJavaScript(`(() => {
            const primary = document.querySelector('.overlay-primary');
            const oldStyle = ${JSON.stringify(mutation.oldStyle)};
            if (primary) { if (oldStyle == null) primary.removeAttribute('style'); else primary.setAttribute('style', oldStyle); }
          })()`)
        }
      }
      if (qaView === 'overlay-controls' && overlayWindow && overlayControlsWindow) {
        await showOverlay()
        syncOverlayControlsBounds()
        // The native sampler decides hover. Feed it fixed points (the real
        // cursor must not decide this check): reach the lyrics, rest, leave.
        if (transparentHoverTimer) clearTimeout(transparentHoverTimer)
        transparentHoverTimer = null
        if (!overlayHitRegions.length) overlayHitRegions = [{ x: 28, y: 40, width: 400, height: 90 }]
        const box = overlayWindow.getBounds()
        const region = overlayHitRegions[0]
        const away = { x: box.x - 200, y: box.y - 200 }
        const over = { x: Math.round(box.x + region.x + Math.min(40, region.width / 2)), y: Math.round(box.y + region.y + region.height / 2) }
        const restOnLyrics = async () => {
          sampleTransparentHover(away)
          sampleTransparentHover(over)
          await new Promise(resolve => setTimeout(resolve, HOVER_REST_MS + 80))
          sampleTransparentHover(over)
        }
        await restOnLyrics()
        qaLog(`overlay hover control: visible=${overlayControlsWindow.isVisible()}`)
        checks.record('hover', overlayControlsWindow.isVisible())
        sampleTransparentHover(away)
        await new Promise(resolve => setTimeout(resolve, 700))
        qaLog(`overlay leave control: hidden=${!overlayControlsWindow.isVisible()}`)
        checks.record('leave', !overlayControlsWindow.isVisible())
        await restOnLyrics()
        const opened = await overlayControlsWindow.webContents.executeJavaScript(`(() => { const button = document.querySelector('button[aria-label="打开 Syllable 客户端"]'); button?.click(); return Boolean(button) })()`) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        await new Promise(resolve => setTimeout(resolve, 220))
        qaLog(`overlay open-client control: found=${opened}, visible=${mainWindow.isVisible()}, minimized=${mainWindow.isMinimized()}, bounds=${JSON.stringify(mainWindow.getBounds())}`)
        checks.record('open', Boolean(opened) && mainWindow.isVisible() && !mainWindow.isMinimized())
        overlayControlsWindow.showInactive()
        const closed = await overlayControlsWindow.webContents.executeJavaScript(`(() => { const button = document.querySelector('button[aria-label="关闭桌面歌词"]'); button?.click(); return Boolean(button) })()`) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        await new Promise(resolve => setTimeout(resolve, 250))
        qaLog(`overlay close control: found=${closed}, hidden=${!overlayWindow.isVisible()}`)
        checks.record('close', Boolean(closed) && !overlayWindow.isVisible())
        showOverlay()
        await new Promise(resolve => setTimeout(resolve, 250))
        qaLog(`overlay reopen after close: visible=${overlayWindow.isVisible()}`)
        checks.record('reopen', overlayWindow.isVisible())
      }
      if (qaView === 'overlay-drag-open-guard' && overlayWindow && overlayControlsWindow) {
        showOverlay()
        syncOverlayControlsBounds()
        overlayControlsWindow.showInactive()
        mainWindow.minimize()
        await new Promise(resolve => setTimeout(resolve, 220)) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        const immediate = await overlayControlsWindow.webContents.executeJavaScript(`(async () => {
          window.syllable.overlay.beginMove();
          window.syllable.overlay.endMove();
          const button = document.querySelector('button[aria-label="打开 Syllable 客户端"]');
          button?.click();
          await new Promise(resolve => setTimeout(resolve, 180));
          return Boolean(button);
        })()`)
        qaLog(`drag open guard immediate: invoked=${immediate}; minimized=${mainWindow.isMinimized()}; visible=${mainWindow.isVisible()}`)
        checks.record('guarded', Boolean(immediate) && mainWindow.isMinimized())
        await new Promise(resolve => setTimeout(resolve, 700))
        overlayControlsWindow.showInactive()
        await overlayControlsWindow.webContents.executeJavaScript(`document.querySelector('button[aria-label="打开 Syllable 客户端"]')?.click()`) // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        await new Promise(resolve => setTimeout(resolve, 180))
        qaLog(`drag open guard deliberate: minimized=${mainWindow.isMinimized()}; visible=${mainWindow.isVisible()}`)
        checks.record('deliberate', mainWindow.isVisible() && !mainWindow.isMinimized())
      }
      if (qaView === 'overlay-drag-performance' && overlayWindow && overlayControlsWindow) {
        showOverlay()
        syncOverlayControlsBounds()
        overlayControlsWindow.showInactive()
        await new Promise(resolve => setTimeout(resolve, 180))
        const initial = overlayWindow.getBounds()
        await overlayControlsWindow.webContents.executeJavaScript(`window.syllable.overlay.beginMove()`)
        await new Promise(resolve => setTimeout(resolve, 80))
        qaLog(`drag performance start: ${JSON.stringify(initial)}`)
        for (let step = 1; step <= 18; step += 1) {
          overlayWindow.setPosition(initial.x + step * 5, initial.y - step * 2, false)
          await new Promise(resolve => setTimeout(resolve, 16))
        }
        await overlayControlsWindow.webContents.executeJavaScript(`window.syllable.overlay.endMove()`)
        await new Promise(resolve => setTimeout(resolve, 220))
        qaLog(`drag performance end: ${JSON.stringify(overlayWindow.getBounds())}`)
        await applyOverlayBounds(initial)
      }
      if (qaView === 'font-metrics') { // i18n-ignore: QA automation (scripts and test lyrics), not interface text
        const metrics = await mainWindow.webContents.executeJavaScript(`(async () => {
          await document.fonts.ready;
          const test = document.createElement('div');
          test.className = 'lyric-primary japanese-grid';
          test.style.cssText = 'position:fixed;left:-10000px;top:0;font-size:64px;white-space:nowrap';
          for (const character of [...'晴る会行']) { const span = document.createElement('span'); span.textContent = character; test.append(span) }
          document.body.append(test);
          const byWeight = [500, 600, 700, 800].map(weight => {
            test.style.fontWeight = String(weight);
            return { weight, computedWeight: getComputedStyle(test).fontWeight, widths: [...test.children].map(node => Number(node.getBoundingClientRect().width.toFixed(3))) };
          });
          const result = { family: getComputedStyle(test).fontFamily, byWeight, yuGothicReady: document.fonts.check("700 64px 'Yu Gothic'") };
          test.remove(); return result;
        })()`)
        qaLog(`font metrics: ${JSON.stringify(metrics)}`)
      }
      if (qaView === 'lyrics-scroll') {
        const scrollResult = await mainWindow.webContents.executeJavaScript(`(async () => {
          const viewport = document.querySelector('.lyrics-viewport');
          if (!viewport) return { found: false };
          const initial = viewport.scrollTop;
          viewport.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 180 }));
          viewport.scrollTop = initial + 180;
          // A minimized/background BrowserWindow may suspend requestAnimationFrame.
          // Keep QA bounded so a renderer scheduling policy cannot strand the app.
          await new Promise(resolve => setTimeout(resolve, 80));
          const button = document.querySelector('.lyrics-follow-button');
          const browsed = viewport.scrollTop;
          button?.click();
          // The click handler centers synchronously. Capture that exact result
          // before a playing song can naturally advance to the next row and
          // begin its separate smooth-follow animation.
          const activeAfterClick = viewport.querySelector('.lyric-group.active');
          const targetAtClick = activeAfterClick ? Math.max(0, activeAfterClick.offsetTop + activeAfterClick.offsetHeight / 2 - viewport.clientHeight * .44) : 0;
          const restoredAtClick = viewport.scrollTop;
          await new Promise(resolve => setTimeout(resolve, 80));
          const followButtonHidden = !document.querySelector('.lyrics-follow-button');
          return { found: true, initial, browsed, followButton: Boolean(button), followButtonHidden, targetAtClick, restoredAtClick,
            passed: browsed > initial && Boolean(button) && followButtonHidden && Math.abs(restoredAtClick - targetAtClick) <= 2 };
        })()`)
        qaLog(`lyrics scroll: ${JSON.stringify(scrollResult)}`)
        if (!scrollResult?.passed) process.exitCode = 1
      }
      if (qaView === 'overlay-controls' && overlayControlsWindow) {
        syncOverlayControlsBounds()
        overlayControlsWindow.showInactive()
        await new Promise(resolve => setTimeout(resolve, 180))
        qaLog(`overlay controls capture: visible=${overlayControlsWindow.isVisible()}, bounds=${JSON.stringify(overlayControlsWindow.getBounds())}`)
        await writeFile(qaCapturePath, (await overlayControlsWindow.webContents.capturePage()).toPNG())
      } else if ((qaView === 'overlay' || qaView === 'overlay-sync' || qaView === 'overlay-custom' || qaView === 'overlay-drag-performance' || qaView === 'overlay-display-recovery' || qaView === 'overlay-startup') && overlayWindow) {
        overlayWindow.showInactive()
        await new Promise(resolve => setTimeout(resolve, 450))
        qaLog(`overlay bounds: ${JSON.stringify(overlayWindow.getBounds())}`)
        await writeFile(qaCapturePath, (await overlayWindow.webContents.capturePage()).toPNG())
      } else await writeFile(qaCapturePath, (await mainWindow.webContents.capturePage(undefined, headlessAudioQa ? { stayHidden: true } : undefined)).toPNG())
      if (headlessAudioQa && qaView === 'audio-sync') {
        checks.record('hidden', !mainWindow.isVisible() && !overlayWindow?.isVisible())
        checks.record('controls-hidden', Boolean(overlayControlsWindow && !overlayControlsWindow.isVisible()))
      }
      if (qaView === 'overlay-controls' || qaView === 'overlay-drag-open-guard' || qaView === 'audio-sync' || liveAudioQa || qaView === 'performance' || qaView === 'reopen' || qaView === 'overlay-unlock' || qaView === 'overlay-resize' || qaView === 'overlay-startup' || qaView === 'overlay-display-recovery' || qaView?.startsWith('overlay-restore-check')) {
        const result = checks.result()
        qaLog(`qa acceptance: ${JSON.stringify(result)}`)
        if (!result.passed) process.exitCode = 1
      }
      clearTimeout(qaWatchdog)
      if (qaView === 'overlay-restore-seed' && overlayWindow) {
        const area = secondaryDisplay().workArea
        await applyOverlayBounds({ x: area.x + 137, y: area.y + area.height - 286, width: 704, height: 196 })
        await mainWindow.webContents.executeJavaScript(`(() => {
          const saved = JSON.parse(localStorage.getItem('syllable-preferences'));
          saved.state.settings = { ...saved.state.settings, overlayVisible: true, positionLocked: true, clickThrough: true,
            fontSize: 64, textOpacity: 93, backgroundEnabled: true, backgroundOpacity: 34, alignment: 'center',
            enabledLanguages: ['ja', 'zh-Hans'], romanization: false };
          localStorage.setItem('syllable-preferences', JSON.stringify(saved));
        })()`)
      }
      quitting = true
      if (qaView?.startsWith('overlay-restore') || qaView === 'overlay-display-recovery' || qaView === 'overlay-startup') app.quit()
      else {
        // app.exit() skips before-quit: stop window timers and the native
        // media worker here so nothing runs against destroyed windows.
        stopOverlayControlsVisibilityTracking()
        await Promise.race([localSpotify?.close() ?? Promise.resolve(), new Promise(resolve => setTimeout(resolve, 3000))])
        app.exit(typeof process.exitCode === 'number' ? process.exitCode : Number(process.exitCode) || 0)
      }
    }, 7000)
  }

  // Electron's default application menu carries accelerators (Ctrl+W close,
  // Ctrl+R reload, F11) that act on whichever window has focus, including the
  // lyrics and the control bar. Nothing here uses a menu bar.
  // macOS has no copy, paste or quit keys without a menu that names them: it gets the app's own menu and the
  // edit menu, and none of the default menu's other keys.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
    { label: app.name, submenu: [{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { role: 'editMenu' }
  ]) : null)
  const initialOverlayBounds = defaultOverlayBounds()
  overlayWindow = new BrowserWindow({
    ...initialOverlayBounds,
    minWidth: OVERLAY_MIN_WIDTH, minHeight: OVERLAY_MIN_HEIGHT,
    frame: false, transparent: true, backgroundColor: '#00000000', resizable: true, thickFrame: true, show: false, focusable: true, alwaysOnTop: true, skipTaskbar: true,
    ...MAC_FLOATING_WINDOW,
    hasShadow: false, webPreferences: { preload: path.join(directory, '../preload/preload.cjs'), contextIsolation: true, sandbox: true, spellcheck: false, backgroundThrottling: true }
  })
  // The lyrics take keyboard focus when clicked or dragged, so Alt+F4 would
  // close them: the window was destroyed and stayed gone until the next start,
  // with every later show, hide and lock throwing. It closes only on quit.
  overlayWindow.on('close', event => { if (!quitting) event.preventDefault() })
  // DOM/layout-ready precedes the first paint. Register before navigation and
  // retry a failed renderer once; never leave show() waiting forever on it.
  const firstPaint = waitForFirstPaint(overlayWindow)
  overlayFirstPaintReady = firstPaint.then(async painted => {
    if (painted || quitting || !overlayWindow || overlayWindow.isDestroyed()) return painted
    const contents = overlayWindow.webContents
    const recovery = paintRecovery({ destroyed: overlayWindow.isDestroyed(), crashed: contents.isCrashed(),
      loading: contents.isLoading(), url: contents.getURL() })
    if (recovery === 'show') {
      // ready-to-show intermittently never arrives for this hidden transparent
      // window even though its renderer loaded and laid out the lyrics. It is
      // emitted once per window, so it cannot be re-armed: present the loaded
      // renderer (visible windows paint) instead of hiding it for the session.
      qaLog('overlay ready-to-show not observed; renderer loaded, presenting it')
      return true
    }
    if (recovery === 'give-up') return false
    qaLog('overlay first paint failed; reloading renderer once')
    const reloaded = waitForLoad(overlayWindow)
    void overlayWindow.loadURL(rendererUrl('#/overlay')).catch(error => qaLog(`overlay load retry failed: ${String(error)}`))
    return reloaded
  })
  overlayWindow.setAlwaysOnTop(true, 'screen-saver')
  floatOnEveryDesktop(overlayWindow)
  bindRenderVisibility(overlayWindow)
  overlayWindow.setBackgroundColor('#00000000')
  bindToolWindowStyle(overlayWindow, 'overlay')
  overlayWindow.on('move', () => queueOverlayBounds(false))
  // Unlike resize notifications, these events represent an explicit native
  // user gesture, not our own SetShape/setBounds work during screen recovery.
  overlayWindow.on('will-resize', () => cancelOverlayDisplayRecovery())
  overlayWindow.on('will-move', () => cancelOverlayDisplayRecovery())
  if (process.platform === 'win32') {
    // Observe native gesture lifetime only: this is NOT a WM_NCHITTEST
    // override. Retain input while a resize/move leaves the original border.
    overlayWindow.hookWindowMessage(0x0231, () => {
      if (!overlayMovable || overlayClickThrough) return
      overlayNativeGesture = true
      applyOverlayMouseIgnore(false)
    })
    overlayWindow.hookWindowMessage(0x0232, () => {
      overlayNativeGesture = false
      applyOverlayMouseIgnore(overlayInputTransparent())
    })
  }
  overlayWindow.on('resize', () => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return
    const bounds = overlayWindow.getBounds()
    const key = JSON.stringify([bounds.width, bounds.height, ...overlayWindow.getContentSize()])
    // SetShape/SetWindowRgn can synchronously emit a resize notification with
    // unchanged dimensions. Invalidating from that notification recursively
    // clears the shape again. Only a real viewport-size change owns a reset.
    if (key === lastOverlayViewportKey) return
    lastOverlayViewportKey = key
    suppressOverlayControls()
    requestOverlayLayout('resize')
    queueOverlayBounds(true)
  })
  void overlayWindow.loadURL(rendererUrl('#/overlay')).catch(error => qaLog(`overlay load failed: ${String(error)}`))
  overlayWindow.webContents.on('did-finish-load', () => {
    // A page loaded anew draws no frame until it is told to.
    overlayFrameShown = false
    requestOverlayLayout('renderer-loaded')
  })
  overlayBoundsReady = windowBoundsStore.get().then(async storedBounds => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return
    hadStoredOverlayBounds = Boolean(storedBounds)
    // Secondary-only testing must not erase a valid saved position on that
    // monitor. If relocating is necessary, retain the user's logical size.
    const bounds = secondaryMonitorQa && (!storedBounds || screen.getDisplayMatching(storedBounds).id !== secondaryDisplay().id)
      ? defaultOverlayBounds(storedBounds?.width, storedBounds?.height, secondaryDisplay()) : storedBounds
    if (bounds) await applyOverlayBounds(visibleOverlayBounds(bounds))
  }).finally(() => {
    overlayBoundsRestored = true
  })
  overlayWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  overlayWindow.webContents.on('console-message', (_details, _level, message) => {
    if (message.startsWith('[overlay-input]') || _level >= 2) qaLog(`overlay console[${_level}]: ${message}`)
  })
  overlayWindow.webContents.on('render-process-gone', (_event, details) => {
    cancelOverlayGesture()
    requestOverlayLayout('renderer-gone')
    qaLog(`overlay renderer gone: ${details.reason} (${details.exitCode})`)
  })
  overlayWindow.on('unresponsive', () => qaLog('overlay renderer unresponsive'))
  if (qaLogPath) overlayWindow.webContents.on('did-finish-load', () => {
    setTimeout(async () => {
      if (!overlayWindow || overlayWindow.isDestroyed()) return
      try {
        const diagnostic = await overlayWindow.webContents.executeJavaScript(`(() => {
          const root = document.querySelector('#root');
          const primary = document.querySelector('.overlay-primary');
          const shell = document.querySelector('.overlay-shell');
          const rect = primary?.getBoundingClientRect();
          return { hash: location.hash, rootChildren: root?.childElementCount ?? -1, shell: shell?.className ?? null, text: primary?.textContent ?? null, rect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null, opacity: primary ? getComputedStyle(primary).opacity : null };
        })()`)
        qaLog(`overlay dom: ${JSON.stringify(diagnostic)}`)
      } catch (error) { qaLog(`overlay dom failed: ${error instanceof Error ? error.message : String(error)}`) }
    }, 3500)
  })

  overlayControlsWindow = new BrowserWindow({
    ...overlayControlsTarget(overlayWindow.getBounds()),
    frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, show: false,
    focusable: true, alwaysOnTop: true, skipTaskbar: true, hasShadow: false, roundedCorners: true,
    ...MAC_FLOATING_WINDOW,
    webPreferences: { preload: path.join(directory, '../preload/preload.cjs'), contextIsolation: true, sandbox: true, spellcheck: false, backgroundThrottling: true }
  })
  overlayControlsWindow.setAlwaysOnTop(true, 'screen-saver')
  floatOnEveryDesktop(overlayControlsWindow)
  // Same as the lyrics: Alt+F4 after clicking a button must not destroy the bar.
  overlayControlsWindow.on('close', event => { if (!quitting) event.preventDefault() })
  bindRenderVisibility(overlayControlsWindow)
  overlayControlsWindow.setOpacity(1)
  overlayControlsWindow.setMenu(null)
  bindToolWindowStyle(overlayControlsWindow, 'overlay-controls')
  void overlayControlsWindow.loadURL(controlsRendererUrl())
  overlayControlsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  overlayControlsWindow.webContents.on('render-process-gone', () => {
    if (!overlayPointerDrag?.fromControls) return
    cancelOverlayGesture()
    applyOverlayMouseIgnore(overlayInputTransparent())
  })
}

function toggleOverlay() {
  if (!overlayWindow) return
  if (overlayWindow.isVisible()) hideOverlay()
  else showOverlay()
}

/** The tray menu in the interface language; set again when the language changes. */
/** The shortcuts are registered as CommandOrControl+Alt+…: Command on macOS, Ctrl elsewhere. The tray menu names the same key. */
const SHORTCUT_KEY = process.platform === 'darwin' ? 'Command' : 'Ctrl'

/** macOS: the mark's three lines as a template picture, at one and two pixels a point (mac-tray-icon.ts). */
function macTrayImage() {
  const image = nativeImage.createFromBitmap(macTrayBitmap(MAC_TRAY_POINTS), { width: MAC_TRAY_POINTS, height: MAC_TRAY_POINTS, scaleFactor: 1 })
  image.addRepresentation({ scaleFactor: 2, width: MAC_TRAY_POINTS * 2, height: MAC_TRAY_POINTS * 2, buffer: macTrayBitmap(MAC_TRAY_POINTS * 2) })
  image.setTemplateImage(true)
  return image
}

function applyTrayMenu() {
  if (!tray || tray.isDestroyed()) return
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('打开 Syllable'), accelerator: `${SHORTCUT_KEY}+Alt+S`, click: () => revealMainWindow('cursor') },
    { label: t('显示 / 隐藏桌面歌词'), accelerator: `${SHORTCUT_KEY}+Alt+L`, click: toggleOverlay },
    { label: t('锁定 / 解锁桌面歌词（锁定后点击穿透）'), accelerator: `${SHORTCUT_KEY}+Alt+M`, click: toggleOverlayLock },
    { label: t('解锁并显示歌词控制栏'), accelerator: `${SHORTCUT_KEY}+Alt+U`, click: () => { void recoverOverlayControls() } },
    { label: t('播放 / 暂停'), click: () => { void executePlaybackCommand(lastPlayback?.isPlaying ? 'pause' : 'play').catch(() => undefined) } },
    { type: 'separator' },
    { label: t('退出'), click: () => { quitting = true; app.quit() } }
  ]))
}

function createTray() {
  if (headlessAudioQa) return false
  if (tray && !tray.isDestroyed()) return true
  // Give Windows the multi-resolution ICO directly (16/20/24/32/... px).
  // NativeImage's SVG fallback could be empty; a fixed 16px resize also blurred
  // the notification icon on higher-DPI taskbars.
  const iconPath = appIconPath(process.platform === 'win32' ? 'ico' : 'png')
  try { tray = new Tray(process.platform === 'darwin' ? macTrayImage() : iconPath) }
  catch (error) { tray = null; console.error('Syllable tray creation failed:', error); return false }
  trayTooltip = trayTooltipText(lastPlayback?.track)
  tray.setToolTip(trayTooltip)
  applyTrayMenu()
  tray.on('click', () => revealMainWindow('cursor'))
  qaLog(`tray ready: destroyed=${tray.isDestroyed()}, bounds=${JSON.stringify(tray.getBounds())}`)
  return true
}

/** The tray tooltip names the song being played; set only when it changes. */
let trayTooltip = ''
function updateTrayTooltip(track: { name?: string; artist?: string } | null | undefined) {
  if (!tray || tray.isDestroyed()) return
  const text = trayTooltipText(track)
  if (text === trayTooltip) return
  trayTooltip = text
  tray.setToolTip(text)
}

// Small covers of the songs played here, for the library (cover-store.ts).
const coverStore = new CoverStore(
  () => { try { return path.join(app.getPath('userData'), 'covers') } catch { return null } },
  dataUrl => {
    const image = nativeImage.createFromDataURL(dataUrl)
    return image.isEmpty() ? null : image.resize({ width: 128, quality: 'good' }).toJPEG(84)
  })
let coverSaveTimer: ReturnType<typeof setTimeout> | undefined
/** A song that is still playing a few seconds after its cover arrived keeps it; songs skipped through keep none. */
function keepCoverSoon(trackId: string, coverUrl: string) {
  clearTimeout(coverSaveTimer)
  coverSaveTimer = setTimeout(() => {
    if (lastPlayback?.track?.id === trackId) void coverStore.save(trackId, coverUrl)
  }, 6000)
}

// The colour of the playing song's cover, for the desktop lyrics (cover-accent.ts). Worked out once a song.
let coverAccent: { trackId: string; color: string | undefined } | null = null
function coverAccentOf(trackId: string, coverUrl: string) {
  if (coverAccent?.trackId === trackId) return coverAccent.color
  let color: string | undefined
  try {
    const image = nativeImage.createFromDataURL(coverUrl)
    if (!image.isEmpty()) color = accentFromPixels(image.resize({ width: 32, height: 32, quality: 'good' }).toBitmap())
  } catch { color = undefined }
  coverAccent = { trackId, color }
  return color
}

function withoutEmbeddedCover(value: typeof lastPlayback) {
  if (!value?.track?.coverUrl.startsWith('data:image')) return value
  return { ...value, track: { ...value.track, coverUrl: '' } }
}

function broadcast(value: unknown) {
  if (value === null || (value && typeof value === 'object' && 'track' in value)) {
    acousticClock.observePlayback(value as typeof lastPlayback)
    vocalSync.observePlayback(value as typeof lastPlayback)
    phonemeSession.observePlayback(value as typeof lastPlayback)
    lyricOffsetSession.observePlayback(value as typeof lastPlayback)
    value = vocalSync.clock.decorate(acousticClock.decorate(value as typeof lastPlayback))
  }
  if (value === null || (value && typeof value === 'object' && 'track' in value)) updateTrayTooltip((value as typeof lastPlayback)?.track)
  let mainPayload = value
  let overlayPayload = value
  if (value && typeof value === 'object' && 'track' in value) {
    const playback = value as NonNullable<typeof lastPlayback>
    playbackDiagnostics.record(playback)
    const track = playback.track
    const pendingTransport = transportGate.pending()
    const observedBackend: TransportBackend = playback.playbackSource === 'local' ? 'local' : 'web'
    // Only the backend fixed at transaction start may complete its skip. A
    // temporary local-session gap must not be "completed" by an OAuth poll.
    if (!pendingTransport || pendingTransport.backend === observedBackend) {
      const released = transportGate.observeTrack(track?.id)
      if (!released && pendingTransport && track?.id && track.id !== pendingTransport.fromTrackId) {
        const settleDelayMs = 250
        if (settleDelayMs > 0) setTimeout(() => {
          const current = lastPlayback
          const currentBackend: TransportBackend = current?.playbackSource === 'local' ? 'local' : 'web'
          if (transportGate.pending()?.id === pendingTransport.id && currentBackend === pendingTransport.backend && current?.track?.id === track.id) transportGate.observeTrack(track.id)
        }, settleDelayMs)
      }
    } else transportGate.observeTrack(null)
    if (track?.coverUrl.startsWith('data:image')) {
      const accent = coverAccentOf(track.id, track.coverUrl)
      overlayPayload = accent ? { ...withoutEmbeddedCover(playback), coverAccent: accent } : withoutEmbeddedCover(playback)
      if (lastBroadcastCoverTrackId === track.id) mainPayload = overlayPayload
      else {
        lastBroadcastCoverTrackId = track.id
        keepCoverSoon(track.id, track.coverUrl)
        if (accent) mainPayload = { ...playback, coverAccent: accent }
      }
    }
  } else if (value === null) {
    playbackDiagnostics.record(null)
    lastBroadcastCoverTrackId = ''
    transportGate.observeTrack(null)
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('playback:update', mainPayload)
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send('playback:update', overlayPayload)
  if (overlayControlsWindow && !overlayControlsWindow.isDestroyed()) overlayControlsWindow.webContents.send('playback:update', overlayPayload)
}

interface PlaybackCommandResult {
  accepted: boolean
  action: 'play' | 'pause' | 'next' | 'previous' | 'seek-to-zero' | null
  pending: boolean
}

/** Single authority for every Syllable transport surface and backend. */
async function executePlaybackCommand(command: 'play' | 'pause' | 'next' | 'previous'): Promise<PlaybackCommandResult> {
  const result = await playbackRequests.run(() => {
    playbackRefreshes.invalidate()
    return executeSerializedPlaybackCommand(command)
  })
  if (!result.accepted) {
    qaLog(`transport ignored: ${command}; backend request still in flight`)
    return { accepted: false, action: null, pending: true }
  }
  return result.value
}

async function executeSerializedPlaybackCommand(command: 'play' | 'pause' | 'next' | 'previous'): Promise<PlaybackCommandResult> {
  const backend: TransportBackend = localSpotify?.hasTrack() ? 'local' : 'web'
  const service = backend === 'local' ? localSpotify : spotify
  if (!service) throw new Error(t('Spotify 本地控制服务尚未启动'))
  if (command === 'next' || command === 'previous') {
    const now = Date.now()
    const transportSnapshot = backend === 'local' ? localSpotify?.current() ?? lastPlayback : lastPlayback
    const livePositionMs = transportSnapshot
      ? transportSnapshot.positionMs + (transportSnapshot.isPlaying ? Math.max(0, now - transportSnapshot.observedAtMs) : 0)
      : 0
    const decision = transportGate.begin({
      command,
      fromTrackId: transportSnapshot?.track?.id,
      backend,
      livePositionMs,
      startedAtMs: now
    })
    if (!decision.accepted) {
      qaLog(`transport ignored: ${command}; pending=${decision.pending.action}; from=${decision.pending.fromTrackId ?? 'none'}; backend=${decision.pending.backend}`)
      return { accepted: false, action: null, pending: true }
    }
    try {
      acousticClock.clear()
      vocalSync.clear()
      phonemeSession.clear()
      lyricOffsetSession.clear()
      if (decision.action === 'seek-to-zero') await service.seek(0)
      else await service.control(decision.action)
    } catch (error) {
      // A native request timeout is ambiguous: Windows may have accepted the
      // command even if its response was lost. Retain the short transaction
      // guard in that case so a retry cannot skip a second track.
      if (!(error instanceof Error && /超时|timeout/i.test(error.message))) transportGate.release(decision.pending.id)
      throw error
    }
    if (decision.action === 'seek-to-zero' && lastPlayback?.track) {
      lastPlayback = { ...lastPlayback, positionMs: 0, observedAtMs: Date.now() }
      broadcast(lastPlayback)
    }
    qaLog(`transport accepted: ${command}; action=${decision.action}; from=${decision.pending.fromTrackId ?? 'none'}; backend=${backend}`)
    setTimeout(() => void refreshPlayback().catch(() => undefined), 180)
    return { accepted: true, action: decision.action, pending: decision.action !== 'seek-to-zero' }
  }
  if (transportGate.isPending()) {
    qaLog(`transport ignored: ${command}; skip transaction pending`)
    return { accepted: false, action: null, pending: true }
  }
  await service.control(command)
  setTimeout(() => void refreshPlayback().catch(() => undefined), 180)
  return { accepted: true, action: command, pending: false }
}

// Before the current song ends, fetch and check the next queued song's lyrics
// (all providers, completeness, language, translation) and warm its romaji,
// so the song change shows them immediately. Needs the optional Web API
// connection for the queue; without it nothing changes.
/** When a window last asked for a kana row. With the "kana" lyric language on, every Japanese song asks for one. */
let kanaRowAskedAtMs = 0
/** The next song's kana row is made ahead while rows are being asked for; a while after the last request (the switch was turned off) it no longer is. */
const KANA_AHEAD_MS = 10 * 60_000
const nextTrackPrefetcher = new NextTrackPrefetcher({
  getQueue: () => spotify.getQueue(app.getLocale() || undefined),
  fetchLyrics: async track => fetchLyrics(track, await spotify.getAccessToken().catch(() => null)),
  warmRomanization: async result => {
    // Exactly the lines the renderer will send (same parser, empties kept),
    // so the per-line cache answers its request without a worker.
    const lines = parseLrc(result.syncedLyrics ?? '').map(line => line.text)
    if (!lines.some(Boolean) || !/[぀-ヿ]/.test(lines.join(''))) return
    // The renderer only generates romaji when the provider's is missing or
    // too sparse; mirror that so complete NetEase romaji costs nothing.
    const provided = (result.additionalTracks ?? []).find(track => track.kind === 'romanization')
    const providedRows = parseLrc(provided?.syncedLyrics ?? '').length
    // The kana row comes from the same analysis: with it switched on, the next song's is made ahead as well.
    if (provided && providedRows >= lines.length * .96) { if (Date.now() - kanaRowAskedAtMs < KANA_AHEAD_MS) await readingLines(lines); return }
    await romanizeLines(lines)
  },
  log: message => qaLog(message)
})

async function refreshPlayback() {
  const local = localSpotify?.current()
  if (local) {
    playbackRefreshes.invalidate()
    lastPlayback = local
    broadcast(local)
    return
  }
  await playbackRefreshes.refresh(() => spotify.getPlayback(), snapshot => {
    lastPlayback = snapshot
    broadcast(snapshot)
    void nextTrackPrefetcher.maybePrefetch(snapshot).catch(() => undefined)
  })
}

async function poll() {
  let nextPollMs = lastPlayback?.isPlaying ? 1800 : lastPlayback?.track ? 4500 : 7000
  try {
    const local = localSpotify?.current()
    if (local) {
      playbackRefreshes.invalidate()
      if (lastPlayback?.playbackSource !== 'local') { lastPlayback = local; broadcast(local) }
      nextPollMs = 5000
      if (spotify.isConnected()) void nextTrackPrefetcher.maybePrefetch(local).catch(() => undefined)
    }
    else if (spotify.isConnected()) await refreshPlayback()
  }
  catch (error) {
    if (error instanceof SpotifyRateLimitError) nextPollMs = error.retryAfterMs
    broadcast({ error: error instanceof Error ? error.message : String(error) })
  } finally { pollTimer = setTimeout(() => void poll(), nextPollMs) }
}

/** Starts installing the version that is ready and quits, so that the replacement can take place. */
async function installUpdate(relaunch: UpdateRelaunch) {
  if (!updater || !(await updater.install(relaunch))) return false
  quitting = true
  app.quit()
  return true
}

async function startUpdater() {
  const { AppUpdater } = await import('./app-updater')
  // A test instance comes back as the same test instance; the app itself comes back quietly when it was not asked to restart.
  const relaunchArguments = (relaunch: UpdateRelaunch) => hiddenTestInstance ? process.argv.slice(1) : relaunch === 'background' ? LOGIN_ITEM_ARGS : []
  const installer = process.platform === 'darwin'
    // The program file is …/Syllable.app/Contents/MacOS/Syllable.
    ? new (await import('./mac-update-install')).MacUpdateInstaller({ bundlePath: path.resolve(process.execPath, '../../..'), bundleIdentifier: 'studio.syllable.desktop', pid: process.pid, relaunchArguments })
    : new (await import('./windows-update-install')).WindowsUpdateInstaller({ programPath: process.execPath, pid: process.pid, relaunchArguments })
  updater = new AppUpdater({
    currentVersion: app.getVersion(), platform: process.platform, arch: process.arch,
    directory: path.join(app.getPath('userData'), 'updates'),
    installer,
    // Electron's own fetch: it goes through the system's proxy settings, which Node's does not.
    fetch: url => net.fetch(url, { cache: 'no-store' }),
    feedBase: updateFeedForQa, log: qaLog
  })
  updater.onChange(state => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:update-state', state) })
  const look = () => { void updater?.check() }
  setTimeout(look, updateFeedForQa ? 1_500 : UPDATE_FIRST_CHECK_MS).unref()
  setInterval(look, UPDATE_CHECK_EVERY_MS).unref()
  // A version that is ready installs itself when nobody is using the app: nothing is playing and the main window
  // is not open. It comes back in the background, as after a start at login.
  setInterval(() => {
    if (quitting || !updater?.readyVersion() || lastPlayback?.isPlaying) return
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) return
    void installUpdate('background')
  }, updateFeedForQa ? 5_000 : UPDATE_QUIET_LOOK_MS).unref()
}

// `Syllable.exe --syllable-quit` asks a running instance to quit through the
// normal before-quit flush (settings, overlay bounds, native media shutdown)
// instead of being killed, e.g. before an update replaces its files.
const quitRequest = process.argv.includes('--syllable-quit')
if (!hasSingleInstanceLock || quitRequest) app.quit()
else app.on('second-instance', (_event, argv) => {
  if (argv.includes('--syllable-quit')) { qaLog('quit requested by another instance'); quitting = true; app.quit(); return }
  revealMainWindow('cursor')
})

if (hasSingleInstanceLock && !quitRequest) app.whenReady().then(async () => {
  applyDockIcon()
  qaLog(`startup secondary-test=${secondaryMonitorQa}; hidden=${hiddenTestInstance}; displays=${JSON.stringify(screen.getAllDisplays().map(display => ({ id: display.id, primary: display.id === screen.getPrimaryDisplay().id, workArea: display.workArea, scaleFactor: display.scaleFactor })))}`)
  // A test instance never opens on the user's only screen. With one display it
  // does not start; `--syllable-hidden-test` runs it without any window instead.
  if (secondaryMonitorQa && !headlessAudioQa && screen.getAllDisplays().length < 2) {
    console.error('--syllable-secondary-test needs a second display; use --syllable-hidden-test')
    qaLog('startup refused: --syllable-secondary-test needs a second display')
    setTimeout(() => app.exit(3), 150)
    return
  }
  ipcMain.handle('auth:status', () => ({ connected: spotify.isConnected(), localConnected: localSpotify?.hasTrack() ?? false }))
  ipcMain.handle('auth:login', async (_event, clientId: string) => { await spotify.login(clientId); return { connected: true } })
  ipcMain.handle('auth:logout', async () => { playbackRefreshes.invalidate(); await spotify.logout(); playbackRefreshes.invalidate(); lastPlayback = localSpotify?.current() ?? null; broadcast(lastPlayback); playbackDiagnostics.clear(); return { connected: false } })
  ipcMain.handle('playback:current', async event => {
    if (!lastPlayback) await refreshPlayback()
    const playback = vocalSync.clock.decorate(acousticClock.decorate(lastPlayback))
    const auxiliary = event.sender === overlayWindow?.webContents || event.sender === overlayControlsWindow?.webContents
    return auxiliary ? withoutEmbeddedCover(playback) : playback
  })
  ipcMain.handle('playback:command', (_event, command: 'play' | 'pause' | 'next' | 'previous') => executePlaybackCommand(command))
  ipcMain.handle('audio-sync:prepare', (event, mode?: string) => {
    if (event.sender !== mainWindow?.webContents || !lastPlayback?.isPlaying) throw new Error(t('请先播放歌曲'))
    if (mode !== 'reference' && mode !== 'vocal' && mode !== 'phoneme' && mode !== 'listen') throw new Error(t('无效的声音后端'))
    activeAudioMode = mode
    vocalSync.clear()
    phonemeSession.clear()
    lyricOffsetSession.clear()
    acousticClock.clear()
    if (mode === 'vocal' && lastPlayback.track) vocalSync.start(lastPlayback.track.id)
    if (mode === 'phoneme' && lastPlayback.track) phonemeSession.start(lastPlayback.track.id)
    if (mode === 'listen' && lastPlayback.track) lyricOffsetSession.start(lastPlayback.track.id)
    audioCaptureGrantUntil = Date.now() + 10000
    broadcast(lastPlayback)
    return true
  })
  ipcMain.on('audio-sync:capture-failed', event => {
    if (event.sender === mainWindow?.webContents) captureScreenSource = null
  })
  ipcMain.handle('audio-sync:clear', (event, mode?: string) => {
    if (event.sender !== mainWindow?.webContents) return false
    // The automatic listener must not tear down a manual mode that replaced it.
    if (mode !== undefined && mode !== activeAudioMode) return false
    audioCaptureGrantUntil = 0
    activeAudioMode = null
    acousticClock.clear()
    vocalSync.clear()
    phonemeSession.clear()
    lyricOffsetSession.clear()
    broadcast(lastPlayback)
    return true
  })
  ipcMain.handle('audio-sync:listen', async (event, value: VocalCapture) => {
    if (event.sender !== mainWindow?.webContents || activeAudioMode !== 'listen') throw new Error(t('听音校准未启用'))
    const result = await lyricOffsetSession.process(value)
    qaLog(`listen offset: reason=${result.reason}; language=${value?.language}; state=${result.state}; windowLines=${result.windowLines}; lines=${result.lines}; carried=${result.carriedLines}; windows=${result.windows}; measured=${result.measuredDeltaMs ?? 'none'}; spread=${result.spreadMs ?? 'none'}; offset=${result.offsetMs ?? 'none'}; elapsedMs=${result.elapsedMs}; track=${lastPlayback?.track?.artist ?? ''} - ${lastPlayback?.track?.name ?? ''}`)
    return result
  })
  ipcMain.handle('audio-sync:observation', (event, observation: AcousticObservation) => {
    if (event.sender !== mainWindow?.webContents || activeAudioMode !== 'reference') return 'rejected'
    const result = acousticClock.accept(observation)
    broadcast(lastPlayback)
    qaLog(`acoustic sync: ${result}; score=${Number(observation?.score).toFixed(3)}; rate=${observation?.rate}`)
    return result
  })
  ipcMain.handle('audio-sync:engine-status', event => {
    if (event.sender !== mainWindow?.webContents) throw new Error(t('仅主窗口可配置识别'))
    return vocalSync.recognizer.status()
  })
  ipcMain.handle('audio-sync:phoneme-status', event => {
    if (event.sender !== mainWindow?.webContents) throw new Error(t('仅主窗口可检查音素引擎'))
    return localCtc.status()
  })
  ipcMain.handle('audio-sync:phoneme', async (event, value: VocalCapture) => {
    if (event.sender !== mainWindow?.webContents || activeAudioMode !== 'phoneme') throw new Error(t('音素校验未启用'))
    if (qaView === 'audio-phoneme-live') qaVocalCaptures++
    const result = await phonemeSession.process(value)
    if (qaView === 'audio-phoneme-live' && result.inferenceMs > 0 && result.matchingMs > 0) qaVocalAnalyses++
    // Text-free diagnostics only: no clock decorate/accept call on this path.
    qaLog(`phoneme diagnostic: ${JSON.stringify(result)}`)
    return result
  })
  ipcMain.handle('audio-sync:configure-engine', async event => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return null
    const executable = await dialog.showOpenDialog(mainWindow, { title: t('选择可信的本地 whisper-cli 引擎（将运行此程序）'), properties: ['openFile'], filters: [{ name: 'Whisper CLI', extensions: ['exe'] }] })
    if (executable.canceled || !executable.filePaths[0]) return null
    const model = await dialog.showOpenDialog(mainWindow, { title: t('选择多语言 GGML Whisper 模型'), properties: ['openFile'], filters: [{ name: t('GGML 模型'), extensions: ['bin'] }] })
    if (model.canceled || !model.filePaths[0]) return null
    return vocalSync.recognizer.configure({ executable: executable.filePaths[0], model: model.filePaths[0] })
  })
  ipcMain.handle('audio-sync:vocal', async (event, value: VocalCapture) => {
    if (event.sender !== mainWindow?.webContents || activeAudioMode !== 'vocal') throw new Error(t('人声同步未启用'))
    if (qaView === 'audio-sync-live') qaVocalCaptures++
    const result = await vocalSync.process(value)
    if (qaView === 'audio-sync-live' && result.elapsedMs >= 250) qaVocalAnalyses++
    qaLog(`vocal sync: ${result.decision}; reason=${result.reason}; clockReason=${result.clockReason ?? 'none'}; lines=${result.linesMatched}; rate=${result.rate}; elapsedMs=${result.elapsedMs}; matching=${result.matching ?? 'none'}; phoneticElapsedMs=${result.phoneticElapsedMs ?? 0}; capturedAtMs=${value.capturedAtMs}; mediaPositionMs=${lastPlayback?.positionMs ?? 'none'}; mediaObservedAtMs=${lastPlayback?.observedAtMs ?? 'none'}; calibration=${JSON.stringify(result.calibration ?? null)}`)
    broadcast(lastPlayback)
    return result
  })
  ipcMain.handle('playback:export-diagnostics', async (event, lyricContext: unknown) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) return false
    const report = { appVersion: app.getVersion(), ...playbackDiagnostics.report(), lyricContext: sanitizeLyricDiagnosticContext(lyricContext) }
    const owner = mainWindow
    return diagnosticExporter.save(report,
      () => dialog.showSaveDialog(owner, { defaultPath: 'Syllable-sync-diagnostics.json', filters: [{ name: t('同步诊断 JSON'), extensions: ['json'] }] }),
      (filePath, content) => writeFile(filePath, content, 'utf8'))
  })
  ipcMain.handle('playback:seek', async (_event, positionMs: number) => {
    acousticClock.clear()
    vocalSync.clear()
    phonemeSession.clear()
    const result = await playbackRequests.run(async () => {
      if (transportGate.isPending()) throw new Error(t('Spotify 正在切换歌曲，请稍后再调整进度'))
      playbackRefreshes.invalidate()
      if (lastPlayback?.playbackSource === 'local' && localSpotify) await localSpotify.seek(positionMs)
      else await spotify.seek(positionMs)
    })
    if (!result.accepted) throw new Error(t('Spotify 控制请求尚未完成，请稍后再调整进度'))
    setTimeout(() => void refreshPlayback().catch(() => undefined), 180)
  })
  ipcMain.handle('lyrics:fetch', async (_event, track, options?: { bypassCache?: boolean; preferredSource?: unknown; preferredTranslation?: unknown; reuseProviderResults?: boolean }) => {
    const preferredSource = isLyricsSourceId(options?.preferredSource) ? options.preferredSource : undefined
    const preferredTranslation = isLyricsSourceId(options?.preferredTranslation) ? options.preferredTranslation : undefined
    const lyricsFetchStartedAt = Date.now()
    qaLog(`lyrics request: ${track?.artist ?? 'unknown'} - ${track?.name ?? 'unknown'}; spotifyDuration=${track?.durationMs ?? 0}; sourceDuration=${track?.sourceDurationMs ?? track?.durationMs ?? 0}`)
    // An explicit retry always asks the providers again.
    // The prefetch holds the automatic choice; a chosen source re-ranks the
    // provider results it left behind instead.
    const prefetched = options?.bypassCache || preferredSource || preferredTranslation ? null : await nextTrackPrefetcher.take(track).catch(() => null)
    if (prefetched) qaLog(`lyrics: prefetched before the song change (${prefetched.source})`)
    const result = prefetched ?? await fetchLyrics(track, await spotify.getAccessToken().catch(() => null), Boolean(options?.bypassCache),
      { preferredSource, preferredTranslation, reuseProviderResults: options?.reuseProviderResults === true })
    const lyricsDurationMs = track?.sourceDurationMs ?? track?.durationMs
    const stats = timedLyricsStats(result?.syncedLyrics, lyricsDurationMs)
    const durationRatio = result?.matchedDurationMs && lyricsDurationMs ? result.matchedDurationMs / lyricsDurationMs : 1
    qaLog(`lyrics: ${result?.source ?? 'not found'}; thread=${prefetched ? 'prefetch' : lyricsThread() ?? 'none'}; preferred=${preferredSource ?? 'auto'}${result?.preferredSourceUnavailable ? ' (unavailable)' : ''}; available=${result?.availableSources?.map(item => `${item.id}:${item.lines}${item.agrees === false ? '(differs)' : ''}`).join(',') ?? 'unknown'}; elapsed=${Date.now() - lyricsFetchStartedAt}ms; confidence=${result?.confidence ?? 0}; transient=${Boolean(result?.transient)}; spotifyDuration=${track?.durationMs ?? 0}; sourceDuration=${lyricsDurationMs ?? 0}; matchedDuration=${result?.matchedDurationMs ?? 0}; durationRatio=${durationRatio.toFixed(4)}; lines=${stats.lineCount}; last=${stats.lastMs}; extras=${result?.additionalTracks?.map(item => `${item.language}:${item.source}`).join(',') ?? 'none'}`)
    return result
  })
  ipcMain.handle('lyrics:search', (_event, query) => searchLyrics(query))
  // The search page: songs by free text, from the catalogues the lookup already uses.
  ipcMain.handle('lyrics:find-songs', (_event, text: unknown) => searchSongs(text))
  ipcMain.handle('lyrics:romanize', (_event, lines: string[], sung?: unknown) => romanizeLines(lines, sung))
  ipcMain.handle('lyrics:readings', (_event, lines: string[]) => { kanaRowAskedAtMs = Date.now(); return readingLines(lines) })
  ipcMain.handle('lyrics:export', async (_event, filename: string, content: string) => {
    if (!mainWindow) return null
    // One save dialog for a lyric track (.lrc) and for the library backup (.json).
    const backup = typeof filename === 'string' && /\.json$/i.test(filename)
    const result = await dialog.showSaveDialog(mainWindow, { defaultPath: filename,
      filters: [backup ? { name: t('Syllable 资料库备份'), extensions: ['json'] } : { name: t('LRC 歌词'), extensions: ['lrc'] }] })
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, content, 'utf8')
    return result.filePath
  })
  ipcMain.handle('overlay:ready', event => {
    if (event.sender !== overlayWindow?.webContents) return false
    acknowledgeOverlayRenderer()
    overlayWindow.webContents.send('overlay:layout-reset', overlayLayout.generation)
    return true
  })
  ipcMain.handle('overlay:restore', async (event, settings) => {
    if (event.sender !== mainWindow?.webContents || overlayRestoreStarted || !settings) return false
    overlayRestoreStarted = true
    await overlayBoundsReady
    if (!hadStoredOverlayBounds && Number.isFinite(settings.overlayWidth) && Number.isFinite(settings.overlayHeight)) {
      const bounds = overlayWindow?.getBounds() ?? defaultOverlayBounds()
      await applyOverlayBounds(visibleOverlayBounds({ ...bounds, width: settings.overlayWidth, height: settings.overlayHeight }))
    }
    overlayMovable = !settings.positionLocked
    overlayWindow?.setMovable(overlayMovable)
    overlayControlsWindow?.setMovable(overlayMovable)
    // Click-through is part of the lock (0.4.58): locked passes every click,
    // unlocked takes input on the lyrics. An old "unlocked but click-through"
    // preference had no remaining control to turn it off, so it is not restored.
    setOverlayClickThrough(false)
    overlayNativeRestored = true
    acknowledgeOverlaySettings()
    publishOverlayBounds()
    if (pendingDisplayRecoveryReason) {
      const reason = pendingDisplayRecoveryReason
      pendingDisplayRecoveryReason = ''
      recoverOverlayDisplay(reason)
    }
    return settings.overlayVisible === true ? showOverlay() : hideOverlay()
  })
  ipcMain.handle('overlay:show', showOverlay)
  ipcMain.handle('overlay:hide', hideOverlay)
  ipcMain.handle('overlay:click-through', (_event, value: boolean) => setOverlayClickThrough(value))
  ipcMain.handle('overlay:hit-regions', (event, regions: unknown, controlsAnchor?: unknown, layout?: { generation: number; viewport: { width: number; height: number } }) => {
    if (!overlayWindow || event.sender !== overlayWindow.webContents) return false
    const [width, height] = overlayWindow.getContentSize()
    const wasReady = overlayLayout.ready
    const publication = overlayLayout.accept({ ...layout, regions, controlsAnchor },
      { width, height, zoomFactor: overlayWindow.webContents.getZoomFactor() })
    if (!publication.accepted) {
      if (!overlayLayout.ready) { applyOverlayShape(); applyOverlayMouseIgnore(overlayInputTransparent()) }
      return false
    }
    const nextRegions = publication.regions
    const regionsChanged = JSON.stringify(nextRegions) !== JSON.stringify(overlayHitRegions)
    const nextAnchor = publication.controlsAnchor
      ? { x: Math.round(publication.controlsAnchor.x), y: Math.round(publication.controlsAnchor.y) }
      : null
    const anchorChanged = JSON.stringify(nextAnchor) !== JSON.stringify(overlayControlsAnchor)
    if (regionsChanged) {
      overlayHitRegions = nextRegions
      // Mixed-DPI moves can shift Chromium's content origin by fractions of a
      // DIP. Rebuilding a layered HWND shape for every one-pixel oscillation
      // causes drag lag and ghost trails; the final release publishes once.
      if (!overlayPointerDrag && Date.now() >= overlayControlsSuppressedUntil) {
        qaLog(`overlay hit regions: ${JSON.stringify(overlayHitRegions)}`)
        applyOverlayShape()
      }
    }
    // A layout arriving during the resize/drag grace period must eventually
    // replace the old mask even if the next lyric has identical dimensions.
    if (overlayShapeTimer) clearTimeout(overlayShapeTimer)
    overlayShapeTimer = setTimeout(() => {
      overlayShapeTimer = null
      if (overlayPointerDrag || quitting) return
      applyOverlayShape()
      applyOverlayMouseIgnore(overlayInputTransparent())
      if (!wasReady) publishOverlayBounds(false)
    }, Math.max(0, overlayControlsSuppressedUntil - Date.now()) + 16)
    const wasIgnored = overlayMouseIgnored
    applyOverlayMouseIgnore(overlayInputTransparent())
    if (wasIgnored !== overlayMouseIgnored) refreshTransparentHoverTracking()
    if (anchorChanged) {
      overlayControlsAnchor = nextAnchor
      if (!overlayPointerDrag && Date.now() >= overlayControlsSuppressedUntil) qaLog(`overlay controls anchor: ${JSON.stringify(overlayControlsAnchor)}`)
      // Freeze a visible pill so it never follows line wrapping while the user
      // is aiming at a button. The newest anchor applies the next time it opens.
      if (!overlayPointerDrag && Date.now() >= overlayControlsSuppressedUntil && !isShown(overlayControlsWindow)) syncOverlayControlsBounds()
    }
    return true
  })
  ipcMain.on('overlay:controls-hover', (event, hovered: boolean) => updateOverlayControlsHover(event.sender, hovered === true))
  ipcMain.on('overlay:pointer-move', event => {
    if (event.sender !== overlayWindow?.webContents || !overlayWindow.isVisible()) return
    // Renderer screenX/screenY may be physical pixels on mixed-DPI screens.
    // Always derive native input geometry from Electron's actual DIP cursor.
    sampleTransparentHover(cursorPoint())
  })
  ipcMain.on('overlay:pointer-capture', (event, active: boolean) => {
    if (event.sender !== overlayWindow?.webContents) return
    // This hold starts on pointerdown, before the 6 DIP drag threshold. A
    // lyric change or a tiny movement outside text must not sever capture.
    overlayPointerCaptured = active === true && overlayMovable && !overlayClickThrough
    applyOverlayMouseIgnore(overlayInputTransparent())
    publishOverlayFrame()
  })
  ipcMain.handle('overlay:bounds', async () => { await Promise.all([overlayBoundsReady, overlaySettingsReady]); return overlayWindow?.getBounds() ?? defaultOverlayBounds() })
  ipcMain.handle('overlay:size', (_event, width: number, height: number) => {
    if (!overlayWindow) return defaultOverlayBounds()
    cancelOverlayDisplayRecovery()
    const area = screen.getDisplayMatching(overlayWindow.getBounds()).workArea
    setExactOverlaySize(Math.max(480, Math.min(area.width, Math.round(width))), Math.max(140, Math.min(area.height, Math.round(height))), true)
    publishOverlayBounds()
    return overlayWindow.getBounds()
  })
  ipcMain.on('overlay:move-start', event => {
    if (overlayPointerDrag) return
    if (!overlayMovable || (event.sender !== overlayWindow?.webContents && event.sender !== overlayControlsWindow?.webContents) || !overlayWindow) return
    cancelOverlayDisplayRecovery()
    const fromControls = event.sender === overlayControlsWindow?.webContents
    const controlsWereVisible = isShown(overlayControlsWindow)
    overlayPointerDrag = { cursor: screen.getCursorScreenPoint(), bounds: overlayWindow.getBounds(), fromControls, controlsWereVisible }
    applyOverlayMouseIgnore(false)
    if (controlsWereVisible && overlayControlsWindow) {
      // Keep pointer capture alive when the handle initiated the drag, but
      // remove its layered pixels so the second window cannot leave a trail.
      if (fromControls) overlayControlsWindow.setOpacity(0)
      else overlayControlsWindow.hide()
    }
    publishOverlayFrame()
    qaLog(`overlay pointer drag start: ${JSON.stringify(overlayPointerDrag)}`)
  })
  // Resizing by a handle of the lyrics page. As with a move, the pointer is read here, never taken from the page.
  ipcMain.on('overlay:resize-start', (event, edge: unknown) => {
    if (event.sender === overlayWindow?.webContents) beginOverlayResize(edge, screen.getCursorScreenPoint())
  })
  ipcMain.on('overlay:resize-to', event => {
    if (event.sender === overlayWindow?.webContents) continueOverlayResize(screen.getCursorScreenPoint())
  })
  ipcMain.on('overlay:resize-end', event => {
    if (event.sender === overlayWindow?.webContents) endOverlayResize()
  })
  ipcMain.on('overlay:move-to', event => {
    if (!overlayMovable || (event.sender !== overlayWindow?.webContents && event.sender !== overlayControlsWindow?.webContents) || !overlayWindow || !overlayPointerDrag || overlayPointerDrag.edge) return
    // screen.getCursorScreenPoint() and BrowserWindow bounds both use
    // Electron's display-independent coordinates. Renderer screenX/screenY
    // can be physical pixels on mixed-DPI Windows desktops and caused gradual
    // resize drift when passed through directly.
    const point = screen.getCursorScreenPoint()
    const origin = overlayPointerDrag
    if ((event.sender === overlayControlsWindow?.webContents) !== origin.fromControls) return
    const x = origin.bounds.x + point.x - origin.cursor.x
    const y = origin.bounds.y + point.y - origin.cursor.y
    const area = screen.getDisplayNearestPoint(point).workArea
    const visibleGrip = OVERLAY_GRIP_PX
    const targetX = Math.max(area.x - origin.bounds.width + visibleGrip, Math.min(Math.round(x), area.x + area.width - visibleGrip))
    const targetY = Math.max(area.y, Math.min(Math.round(y), area.y + area.height - visibleGrip))
    const current = overlayWindow.getBounds()
    // Position-only movement avoids reallocating a large transparent surface
    // on every pointer event, which was the main source of drag ghosting.
    if (current.x !== targetX || current.y !== targetY) overlayWindow.setPosition(targetX, targetY, false)
  })
  ipcMain.on('overlay:move-end', event => {
    if (event.sender !== overlayWindow?.webContents && event.sender !== overlayControlsWindow?.webContents) return
    const origin = overlayPointerDrag
    if (!origin || origin.edge || (event.sender === overlayControlsWindow?.webContents) !== origin.fromControls) return
    if (origin && overlayWindow && !overlayWindow.isDestroyed()) {
      const bounds = overlayWindow.getBounds()
      if (bounds.width !== origin.bounds.width || bounds.height !== origin.bounds.height) setExactOverlaySize(origin.bounds.width, origin.bounds.height)
    }
    finishOverlayPointerGesture('drag')
  })
  ipcMain.handle('overlay:position', (_event, position: 'top' | 'center' | 'bottom') => {
    if (!overlayWindow) return defaultOverlayBounds()
    cancelOverlayDisplayRecovery()
    const current = overlayWindow.getBounds()
    const area = screen.getDisplayMatching(current).workArea
    const margin = 32
    const x = Math.round(area.x + (area.width - current.width) / 2)
    const y = position === 'top' ? area.y + margin
      : position === 'center' ? Math.round(area.y + (area.height - current.height) / 2)
        : area.y + area.height - current.height - margin
    overlayWindow.setPosition(x, y, true)
    publishOverlayBounds()
    return overlayWindow.getBounds()
  })
  ipcMain.handle('overlay:reset-position', async () => {
    if (!overlayWindow) return defaultOverlayBounds()
    cancelOverlayDisplayRecovery()
    const current = overlayWindow.getBounds()
    const bounds = defaultOverlayBounds(current.width, current.height, screen.getDisplayMatching(current))
    return await applyOverlayBounds(bounds, true)
  })
  ipcMain.handle('overlay:movable', (_event, value: boolean) => {
    return setOverlayMovable(value)
  })
  // "开机启动": a per-user login item for the installed build only (a dev
  // build would register Electron itself).
  // macOS: a launch agent, which can carry the argument (mac-login-item.ts); an agent of a copy elsewhere is taken over.
  const macLoginItem = process.platform === 'darwin' && app.isPackaged
    ? new MacLoginItem(path.join(app.getPath('home'), 'Library', 'LaunchAgents'), process.execPath, LOGIN_ITEM_ARGS) : null
  if (macLoginItem && !hiddenTestInstance) { try { macLoginItem.refresh() } catch (error) { console.error('Login item refresh failed:', error) } }
  const loginItem = () => macLoginItem ? { supported: true, enabled: macLoginItem.enabled() } : app.isPackaged && process.platform !== 'darwin'
    ? { supported: true, enabled: app.getLoginItemSettings({ path: process.execPath, args: LOGIN_ITEM_ARGS }).openAtLogin }
    : { supported: false, enabled: false }
  ipcMain.handle('app:login-item', event => event.sender === mainWindow?.webContents ? loginItem() : { supported: false, enabled: false })
  ipcMain.handle('app:set-login-item', (event, enabled: unknown) => {
    if (event.sender !== mainWindow?.webContents || !app.isPackaged) return { supported: false, enabled: false }
    if (macLoginItem) macLoginItem.set(enabled === true)
    else app.setLoginItemSettings({ openAtLogin: enabled === true, path: process.execPath, args: LOGIN_ITEM_ARGS })
    qaLog(`login item: ${enabled === true}`)
    return loginItem()
  })
  // "自动更新": only an installed macOS copy replaces itself so far; elsewhere the page does not show the row.
  const noUpdates = (): UpdateState => ({ supported: false, phase: 'idle', currentVersion: app.getVersion() })
  ipcMain.handle('app:update-state', event => event.sender === mainWindow?.webContents && updater ? updater.state() : noUpdates())
  ipcMain.handle('app:update-check', event => event.sender === mainWindow?.webContents && updater ? updater.check() : noUpdates())
  // A test instance never comes to the front, not even after an update it was told to install.
  ipcMain.handle('app:update-install', event => event.sender === mainWindow?.webContents ? installUpdate(hiddenTestInstance ? 'background' : 'foreground') : false)
  if ((process.platform === 'darwin' || process.platform === 'win32') && app.isPackaged) void startUpdater().catch(error => console.error('Updater failed to start:', error))
  // Help page: the last few logged errors, and a way to find the file.
  const errorLogFile = () => path.join(app.getPath('userData'), 'error.log')
  ipcMain.handle('app:recent-errors', async event => {
    if (event.sender !== mainWindow?.webContents) return []
    return recentErrorEntries(await readFile(errorLogFile(), 'utf8').catch(() => ''))
  })
  ipcMain.handle('library:covers', (event, trackIds: unknown) => event.sender === mainWindow?.webContents ? coverStore.read(trackIds) : {})
  ipcMain.handle('app:reveal-error-log', event => {
    if (event.sender !== mainWindow?.webContents) return false
    shell.showItemInFolder(errorLogFile())
    return true
  })
  // Copying lyrics from the main window. The renderer's own clipboard API
  // refuses while the window is not focused; this does not.
  // The main window tells which language its interface is in; the tray menu and
  // the messages worded here (errors shown in the window) follow it.
  // The main window tells which colouring of the icon is chosen; the taskbar button and the tray change at once.
  ipcMain.handle('app:set-icon', (event, value: unknown) => {
    if (event.sender !== mainWindow?.webContents) return false
    const icon = appIconOf(value)
    if (icon === chosenAppIcon()) return true
    chosenIcon = icon
    void writeAppIcon(appIconStateFile(), icon)
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setIcon(appIcon())
    applyDockIcon(true)
    // The macOS menu bar shows the mark in one colour whichever colouring is chosen.
    if (tray && !tray.isDestroyed() && process.platform !== 'darwin') tray.setImage(appIconPath(process.platform === 'win32' ? 'ico' : 'png'))
    qaLog(`app icon: ${icon}`)
    return true
  })
  ipcMain.handle('app:set-language', (event, language: unknown) => {
    if (event.sender !== mainWindow?.webContents) return false
    setLanguage(language === 'en' ? 'en' : 'zh')
    applyTrayMenu()
    updateTrayTooltip(lastPlayback?.track)
    return true
  })
  ipcMain.handle('app:copy-text', (event, text: unknown) => {
    if (event.sender !== mainWindow?.webContents || typeof text !== 'string' || !text || text.length > 200_000) return false
    clipboard.writeText(text)
    return true
  })
  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:visibility', event => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    return [mainWindow, overlayWindow, overlayControlsWindow].includes(owner) && windowVisible(owner)
  })
  ipcMain.handle('window:maximize', () => mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow?.maximize())
  ipcMain.handle('window:close', () => mainWindow?.close())
  // The immersive lyric page: the main window over the whole screen it is on, and back.
  ipcMain.handle('window:fullscreen', (event, on: unknown) => {
    if (event.sender !== mainWindow?.webContents || !mainWindow || mainWindow.isDestroyed()) return false
    if (mainWindow.isFullScreen() !== (on === true)) mainWindow.setFullScreen(on === true)
    return mainWindow.isFullScreen()
  })
  // "立即重新校准" on the bar over the desktop lyrics. Listening runs in the main window: the request goes there,
  // and what that window says about the current song comes back for the button (src/hooks/useListenBridge.ts).
  ipcMain.handle('listen:relisten', event => {
    if (event.sender !== overlayControlsWindow?.webContents || !mainWindow || mainWindow.isDestroyed()) return false
    mainWindow.webContents.send('listen:relisten-request')
    return true
  })
  ipcMain.on('listen:state', (event, state: unknown) => {
    if (event.sender !== mainWindow?.webContents) return
    listenBarState = parseListenBarState(state)
    if (overlayControlsWindow && !overlayControlsWindow.isDestroyed()) overlayControlsWindow.webContents.send('listen:state-changed', listenBarState)
  })
  ipcMain.handle('listen:state-get', () => listenBarState)
  ipcMain.handle('window:show', (event, section?: unknown) => {
    const fromOverlay = event.sender === overlayWindow?.webContents || event.sender === overlayControlsWindow?.webContents
    if (fromOverlay && Date.now() - lastOverlayDragEndedAt < 650) {
      qaLog('open-client suppressed: pointer sequence just moved the overlay')
      return false
    }
    qaLog(`open-client accepted: sender=${event.sender === overlayControlsWindow?.webContents ? 'controls' : event.sender === overlayWindow?.webContents ? 'overlay' : 'main'}`)
    const shown = revealMainWindow(fromOverlay ? 'overlay' : 'cursor')
    if (shown && section === 'overlay-settings') mainWindow?.webContents.send('window:show-section', section)
    return shown
  })

  // The bridge must be ready before either renderer loads; otherwise their
  // first playback, visibility, and hit-region requests can race startup.
  createWindows()
  screen.on('display-added', () => recoverOverlayDisplay('display-added'))
  screen.on('display-removed', () => recoverOverlayDisplay('display-removed'))
  screen.on('display-metrics-changed', (_event, _display, metrics) => {
    captureScreenSource = null
    if (metrics.some(metric => ['bounds', 'workArea', 'scaleFactor', 'rotation'].includes(metric))) recoverOverlayDisplay(`display-metrics:${metrics.join(',')}`)
  })
  powerMonitor.on('resume', () => recoverOverlayDisplay('resume'))
  powerMonitor.on('unlock-screen', () => recoverOverlayDisplay('unlock-screen'))
  if (!headlessAudioQa) createTray()
  if (forceOverlayForQa) setTimeout(showOverlay, 1200)
  await spotify.restore()
  // The Spotify desktop app on this computer: the media session on Windows, Spotify's AppleScript dictionary on macOS.
  const localSource: Promise<LocalPlaybackSource> = process.platform === 'darwin'
    ? import('./local-spotify-mac').then(({ MacSpotifyService }) => new MacSpotifyService({
      subscribe: onChange => {
        const id = systemPreferences.subscribeNotification('com.spotify.client.PlaybackStateChanged', () => onChange())
        return () => systemPreferences.unsubscribeNotification(id)
      }
    }))
    : import('./local-spotify').then(({ LocalSpotifyService }) => new LocalSpotifyService())
  void localSource.then(source => {
    localSpotify = source
    localSpotify.start(snapshot => {
      // Repeated empty native polls must not starve the Web-only fallback.
      if (snapshot || lastPlayback?.playbackSource === 'local') playbackRefreshes.invalidate()
      if (!snapshot) {
        const pendingTransport = transportGate.pending()
        if (lastPlayback?.playbackSource === 'local' && pendingTransport?.backend === 'local') {
          transportGate.observeTrack(null)
          qaLog(`local empty snapshot retained during transport: ${pendingTransport.action}`)
          return
        }
        if (lastPlayback?.playbackSource === 'local') { lastPlayback = null; broadcast(null) }
        return
      }
      lastPlayback = snapshot
      broadcast(snapshot)
    }, qaLogPath ? qaLog : undefined)
  }).catch(error => console.warn('Local Spotify module failed to load:', error))
  if (!headlessAudioQa) {
    globalShortcut.register('CommandOrControl+Alt+L', toggleOverlay)
    globalShortcut.register('CommandOrControl+Alt+M', toggleOverlayLock)
    const unlockRegistered = globalShortcut.register('CommandOrControl+Alt+U', () => { void recoverOverlayControls() })
    if (!unlockRegistered) console.warn('Ctrl+Alt+U unavailable; use tray menu to unlock lyrics')
    qaLog(`unlock shortcut registered=${unlockRegistered}`)
    globalShortcut.register('CommandOrControl+Alt+S', () => revealMainWindow('cursor'))
  }
  void poll()
})

app.on('activate', () => { revealMainWindow() })
app.on('window-all-closed', () => app.quit())
/** Longest the quit sequence waits for saves and native shutdown (worker stop: 2 s). */
const QUIT_FLUSH_BUDGET_MS = 4000

app.on('before-quit', event => {
  quitting = true
  vocalSync.clear()
  phonemeSession.clear()
  const closeCtc = localCtc.close()
  const closeLyrics = stopLyricsWorker()
  const closeNative = localSpotify?.close() ?? Promise.resolve()
  globalShortcut.unregisterAll()
  stopOverlayMouseTracking(); stopOverlayControlsVisibilityTracking()
  if (pollTimer) clearTimeout(pollTimer)
  if (boundsSaveTimer) clearTimeout(boundsSaveTimer)
  if (boundsPublishTimer) clearTimeout(boundsPublishTimer)
  if (overlayShapeTimer) clearTimeout(overlayShapeTimer)
  if (overlayLayoutRetry) clearTimeout(overlayLayoutRetry)
  if (displayRecoveryTimer) clearTimeout(displayRecoveryTimer)
  if (quitFlushed) return
  event.preventDefault()
  mainWindow?.webContents.session.flushStorageData()
  const finalOverlayBounds = displayRecoveryBounds ?? (overlayLayout.ready && overlayWindow && !overlayWindow.isDestroyed()
    ? overlayWindow.getBounds() : stableOverlayBounds)
  const save = overlayBoundsRestored && overlayNativeRestored && finalOverlayBounds
    ? windowBoundsStore.set(finalOverlayBounds) : Promise.resolve()
  // Never let a wedged native shutdown keep the app alive: quit proceeds after
  // QUIT_FLUSH_BUDGET_MS even if a worker is stuck inside a native call.
  const budget = new Promise<void>(resolve => setTimeout(() => {
    console.warn(`Quit flush exceeded ${QUIT_FLUSH_BUDGET_MS} ms; exiting anyway`)
    resolve()
  }, QUIT_FLUSH_BUDGET_MS).unref())
  void Promise.race([Promise.all([
    save.catch(error => console.error('Final overlay bounds save failed:', error)),
    closeNative.catch(error => console.error('Native media shutdown failed:', error)),
    closeCtc.catch(error => console.error('Local phoneme shutdown failed:', error)),
    closeLyrics
  ]), budget]).finally(async () => {
    quitFlushed = true
    // A newer version that is ready takes the installed one's place once this process has ended.
    await updater?.install('none').catch(() => false)
    if (qaCapturePath) app.exit(typeof process.exitCode === 'number' ? process.exitCode : Number(process.exitCode) || 0)
    else app.quit()
  })
})
