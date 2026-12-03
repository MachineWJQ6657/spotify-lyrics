/**
 * Windows: keeps a fetched installer ready, and runs it in the place of the installed copy (see app-updater.ts).
 *
 * A release's installer (`Syllable-<version>-Setup.exe`, made by electron-builder with NSIS) replaces an installed
 * copy on its own: started with `/S` it shows nothing, takes the old files out and puts the new ones in, and keeps
 * the shortcuts and the settings as they are. The app only has to end first. So a small command script waits for
 * the running app to end, runs the installer on the folder the app is in, and starts the app again when asked.
 *
 * Only a copy the installer put in place for the current user is updated: it has its uninstaller beside the program
 * file and sits in a folder the user may write to. A copy unpacked from the zip has no uninstaller, and one
 * installed for every user of the computer would need the administrator's consent each time.
 *
 * Whether the installer did its work is seen at the next start, by the version that starts: the version tried is
 * written down before the script runs, and when a later start is still an older version, that version is not tried
 * again on the app's own initiative (the button on the settings page still does).
 *
 * Updates folder:
 *   staged/<version>/<name>-Setup.exe   an installer that is ready
 *   attempt.json                        the version whose installer was last started
 *   install.cmd, install.log            the script and what it reported
 */
import { spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, unlinkSync } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { UpdateInstaller, UpdateRelaunch } from './app-updater'
import { compareVersions } from './update-feed'

/**
 * Everything it works with comes in variables (SYLLABLE_UPDATE_…), so that the file itself is the same plain text
 * on every computer, whatever characters the folders' names hold.
 */
export const WINDOWS_INSTALL_SCRIPT = [
  '@echo off',
  'rem Replaces an installed Syllable with a newer version once the running one has ended.',
  'setlocal DisableDelayedExpansion',
  'echo %DATE% %TIME% waiting for %SYLLABLE_UPDATE_PID% to end',
  'set tries=0',
  ':wait',
  'tasklist /FI "PID eq %SYLLABLE_UPDATE_PID%" /NH 2>nul | find " %SYLLABLE_UPDATE_PID% " >nul',
  'if errorlevel 1 goto ended',
  'set /a tries+=1',
  'if %tries% gtr 40 goto stuck',
  'ping -n 2 127.0.0.1 >nul',
  'goto wait',
  ':stuck',
  'echo still running after 40 tries: nothing replaced',
  'exit /b 1',
  ':ended',
  'echo running the installer',
  // /D= names the folder to install into. It has to come last and cannot be quoted.
  '"%SYLLABLE_UPDATE_INSTALLER%" /S --updated /D=%SYLLABLE_UPDATE_FOLDER%',
  'echo the installer ended with %errorlevel%',
  'if "%SYLLABLE_UPDATE_RELAUNCH%"=="none" goto done',
  'if not exist "%SYLLABLE_UPDATE_PROGRAM%" goto missing',
  'start "" "%SYLLABLE_UPDATE_PROGRAM%" %SYLLABLE_UPDATE_ARGUMENTS%',
  'echo started again',
  'goto done',
  ':missing',
  'echo the program file is not there: nothing started',
  ':done',
  ''
].join('\r\n')

export interface WindowsUpdateInstallDependencies {
  /** The running program file, `…\Syllable\Syllable.exe`. */
  programPath: string
  /** The process the script waits for. */
  pid: number
  /** The arguments the app is started with again. */
  relaunchArguments(relaunch: UpdateRelaunch): string[]
  exists?: (file: string) => boolean
  /** Whether a file can be made in a folder. */
  writable?: (folder: string) => boolean
  /** The product name and version a program file states about itself, or null when it states none. */
  describe?: (file: string) => Promise<{ name: string; version: string } | null>
  startScript?: (directory: string, script: string, variables: Record<string, string>, logFile: string) => void
}

const VERSION = /^\d+(?:\.\d+){0,3}$/

