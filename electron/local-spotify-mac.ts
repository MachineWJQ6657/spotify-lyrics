import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { PlaybackSnapshot } from './spotify'
import type { LocalPlaybackCommand, LocalPlaybackSource } from './local-playback'
import { t } from '../src/lib/i18n'

/**
 * The Spotify desktop app on macOS, followed through its AppleScript dictionary.
 *
 * One `osascript` process stays open and answers requests on its standard
 * input, one JSON line each. Starting `osascript` for every question took
 * about 100 ms; a question to the open process takes about 8 ms for each
 * property it reads (measured 2026-11-30, Spotify 1.3.9, Apple Silicon).
 *
 * The song is known by Spotify's own id here, which the Windows media session
 * never gives. The snapshot's `id` is still made from artist, title and album
 * as on Windows, so a lyrics library carried from one system to the other
 * finds its songs wherever both name them alike; Spotify's id goes in
 * `spotifyId`.
 *
 * Nothing here was copied from the Windows source's handling of its media
 * session (start-up gate, queued lengths, boundary resets): those answer
 * quirks of that session. What this source's own quirks are is still to be
 * found out with songs playing (docs/macos-port.md).
 */

/** How often the player is asked: while a song plays, while one is paused, while there is none. */
const SAMPLE_PLAYING_MS = 1000
const SAMPLE_PAUSED_MS = 3000
const SAMPLE_ABSENT_MS = 5000
/** After the open process failed or macOS refused the question: not again before this. */
const RETRY_MS = 30_000
const RETRY_REFUSED_MS = 60_000
const REQUEST_TIMEOUT_MS = 10_000
/** macOS's answer when the user has not allowed this app to control Spotify. */
const NOT_AUTHORIZED = -1743

/**
 * The clock between two answers runs on this computer's time. An answer moves
 * it only when it disagrees: by this much or more it is a seek and is taken as
 * it is; within the dead band nothing changes, so the lyrics do not tremble
 * with every answer; in between, half of the difference is taken up.
 * The three numbers are a first setting and were not measured against playing
 * sound: the quiet log lines below ("mac clock") are there to measure them.
 */
export const MAC_CLOCK_JUMP_MS = 600
export const MAC_CLOCK_DEAD_BAND_MS = 40
export const MAC_CLOCK_BLEND = 0.5

export interface MacAnchor { positionMs: number; sampledAtMs: number; playing: boolean }
export interface MacSample { positionMs: number; atMs: number; playing: boolean }

/** The clock after an answer about the same song. `driftMs`: how far the answer was from where the clock stood. */
export function advanceMacAnchor(anchor: MacAnchor | null, sample: MacSample): { anchor: MacAnchor; changed: boolean; driftMs: number } {
  const taken: MacAnchor = { positionMs: sample.positionMs, sampledAtMs: sample.atMs, playing: sample.playing }
  if (!anchor || anchor.playing !== sample.playing) return { anchor: taken, changed: true, driftMs: 0 }
  if (!sample.playing) {
    const driftMs = sample.positionMs - anchor.positionMs
    return driftMs ? { anchor: taken, changed: true, driftMs } : { anchor, changed: false, driftMs: 0 }
  }
  const projected = anchor.positionMs + (sample.atMs - anchor.sampledAtMs)
  const driftMs = sample.positionMs - projected
  if (Math.abs(driftMs) >= MAC_CLOCK_JUMP_MS) return { anchor: taken, changed: true, driftMs }
  if (Math.abs(driftMs) <= MAC_CLOCK_DEAD_BAND_MS) return { anchor, changed: false, driftMs }
  return { anchor: { positionMs: projected + driftMs * MAC_CLOCK_BLEND, sampledAtMs: sample.atMs, playing: true }, changed: true, driftMs }
}

/** The same identity the Windows source gives a song (`localTrackIdentity` in local-spotify.ts). */
export function macTrackIdentity(value: { artist: string; title: string; album: string }) {
  return `${value.artist}\0${value.title}\0${value.album}`
}

