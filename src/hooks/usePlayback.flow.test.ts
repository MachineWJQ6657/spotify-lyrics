import { afterEach, expect, it, vi } from 'vitest'
import type { LyricsDocument } from '../types'

const effects = vi.hoisted(() => [] as Array<() => void | (() => void)>)
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (effect: () => void | (() => void)) => { effects.push(effect) },
  useState: (value: unknown) => [value, () => undefined]
}))
vi.mock('../store/useAppStore', async importOriginal => {
  const actual = await importOriginal<typeof import('../store/useAppStore')>()
  const store = actual.useAppStore
  return { ...actual, useAppStore: Object.assign((selector?: (state: ReturnType<typeof store.getState>) => unknown) =>
    selector ? selector(store.getState()) : store.getState(), store) }
})

it('rejects a previous song romanization even before its effect cleanup runs', async () => {
  vi.useFakeTimers()
  const track = { id: 'flow-outgoing', name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  let finish!: (value: string[]) => void
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: {
    fetch: vi.fn().mockResolvedValue({ syncedLyrics: '[00:01.00]喜んで会いに行くから', source: 'test' }),
    romanize: () => new Promise<string[]>(resolve => { finish = resolve })
  } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: null, library: {},
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection()
  cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  const outgoing = useAppStore.getState().library[track.id]
  const incoming: LyricsDocument = { trackId: 'flow-incoming', tracks: [] }
  useAppStore.setState({ lyrics: incoming, playback: { track: { ...track, id: incoming.trackId },
    positionMs: 0, observedAtMs: 0, isPlaying: true } })
  finish(['yorokonde ai ni iku kara'])
  await vi.advanceTimersByTimeAsync(0)
  expect(useAppStore.getState().lyrics).toBe(incoming)
  expect(useAppStore.getState().library[track.id]).toBe(outgoing)
  expect(outgoing.tracks.some(item => item.kind === 'romanization')).toBe(false)
})

it('keeps visible and persisted lyrics when provider IPC fails and cancels the pending retry on cleanup', async () => {
  vi.useFakeTimers()
  const track = { id: 'flow-failure', name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  const baseline: LyricsDocument = { trackId: track.id, offsetMs: -1700, tracks: [
    { id: 'original', kind: 'original', language: 'en', label: 'English', source: 'test', lines: [{ startMs: 1000, text: 'keep me' }] }
  ] }
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: {
    fetch: vi.fn().mockRejectedValue(new Error('IPC unavailable'))
  } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: baseline, library: { [track.id]: baseline },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection()
  cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(useAppStore.getState().lyrics).toBe(baseline)
  expect(useAppStore.getState().library[track.id]).toBe(baseline)
  expect(vi.getTimerCount()).toBe(1)
  const token = useAppStore.getState().lyricsRetryToken
  cleanup?.(); cleanup = undefined
  await vi.advanceTimersByTimeAsync(12000)
  expect(useAppStore.getState().lyricsRetryToken).toBe(token)
  expect(vi.getTimerCount()).toBe(0)
})
import { useAppStore } from '../store/useAppStore'
import { usePlaybackConnection } from './usePlayback'
import { visibleTracks } from '../lib/lyrics'

const initial = useAppStore.getState()
let cleanup: void | (() => void)
afterEach(() => {
  cleanup?.(); cleanup = undefined
  effects.length = 0
  useAppStore.setState(initial)
  vi.useRealTimers(); vi.unstubAllGlobals()
})

it.each([false, true])('repairs a stale generated cache without provider refetch; userEdited=%s', async userEdited => {
  vi.useFakeTimers()
  const track = { id: `flow-romaji-revision-${userEdited}`, name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  const cached: LyricsDocument = { trackId: track.id, providerRevision: 50, providerContext: 'community::10000', offsetMs: 1400, tracks: [
    { id: `${track.id}-original`, kind: 'original', language: 'ja', label: '日本語', source: 'provider', lines: [{ startMs: 1000, text: '待って' }] },
    { id: `${track.id}-romaji`, kind: 'romanization', language: 'romaji', label: 'Romaji', source: 'Kuroshiro · Kuromoji', lines: [{ startMs: 1000, text: 'mate' }] },
    { id: 'local-zh', kind: 'translation', language: 'zh-Hans', label: '中文', source: 'user', lines: [{ startMs: 1000, text: '等一下' }] }
  ], ...(userEdited ? { userEditedTrackIds: [`${track.id}-romaji`] } : {}) }
  const fetch = vi.fn(), romanize = vi.fn().mockResolvedValue(['matte'])
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: { fetch, romanize } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: null, library: { [track.id]: cached },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection(); cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  const result = useAppStore.getState().lyrics!
  expect(fetch).not.toHaveBeenCalled()
  expect(romanize).toHaveBeenCalledTimes(userEdited ? 0 : 1)
  expect(result.tracks[1].lines[0].text).toBe(userEdited ? 'mate' : 'matte')
  expect(result.offsetMs).toBe(1400)
  expect(result.tracks[0]).toBe(cached.tracks[0])
  expect(result.tracks[2]).toBe(cached.tracks[2])
})

it.each([false, true])('replaces rejected automatic lyrics with untimed Spotify words, even when transient=%s', async transient => {
  vi.useFakeTimers()
  const track = { id: `flow-conflict-${transient}`, name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  const baseline: LyricsDocument = { trackId: track.id, tracks: [
    { id: `${track.id}-original`, kind: 'original', language: 'en', label: 'English', source: 'wrong', lines: [{ startMs: 1000, text: 'wrong version' }] },
    { id: 'local-zh', kind: 'translation', language: 'zh-Hans', label: '中文', source: 'User', lines: [{ startMs: 1000, text: '保留用户翻译' }] }
  ], userEditedTrackIds: ['local-zh'] }
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: { fetch: vi.fn().mockResolvedValue({
    syncedLyrics: null, plainLyrics: 'テストの原文です', source: 'Spotify · Musixmatch', transient,
    textReference: { referenceSource: 'Spotify · Musixmatch', status: 'conflict', matchedLines: 0, referenceLines: 12 }
  }) } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: baseline, library: { [track.id]: baseline },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection(); cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  const result = useAppStore.getState().lyrics!
  expect(result.untimedOriginal?.text).toBe('テストの原文です')
  expect(result.tracks.map(track => track.id)).toEqual(['local-zh'])
  expect(visibleTracks(result, ['zh-Hans'], true)).toEqual([])
  expect(result.providerRevision).toBeUndefined()
  expect(result.textReference?.status).toBe('conflict')
  expect(useAppStore.getState().library[track.id].untimedOriginal).toEqual(result.untimedOriginal)
})

// Runs the actual provider effect against the real store; not a React DOM test.
it('preserves translations and calibration from partial fetch through delayed romanization', async () => {
  vi.useFakeTimers()
  const track = { id: 'flow-partial', name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  const baseline: LyricsDocument = { trackId: track.id, offsetMs: 2300, userEditedTrackIds: ['local-zh'], tracks: [
    { id: 'local-zh', kind: 'translation', language: 'zh-Hans', label: '中文', source: 'User', lines: [{ startMs: 1000, text: '我的翻译' }] }
  ] }
  let finish!: (value: string[]) => void
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: {
    fetch: vi.fn().mockResolvedValue({ syncedLyrics: '[00:01.00]喜んで会いに行くから', source: 'test', transient: true }),
    romanize: () => new Promise<string[]>(resolve => { finish = resolve })
  } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: baseline, library: { [track.id]: baseline },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection()
  cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(useAppStore.getState().lyrics?.offsetMs).toBe(2300)
  expect(useAppStore.getState().lyrics?.tracks).toContain(baseline.tracks[0])
  expect(useAppStore.getState().library[track.id]).toBe(baseline)
  finish(['yorokonde ai ni iku kara'])
  await vi.advanceTimersByTimeAsync(0)
  expect(useAppStore.getState().lyrics?.tracks.some(item => item.kind === 'romanization')).toBe(true)
  expect(useAppStore.getState().lyrics?.offsetMs).toBe(2300)
  expect(useAppStore.getState().lyrics?.tracks).toContain(baseline.tracks[0])
  expect(useAppStore.getState().library[track.id]).toBe(baseline)
})

it('asks again when the document changed while its lookup was running', async () => {
  vi.useFakeTimers()
  const track = { id: 'flow-concurrent', name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  // A source was just chosen: the pending document has no provider revision.
  const pending: LyricsDocument = { trackId: track.id, sourcePreference: 'netease', sourceChosenBy: 'user', tracks: [
    { id: `${track.id}-original`, kind: 'original', language: 'en', label: 'English', source: 'LRCLIB · 精确匹配', lines: [{ startMs: 1000, text: 'old source line' }] }
  ] }
  let answer!: (value: unknown) => void
  const fetch = vi.fn().mockImplementation(() => new Promise(resolve => { answer = resolve }))
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: { fetch } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: pending, library: { [track.id]: pending },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection()
  cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(fetch).toHaveBeenCalledTimes(1)
  // The user nudges the offset before the answer arrives: the document is a new object.
  useAppStore.getState().setLyricsOffset(500)
  const nudged = useAppStore.getState().lyrics
  const token = useAppStore.getState().lyricsRetryToken
  answer({ syncedLyrics: '[00:01.00]new source line', source: '网易云音乐 · 搜索候选' })
  await vi.advanceTimersByTimeAsync(0)
  // The stale answer is not applied over the nudge, and the lookup is asked for again
  // instead of leaving the chosen source unapplied for the rest of the song.
  expect(useAppStore.getState().lyrics).toBe(nudged)
  expect(useAppStore.getState().lyricsRetryToken).toBe(token + 1)
})

it('says the providers are unavailable once the automatic retry has failed too', async () => {
  vi.useFakeTimers()
  const track = { id: 'flow-exhausted', name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  const fetch = vi.fn().mockRejectedValue(new Error('IPC unavailable'))
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: { fetch } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: null, library: {},
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection()
  cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  // First failure: an empty view, with the one retry pending.
  expect(useAppStore.getState().lyrics?.tracks).toEqual([])
  expect(useAppStore.getState().lyrics?.lookupFailed).toBeUndefined()
  const token = useAppStore.getState().lyricsRetryToken
  await vi.advanceTimersByTimeAsync(12_000)
  expect(useAppStore.getState().lyricsRetryToken).toBe(token + 1)
  // React re-runs the effect for the new token.
  cleanup?.()
  const before = effects.length
  usePlaybackConnection()
  cleanup = effects[before + 2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(useAppStore.getState().lyrics?.lookupFailed).toBe(true)
  // Nothing more is pending, and nothing was saved.
  expect(vi.getTimerCount()).toBe(0)
  expect(useAppStore.getState().library[track.id]).toBeUndefined()
})

it('looks a saved song up once more for what its source romaji says about the kanji, and once only', async () => {
  vi.useFakeTimers()
  const OPEN = String.fromCharCode(0xe000), MID = String.fromCharCode(0xe001), CLOSE = String.fromCharCode(0xe002)
  const track = { id: 'flow-sung', name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  // Saved before 0.4.92: the source's romaji was written anew here and what it said went with it.
  const cached: LyricsDocument = { trackId: track.id, providerRevision: 50, providerContext: 'community::10000', offsetMs: 1400, translationRecheck: 1, tracks: [
    { id: `${track.id}-original`, kind: 'original', language: 'ja', label: '日本語', source: '网易云音乐', lines: [{ startMs: 1000, text: 'あの夜君がいた' }] },
    { id: `${track.id}-romaji-0`, kind: 'romanization', language: 'romaji', label: 'Romaji', source: '网易云音乐 · 罗马音 · 自动补全', generatedRomanizationRevision: 4, lines: [{ startMs: 1000, text: 'ano yoru kun ga ita' }] },
    { id: `${track.id}-zh-Hans-1`, kind: 'translation', language: 'zh-Hans', label: '中文', source: '网易云音乐 · 翻译', lines: [{ startMs: 1000, text: '那一夜你在' }] }
  ] }
  const fetch = vi.fn().mockResolvedValue({ syncedLyrics: '[00:01.00]あの夜君がいた', source: '网易云音乐', additionalTracks: [
    { language: 'romaji', label: 'Romaji', kind: 'romanization', syncedLyrics: '[00:01.00]a no yo ru ki mi ga i ta', source: '网易云音乐 · 罗马音' },
    { language: 'zh-Hans', label: '中文', kind: 'translation', syncedLyrics: '[00:01.00]那一夜你在', source: '网易云音乐 · 翻译' }] })
  const romanize = vi.fn(async (lines: string[], sung?: unknown) => lines.map(() => sung ? 'ano yoru kimi ga ita' : 'ano yoru kun ga ita'))
  const readings = vi.fn(async () => [`あの${OPEN}夜${MID}よる${CLOSE}${OPEN}君${MID}くん${CLOSE}がいた`])
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: { fetch, romanize, readings } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: null, library: { [track.id]: cached },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection(); cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  await vi.advanceTimersByTimeAsync(0)
  expect(fetch).toHaveBeenCalledTimes(1)
  const saved = useAppStore.getState().library[track.id]
  const romaji = saved.tracks.find(item => item.kind === 'romanization')!
  expect(romaji).toMatchObject({ source: '网易云音乐 · 罗马音 · 自动补全', sungReadings: { あの夜君がいた: [[3, '君', 'きみ']] }, lines: [{ startMs: 1000, text: 'ano yoru kimi ga ita' }] })
  expect(useAppStore.getState().lyrics).toBe(saved)
  expect(saved.offsetMs).toBe(1400)
  expect(saved.tracks.some(item => item.kind === 'translation')).toBe(true)
  // The song is shown again: it has its readings, nothing is asked.
  cleanup?.()
  const before = effects.length
  usePlaybackConnection(); cleanup = effects[before + 2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(useAppStore.getState().library[track.id]).toBe(saved)
})

it('keeps the saved song when that lookup fails, and does not ask again while the app runs', async () => {
  vi.useFakeTimers()
  const track = { id: 'flow-sung-offline', name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  const cached: LyricsDocument = { trackId: track.id, providerRevision: 50, providerContext: 'community::10000', translationRecheck: 1, tracks: [
    { id: `${track.id}-original`, kind: 'original', language: 'ja', label: '日本語', source: '网易云音乐', lines: [{ startMs: 1000, text: 'あの夜君がいた' }] },
    { id: `${track.id}-romaji-0`, kind: 'romanization', language: 'romaji', label: 'Romaji', source: '网易云音乐 · 罗马音 · 自动补全', generatedRomanizationRevision: 4, lines: [{ startMs: 1000, text: 'ano yoru kun ga ita' }] },
    { id: `${track.id}-zh-Hans-1`, kind: 'translation', language: 'zh-Hans', label: '中文', source: '网易云音乐 · 翻译', lines: [{ startMs: 1000, text: '那一夜你在' }] }
  ] }
  const fetch = vi.fn().mockRejectedValue(new Error('offline'))
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: { fetch } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: null, library: { [track.id]: cached },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection(); cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(useAppStore.getState().lyrics?.tracks).toEqual(cached.tracks)
  expect(useAppStore.getState().library[track.id]).toBe(cached)
  // The automatic retry of the failed lookup finds the saved copy good enough.
  await vi.advanceTimersByTimeAsync(12_000)
  cleanup?.()
  const before = effects.length
  usePlaybackConnection(); cleanup = effects[before + 2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(useAppStore.getState().library[track.id]).toBe(cached)
  expect(useAppStore.getState().lyrics?.tracks).toEqual(cached.tracks)
})

const savedBeforeSungReadings = (id: string): LyricsDocument => ({ trackId: id, providerRevision: 50, providerContext: 'community::10000', translationRecheck: 1, tracks: [
  { id: `${id}-original`, kind: 'original', language: 'ja', label: '日本語', source: '网易云音乐', lines: [{ startMs: 1000, text: 'あの夜君がいた' }] },
  { id: `${id}-romaji-0`, kind: 'romanization', language: 'romaji', label: 'Romaji', source: '网易云音乐 · 罗马音 · 自动补全', generatedRomanizationRevision: 4, lines: [{ startMs: 1000, text: 'ano yoru kun ga ita' }] },
  { id: `${id}-zh-Hans-1`, kind: 'translation', language: 'zh-Hans', label: '中文', source: '网易云音乐 · 翻译', lines: [{ startMs: 1000, text: '那一夜你在' }] }
] })

it('keeps the saved song when the lookup for sung readings brings words without times', async () => {
  vi.useFakeTimers()
  const track = { id: 'flow-sung-untimed', name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  const cached = savedBeforeSungReadings(track.id)
  const fetch = vi.fn().mockResolvedValue({ syncedLyrics: null, plainLyrics: 'あの夜君がいた', source: 'Spotify · Musixmatch',
    textReference: { referenceSource: 'Spotify · Musixmatch', status: 'conflict', matchedLines: 0, referenceLines: 12 } })
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: { fetch } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: null, library: { [track.id]: cached },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection(); cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(useAppStore.getState().library[track.id]).toBe(cached)
  expect(useAppStore.getState().lyrics?.tracks).toEqual(cached.tracks)
  expect(useAppStore.getState().lyrics?.untimedOriginal).toBeUndefined()
  expect(vi.getTimerCount()).toBe(0)
})

it('asks again for sung readings when the lookup was cancelled before its answer', async () => {
  vi.useFakeTimers()
  const track = { id: 'flow-sung-cancelled', name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  const cached = savedBeforeSungReadings(track.id)
  let answer!: (value: unknown) => void
  const fetch = vi.fn().mockImplementation(() => new Promise(resolve => { answer = resolve }))
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: { fetch } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: null, library: { [track.id]: cached },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection(); cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(fetch).toHaveBeenCalledTimes(1)
  // The effect is torn down before the answer (the song was skipped and came back, or its length settled late).
  cleanup?.()
  answer({ syncedLyrics: '[00:01.00]あの夜君がいた', source: '网易云音乐' })
  await vi.advanceTimersByTimeAsync(0)
  expect(useAppStore.getState().library[track.id]).toBe(cached)
  const before = effects.length
  usePlaybackConnection(); cleanup = effects[before + 2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it.each(['unconfirmed', 'heard', 'exact'] as const)('a lookup that finds nothing withdraws a saved search result of older rules only when nothing confirmed it; saved=%s', async kind => {
  vi.useFakeTimers()
  const track = { id: `flow-withdraw-${kind}`, name: 'test', artist: '', album: '', coverUrl: '', durationMs: 10000 }
  const cached: LyricsDocument = { trackId: track.id, providerRevision: 48, providerContext: 'community::10000', tracks: [
    { id: `${track.id}-original`, kind: 'original', language: 'zh-Hans', label: '中文原文', source: kind === 'exact' ? 'LRCLIB · 精确匹配' : '网易云音乐 · 搜索候选', lines: [{ startMs: 1000, text: '为测试写的一行' }] }
  ], ...(kind === 'heard' ? { listenedOffset: { timingKey: 'key', state: 'decided' as const, offsetMs: 0, lines: 7, measuredAt: 1 } } : {}) }
  const fetch = vi.fn().mockResolvedValue(null)
  vi.stubGlobal('window', { setTimeout, clearTimeout, syllable: { lyrics: { fetch, romanize: vi.fn().mockResolvedValue([]) } } })
  useAppStore.setState({ demoMode: false, connected: false, lyrics: null, library: { [track.id]: cached },
    playback: { track, positionMs: 0, observedAtMs: 0, isPlaying: false } })
  usePlaybackConnection(); cleanup = effects[2]()
  await vi.advanceTimersByTimeAsync(320)
  expect(fetch).toHaveBeenCalledTimes(1)
  const state = useAppStore.getState()
  if (kind === 'unconfirmed') {
    expect(state.library[track.id]).toBeUndefined()
    expect(state.lyrics?.tracks).toEqual([])
  } else {
    expect(state.library[track.id]).toBe(cached)
    expect(state.lyrics?.tracks[0]?.lines[0].text).toBe('为测试写的一行')
  }
  // Nothing is asked again by itself: the song is looked up when it next plays.
  await vi.advanceTimersByTimeAsync(15000)
  expect(fetch).toHaveBeenCalledTimes(1)
})
