import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalSpotifyService } from './local-spotify'

const captured = vi.hoisted(() => ({ sources: [] as string[] }))
vi.mock('node:worker_threads', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  return { Worker: class extends Emitter {
    constructor(source: string) { super(); captured.sources.push(source) }
    // close() asks the worker to stop its native thread; this host stub exits instead.
    postMessage(message: { type?: string }) { if (message?.type === 'shutdown') queueMicrotask(() => this.emit('exit', 0)) }
    terminate() { return Promise.resolve(0) }
  } }
})
// libspotifyctl is an optional dependency that installs only on Windows. The Worker body under
// test never loads it: the fixture below hands it stand-ins. Where the package is absent, its
// path lookup gets a stand-in too, so the body is still generated; where it is installed, the
// real lookup runs.
vi.mock('node:module', async importOriginal => {
  const actual = await importOriginal<typeof import('node:module')>()
  return { ...actual, createRequire: (from: string | URL) => {
    const real = actual.createRequire(from)
    const resolve = Object.assign((id: string, options?: { paths?: string[] }) => {
      try { return real.resolve(id, options) } catch (error) {
        if (id === 'libspotifyctl') return 'libspotifyctl-not-installed/index.js'
        throw error
      }
    }, { paths: real.resolve.paths })
    return Object.assign((id: string) => real(id), real, { resolve })
  } }
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); captured.sources.length = 0 })

// Execute the ACTUAL generated Worker body with only native bindings replaced.
// This catches timer/wiring regressions that a pure deadline helper test cannot.
function workerFixture() {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  const service = new LocalSpotifyService()
  // Bypass only start()'s host-platform gate: native bindings are mocked, so
  // this pure generated-Worker regression is useful on non-Windows CI too.
  ;(service as unknown as { spawnWorker(): void }).spawnWorker()
  expect(captured.sources).toHaveLength(1)
  const port = new EventEmitter() as EventEmitter & { postMessage(message: unknown): void }
  const messages: Array<{ type: string; state?: { title: string; positionMs: number; durationMs: number; nativeBoundaryResetConfirmed?: boolean } }> = []
  port.postMessage = message => { messages.push(message as typeof messages[number]) }
  let raw = { title: '晴る', artist: 'ヨルシカ', album: '晴る', positionMs: 14350, durationMs: 276701, statusName: 'PLAYING' }
  let client!: EventEmitter
  const nativeCalls: string[] = []
  class Client extends EventEmitter {
    _handle = { native: true }
    constructor() { super(); client = this }
    start() {}
    latestState() { return raw }
    close() { nativeCalls.push('close') }
  }
  const nativeStop = Object.assign(() => true, { async: (handle: unknown, done: (error: unknown) => void) => {
    nativeCalls.push(handle ? 'stop-async' : 'stop-async-without-handle')
    setTimeout(() => { nativeCalls.push('stopped'); done(null) }, 30)
  } })
  runInNewContext(captured.sources.at(-1)!, {
    require: (name: string) => {
      if (name === 'node:worker_threads') return { parentPort: port, workerData: { modulePath: 'native-client', koffiPath: 'native-koffi' } }
      if (name === 'node:perf_hooks') return { performance: { now: () => Date.now() } }
      if (name === 'native-client') return { SpotifyClient: Client }
      if (name === 'native-koffi') return { load: () => ({ func: (signature: string) => signature.includes('spotifyctl_stop') ? nativeStop : () => true }) }
      if (name === 'node:path') return { join: (...parts: string[]) => parts.join('/'), dirname: (value: string) => value.split('/').slice(0, -1).join('/') || '.' }
      throw new Error(`Unexpected native Worker dependency: ${name}`)
    }, Date, Buffer, setTimeout, clearTimeout, setInterval, clearInterval,
  })
  vi.advanceTimersByTime(5000)
  const emit = (patch: Partial<typeof raw>) => { raw = { ...raw, ...patch }; client.emit('stateChanged', raw) }
  emit({ positionMs: 19350 })
  messages.length = 0
  return { emit, messages, service, port, nativeCalls, client: () => client }
}

describe('native Worker shutdown', () => {
  it('stops the native event thread asynchronously before unregistering callbacks and freeing the client', async () => {
    const { port, messages, nativeCalls, client, service } = workerFixture()
    port.emit('message', { type: 'shutdown' })
    // Off the JS thread: nothing closed yet, and the poll timer no longer publishes.
    expect(nativeCalls).toEqual(['stop-async'])
    expect(client().listenerCount('stateChanged')).toBe(0)
    vi.advanceTimersByTime(29)
    expect(nativeCalls).toEqual(['stop-async'])
    vi.advanceTimersByTime(1)
    expect(nativeCalls).toEqual(['stop-async', 'stopped'])
    expect(messages.some(message => message.type === 'shutdown-done')).toBe(false)
    vi.advanceTimersByTime(20)
    expect(nativeCalls).toEqual(['stop-async', 'stopped', 'close'])
    expect(messages.filter(message => message.type === 'shutdown-done')).toHaveLength(1)
    messages.length = 0
    vi.advanceTimersByTime(5000)
    expect(messages.filter(message => message.type === 'state')).toHaveLength(0)
    // A second request and later commands are ignored, not run against a freed client.
    port.emit('message', { type: 'shutdown' })
    port.emit('message', { type: 'command', command: 'next', requestId: 7 })
    expect(nativeCalls.filter(call => call === 'stop-async')).toHaveLength(1)
    expect(messages.filter(message => message.type === 'response')).toHaveLength(0)
    await service.close()
  })
})

describe('native boundary Worker timer', () => {
  it('releases a persistent zero within250 ms even without another native event, with no added lag', async () => {
    const { emit, messages, service } = workerFixture()
    emit({ positionMs: 0, durationMs: 218000 })
    vi.advanceTimersByTime(249)
    expect(messages.filter(message => message.type === 'state')).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(messages.filter(message => message.type === 'state')).toEqual([{
      type: 'state', state: expect.objectContaining({ title: '晴る', positionMs: 250, durationMs: 218000, nativeBoundaryResetConfirmed: true }),
    }])
    await service.close()
  })

  it('cancels the pending outgoing zero when the replacement title arrives1 ms later', async () => {
    const { emit, messages, service } = workerFixture()
    emit({ positionMs: 0, durationMs: 218000 })
    vi.advanceTimersByTime(1)
    emit({ title: '春ひさぎ', album: '盗作' })
    expect(messages.filter(message => message.type === 'state')[0].state).toMatchObject({ title: '春ひさぎ', positionMs: 0 })
    vi.advanceTimersByTime(250)
    expect(messages.filter(message => message.type === 'state').some(message => message.state?.title === '晴る')).toBe(false)
    await service.close()
  })

  it('never quarantines a real same-duration seek to zero', async () => {
    const { emit, messages, service } = workerFixture()
    emit({ positionMs: 0 })
    expect(messages.filter(message => message.type === 'state')[0].state).toMatchObject({ title: '晴る', positionMs: 0 })
    expect(messages.filter(message => message.type === 'state')[0].state?.nativeBoundaryResetConfirmed).toBeUndefined()
    await service.close()
  })
})