function canWriteIn(folder: string) {
  const probe = path.join(folder, `.syllable-update-${process.pid}.tmp`)
  try { closeSync(openSync(probe, 'wx')); unlinkSync(probe); return true } catch { return false }
}

/**
 * Reads the name and version from a program file's version block. The block's texts are stored as UTF-16 at even
 * places, each name followed by its value, so they are found by reading the start of the file as UTF-16; an
 * installer keeps the block in its first megabyte, before the packed files.
 */
export function versionStrings(start: Buffer): { name: string; version: string } | null {
  const text = start.toString('utf16le')
  const value = (key: string) => new RegExp(`${key}\\0+([^\\0]{1,120})\\0`).exec(text)?.[1] ?? null
  const name = value('ProductName'), version = value('ProductVersion')
  return name && version ? { name, version } : null
}

async function describeProgram(file: string) {
  const handle = await open(file, 'r')
  try {
    const start = Buffer.alloc(4 * 1024 * 1024)
    const { bytesRead } = await handle.read(start, 0, start.length, 0)
    return versionStrings(start.subarray(0, bytesRead - bytesRead % 2))
  } finally { await handle.close() }
}

function startDetached(directory: string, script: string, variables: Record<string, string>, logFile: string) {
  const log = openSync(logFile, 'a')
  try {
    // Started in the updates folder under the script's own name: no folder name has to pass through the command
    // line. The folder is given with backslashes (the command processor does not find a script in a folder it was
    // handed with forward slashes) and the script with `.\` before its name, which runs whatever the search rules are.
    // Detached, so that it outlives the app it waits for; without a window of its own.
    spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', `.\\${script}`], {
      cwd: path.resolve(directory), detached: true, windowsHide: true, stdio: ['ignore', log, log], env: { ...process.env, ...variables }
    }).unref()
  } finally { closeSync(log) }
}

