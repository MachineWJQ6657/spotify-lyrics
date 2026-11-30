import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AppUpdater, type UpdateInstaller, type UpdateRelaunch, type UpdateState } from './app-updater'

const PACKAGE = Buffer.from('a stand-in for the zip of a release, long enough to arrive in pieces. '.repeat(40))
const sha512 = (data: Buffer) => createHash('sha512').update(data).digest('base64')
const list = (version: string, data = PACKAGE, hash = sha512(data)) =>
  `version: ${version}\nfiles:\n  - url: Syllable-${version}-mac-arm64.zip\n    sha512: ${hash}\n    size: ${data.length}\n`

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

function setUp(options: { current?: string; pages?: Record<string, { status?: number; body: string | Buffer }>; pending?: string | null; unsupported?: string | null; prepare?: () => void; feedBase?: string } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'syllable-update-test-'))
  folders.push(directory)
  const asked: string[] = []
  const prepared: Array<{ version: string; bytes: Buffer }> = []
  const installed: Array<{ version: string; relaunch: UpdateRelaunch }> = []
  let pending = options.pending ?? null
  const installer: UpdateInstaller = {
    unsupportedReason: () => options.unsupported ?? null,
    pending: async () => pending ? { version: pending } : null,
    prepare: async (file, version) => { options.prepare?.(); prepared.push({ version, bytes: readFileSync(file) }); pending = version },
    install: async (_directory, version, relaunch) => { installed.push({ version, relaunch }) }
  }
  const pages = options.pages ?? {}
  const updater = new AppUpdater({
    currentVersion: options.current ?? '0.5.1', platform: 'darwin', arch: 'arm64', directory, installer, feedBase: options.feedBase,
    now: () => 1_000,
    fetch: async url => {
      asked.push(url)
      const page = pages[url]
      if (!page) return new Response('Not Found', { status: 404 })
      const body = typeof page.body === 'string' ? Buffer.from(page.body) : page.body
      // In pieces, as a real answer arrives.
      const stream = new ReadableStream<Uint8Array>({ start(controller) { for (let at = 0; at < body.length; at += 700) controller.enqueue(body.subarray(at, at + 700)); controller.close() } })
      return new Response(stream, { status: page.status ?? 200 })
    }
  })
  const seen: UpdateState[] = []
  updater.onChange(state => seen.push(state))
  return { updater, directory, asked, prepared, installed, seen }
}

const LIST_URL = 'https://github.com/MachineWJQ6657/spotify-lyrics/releases/latest/download/latest-mac.yml'
const packageUrl = (version: string) => `https://github.com/MachineWJQ6657/spotify-lyrics/releases/download/v${version}/Syllable-${version}-mac-arm64.zip`

