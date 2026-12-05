import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('syllable', {
  audioSync: {
    prepare: (mode?: string) => ipcRenderer.invoke('audio-sync:prepare', mode),
    engineStatus: () => ipcRenderer.invoke('audio-sync:engine-status'),
    phonemeStatus: () => ipcRenderer.invoke('audio-sync:phoneme-status'),
    configureEngine: () => ipcRenderer.invoke('audio-sync:configure-engine'),
    vocal: (value: unknown) => ipcRenderer.invoke('audio-sync:vocal', value),
    phoneme: (value: unknown) => ipcRenderer.invoke('audio-sync:phoneme', value),
    listen: (value: unknown) => ipcRenderer.invoke('audio-sync:listen', value),
    clear: (mode?: string) => ipcRenderer.invoke('audio-sync:clear', mode),
    captureFailed: () => ipcRenderer.send('audio-sync:capture-failed'),
    observation: (value: unknown) => ipcRenderer.invoke('audio-sync:observation', value)
  },
  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    login: (clientId: string) => ipcRenderer.invoke('auth:login', clientId),
    logout: () => ipcRenderer.invoke('auth:logout')
  },
  playback: {
    current: () => ipcRenderer.invoke('playback:current'),
    exportDiagnostics: (context: unknown) => ipcRenderer.invoke('playback:export-diagnostics', context),
    command: (command: string) => ipcRenderer.invoke('playback:command', command),
    seek: (positionMs: number) => ipcRenderer.invoke('playback:seek', positionMs),
    onUpdate: (callback: (value: unknown) => void) => {
      const handler = (_: unknown, value: unknown) => callback(value)
      ipcRenderer.on('playback:update', handler)
      return () => ipcRenderer.removeListener('playback:update', handler)
    }
  },
  lyrics: {
    fetch: (track: unknown, options?: { bypassCache?: boolean; preferredSource?: string; preferredTranslation?: string; reuseProviderResults?: boolean }) => ipcRenderer.invoke('lyrics:fetch', track, options),
    search: (query: unknown) => ipcRenderer.invoke('lyrics:search', query),
    findSongs: (text: string) => ipcRenderer.invoke('lyrics:find-songs', text),
    /** `sung`: for each line the readings its kanji are sung with where the dictionary reads otherwise (lib/sung-readings.ts), or nothing. */
    romanize: (lines: string[], sung?: Array<Array<[number, string, string]> | null>) => ipcRenderer.invoke('lyrics:romanize', lines, sung),
    readings: (lines: string[]) => ipcRenderer.invoke('lyrics:readings', lines),
    export: (filename: string, content: string) => ipcRenderer.invoke('lyrics:export', filename, content)
  },
  overlay: {
    ready: () => ipcRenderer.invoke('overlay:ready'),
    restore: (settings: unknown) => ipcRenderer.invoke('overlay:restore', settings),
    show: () => ipcRenderer.invoke('overlay:show'),
    hide: () => ipcRenderer.invoke('overlay:hide'),
    setClickThrough: (value: boolean) => ipcRenderer.invoke('overlay:click-through', value),
    setHitRegions: (regions: Array<{ x: number; y: number; width: number; height: number }>, controlsAnchor?: { x: number; y: number }, layout?: { generation: number; viewport: { width: number; height: number } }) => ipcRenderer.invoke('overlay:hit-regions', regions, controlsAnchor, layout),
    onLayoutReset: (callback: (generation: number) => void) => {
      const handler = (_: unknown, generation: number) => callback(generation)
      ipcRenderer.on('overlay:layout-reset', handler)
      return () => ipcRenderer.removeListener('overlay:layout-reset', handler)
    },
    setControlsHover: (hovered: boolean) => ipcRenderer.send('overlay:controls-hover', hovered),
    pointerMoved: () => ipcRenderer.send('overlay:pointer-move'),
    pointerCaptured: (active: boolean) => ipcRenderer.send('overlay:pointer-capture', active),
    getBounds: () => ipcRenderer.invoke('overlay:bounds'),
    setSize: (width: number, height: number) => ipcRenderer.invoke('overlay:size', width, height),
    beginMove: () => ipcRenderer.send('overlay:move-start'),
    moveTo: (x: number, y: number) => ipcRenderer.send('overlay:move-to', x, y),
    endMove: () => ipcRenderer.send('overlay:move-end'),
    beginResize: (edge: string) => ipcRenderer.send('overlay:resize-start', edge),
    resizeTo: () => ipcRenderer.send('overlay:resize-to'),
    endResize: () => ipcRenderer.send('overlay:resize-end'),
    onFrameChanged: (callback: (shown: boolean) => void) => {
      const handler = (_: unknown, shown: boolean) => callback(shown === true)
      ipcRenderer.on('overlay:frame-changed', handler)
      return () => ipcRenderer.removeListener('overlay:frame-changed', handler)
    },
    setPosition: (position: 'top' | 'center' | 'bottom') => ipcRenderer.invoke('overlay:position', position),
    resetPosition: () => ipcRenderer.invoke('overlay:reset-position'),
    setMovable: (value: boolean) => ipcRenderer.invoke('overlay:movable', value),
    onMovableChanged: (callback: (value: boolean) => void) => {
      const handler = (_: unknown, value: boolean) => callback(value)
      ipcRenderer.on('overlay:movable-changed', handler)
      return () => ipcRenderer.removeListener('overlay:movable-changed', handler)
    },
    onBoundsChanged: (callback: (bounds: unknown) => void) => {
      const handler = (_: unknown, bounds: unknown) => callback(bounds)
      ipcRenderer.on('overlay:bounds-changed', handler)
      return () => ipcRenderer.removeListener('overlay:bounds-changed', handler)
    },
    onVisibilityChanged: (callback: (visible: boolean) => void) => {
      const handler = (_: unknown, visible: boolean) => callback(visible)
      ipcRenderer.on('overlay:visibility-changed', handler)
      return () => ipcRenderer.removeListener('overlay:visibility-changed', handler)
    },
    onClickThroughChanged: (callback: (value: boolean) => void) => {
      const handler = (_: unknown, value: boolean) => callback(value)
      ipcRenderer.on('overlay:click-through-changed', handler)
      return () => ipcRenderer.removeListener('overlay:click-through-changed', handler)
    }
  },
  window: {
    visibility: () => ipcRenderer.invoke('window:visibility'),
    onVisibilityChanged: (callback: (visible: boolean) => void) => {
      const handler = (_: unknown, visible: boolean) => callback(visible)
      ipcRenderer.on('window:visibility-changed', handler)
      return () => ipcRenderer.removeListener('window:visibility-changed', handler)
    },
    show: (section?: 'overlay-settings') => ipcRenderer.invoke('window:show', section),
    onShowSection: (callback: (section: string) => void) => {
      const handler = (_: unknown, section: string) => callback(section)
      ipcRenderer.on('window:show-section', handler)
      return () => ipcRenderer.removeListener('window:show-section', handler)
    },
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    setFullScreen: (on: boolean) => ipcRenderer.invoke('window:fullscreen', on),
    close: () => ipcRenderer.invoke('window:close')
  },
  // Listening calibration runs in the main window; the bar over the desktop lyrics shows its state and asks for it.
  listen: {
    relisten: () => ipcRenderer.invoke('listen:relisten'),
    onRelistenRequest: (callback: () => void) => {
      const handler = () => callback()
      ipcRenderer.on('listen:relisten-request', handler)
      return () => ipcRenderer.removeListener('listen:relisten-request', handler)
    },
    publishState: (state: unknown) => ipcRenderer.send('listen:state', state),
    state: () => ipcRenderer.invoke('listen:state-get'),
    onState: (callback: (state: unknown) => void) => {
      const handler = (_: unknown, state: unknown) => callback(state)
      ipcRenderer.on('listen:state-changed', handler)
      return () => ipcRenderer.removeListener('listen:state-changed', handler)
    }
  },
  library: {
    /** Small covers kept for songs played on this computer, by song id; a song without one is left out. */
    covers: (trackIds: string[]) => ipcRenderer.invoke('library:covers', trackIds)
  },
  app: {
    loginItem: () => ipcRenderer.invoke('app:login-item'),
    setLoginItem: (enabled: boolean) => ipcRenderer.invoke('app:set-login-item', enabled),
    recentErrors: () => ipcRenderer.invoke('app:recent-errors'),
    revealErrorLog: () => ipcRenderer.invoke('app:reveal-error-log'),
    copyText: (text: string) => ipcRenderer.invoke('app:copy-text', text),
    setLanguage: (language: string) => ipcRenderer.invoke('app:set-language', language),
    setIcon: (icon: string) => ipcRenderer.invoke('app:set-icon', icon),
    /** Keeping the installed app up to date (electron/app-updater.ts). */
    updateState: () => ipcRenderer.invoke('app:update-state'),
    checkUpdate: () => ipcRenderer.invoke('app:update-check'),
    installUpdate: () => ipcRenderer.invoke('app:update-install'),
    onUpdateState: (callback: (value: unknown) => void) => {
      const handler = (_event: unknown, value: unknown) => callback(value)
      ipcRenderer.on('app:update-state', handler)
      return () => ipcRenderer.removeListener('app:update-state', handler)
    }
  },
  meta: { redirectUri: 'http://127.0.0.1:43821/callback' }
})