/** The 22 characters of a `spotify:track:…` id; none for an episode, an advertisement or a local file. */
export function spotifyTrackId(id: string) {
  return /^spotify:track:([A-Za-z0-9]{22})$/.exec(id)?.[1]
}

interface HelperReply {
  id?: number
  error?: string
  code?: number
  running?: boolean
  done?: boolean
  state?: string
  positionMs?: number
  atMs?: number
  trackId?: string
  track?: { name?: unknown; artist?: unknown; album?: unknown; durationMs?: unknown; artworkUrl?: unknown }
}

interface MacState {
  spotifyUri: string
  title: string
  artist: string
  album: string
  durationMs: number
  coverUrl: string
  anchor: MacAnchor
}

/**
 * The script the open `osascript -l JavaScript` process runs. A request is a
 * line "<number> <verb> [argument]"; the answer is one JSON line with that number.
 *
 * `running()` does not start Spotify; any other question would, so every
 * request asks it first. The script ends when its input closes.
 */
export const MAC_HELPER_SOURCE = String.raw`
ObjC.import('Foundation')
function run() {
  const stdin = $.NSFileHandle.fileHandleWithStandardInput
  const stdout = $.NSFileHandle.fileHandleWithStandardOutput
  const write = value => stdout.writeData($(JSON.stringify(value) + '\n').dataUsingEncoding($.NSUTF8StringEncoding))
  const sample = app => {
    if (!app.running()) return { running: false }
    const state = app.playerState()
    const before = Date.now()
    const seconds = app.playerPosition()
    const after = Date.now()
    let trackId = ''
    try { trackId = app.currentTrack.id() } catch (error) {}
    return { running: true, state: state, positionMs: Math.round(seconds * 1000), atMs: Math.round((before + after) / 2), trackId: trackId }
  }
  const track = app => {
    const reply = sample(app)
    if (!reply.running || !reply.trackId) return reply
    const current = app.currentTrack
    const field = read => { try { return read() } catch (error) { return undefined } }
    reply.track = {
      name: field(() => current.name()), artist: field(() => current.artist()), album: field(() => current.album()),
      durationMs: field(() => current.duration()), artworkUrl: field(() => current.artworkUrl())
    }
    return reply
  }
  const answer = (verb, argument) => {
    const app = Application('Spotify')
    if (verb === 'sample') return sample(app)
    if (verb === 'track') return track(app)
    if (!app.running()) return { running: false }
    if (verb === 'play') app.play()
    else if (verb === 'pause') app.pause()
    else if (verb === 'next') app.nextTrack()
    else if (verb === 'previous') app.previousTrack()
    else if (verb === 'seek') app.playerPosition = Number(argument) / 1000
    else return { error: 'unknown request' }
    return { running: true, done: true }
  }
  let buffer = ''
  for (;;) {
    const data = stdin.availableData
    // The bridge gives a length as text ("0" where the input has ended), so it is made a number first.
    if (Number(data.length) === 0) return
    buffer += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const parts = buffer.slice(0, end).split(' ')
      buffer = buffer.slice(end + 1)
      let reply
      try { reply = answer(parts[1], parts[2]) }
      catch (error) { reply = { error: String((error && error.message) || error), code: error && error.errorNumber } }
      reply.id = Number(parts[0])
      write(reply)
    }
  }
}
`

type HelperProcess = Pick<ChildProcessWithoutNullStreams, 'stdin' | 'stdout' | 'on' | 'once' | 'kill'>

export interface MacSpotifyDependencies {
  platform?: NodeJS.Platform
  spawnHelper?: () => HelperProcess
  /** Calls `onChange` when Spotify announces a change of song or play state; answers how to stop. */
  subscribe?: (onChange: () => void) => () => void
  /** A cover picture as a data URL, or null. */
  fetchCover?: (url: string) => Promise<string | null>
  now?: () => number
}

