import { describe, expect, it, vi } from 'vitest'
import { createReferenceDeduplicatingStorage, migratePersistedState, useAppStore } from './useAppStore'
import type { LyricsDocument } from '../types'

describe('application-state persistence', () => {
  it('keeps heard-line correction out of the library and clears it after a seek', () => {
    const before = useAppStore.getState()
    const lyrics: LyricsDocument = { trackId: 'heard-test', offsetMs: 500, tracks: [{ id: 'original', language: 'ja', kind: 'original', source: 'fixture', label: '', lines: [{ text: 'test', startMs: 10000 }] }] }
    const playback = { track: { id: 'heard-test', name: '', artist: '', album: '', coverUrl: '', durationMs: 200000 }, positionMs: 13000, observedAtMs: 100000, isPlaying: true }
    try {
      useAppStore.setState({ lyrics, playback, sessionCalibration: null })
      useAppStore.getState().calibrateHeardLine('original', 0, 100500)
      expect(useAppStore.getState().sessionCalibration?.offsetMs).toBe(3500)
      expect(useAppStore.getState().library).toBe(before.library)
      expect(useAppStore.getState().lyrics).toBe(lyrics)
      useAppStore.getState().setPlayback({ ...playback, positionMs: 15000, observedAtMs: 102000 })
      expect(useAppStore.getState().sessionCalibration?.offsetMs).toBe(3500)
      useAppStore.getState().setPlayback({ ...playback, positionMs: 55000, observedAtMs: 103000 })
      expect(useAppStore.getState().sessionCalibration).toBeNull()
    } finally { useAppStore.setState(before) }
  })
  it('replaces the original across languages without erasing translations or retaining stale verification', () => {
    const before = useAppStore.getState()
    const document: LyricsDocument = { trackId: 'switch-original', tracks: [
      { id: 'old', kind: 'original', language: 'en', label: 'English', source: 'wrong', lines: [] },
      { id: 'translation', kind: 'translation', language: 'ja', label: '日本語訳', source: 'User', lines: [] }
    ], untimedOriginal: { text: 'original', language: 'ja', source: 'Spotify' },
    textReference: { referenceSource: 'Spotify', status: 'consistent', matchedLines: 12, referenceLines: 12 } }
    try {
      useAppStore.setState({ lyrics: document })
      useAppStore.getState().addLyricTrack({ id: 'new', kind: 'original', language: 'ja', label: '日本語', source: 'User', lines: [] })
      expect(useAppStore.getState().lyrics?.tracks.map(track => track.id)).toEqual(['translation', 'new'])
      expect(useAppStore.getState().lyrics?.untimedOriginal).toBeUndefined()
      expect(useAppStore.getState().lyrics?.textReference).toBeUndefined()
    } finally { useAppStore.setState(before) }
  })
  it('invalidates a manual refresh without deleting imported lyrics or per-song calibration', () => {
    const before = useAppStore.getState()
    const document: LyricsDocument = { trackId: 'refresh-test', providerRevision: 34, offsetMs: 2300,
      userEditedTrackIds: ['local-translation'], tracks: [{ id: 'local-translation', language: 'zh-Hans',
        kind: 'translation', label: '中文', source: 'User', lines: [{ startMs: 1000, text: '保留翻译' }] }] }
    try {
      useAppStore.setState({ lyrics: document, library: { ...before.library, [document.trackId]: document },
        playback: { track: { id: document.trackId, name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 },
          positionMs: 0, observedAtMs: 0, isPlaying: false } })
      useAppStore.getState().retryCurrentLyrics()
      const after = useAppStore.getState()
      expect(after.lyrics).toEqual({ ...document, providerRevision: undefined })
      expect(after.lyrics?.tracks).toBe(document.tracks)
      expect(after.library[document.trackId]).toBe(after.lyrics)
      expect(after.lyricsRetryToken).toBe(before.lyricsRetryToken + 1)
    } finally { useAppStore.setState(before) }
  })

  it('retries the same state after a failed write instead of marking it saved', () => {
    let attempts = 0
    let saved = ''
    const backend = { getItem: () => null, removeItem: () => undefined,
      setItem: (_name: string, value: string) => {
        attempts += 1
        if (attempts === 1) throw new Error('storage unavailable')
        saved = value
      }
    } as unknown as Storage
    const storage = createReferenceDeduplicatingStorage(backend)
    const state = { state: { settings: {}, library: { song: { trackId: 'song' } } } } as unknown as Parameters<typeof storage.setItem>[1]
    expect(() => storage.setItem('preferences', state)).toThrow('storage unavailable')
    storage.setItem('preferences', state)
    expect(attempts).toBe(2)
    expect(JSON.parse(saved)).toEqual(state)
    storage.setItem('preferences', state)
    expect(attempts).toBe(2)
  })
  it('does not serialize unchanged settings and lyrics library on playback-only updates', () => {
    const values = new Map<string, string>()
    let writes = 0
    const backend = {
      getItem: (name: string) => values.get(name) ?? null,
      setItem: (name: string, value: string) => { writes += 1; values.set(name, value) },
      removeItem: (name: string) => { values.delete(name) }
    } as unknown as Storage
    const storage = createReferenceDeduplicatingStorage(backend)
    const settings = { overlayVisible: true }
    const library = { song: { trackId: 'song' } }
    const first = { state: { settings, library } } as unknown as Parameters<typeof storage.setItem>[1]

    storage.setItem('preferences', first)
    storage.setItem('preferences', { state: { settings, library } } as unknown as Parameters<typeof storage.setItem>[1])
    expect(writes).toBe(1)

    storage.setItem('preferences', { state: { settings: { ...settings }, library } } as unknown as Parameters<typeof storage.setItem>[1])
    expect(writes).toBe(2)
  })

  it('reuses the library JSON during settings edits and serializes a replacement exactly once', () => {
    const values = new Map<string, string>()
    const backend = { getItem: (name: string) => values.get(name) ?? null,
      setItem: (name: string, value: string) => { values.set(name, value) }, removeItem: () => undefined } as unknown as Storage
    const storage = createReferenceDeduplicatingStorage(backend)
    let lineReads = 0
    const document = { trackId: 'song', tracks: [{ lines: [{ startMs: 1000,
      get text() { lineReads += 1; return '保留完整歌词' } }] }] }
    const library = { song: document }
    const write = (nextLibrary: typeof library, fontSize: number) => storage.setItem('preferences', {
      version: 9, state: { settings: { fontSize }, library: nextLibrary }
    } as unknown as Parameters<typeof storage.setItem>[1])
    write(library, 52)
    expect(lineReads).toBe(1)
    for (let fontSize = 53; fontSize < 83; fontSize += 1) write(library, fontSize)
    expect(lineReads).toBe(1)
    write({ ...library }, 83)
    expect(lineReads).toBe(2)
    expect(JSON.parse(values.get('preferences')!)).toEqual({ version: 9,
      state: { settings: { fontSize: 83 }, library: { song: { trackId: 'song',
        tracks: [{ lines: [{ startMs: 1000, text: '保留完整歌词' }] }] } } } })
  })

  it('hydrates without another stringify and lazily caches the library on the first real edit', () => {
    let saved = JSON.stringify({ version: 9, state: { settings: { fontSize: 52 },
      library: { song: { trackId: 'song' } } } })
    let writes = 0
    const storage = createReferenceDeduplicatingStorage({ getItem: () => saved,
      setItem: (_name: string, value: string) => { writes += 1; saved = value },
      removeItem: () => undefined } as unknown as Storage)
    const stringify = vi.spyOn(JSON, 'stringify')
    let hydrated: NonNullable<Awaited<ReturnType<typeof storage.getItem>>>
    try {
      hydrated = storage.getItem('preferences') as typeof hydrated
      expect(stringify).not.toHaveBeenCalled()
      storage.setItem('preferences', hydrated)
      expect(stringify).not.toHaveBeenCalled()
    } finally { stringify.mockRestore() }
    let libraryReads = 0
    Object.defineProperty(hydrated!.state.library.song, 'trackId', {
      enumerable: true, get: () => { libraryReads += 1; return 'song' }
    })
    for (const fontSize of [53, 54, 55]) storage.setItem('preferences', {
      ...hydrated!, state: { ...hydrated!.state, settings: { ...hydrated!.state.settings, fontSize } }
    })
    expect(writes).toBe(3)
    expect(libraryReads).toBe(1)
    expect(JSON.parse(saved).state.library.song.trackId).toBe('song')
  })

  it('does not commit a replacement library cache after a failed storage write', () => {
    let fail = false
    let saved = ''
    const storage = createReferenceDeduplicatingStorage({ getItem: () => null,
      setItem: (_name: string, value: string) => { if (fail) throw new Error('quota'); saved = value },
      removeItem: () => undefined } as unknown as Storage)
    const initial = { version: 9, state: { settings: {}, library: { song: { trackId: 'first' } } } } as unknown as Parameters<typeof storage.setItem>[1]
    storage.setItem('preferences', initial)
    let reads = 0
    const next = { ...initial, state: { ...initial.state, library: { song: {
      get trackId() { reads += 1; return 'replacement' }, tracks: []
    } } } }
    fail = true
    expect(() => storage.setItem('preferences', next)).toThrow('quota')
    expect(reads).toBe(1)
    expect(JSON.parse(saved)).toEqual(initial)
    fail = false
    storage.setItem('preferences', next)
    expect(reads).toBe(2)
    storage.setItem('preferences', { ...next, state: { ...next.state, settings: { ...next.state.settings } } })
    expect(reads).toBe(2)
    expect(JSON.parse(saved).state.library.song.trackId).toBe('replacement')
  })

  it('retries a library serialization failure without writing partial JSON', () => {
    let failedRead = true
    let writes = 0
    let saved = ''
    const storage = createReferenceDeduplicatingStorage({ getItem: () => null,
      setItem: (_name: string, value: string) => { writes += 1; saved = value },
      removeItem: () => undefined } as unknown as Storage)
    const value = { version: 9, state: { settings: {}, library: { song: {
      get trackId() { if (failedRead) throw new Error('serialization failure'); return 'song' }, tracks: []
    } } } } as unknown as Parameters<typeof storage.setItem>[1]
    expect(() => storage.setItem('preferences', value)).toThrow('serialization failure')
    expect(writes).toBe(0)
    failedRead = false
    storage.setItem('preferences', value)
    expect(writes).toBe(1)
    expect(JSON.parse(saved).state.library.song.trackId).toBe('song')
  })

  it('preserves key, version, omitted fields and escaped JSON content', () => {
    const values = new Map<string, string>()
    const storage = createReferenceDeduplicatingStorage({ getItem: (name: string) => values.get(name) ?? null,
      setItem: (name: string, value: string) => { values.set(name, value) },
      removeItem: (name: string) => { values.delete(name) } } as unknown as Storage)
    const value = { version: 9, state: { settings: { label: '"state":{}\n\\日本語', ignored: undefined },
      library: { '"song"': { trackId: 'song', tracks: [] } } } } as unknown as Parameters<typeof storage.setItem>[1]
    storage.setItem('first', value)
    storage.setItem('second', value)
    storage.setItem('first', { ...value, version: 10 })
    expect(JSON.parse(values.get('second')!)).toEqual(JSON.parse(JSON.stringify(value)))
    expect(JSON.parse(values.get('first')!).version).toBe(10)
    storage.removeItem('first')
    expect(values.has('first')).toBe(false)
    storage.setItem('first', value)
    expect(JSON.parse(values.get('first')!)).toEqual(JSON.parse(JSON.stringify(value)))
  })

  it('does not notify the UI for repeated connection flags or no-op setting patches', () => {
    const before = useAppStore.getState()
    let notifications = 0
    const unsubscribe = useAppStore.subscribe(() => { notifications += 1 })
    before.setConnected(before.connected)
    before.setLocalConnected(before.localConnected)
    before.setDemoMode(before.demoMode)
    before.setEditorOpen(before.editorOpen)
    before.patchSettings({ fontSize: before.settings.fontSize, overlayVisible: before.settings.overlayVisible })
    unsubscribe()
    expect(notifications).toBe(0)
    expect(useAppStore.getState()).toBe(before)
  })

  it('keeps transient provider generations out of the persistent lyrics library', () => {
    const before = useAppStore.getState()
    const library = before.library
    const document: LyricsDocument = { trackId: 'transient-test', tracks: [], updatedAt: 123 }
    before.setTransientLyrics(document)
    expect(useAppStore.getState().lyrics).toEqual(document)
    expect(useAppStore.getState().library).toBe(library)
    useAppStore.setState({ lyrics: before.lyrics, library })
  })

  it('retries a transient lookup without deleting the last good document', () => {
    const before = useAppStore.getState()
    const token = before.lyricsRetryToken
    const library = before.library
    const lyrics = before.lyrics
    before.retryTransientLyrics()
    const after = useAppStore.getState()
    expect(after.lyricsRetryToken).toBe(token + 1)
    expect(after.library).toBe(library)
    expect(after.lyrics).toBe(lyrics)
    useAppStore.setState({ lyricsRetryToken: token })
  })

  it('carries overlay colours chosen in 0.4.88 over: the sung words keep their colour, the old colour preset goes', () => {
    const from = (settings: Record<string, unknown>, version: number) => migratePersistedState({ settings, library: {} }, version).settings as unknown as Record<string, unknown>
    const chosen = from({ textColor: 'green', overlayColors: { original: '#ff9ecd', kana: '#80c8ff' } }, 9)
    expect(chosen.overlayColors).toEqual({ original: '#ff9ecd', sung: '#ff9ecd', kana: '#80c8ff' })
    expect('textColor' in chosen).toBe(false)
    // Nothing chosen: nothing appears.
    const plain = from({ textColor: 'white' }, 9)
    expect(plain.overlayColors).toBeUndefined()
    expect('textColor' in plain).toBe(false)
    // Already carried over: a sung colour set back to its default is not filled in again.
    expect(from({ overlayColors: { original: '#ff9ecd' } }, 10).overlayColors).toEqual({ original: '#ff9ecd' })
  })
})
