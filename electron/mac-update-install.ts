/**
 * macOS: makes a fetched Syllable ready, and puts it in the place of the installed one (see app-updater.ts).
 *
 * The system's own way of updating an app refuses a copy without a Developer ID, and Syllable has none. So the app
 * replaces itself: the zip of a release is unpacked into the updates folder and checked there (a whole signature,
 * this app's identifier, the version the release list named), and a small shell script waits for the running app to
 * end, moves the old copy out, moves the new one in, and starts it again when asked. If the new copy cannot be put
 * in place the old one is put back.
 *
 * Updates folder:
 *   staged/<version>/<Name>.app   a copy that is ready
 *   previous.app                  the old copy while the script works
 *   install.sh, install.log       the script and what it reported
 */
import { execFile, spawn } from 'node:child_process'
import { accessSync, closeSync, constants, openSync } from 'node:fs'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { UpdateInstaller, UpdateRelaunch } from './app-updater'
import { compareVersions } from './update-feed'

export const MAC_INSTALL_SCRIPT = String.raw`#!/bin/sh
# Replaces an installed Syllable with a newer copy once the running one has ended.
#   install.sh <pid> <installed app> <new app> <place for the old one> <none|foreground|background> [arguments]
pid=$1; target=$2; staged=$3; previous=$4; relaunch=$5
shift 5
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) waiting for $pid to end"
tries=0
while kill -0 "$pid" 2>/dev/null; do
  tries=$((tries + 1))
  if [ "$tries" -gt 300 ]; then echo "still running after 30 s: nothing replaced"; exit 1; fi
  sleep 0.1
done
rm -rf "$previous"
if mv "$target" "$previous"; then
  if mv "$staged" "$target" 2>/dev/null || /usr/bin/ditto "$staged" "$target"; then
    echo "replaced"
    rm -rf "$previous" "$staged"
  else
    echo "could not put the new copy in place: the old one is put back"
    rm -rf "$target"
    mv "$previous" "$target"
  fi
else
  echo "could not move the installed copy: nothing replaced"
fi
case "$relaunch" in
  foreground) /usr/bin/open "$target" --args "$@" ;;
  background) /usr/bin/open -g "$target" --args "$@" ;;
esac
`

export interface MacUpdateInstallDependencies {
  /** The installed bundle, `…/Syllable.app`, or null when the app does not run from a bundle of its own. */
  bundlePath: string | null
  /** The identifier a fetched copy must carry (CFBundleIdentifier). */
  bundleIdentifier: string
  /** The process the script waits for. */
  pid: number
  /** The arguments the app is started with again. */
  relaunchArguments(relaunch: UpdateRelaunch): string[]
  run?: (command: string, args: string[]) => Promise<{ ok: boolean; output: string }>
  startScript?: (script: string, args: string[], logFile: string) => void
  writable?: (file: string) => boolean
}

const runTool = (command: string, args: string[]) => new Promise<{ ok: boolean; output: string }>(resolve => {
  execFile(command, args, { maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ ok: !error, output: `${stdout}${stderr}` }))
})

function startDetached(script: string, args: string[], logFile: string) {
  const log = openSync(logFile, 'a')
  try {
    // Its own session, so that it outlives the app it waits for.
    spawn('/bin/sh', [script, ...args], { detached: true, stdio: ['ignore', log, log] }).unref()
  } finally { closeSync(log) }
}

const canWrite = (file: string) => {
  try { accessSync(file, constants.W_OK); return true } catch { return false }
}

export class MacUpdateInstaller implements UpdateInstaller {
  private readonly run: NonNullable<MacUpdateInstallDependencies['run']>
  private readonly startScript: NonNullable<MacUpdateInstallDependencies['startScript']>
  private readonly writable: NonNullable<MacUpdateInstallDependencies['writable']>

  constructor(private readonly dependencies: MacUpdateInstallDependencies) {
    this.run = dependencies.run ?? runTool
    this.startScript = dependencies.startScript ?? startDetached
    this.writable = dependencies.writable ?? canWrite
  }