/** Covers come from Spotify's picture host only, and only as pictures of a size a cover can have. */
export async function fetchSpotifyCover(url: string): Promise<string | null> {
  try {
    if (new URL(url).origin !== 'https://i.scdn.co') return null
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
    const type = response.headers.get('content-type')?.split(';')[0].trim() ?? ''
    if (!response.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return null
    const bytes = Buffer.from(await response.arrayBuffer())
    if (!bytes.length || bytes.length > 3_000_000) return null
    return `data:${type};base64,${bytes.toString('base64')}`
  } catch { return null }
}

function startMacHelper(): HelperProcess {
  const helper = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_HELPER_SOURCE], { stdio: ['pipe', 'pipe', 'pipe'] })
  // Nothing is read from its error output; it is let run off so the process never waits on it.
  helper.stderr.resume()
  return helper
}

export class MacSpotifyService implements LocalPlaybackSource {
  private helper: HelperProcess | null = null
  private received = ''
  private requests = new Map<number, { resolve: (reply: HelperReply) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()
  private requestId = 0
  private state: MacState | null = null
  private sampleId = 100_000
  private listener: ((snapshot: PlaybackSnapshot | null) => void) | null = null
  private statusListener: ((message: string) => void) | null = null
  private unsubscribe: (() => void) | null = null
  private timer: NodeJS.Timeout | null = null
  private sampling = false
  private sampleAgain = false
  private closed = true
  private lastStatus = ''
  private drifts: number[] = []

  constructor(private dependencies: MacSpotifyDependencies = {}) {}

  private now() { return this.dependencies.now?.() ?? Date.now() }

  start(listener: (snapshot: PlaybackSnapshot | null) => void, statusListener?: (message: string) => void) {
    if ((this.dependencies.platform ?? process.platform) !== 'darwin') return false
    this.listener = listener
    this.statusListener = statusListener ?? null
    this.closed = false
    // Spotify says when the song or the play state changes; what changed is then asked, not read from the announcement.
    this.unsubscribe = this.dependencies.subscribe?.(() => this.sampleSoon(0)) ?? null
    this.sampleSoon(0)
    return true
  }

  hasTrack() { return Boolean(this.state?.title) }

  current(): PlaybackSnapshot | null {
    const state = this.state
    if (!state?.title) return null
    const now = this.now()
    const elapsed = state.anchor.playing ? Math.max(0, now - state.anchor.sampledAtMs) : 0
    return {
      track: {
        id: `local-${createHash('sha1').update(macTrackIdentity(state)).digest('hex').slice(0, 20)}`,
        name: state.title, artist: state.artist, album: state.album, coverUrl: state.coverUrl, durationMs: state.durationMs,
        spotifyId: spotifyTrackId(state.spotifyUri)
      },
      positionMs: Math.max(0, Math.min(state.durationMs || Number.MAX_SAFE_INTEGER, state.anchor.positionMs + elapsed)),
      observedAtMs: now,
      isPlaying: state.anchor.playing,
      deviceName: 'Spotify Desktop · macOS',
      sampleId: ++this.sampleId,
      playbackSource: 'local'
    }
  }

  async control(command: LocalPlaybackCommand) {
    if (this.closed || !this.state?.title) throw new Error(t('尚未检测到 Spotify 桌面端媒体会话'))
    const before = this.state
    this.done(await this.request(command))
    // The clock goes with the accepted command; the next answer confirms it.
    if ((command === 'play' || command === 'pause') && this.state === before) {
      const now = this.now()
      const elapsed = before.anchor.playing ? Math.max(0, now - before.anchor.sampledAtMs) : 0
      this.state = { ...before, anchor: { positionMs: before.anchor.positionMs + elapsed, sampledAtMs: now, playing: command === 'play' } }
      this.listener?.(this.current())
    }
    this.sampleSoon(150)
  }

  async seek(positionMs: number) {
    if (this.closed || !this.state?.title) throw new Error(t('尚未检测到 Spotify 桌面端媒体会话'))
    const before = this.state
    const target = Math.max(0, Math.min(before.durationMs || Number.MAX_SAFE_INTEGER, Math.round(positionMs)))
    this.done(await this.request('seek', String(target)))
    if (this.state === before) {
      this.state = { ...before, anchor: { positionMs: target, sampledAtMs: this.now(), playing: before.anchor.playing } }
      this.listener?.(this.current())
    }
    this.sampleSoon(300)
  }

  async close() {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.unsubscribe?.()
    this.unsubscribe = null
    const helper = this.helper
    this.dropHelper(new Error('closed'))
    if (!helper) return
    // The script ends when its input closes; a process that does not is ended.
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { helper.kill(); resolve() }, 500)
      helper.once('exit', () => { clearTimeout(timer); resolve() })
      try { helper.stdin.end() } catch { helper.kill() }
    })
  }

  /** An answer to a command: an error, or Spotify having gone, is a failure the caller hears of. */
  private done(reply: HelperReply) {
    if (reply.error || !reply.running) throw new Error(t('尚未检测到 Spotify 桌面端媒体会话'))
  }

  private status(message: string) {
    if (message === this.lastStatus) return
    this.lastStatus = message
    this.statusListener?.(message)
  }

  private sampleSoon(delayMs: number) {
    if (this.closed) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = null; void this.sample() }, delayMs)
  }

  private async sample() {
    if (this.closed) return
    // An answer is on its way: ask once more when it is in, so a change announced meanwhile is not missed.
    if (this.sampling) { this.sampleAgain = true; return }
    this.sampling = true
    let delayMs = RETRY_MS
    try { delayMs = await this.observe(await this.request('sample')) }
    catch (error) {
      this.forget()
      if (!this.closed) this.status(`mac helper failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.sampling = false
      if (this.sampleAgain) { this.sampleAgain = false; delayMs = 0 }
      // A sooner question may have been set meanwhile (after a command): it stands.
      if (!this.closed && !this.timer) this.sampleSoon(delayMs)
    }
  }

  /** Takes an answer in; answers how long to wait before the next question. */
  private async observe(reply: HelperReply): Promise<number> {
    if (reply.error) {
      this.forget()
      const refused = reply.code === NOT_AUTHORIZED
      this.status(refused ? 'mac helper: not allowed to control Spotify (System Settings, Privacy & Security, Automation)' : `mac helper error: ${reply.error}`)
      return refused ? RETRY_REFUSED_MS : RETRY_MS
    }
    if (!reply.running || !reply.trackId || reply.state === 'stopped' || !Number.isFinite(reply.positionMs) || !Number.isFinite(reply.atMs)) {
      this.forget()
      this.status(reply.running ? 'mac helper: Spotify has no song' : 'mac helper: Spotify is not running')
      return SAMPLE_ABSENT_MS
    }
    if (reply.trackId !== this.state?.spotifyUri) {
      const full = await this.request('track')
      if (this.closed) return SAMPLE_ABSENT_MS
      if (full.error) return this.observe(full)
      if (!full.running || !full.trackId || !full.track) { this.forget(); return SAMPLE_ABSENT_MS }
      const title = typeof full.track.name === 'string' ? full.track.name : ''
      const durationMs = typeof full.track.durationMs === 'number' && Number.isFinite(full.track.durationMs) ? Math.max(0, Math.round(full.track.durationMs)) : 0
      if (!title || !Number.isFinite(full.positionMs) || !Number.isFinite(full.atMs)) { this.forget(); return SAMPLE_ABSENT_MS }
      const artworkUrl = typeof full.track.artworkUrl === 'string' && full.track.artworkUrl.startsWith('https://') ? full.track.artworkUrl : ''
      this.state = {
        spotifyUri: full.trackId, title,
        artist: typeof full.track.artist === 'string' ? full.track.artist : '',
        album: typeof full.track.album === 'string' ? full.track.album : '',
        durationMs, coverUrl: artworkUrl,
        anchor: { positionMs: full.positionMs!, sampledAtMs: full.atMs!, playing: full.state === 'playing' }
      }
      this.drifts = []
      this.status(`mac helper: following ${spotifyTrackId(full.trackId) ? 'a track' : 'an item that is not a track'}`)
      this.listener?.(this.current())
      if (artworkUrl) void this.keepCover(full.trackId, artworkUrl)
      return this.state.anchor.playing ? SAMPLE_PLAYING_MS : SAMPLE_PAUSED_MS
    }
    const next = advanceMacAnchor(this.state.anchor, { positionMs: reply.positionMs!, atMs: reply.atMs!, playing: reply.state === 'playing' })
    this.measure(next.driftMs, next.anchor.playing)
    if (next.changed) {
      this.state = { ...this.state, anchor: next.anchor }
      this.listener?.(this.current())
    }
    return next.anchor.playing ? SAMPLE_PLAYING_MS : SAMPLE_PAUSED_MS
  }

  /** For the test log: how far the answers stand from the running clock, every thirty answers of a playing song. */
  private measure(driftMs: number, playing: boolean) {
    if (!this.statusListener || !playing) return
    if (Math.abs(driftMs) >= MAC_CLOCK_JUMP_MS) { this.statusListener(`mac clock: jump ${Math.round(driftMs)} ms`); return }
    this.drifts.push(driftMs)
    if (this.drifts.length < 30) return
    const sorted = this.drifts.map(Math.abs).sort((a, b) => a - b)
    const mean = this.drifts.reduce((sum, value) => sum + value, 0) / this.drifts.length
    this.statusListener(`mac clock: 30 answers, mean drift ${mean.toFixed(1)} ms, median |drift| ${sorted[15].toFixed(1)} ms, largest ${sorted[29].toFixed(1)} ms`)
    this.drifts = []
  }

  /** The cover as a data URL: what the kept covers of the library and the colour taken from a cover work from. */
  private async keepCover(spotifyUri: string, url: string) {
    const dataUrl = await (this.dependencies.fetchCover ?? fetchSpotifyCover)(url).catch(() => null)
    if (!dataUrl || this.closed || this.state?.spotifyUri !== spotifyUri) return
    this.state = { ...this.state, coverUrl: dataUrl }
    this.listener?.(this.current())
  }

  private forget() {
    if (!this.state) return
    this.state = null
    if (!this.closed) this.listener?.(null)
  }

  private request(verb: string, argument?: string): Promise<HelperReply> {
    return new Promise((resolve, reject) => {
      if (this.closed) { reject(new Error('closed')); return }
      let helper: HelperProcess
      try { helper = this.openHelper() } catch (error) { reject(error instanceof Error ? error : new Error(String(error))); return }
      const id = ++this.requestId
      const timer = setTimeout(() => {
        // No answer: the process is ended and a new one is opened with the next question.
        this.dropHelper(new Error('no answer'))
        helper.kill()
      }, REQUEST_TIMEOUT_MS)
      this.requests.set(id, { resolve, reject, timer })
      try { helper.stdin.write(`${id} ${verb}${argument ? ` ${argument}` : ''}\n`) }
      catch (error) { this.dropHelper(error instanceof Error ? error : new Error(String(error))); helper.kill() }
    })
  }

  private openHelper(): HelperProcess {
    if (this.helper) return this.helper
    const helper = this.dependencies.spawnHelper?.() ?? startMacHelper()
    this.helper = helper
    this.received = ''
    helper.stdout.on('data', (chunk: Buffer | string) => {
      if (this.helper !== helper) return
      this.received += chunk.toString()
      for (let end = this.received.indexOf('\n'); end >= 0; end = this.received.indexOf('\n')) {
        const line = this.received.slice(0, end)
        this.received = this.received.slice(end + 1)
        let reply: HelperReply
        try { reply = JSON.parse(line) as HelperReply } catch { continue }
        const request = typeof reply?.id === 'number' ? this.requests.get(reply.id) : undefined
        if (!request) continue
        this.requests.delete(reply.id!)
        clearTimeout(request.timer)
        request.resolve(reply)
      }
    })
    // A write to a process that has gone is reported here; the exit that follows does the rest.
    helper.stdin.on('error', () => undefined)
    helper.on('error', error => { if (this.helper === helper) this.dropHelper(error) })
    helper.on('exit', () => { if (this.helper === helper) this.dropHelper(new Error('the process ended')) })
    return helper
  }

  private dropHelper(reason: Error) {
    this.helper = null
    this.received = ''
    for (const request of this.requests.values()) { clearTimeout(request.timer); request.reject(reason) }
    this.requests.clear()
  }
}
