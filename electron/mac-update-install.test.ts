import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAC_INSTALL_SCRIPT, MacUpdateInstaller, type MacUpdateInstallDependencies } from './mac-update-install'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
const folder = () => { const made = mkdtempSync(path.join(tmpdir(), 'syllable-install-test-')); folders.push(made); return made }
const makeApp = (at: string, mark: string) => { mkdirSync(path.join(at, 'Contents'), { recursive: true }); writeFileSync(path.join(at, 'Contents', 'mark.txt'), mark) }
const markOf = (at: string) => readFileSync(path.join(at, 'Contents', 'mark.txt'), 'utf8')

/** An installer whose tools are stand-ins: unpacking makes an app folder, and the answers of the checks are given. */
function setUp(options: { signed?: boolean; identifier?: string; version?: string; bundles?: string[]; unpack?: boolean; bundlePath?: string | null; writable?: (file: string) => boolean } = {}) {
  const directory = folder()
  const started: Array<{ script: string; args: string[]; logFile: string }> = []
  const tools: string[] = []
  const dependencies: MacUpdateInstallDependencies = {
    bundlePath: options.bundlePath === undefined ? '/Applications/Syllable.app' : options.bundlePath,
    bundleIdentifier: 'studio.syllable.desktop', pid: 4242,
    relaunchArguments: relaunch => relaunch === 'background' ? ['--syllable-autostart'] : [],
    writable: options.writable ?? (() => true),
    startScript: (script, args, logFile) => { started.push({ script, args, logFile }) },
    run: async (command, args) => {
      // The system's rm, done here by Node (outside Electron it removes anything).
      if (command === '/bin/rm') { rmSync(args[1], { recursive: true, force: true }); return { ok: true, output: '' } }
      tools.push(path.basename(command))
      if (command.endsWith('ditto')) {
        if (options.unpack === false) return { ok: false, output: 'not a zip' }
        for (const name of options.bundles ?? ['Syllable.app']) makeApp(path.join(args[3], name), 'new')
        return { ok: true, output: '' }
      }
      if (command.endsWith('codesign')) return { ok: options.signed ?? true, output: '' }
      return { ok: true, output: JSON.stringify({ CFBundleIdentifier: options.identifier ?? 'studio.syllable.desktop', CFBundleShortVersionString: options.version ?? '0.5.2' }) }
    }
  }
  return { installer: new MacUpdateInstaller(dependencies), directory, started, tools }
}

describe('whether a copy can replace itself', () => {
  it('can, when it is an app bundle in a folder it may write to', () => {
    expect(setUp().installer.unsupportedReason()).toBeNull()
  })
  it.each([
    ['it does not run from a bundle', null, undefined, 'not an installed copy'],
    ['the system started it from a temporary copy', '/private/var/folders/ab/T/AppTranslocation/1234/d/Syllable.app', undefined, 'temporary copy'],
    ['its folder cannot be written to', '/Volumes/Syllable 0.5.1/Syllable.app', (file: string) => !file.startsWith('/Volumes/'), 'no permission']
  ])('cannot, when %s', (_what, bundlePath, writable, reason) => {
    expect(setUp({ bundlePath, writable }).installer.unsupportedReason()).toContain(reason)
  })
})

describe('making a fetched copy ready', () => {
  it('unpacks it, checks signature, identifier and version, and keeps it as the one waiting', async () => {
    const { installer, directory, tools } = setUp()
    mkdirSync(path.join(directory, 'staged', '0.5.1-old'), { recursive: true })
    await installer.prepare(path.join(directory, 'Syllable-0.5.2-mac-arm64.zip'), '0.5.2', directory)
    expect(tools).toEqual(['ditto', 'codesign', 'plutil'])
    expect(readdirSync(path.join(directory, 'staged'))).toEqual(['0.5.2'])
    expect(markOf(path.join(directory, 'staged', '0.5.2', 'Syllable.app'))).toBe('new')
    expect(await installer.pending(directory, '0.5.1')).toEqual({ version: '0.5.2' })
  })

  it.each([
    ['cannot be unpacked', { unpack: false }, 'could not be unpacked'],
    ['holds two apps', { bundles: ['Syllable.app', 'Other.app'] }, 'does not hold one app'],
    ['holds no app', { bundles: [] }, 'does not hold one app'],
    ['has a broken signature', { signed: false }, 'signature'],
    ['is another app', { identifier: 'com.example.other' }, 'is not Syllable'],
    ['is not the version the list named', { version: '0.5.1' }, 'is not version 0.5.2']
  ])('refuses a package that %s, and keeps nothing of it', async (_what, options, message) => {
    const { installer, directory } = setUp(options)
    await expect(installer.prepare(path.join(directory, 'package.zip'), '0.5.2', directory)).rejects.toThrow(message)
    expect(existsSync(path.join(directory, 'staged', '0.5.2'))).toBe(false)
    expect(await installer.pending(directory, '0.5.1')).toBeNull()
  })
})