  unsupportedReason(): string | null {
    const bundle = this.dependencies.bundlePath
    if (!bundle || !bundle.endsWith('.app')) return 'not an installed copy'
    // A downloaded app started from where it was unpacked runs from a read-only copy the system made.
    if (bundle.includes('/AppTranslocation/')) return 'started from a temporary copy; move the app to Applications'
    if (!this.writable(bundle) || !this.writable(path.dirname(bundle))) return 'no permission to replace the installed copy'
    return null
  }

  /**
   * Removes a file or a folder with all it holds. Done by the system's `rm`, not by Node's: inside Electron, Node's
   * file functions take an `app.asar` for a folder and cannot remove an app bundle.
   */
  private async remove(target: string) {
    await this.run('/bin/rm', ['-rf', target])
  }

  private staged(directory: string, version?: string) {
    return version ? path.join(directory, 'staged', version) : path.join(directory, 'staged')
  }

  private async bundleIn(folder: string): Promise<string | null> {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    const bundles = entries.filter(entry => entry.isDirectory() && entry.name.endsWith('.app'))
    return bundles.length === 1 ? path.join(folder, bundles[0].name) : null
  }

  async pending(directory: string, currentVersion: string): Promise<{ version: string } | null> {
    // What an interrupted fetch or replacement left behind.
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      if (entry.name === 'previous.app' || /\.(?:zip|part)$/.test(entry.name)) await this.remove(path.join(directory, entry.name))
    }
    let newest: string | null = null
    const versions = (await readdir(this.staged(directory), { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory()).map(entry => entry.name)
    for (const version of versions) {
      const usable = /^\d+(?:\.\d+){0,3}$/.test(version) && compareVersions(version, currentVersion) > 0 && await this.bundleIn(this.staged(directory, version)) !== null
      if (usable && (!newest || compareVersions(version, newest) > 0)) newest = version
    }
    for (const version of versions) if (version !== newest) await this.remove(this.staged(directory, version))
    return newest ? { version: newest } : null
  }

  async prepare(file: string, version: string, directory: string): Promise<void> {
    const folder = this.staged(directory, version)
    await this.remove(folder)
    await mkdir(folder, { recursive: true })
    try {
      const unpacked = await this.run('/usr/bin/ditto', ['-x', '-k', file, folder])
      if (!unpacked.ok) throw new Error('the package could not be unpacked')
      const bundle = await this.bundleIn(folder)
      if (!bundle) throw new Error('the package does not hold one app')
      const signed = await this.run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle])
      if (!signed.ok) throw new Error('the fetched app is damaged: its signature does not hold')
      const described = await this.run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')])
      let info: { CFBundleIdentifier?: unknown; CFBundleShortVersionString?: unknown } = {}
      try { info = described.ok ? JSON.parse(described.output) : {} } catch { /* refused below */ }
      if (info.CFBundleIdentifier !== this.dependencies.bundleIdentifier) throw new Error('the fetched app is not Syllable')
      if (info.CFBundleShortVersionString !== version) throw new Error(`the fetched app is not version ${version}`)
    } catch (error) {
      await this.remove(folder)
      throw error
    }
    // One copy waits at a time.
    for (const entry of await readdir(this.staged(directory)).catch(() => [])) {
      if (entry !== version) await this.remove(this.staged(directory, entry))
    }
  }

  async install(directory: string, version: string, relaunch: UpdateRelaunch): Promise<void> {
    const reason = this.unsupportedReason()
    if (reason) throw new Error(reason)
    const staged = await this.bundleIn(this.staged(directory, version))
    if (!staged) throw new Error(`version ${version} is not ready`)
    const script = path.join(directory, 'install.sh')
    await writeFile(script, MAC_INSTALL_SCRIPT, { mode: 0o700 })
    this.startScript(script, [
      String(this.dependencies.pid), this.dependencies.bundlePath!, staged, path.join(directory, 'previous.app'), relaunch,
      ...this.dependencies.relaunchArguments(relaunch)
    ], path.join(directory, 'install.log'))
  }
}
