import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { localTrackIdentity } from './local-spotify'
import {
  advanceMacAnchor, MAC_CLOCK_DEAD_BAND_MS, MAC_CLOCK_JUMP_MS, MAC_HELPER_SOURCE, MacSpotifyService, macTrackIdentity, spotifyTrackId,
  type MacSpotifyDependencies
} from './local-spotify-mac'
import type { PlaybackSnapshot } from './spotify'

const TRACK_A = 'spotify:track:AAAAAAAAAAAAAAAAAAAAAA'
const TRACK_B = 'spotify:track:BBBBBBBBBBBBBBBBBBBBBB'

describe('the clock between two answers', () => {
  const playing = { positionMs: 10_000, sampledAtMs: 1000, playing: true }

  it('takes the first answer, and an answer in another play state, as they are', () => {
    expect(advanceMacAnchor(null, { positionMs: 500, atMs: 40, playing: true })).toEqual({ anchor: { positionMs: 500, sampledAtMs: 40, playing: true }, changed: true, driftMs: 0 })
    expect(advanceMacAnchor(playing, { positionMs: 12_345, atMs: 3000, playing: false }).anchor).toEqual({ positionMs: 12_345, sampledAtMs: 3000, playing: false })
  })

  it('leaves the clock alone while an answer stands within the dead band', () => {
    const next = advanceMacAnchor(playing, { positionMs: 11_000 + MAC_CLOCK_DEAD_BAND_MS, atMs: 2000, playing: true })
    expect(next.changed).toBe(false)
    expect(next.anchor).toBe(playing)
    expect(next.driftMs).toBe(MAC_CLOCK_DEAD_BAND_MS)
  })

  it('takes up half of a small difference', () => {
    const next = advanceMacAnchor(playing, { positionMs: 11_200, atMs: 2000, playing: true })
    expect(next).toEqual({ anchor: { positionMs: 11_100, sampledAtMs: 2000, playing: true }, changed: true, driftMs: 200 })
  })

  it('takes a seek as it is, forwards and backwards', () => {
    expect(advanceMacAnchor(playing, { positionMs: 11_000 + MAC_CLOCK_JUMP_MS, atMs: 2000, playing: true }).anchor.positionMs).toBe(11_000 + MAC_CLOCK_JUMP_MS)
    expect(advanceMacAnchor(playing, { positionMs: 2000, atMs: 2000, playing: true }).anchor).toEqual({ positionMs: 2000, sampledAtMs: 2000, playing: true })
  })

  it('moves a paused song only when its position moved', () => {
    const paused = { positionMs: 10_000, sampledAtMs: 1000, playing: false }
    expect(advanceMacAnchor(paused, { positionMs: 10_000, atMs: 9000, playing: false })).toEqual({ anchor: paused, changed: false, driftMs: 0 })
    expect(advanceMacAnchor(paused, { positionMs: 30_000, atMs: 9000, playing: false }).anchor.positionMs).toBe(30_000)
  })
})

describe('how a song is named', () => {
  it('gives a song the identity the Windows source gives it', () => {
    const song = { artist: 'An Artist', title: 'A Title', album: 'An Album' }
    expect(macTrackIdentity(song)).toBe(localTrackIdentity(song))
  })

  it('reads the id out of a track address only', () => {
    expect(spotifyTrackId(TRACK_A)).toBe('AAAAAAAAAAAAAAAAAAAAAA')
    expect(spotifyTrackId('spotify:episode:AAAAAAAAAAAAAAAAAAAAAA')).toBeUndefined()
    expect(spotifyTrackId('spotify:local:a:b:c:200')).toBeUndefined()
  })
})