describe('keeping the app up to date', () => {
  it('fetches a newer version, checks it against the list and makes it ready', async () => {
    const { updater, directory, asked, prepared, seen } = setUp({ pages: { [LIST_URL]: { body: list('0.5.2') }, [packageUrl('0.5.2')]: { body: PACKAGE } } })
    const state = await updater.check()
    expect(state).toMatchObject({ supported: true, phase: 'ready', version: '0.5.2', currentVersion: '0.5.1', checkedAtMs: 1_000 })
    expect(asked).toEqual([LIST_URL, packageUrl('0.5.2')])
    expect(prepared).toHaveLength(1)
    expect(prepared[0].version).toBe('0.5.2')
    expect(prepared[0].bytes.equals(PACKAGE)).toBe(true)
    expect(seen.map(entry => entry.phase)).toContain('downloading')
    expect(seen.filter(entry => entry.phase === 'downloading').at(-1)?.progress).toBeGreaterThan(.9)
    expect(updater.readyVersion()).toBe('0.5.2')
    // The fetched file does not stay behind.
    expect(readdirSync(directory)).toEqual([])
  })

  it.each([['the same version', '0.5.1'], ['an older version', '0.5.0']])('fetches nothing when the latest release is %s', async (_what, version) => {
    const { updater, asked, prepared } = setUp({ pages: { [LIST_URL]: { body: list(version) } } })
    expect(await updater.check()).toMatchObject({ phase: 'idle', checkedAtMs: 1_000 })
    expect(asked).toEqual([LIST_URL])
    expect(prepared).toEqual([])
    expect(updater.readyVersion()).toBeNull()
  })

  it('takes "no release yet" as nothing newer, not as a failure', async () => {
    const { updater } = setUp()
    expect(await updater.check()).toMatchObject({ phase: 'idle' })
  })

  it('refuses a package that does not match the list, and leaves nothing behind', async () => {
    const other = Buffer.from(PACKAGE.toString().replace('stand-in', 'changed!'))
    const { updater, directory, prepared } = setUp({ pages: { [LIST_URL]: { body: list('0.5.2') }, [packageUrl('0.5.2')]: { body: other } } })
    const state = await updater.check()
    expect(state.phase).toBe('error')
    expect(state.message).toContain('does not match')
    expect(prepared).toEqual([])
    expect(readdirSync(directory)).toEqual([])
  })

  it.each([
    ['longer', Buffer.concat([PACKAGE, Buffer.from('more')]), 'larger'],
    ['shorter', PACKAGE.subarray(0, PACKAGE.length - 10), 'smaller']
  ])('refuses a package %s than the list says', async (_what, body, word) => {
    const { updater, prepared } = setUp({ pages: { [LIST_URL]: { body: list('0.5.2') }, [packageUrl('0.5.2')]: { body } } })
    const state = await updater.check()
    expect(state).toMatchObject({ phase: 'error' })
    expect(state.message).toContain(word)
    expect(prepared).toEqual([])
  })

  it('reports a list it cannot read, a refused list and a missing package', async () => {
    expect((await setUp({ pages: { [LIST_URL]: { body: '<html>' } } }).updater.check()).message).toContain('could not be read')
    expect((await setUp({ pages: { [LIST_URL]: { status: 500, body: '' } } }).updater.check()).message).toContain('500')
    expect((await setUp({ pages: { [LIST_URL]: { body: list('0.5.2') } } }).updater.check()).message).toContain('404')
  })

  it('reports what the installer refuses, and can try again', async () => {
    let refuse = true
    const { updater } = setUp({ pages: { [LIST_URL]: { body: list('0.5.2') }, [packageUrl('0.5.2')]: { body: PACKAGE } }, prepare: () => { if (refuse) throw new Error('the fetched app is not Syllable') } })
    expect(await updater.check()).toMatchObject({ phase: 'error', message: 'the fetched app is not Syllable' })
    refuse = false
    expect(await updater.check()).toMatchObject({ phase: 'ready', version: '0.5.2' })
  })

  it('does not fetch again what is already ready, and replaces it only by something newer', async () => {
    const waiting = setUp({ pending: '0.5.2', pages: { [LIST_URL]: { body: list('0.5.2') } } })
    expect(await waiting.updater.check()).toMatchObject({ phase: 'ready', version: '0.5.2' })
    expect(waiting.asked).toEqual([LIST_URL])

    const newer = setUp({ pending: '0.5.2', pages: { [LIST_URL]: { body: list('0.5.3') }, [packageUrl('0.5.3')]: { body: PACKAGE } } })
    expect(await newer.updater.check()).toMatchObject({ phase: 'ready', version: '0.5.3' })
    expect(newer.prepared.map(entry => entry.version)).toEqual(['0.5.3'])
  })

  it('keeps what is ready when the releases cannot be reached', async () => {
    const { updater } = setUp({ pending: '0.5.2', pages: { [LIST_URL]: { status: 503, body: '' } } })
    expect(await updater.check()).toMatchObject({ phase: 'ready', version: '0.5.2' })
    expect(updater.state().message).toContain('503')
    expect(updater.readyVersion()).toBe('0.5.2')
  })

  it('gives one answer to checks made at the same time', async () => {
    const { updater, asked } = setUp({ pages: { [LIST_URL]: { body: list('0.5.2') }, [packageUrl('0.5.2')]: { body: PACKAGE } } })
    const [first, second] = await Promise.all([updater.check(), updater.check()])
    expect(first).toEqual(second)
    expect(asked).toHaveLength(2)
  })

  it('does nothing where the copy cannot replace itself', async () => {
    const { updater, asked } = setUp({ unsupported: 'not an installed copy', pages: { [LIST_URL]: { body: list('0.5.2') } } })
    expect(await updater.check()).toMatchObject({ supported: false, phase: 'idle' })
    expect(asked).toEqual([])
    expect(await updater.install('foreground')).toBe(false)
  })

  it('installs what is ready once, and stops checking after that', async () => {
    const { updater, installed, asked } = setUp({ pages: { [LIST_URL]: { body: list('0.5.2') }, [packageUrl('0.5.2')]: { body: PACKAGE } } })
    expect(await updater.install('background')).toBe(false)
    await updater.check()
    expect(await updater.install('background')).toBe(true)
    expect(installed).toEqual([{ version: '0.5.2', relaunch: 'background' }])
    expect(await updater.install('foreground')).toBe(false)
    expect(updater.readyVersion()).toBeNull()
    const before = asked.length
    await updater.check()
    expect(asked).toHaveLength(before)
  })

  it('reads list and package from a test folder when one is given', async () => {
    const base = 'http://127.0.0.1:9/feed/'
    const { updater, asked } = setUp({ feedBase: base, pages: { [`${base}latest-mac.yml`]: { body: list('0.5.2') }, [`${base}Syllable-0.5.2-mac-arm64.zip`]: { body: PACKAGE } } })
    expect(await updater.check()).toMatchObject({ phase: 'ready', version: '0.5.2' })
    expect(asked).toEqual([`${base}latest-mac.yml`, `${base}Syllable-0.5.2-mac-arm64.zip`])
    expect(existsSync(base)).toBe(false)
  })
})
