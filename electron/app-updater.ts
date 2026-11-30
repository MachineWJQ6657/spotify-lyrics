/**
 * Keeps an installed Syllable up to date from the releases on GitHub (update-feed.ts).
 *
 * This part is the same on every system: ask for the latest release's list, fetch the package when the list names a
 * higher version, check it against the list, and hand it to the system's installer to be made ready. What "made
 * ready" and "installed" mean belongs to the installer (mac-update-install.ts on macOS).
 *
 * A package that is ready stays ready across restarts: the installer keeps it in the updates folder and reports it
 * at the next start, so nothing is fetched twice.
 */
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { compareVersions, manifestName, manifestUrl, parseUpdateManifest, releaseFileUrl, updateFileFor, type UpdateFile } from './update-feed'

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'ready' | 'error'
export interface UpdateState {
  /** False where this copy cannot replace itself (not installed, or a system without an installer yet). */
  supported: boolean
  phase: UpdatePhase
  currentVersion: string
  /** The version being fetched or ready to install. */
  version?: string
  /** While fetching: how much has arrived, 0 to 1. */
  progress?: number
  /** When the releases were last asked, on this computer's clock. */
  checkedAtMs?: number
  /** Why the last check failed. */
  message?: string
}

/** How the app comes back after installing: not at all, in front, or quietly without its main window. */
export type UpdateRelaunch = 'none' | 'foreground' | 'background'

/** The part that belongs to one system. */
export interface UpdateInstaller {
  /** Null when this copy can replace itself, else the reason it cannot. */
  unsupportedReason(): string | null
  /** A package made ready earlier and still waiting, or null. Removes what is left of older ones. */
  pending(directory: string, currentVersion: string): Promise<{ version: string } | null>
  /** Unpacks and checks a fetched package. Rejects when it is not this app in the version named. */
  prepare(file: string, version: string, directory: string): Promise<void>
  /** Starts the replacement, which takes place once this process has ended. The caller quits after it. */
  install(directory: string, version: string, relaunch: UpdateRelaunch): Promise<void>
}

export interface AppUpdaterDependencies {
  currentVersion: string
  platform: NodeJS.Platform
  arch: string
  /** A folder of the app's own, for the fetched package and the one made ready. */
  directory: string
  installer: UpdateInstaller
  fetch: (url: string) => Promise<Response>
  /** A test instance reads its list and packages from here (a folder address ending in `/`) instead of GitHub. */
  feedBase?: string
  now?: () => number
  log?: (line: string) => void
}

/** A package larger than this is not fetched: twice the size of the largest package there has been. */
export const UPDATE_MAX_BYTES = 400 * 1024 * 1024

export class AppUpdater {
  private current: UpdateState
  private readonly listeners = new Set<(state: UpdateState) => void>()
  private running: Promise<UpdateState> | null = null
  private installing = false
  private waiting: string | null = null
  private readonly now: () => number
  private readonly log: (line: string) => void

  constructor(private readonly dependencies: AppUpdaterDependencies) {
    this.now = dependencies.now ?? Date.now
    this.log = dependencies.log ?? (() => undefined)
    const reason = manifestUrl(dependencies.platform) ? dependencies.installer.unsupportedReason() : 'no releases for this system'
    this.current = { supported: reason === null, phase: 'idle', currentVersion: dependencies.currentVersion }
    this.log(`update: ${reason === null ? 'supported' : `not supported (${reason})`}; version=${dependencies.currentVersion}`)
  }

  state(): UpdateState { return { ...this.current } }