/** A stand-in for the open `osascript` process: every request line is answered by `answer`, a moment later. */
function fakeHelper(answer: (verb: string, argument?: string) => Record<string, unknown> | null) {
  const requests: string[] = []
  const stdout = new EventEmitter()
  const helper = Object.assign(new EventEmitter(), {
    stdout,
    stdin: Object.assign(new EventEmitter(), {
      write(text: string) {
        for (const line of text.split('\n').filter(Boolean)) {
          const [id, verb, argument] = line.split(' ')
          requests.push(argument ? `${verb} ${argument}` : verb)
          const reply = answer(verb, argument)
          if (reply) queueMicrotask(() => stdout.emit('data', Buffer.from(`${JSON.stringify({ ...reply, id: Number(id) })}\n`)))
        }
        return true
      },
      end: vi.fn(() => { queueMicrotask(() => helper.emit('exit', 0)) })
    }),
    kill: vi.fn(() => { queueMicrotask(() => helper.emit('exit', null)); return true })
  })
  return { helper: helper as unknown as ReturnType<NonNullable<MacSpotifyDependencies['spawnHelper']>>, requests, end: helper.stdin.end, kill: helper.kill }
}

/** Spotify as the stand-in sees it; tests change it between questions. */
function player() {
  const spotify = { running: true, state: 'playing', positionMs: 10_000, trackId: TRACK_A,
    track: { name: 'A Title', artist: 'An Artist', album: 'An Album', durationMs: 200_000, artworkUrl: 'https://i.scdn.co/image/cover-a' } as Record<string, unknown> }
  const answer = (verb: string, argument?: string): Record<string, unknown> => {
    if (!spotify.running) return { running: false }
    const sample = { running: true, state: spotify.state, positionMs: spotify.positionMs, atMs: Date.now(), trackId: spotify.trackId }
    if (verb === 'sample') return sample
    if (verb === 'track') return { ...sample, track: spotify.track }
    if (verb === 'pause') spotify.state = 'paused'
    if (verb === 'play') spotify.state = 'playing'
    if (verb === 'seek') spotify.positionMs = Number(argument)
    return { running: true, done: true }
  }
  return { spotify, answer }
}

function started(overrides: Partial<MacSpotifyDependencies> = {}, source = player()) {
  const fake = fakeHelper(source.answer)
  const snapshots: Array<PlaybackSnapshot | null> = []
  const statuses: string[] = []
  let announce = () => {}
  const service = new MacSpotifyService({ platform: 'darwin', spawnHelper: () => fake.helper, fetchCover: async () => null,
    subscribe: onChange => { announce = onChange; return () => { announce = () => {} } }, ...overrides })
  expect(service.start(snapshot => { snapshots.push(snapshot) }, message => { statuses.push(message) })).toBe(true)
  return { service, snapshots, statuses, announce: () => announce(), ...fake, ...source }
}