/** One argument as the script passes it on: quoted when it holds a space, refused when the command line would act on it. */
export function scriptArgument(value: string): string {
  if (/["%&|<>^!\r\n]/.test(value)) throw new Error('the app cannot be started again with these arguments')
  return value === '' || /\s/.test(value) ? `"${value}${value.endsWith('\\') ? '\\' : ''}"` : value
}

/** A folder as the script hands it to the installer, which takes it unquoted: the command line's own characters are marked as plain. */
export function scriptFolder(folder: string): string {
  if (/["%!\r\n]/.test(folder)) throw new Error('the folder of the installed copy cannot be handed to the installer')
  return folder.replace(/[&|<>^()]/g, '^$&')
}

export class WindowsUpdateInstaller implements UpdateInstaller {
  private readonly exists: NonNullable<WindowsUpdateInstallDependencies['exists']>
  private readonly writable: NonNullable<WindowsUpdateInstallDependencies['writable']>
  private readonly describe: NonNullable<WindowsUpdateInstallDependencies['describe']>
  private readonly startScript: NonNullable<WindowsUpdateInstallDependencies['startScript']>

  constructor(private readonly dependencies: WindowsUpdateInstallDependencies) {
    this.exists = dependencies.exists ?? existsSync
    this.writable = dependencies.writable ?? canWriteIn
    this.describe = dependencies.describe ?? describeProgram
    this.startScript = dependencies.startScript ?? startDetached
  }

  /** The program's name without `.exe`: the installer names its uninstaller and itself after it. */
  private productName() {
    return path.basename(this.dependencies.programPath).replace(/\.exe$/i, '')
  }

  private folder() {
    return path.dirname(this.dependencies.programPath)
  }

  unsupportedReason(): string | null {
    // The installer leaves its uninstaller beside the program file; the portable zip has none.
    if (!this.exists(path.join(this.folder(), `Uninstall ${this.productName()}.exe`))) return 'not an installed copy'
    if (!this.writable(this.folder())) return 'installed for all users: no permission to replace the installed copy'
    return null
  }

  private staged(directory: string, version?: string) {
    return version ? path.join(directory, 'staged', version) : path.join(directory, 'staged')
  }

  private async installerIn(folder: string): Promise<string | null> {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    const installers = entries.filter(entry => entry.isFile() && /-Setup\.exe$/i.test(entry.name))
    return installers.length === 1 ? path.join(folder, installers[0].name) : null
  }

  /** The version whose installer was started and has not been seen running since, or null. */
  private async attempted(directory: string): Promise<string | null> {
    try {
      const version = (JSON.parse(await readFile(path.join(directory, 'attempt.json'), 'utf8')) as { version?: unknown }).version
      return typeof version === 'string' && VERSION.test(version) ? version : null
    } catch { return null }
  }

  async pending(directory: string, currentVersion: string): Promise<{ version: string } | null> {
    // What an interrupted fetch left behind.
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      if (entry.isFile() && /\.(?:exe|part)$/i.test(entry.name)) await rm(path.join(directory, entry.name), { force: true })
    }
    // The version tried is running, or a later one: the installer did its work.
    const attempted = await this.attempted(directory)
    if (attempted && compareVersions(currentVersion, attempted) >= 0) await rm(path.join(directory, 'attempt.json'), { force: true })
    let newest: string | null = null
    const versions = (await readdir(this.staged(directory), { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory()).map(entry => entry.name)
    for (const version of versions) {
      const usable = VERSION.test(version) && compareVersions(version, currentVersion) > 0 && await this.installerIn(this.staged(directory, version)) !== null
      if (usable && (!newest || compareVersions(version, newest) > 0)) newest = version
    }
    for (const version of versions) if (version !== newest) await rm(this.staged(directory, version), { recursive: true, force: true })
    return newest ? { version: newest } : null
  }

  async prepare(file: string, version: string, directory: string): Promise<void> {
    // Its bytes were checked against the release's list. What it says about itself is checked here: a list that
    // names another program's installer, or another version's, is refused.
    const stated = await this.describe(file).catch(() => null)
    if (!stated) throw new Error('the fetched installer could not be read')
    if (stated.name !== this.productName()) throw new Error(`the fetched installer is not ${this.productName()}`)
    if (stated.version !== version) throw new Error(`the fetched installer is not version ${version}`)
    const folder = this.staged(directory, version)
    await rm(folder, { recursive: true, force: true })
    await mkdir(folder, { recursive: true })
    await rename(file, path.join(folder, path.basename(file)))
    // One installer waits at a time.
    for (const entry of await readdir(this.staged(directory)).catch(() => [])) {
      if (entry !== version) await rm(this.staged(directory, entry), { recursive: true, force: true })
    }
  }

  async install(directory: string, version: string, relaunch: UpdateRelaunch): Promise<void> {
    const reason = this.unsupportedReason()
    if (reason) throw new Error(reason)
    const installer = await this.installerIn(this.staged(directory, version))
    if (!installer) throw new Error(`version ${version} is not ready`)
    // An installer that did not do its work once is run again only when the user asks for it.
    if (relaunch !== 'foreground' && await this.attempted(directory) === version) throw new Error(`version ${version} could not be installed (install.log)`)
    const variables = {
      SYLLABLE_UPDATE_PID: String(this.dependencies.pid),
      SYLLABLE_UPDATE_INSTALLER: installer,
      SYLLABLE_UPDATE_FOLDER: scriptFolder(this.folder()),
      SYLLABLE_UPDATE_PROGRAM: this.dependencies.programPath,
      SYLLABLE_UPDATE_RELAUNCH: relaunch,
      SYLLABLE_UPDATE_ARGUMENTS: this.dependencies.relaunchArguments(relaunch).map(scriptArgument).join(' ')
    }
    await writeFile(path.join(directory, 'install.cmd'), WINDOWS_INSTALL_SCRIPT, 'latin1')
    await writeFile(path.join(directory, 'attempt.json'), JSON.stringify({ version }), 'utf8')
    try {
      this.startScript(directory, 'install.cmd', variables, path.join(directory, 'install.log'))
    } catch (error) {
      await rm(path.join(directory, 'attempt.json'), { force: true })
      throw error
    }
  }
}