describe('what waits from an earlier run', () => {
  it('is the newest ready copy above the running version; the rest is cleared away', async () => {
    const { installer, directory } = setUp()
    for (const version of ['0.5.1', '0.5.2', '0.5.3']) makeApp(path.join(directory, 'staged', version, 'Syllable.app'), version)
    mkdirSync(path.join(directory, 'staged', '0.5.4'), { recursive: true })
    makeApp(path.join(directory, 'previous.app'), 'old')
    writeFileSync(path.join(directory, 'Syllable-0.5.3-mac-arm64.zip.part'), 'half')
    writeFileSync(path.join(directory, 'install.log'), 'kept')
    expect(await installer.pending(directory, '0.5.1')).toEqual({ version: '0.5.3' })
    expect(readdirSync(path.join(directory, 'staged'))).toEqual(['0.5.3'])
    expect(readdirSync(directory).sort()).toEqual(['install.log', 'staged'])
  })

  it('is nothing once the waiting copy is the one running', async () => {
    const { installer, directory } = setUp()
    makeApp(path.join(directory, 'staged', '0.5.2', 'Syllable.app'), 'new')
    expect(await installer.pending(directory, '0.5.2')).toBeNull()
    expect(readdirSync(path.join(directory, 'staged'))).toEqual([])
  })
})

describe('installing', () => {
  it('starts the script with the process to wait for, both copies, and how to come back', async () => {
    const { installer, directory, started } = setUp()
    await installer.prepare(path.join(directory, 'package.zip'), '0.5.2', directory)
    await installer.install(directory, '0.5.2', 'background')
    expect(started).toHaveLength(1)
    expect(started[0].script).toBe(path.join(directory, 'install.sh'))
    expect(readFileSync(started[0].script, 'utf8')).toBe(MAC_INSTALL_SCRIPT)
    expect(started[0].args).toEqual(['4242', '/Applications/Syllable.app', path.join(directory, 'staged', '0.5.2', 'Syllable.app'), path.join(directory, 'previous.app'), 'background', '--syllable-autostart'])
    expect(started[0].logFile).toBe(path.join(directory, 'install.log'))
  })

  it('refuses a version that is not ready, and a copy that cannot be replaced', async () => {
    const { installer, directory, started } = setUp()
    await expect(installer.install(directory, '0.5.2', 'none')).rejects.toThrow('not ready')
    const fixed = setUp({ bundlePath: null })
    await expect(fixed.installer.install(fixed.directory, '0.5.2', 'none')).rejects.toThrow('not an installed copy')
    expect(started).toEqual([])
  })
})

// The script itself, run for real on two folders that stand for the installed copy and the new one.
describe.skipIf(process.platform === 'win32')('the script that replaces the app', () => {
  const endedPid = () => String(spawnSync('/bin/sh', ['-c', 'exit 0']).pid)
  const runScript = (args: string[]) => {
    const directory = folder()
    const script = path.join(directory, 'install.sh')
    writeFileSync(script, MAC_INSTALL_SCRIPT, { mode: 0o700 })
    return spawnSync('/bin/sh', [script, ...args], { encoding: 'utf8' })
  }

  it('puts the new copy in the place of the old one and clears both leftovers', () => {
    const place = folder()
    const target = path.join(place, 'Applications', 'Syllable.app'), staged = path.join(place, 'updates', 'staged', '0.5.2', 'Syllable.app'), previous = path.join(place, 'updates', 'previous.app')
    makeApp(target, 'old'); makeApp(staged, 'new'); makeApp(previous, 'older still')
    const result = runScript([endedPid(), target, staged, previous, 'none'])
    expect(result.stdout).toContain('replaced')
    expect(markOf(target)).toBe('new')
    expect(existsSync(staged)).toBe(false)
    expect(existsSync(previous)).toBe(false)
  })

  it('puts the old copy back when the new one cannot be put in place', () => {
    const place = folder()
    const target = path.join(place, 'Applications', 'Syllable.app'), previous = path.join(place, 'updates', 'previous.app')
    makeApp(target, 'old'); mkdirSync(path.dirname(previous), { recursive: true })
    const result = runScript([endedPid(), target, path.join(place, 'updates', 'staged', '0.5.2', 'Missing.app'), previous, 'none'])
    expect(result.stdout).toContain('the old one is put back')
    expect(markOf(target)).toBe('old')
    expect(existsSync(previous)).toBe(false)
  })

  it('waits for the running app, and replaces nothing while it has not ended', () => {
    const place = folder()
    const target = path.join(place, 'Syllable.app'), staged = path.join(place, 'staged', 'Syllable.app')
    makeApp(target, 'old'); makeApp(staged, 'new')
    // This test's own process stands for an app that does not end; the wait is shortened to a tenth.
    const directory = folder()
    const script = path.join(directory, 'install.sh')
    writeFileSync(script, MAC_INSTALL_SCRIPT.replace('-gt 300', '-gt 3'), { mode: 0o700 })
    const result = spawnSync('/bin/sh', [script, String(process.pid), target, staged, path.join(place, 'previous.app'), 'none'], { encoding: 'utf8' })
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('nothing replaced')
    expect(markOf(target)).toBe('old')
    expect(markOf(staged)).toBe('new')
  })

  it('is a script the shell accepts', () => {
    const directory = folder()
    const script = path.join(directory, 'install.sh')
    writeFileSync(script, MAC_INSTALL_SCRIPT)
    expect(() => execFileSync('/bin/sh', ['-n', script])).not.toThrow()
  })
})