describe('MacSpotifyService', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000) })
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

  it('does not start on another system', () => {
    const spawnHelper = vi.fn()
    expect(new MacSpotifyService({ platform: 'win32', spawnHelper }).start(() => {})).toBe(false)
    vi.advanceTimersByTime(60_000)
    expect(spawnHelper).not.toHaveBeenCalled()
  })

  it('follows the playing song and names it as the Windows source would', async () => {
    const { service, snapshots, requests } = started()
    await vi.advanceTimersByTimeAsync(0)
    expect(requests).toEqual(['sample', 'track'])
    const identity = createHash('sha1').update(localTrackIdentity({ artist: 'An Artist', title: 'A Title', album: 'An Album' })).digest('hex').slice(0, 20)
    expect(snapshots.at(-1)).toMatchObject({
      track: { id: `local-${identity}`, name: 'A Title', artist: 'An Artist', album: 'An Album', durationMs: 200_000, spotifyId: 'AAAAAAAAAAAAAAAAAAAAAA', coverUrl: 'https://i.scdn.co/image/cover-a' },
      positionMs: 10_000, isPlaying: true, playbackSource: 'local', deviceName: 'Spotify Desktop · macOS'
    })
    expect(service.hasTrack()).toBe(true)
    await service.close()
  })

  it('runs the clock on this computer between answers and says nothing while they agree', async () => {
    const { service, snapshots, spotify } = started()
    await vi.advanceTimersByTimeAsync(0)
    const told = snapshots.length
    spotify.positionMs = 11_010
    await vi.advanceTimersByTimeAsync(1000)
    expect(snapshots).toHaveLength(told)
    expect(service.current()?.positionMs).toBe(11_000)
    await vi.advanceTimersByTimeAsync(400)
    expect(service.current()?.positionMs).toBe(11_400)
    await service.close()
  })

  it('takes a seek made in Spotify with the next answer', async () => {
    const { service, snapshots, spotify } = started()
    await vi.advanceTimersByTimeAsync(0)
    spotify.positionMs = 90_000
    await vi.advanceTimersByTimeAsync(1000)
    expect(snapshots.at(-1)?.positionMs).toBe(90_000)
    await service.close()
  })

  it('asks at once when Spotify announces a change, and reads the new song', async () => {
    const { service, snapshots, requests, spotify, announce } = started()
    await vi.advanceTimersByTimeAsync(0)
    requests.length = 0
    spotify.trackId = TRACK_B
    spotify.positionMs = 0
    spotify.track = { name: 'B Title', artist: 'B Artist', album: 'B Album', durationMs: 180_000, artworkUrl: '' }
    announce()
    await vi.advanceTimersByTimeAsync(0)
    expect(requests).toEqual(['sample', 'track'])
    expect(snapshots.at(-1)).toMatchObject({ track: { name: 'B Title', spotifyId: 'BBBBBBBBBBBBBBBBBBBBBB', coverUrl: '' }, positionMs: 0 })
    await service.close()
  })

  it('puts the fetched cover on the song it belongs to', async () => {
    let deliver = (_value: string | null) => {}
    const fetchCover = vi.fn(() => new Promise<string | null>(resolve => { deliver = resolve }))
    const { service, snapshots } = started({ fetchCover })
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchCover).toHaveBeenCalledWith('https://i.scdn.co/image/cover-a')
    deliver('data:image/jpeg;base64,AAAA')
    await vi.advanceTimersByTimeAsync(0)
    expect(snapshots.at(-1)?.track?.coverUrl).toBe('data:image/jpeg;base64,AAAA')
    await service.close()
  })

  it('drops a cover that arrives after the song has changed', async () => {
    let deliver = (_value: string | null) => {}
    const fetchCover = vi.fn((url: string) => url.endsWith('cover-a') ? new Promise<string | null>(resolve => { deliver = resolve }) : Promise.resolve(null))
    const { service, spotify, announce } = started({ fetchCover })
    await vi.advanceTimersByTimeAsync(0)
    spotify.trackId = TRACK_B
    spotify.track = { name: 'B Title', artist: 'B Artist', album: 'B Album', durationMs: 180_000, artworkUrl: 'https://i.scdn.co/image/cover-b' }
    announce()
    await vi.advanceTimersByTimeAsync(0)
    deliver('data:image/jpeg;base64,AAAA')
    await vi.advanceTimersByTimeAsync(0)
    expect(service.current()?.track?.coverUrl).toBe('https://i.scdn.co/image/cover-b')
    await service.close()
  })

  it('has no song once Spotify is closed, and asks less often', async () => {
    const { service, snapshots, requests, spotify } = started()
    await vi.advanceTimersByTimeAsync(0)
    spotify.running = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(snapshots.at(-1)).toBeNull()
    expect(service.current()).toBeNull()
    expect(service.hasTrack()).toBe(false)
    requests.length = 0
    await vi.advanceTimersByTimeAsync(4999)
    expect(requests).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(requests).toEqual(['sample'])
    await service.close()
  })

  it('pauses and plays: the clock goes with the command', async () => {
    const { service, snapshots, requests, spotify } = started()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(500)
    // The stand-in's song does not move by itself: half a second has been played.
    spotify.positionMs = 10_500
    requests.length = 0
    await service.control('pause')
    expect(requests).toEqual(['pause'])
    expect(snapshots.at(-1)).toMatchObject({ isPlaying: false, positionMs: 10_500 })
    await vi.advanceTimersByTimeAsync(2000)
    expect(service.current()?.positionMs).toBe(10_500)
    await service.close()
  })

  it('seeks: the clock stands at the target at once', async () => {
    const { service, snapshots, requests } = started()
    await vi.advanceTimersByTimeAsync(0)
    requests.length = 0
    await service.seek(65_432.4)
    expect(requests).toEqual(['seek 65432'])
    expect(snapshots.at(-1)).toMatchObject({ isPlaying: true, positionMs: 65_432 })
    await service.close()
  })

  it('refuses commands while there is no song', async () => {
    const source = player()
    source.spotify.running = false
    const { service } = started({}, source)
    await vi.advanceTimersByTimeAsync(0)
    await expect(service.control('next')).rejects.toThrow()
    await expect(service.seek(1000)).rejects.toThrow()
    await service.close()
  })

  it('says when macOS does not let it ask Spotify, and waits a minute before asking again', async () => {
    const fake = fakeHelper(() => ({ error: 'Not authorized to send Apple events to Spotify.', code: -1743 }))
    const statuses: string[] = []
    const snapshots: Array<PlaybackSnapshot | null> = []
    const service = new MacSpotifyService({ platform: 'darwin', spawnHelper: () => fake.helper })
    service.start(snapshot => { snapshots.push(snapshot) }, message => { statuses.push(message) })
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses.at(-1)).toContain('not allowed to control Spotify')
    expect(snapshots).toEqual([])
    await vi.advanceTimersByTimeAsync(59_999)
    expect(fake.requests).toEqual(['sample'])
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.requests).toEqual(['sample', 'sample'])
    await service.close()
  })

  it('opens a new process after one that gave no answer', async () => {
    const silent = fakeHelper(() => null)
    const answering = fakeHelper(player().answer)
    const spawnHelper = vi.fn().mockReturnValueOnce(silent.helper).mockReturnValue(answering.helper)
    const snapshots: Array<PlaybackSnapshot | null> = []
    const service = new MacSpotifyService({ platform: 'darwin', spawnHelper, fetchCover: async () => null })
    service.start(snapshot => { snapshots.push(snapshot) })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(silent.kill).toHaveBeenCalled()
    expect(snapshots).toEqual([])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(spawnHelper).toHaveBeenCalledTimes(2)
    expect(snapshots.at(-1)?.track?.name).toBe('A Title')
    await service.close()
  })

  it('closes the process by closing its input, and asks nothing afterwards', async () => {
    const { service, requests, end, kill, announce } = started()
    await vi.advanceTimersByTimeAsync(0)
    requests.length = 0
    await service.close()
    expect(end).toHaveBeenCalled()
    expect(kill).not.toHaveBeenCalled()
    announce()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(requests).toEqual([])
    await expect(service.control('pause')).rejects.toThrow()
  })
})

describe('the script of the open process', () => {
  it('keeps its line ends as text for the script, not as breaks in it', () => {
    expect(MAC_HELPER_SOURCE).toContain("JSON.stringify(value) + '\\n'")
    expect(MAC_HELPER_SOURCE).toContain("buffer.indexOf('\\n')")
    expect(MAC_HELPER_SOURCE).toContain('Number(data.length) === 0')
  })

  // The script itself, run by the system: it must be valid and must end when its input closes.
  // No request is sent, so Spotify is never asked anything.
  it.runIf(process.platform === 'darwin')('ends by itself when its input closes', async () => {
    const helper = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_HELPER_SOURCE], { stdio: ['pipe', 'pipe', 'pipe'] })
    let errors = ''
    helper.stderr.on('data', chunk => { errors += String(chunk) })
    const exit = new Promise<number | null>(resolve => { helper.on('exit', code => resolve(code)) })
    helper.stdin.end()
    const code = await Promise.race([exit, new Promise<'still running'>(resolve => setTimeout(() => resolve('still running'), 8000))])
    if (code === 'still running') helper.kill()
    expect(errors).toBe('')
    expect(code).toBe(0)
  }, 15_000)
})