  onChange(listener: (state: UpdateState) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private set(next: Partial<UpdateState> & { phase: UpdatePhase }) {
    const { supported, currentVersion, checkedAtMs } = this.current
    this.current = { supported, currentVersion, checkedAtMs, ...next }
    for (const listener of this.listeners) listener(this.state())
  }

  private url(name: string, version?: string) {
    if (this.dependencies.feedBase) return new URL(name, this.dependencies.feedBase).toString()
    return version ? releaseFileUrl(version, name) : manifestUrl(this.dependencies.platform)!
  }

  /**
   * Asks the releases once and, when there is a newer version, fetches it and makes it ready. Calls made while one
   * is under way get the same answer. Never rejects: a failure is a state.
   */
  check(): Promise<UpdateState> {
    if (!this.current.supported || this.installing) return Promise.resolve(this.state())
    this.running ??= this.run().catch(error => {
      const message = error instanceof Error ? error.message : String(error)
      this.log(`update: failed: ${message}`)
      // A copy made ready earlier stays ready when the releases cannot be reached.
      this.set(this.waiting ? { phase: 'ready', version: this.waiting, message } : { phase: 'error', message })
      return this.state()
    }).finally(() => { this.running = null })
    return this.running
  }

  private async run(): Promise<UpdateState> {
    const { directory, installer, currentVersion, platform, arch } = this.dependencies
    await mkdir(directory, { recursive: true })
    const waiting = await installer.pending(directory, currentVersion)
    this.waiting = waiting?.version ?? null
    if (waiting && this.current.phase !== 'ready') this.set({ phase: 'ready', version: waiting.version })
    if (this.current.phase !== 'ready') this.set({ phase: 'checking' })

    const response = await this.dependencies.fetch(this.url(manifestName(platform)!))
    this.current.checkedAtMs = this.now()
    // No release yet, or a release without packages for this system: nothing newer, and not a failure.
    if (response.status === 404) return this.settle(waiting, 'no list published')
    if (!response.ok) throw new Error(`the release list answered ${response.status}`)
    const manifest = parseUpdateManifest(await response.text())
    if (!manifest) throw new Error('the release list could not be read')
    if (compareVersions(manifest.version, currentVersion) <= 0) return this.settle(waiting, `latest=${manifest.version}`)
    if (waiting && compareVersions(manifest.version, waiting.version) <= 0) return this.settle(waiting, `latest=${manifest.version} is ready`)
    const file = updateFileFor(manifest, platform, arch)
    if (!file) return this.settle(waiting, `latest=${manifest.version} has no package for ${platform}-${arch}`)
    if (file.size > UPDATE_MAX_BYTES) throw new Error(`the package of ${manifest.version} is larger than expected`)

    this.log(`update: fetching ${file.name} (${file.size} bytes)`)
    this.set({ phase: 'downloading', version: manifest.version, progress: 0 })
    const fetched = await this.download(file, manifest.version)
    try { await installer.prepare(fetched, manifest.version, directory) }
    finally { await rm(fetched, { force: true }) }
    this.waiting = manifest.version
    this.log(`update: ${manifest.version} is ready`)
    this.set({ phase: 'ready', version: manifest.version })
    return this.state()
  }

  private settle(waiting: { version: string } | null, why: string): UpdateState {
    this.log(`update: nothing to fetch (${why})`)
    this.set(waiting ? { phase: 'ready', version: waiting.version } : { phase: 'idle' })
    return this.state()
  }

  /** Fetches one package into the updates folder and checks its size and SHA-512 against the list. */
  private async download(file: UpdateFile, version: string): Promise<string> {
    const target = path.join(this.dependencies.directory, file.name)
    const partial = `${target}.part`
    const response = await this.dependencies.fetch(this.url(file.name, version))
    if (!response.ok || !response.body) throw new Error(`the package answered ${response.status}`)
    const hash = createHash('sha512')
    const output = createWriteStream(partial)
    let received = 0, lastShown = 0
    try {
      const reader = response.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.byteLength
        if (received > file.size) throw new Error('the package is larger than the list says')
        hash.update(value)
        if (!output.write(value)) await new Promise<void>(resolve => output.once('drain', resolve))
        const progress = received / file.size
        if (progress - lastShown >= .01) { lastShown = progress; this.set({ phase: 'downloading', version, progress }) }
      }
      await new Promise<void>((resolve, reject) => output.end((error?: Error | null) => error ? reject(error) : resolve()))
      if ((await stat(partial)).size !== file.size) throw new Error('the package is smaller than the list says')
      if (hash.digest('base64') !== file.sha512) throw new Error('the package does not match the list')
      await rename(partial, target)
      return target
    } catch (error) {
      output.destroy()
      await rm(partial, { force: true })
      throw error
    }
  }

  /** The version ready to install, or null. */
  readyVersion(): string | null {
    return this.current.supported && this.current.phase === 'ready' && !this.installing ? this.current.version ?? null : null
  }

  /**
   * Starts installing the version that is ready. Resolves true when the replacement has been started: the caller
   * must then quit, since it takes place when this process has ended. Asked a second time, it answers false.
   */
  async install(relaunch: UpdateRelaunch): Promise<boolean> {
    const version = this.readyVersion()
    if (!version) return false
    this.installing = true
    try {
      await this.dependencies.installer.install(this.dependencies.directory, version, relaunch)
      this.log(`update: installing ${version}; relaunch=${relaunch}`)
      return true
    } catch (error) {
      this.installing = false
      const message = error instanceof Error ? error.message : String(error)
      this.log(`update: install failed: ${message}`)
      this.set({ phase: 'error', message })
      return false
    }
  }
}
