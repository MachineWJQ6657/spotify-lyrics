import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WINDOWS_INSTALL_SCRIPT, WindowsUpdateInstaller, scriptArgument, scriptFolder, versionStrings, type WindowsUpdateInstallDependencies } from './windows-update-install'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
const folder = () => { const made = mkdtempSync(path.join(tmpdir(), 'syllable-install-test-')); folders.push(made); return made }

/** An installer whose view of the computer is given: an installed copy in a folder of its own, and what a fetched file says about itself. */
function setUp(options: { uninstaller?: boolean; writable?: boolean; stated?: { name: string; version: string } | null; relaunchArguments?: string[]; startFails?: boolean } = {}) {
  const directory = folder()
  const home = path.join(folder(), 'Programs', 'Syllable')
  const started: Array<{ directory: string; script: string; variables: Record<string, string>; logFile: string }> = []
  const dependencies: WindowsUpdateInstallDependencies = {
    programPath: path.join(home, 'Syllable.exe'), pid: 4242,
    relaunchArguments: relaunch => options.relaunchArguments ?? (relaunch === 'background' ? ['--syllable-autostart'] : []),
    exists: file => options.uninstaller !== false && file === path.join(home, 'Uninstall Syllable.exe'),
    writable: () => options.writable ?? true,
    describe: async () => options.stated === undefined ? { name: 'Syllable', version: '0.5.3' } : options.stated,
    startScript: (at, script, variables, logFile) => {
      if (options.startFails) throw new Error('no command processor')
      started.push({ directory: at, script, variables, logFile })
    }
  }
  const fetched = (version = '0.5.3') => { const file = path.join(directory, `Syllable-${version}-Setup.exe`); writeFileSync(file, `installer ${version}`); return file }
  const stage = (version: string) => { mkdirSync(path.join(directory, 'staged', version), { recursive: true }); writeFileSync(path.join(directory, 'staged', version, `Syllable-${version}-Setup.exe`), version) }
  return { installer: new WindowsUpdateInstaller(dependencies), directory, home, started, fetched, stage }
}

describe('whether a copy can replace itself', () => {
  it('can, when the installer put it in a folder the user may write to', () => {
    expect(setUp().installer.unsupportedReason()).toBeNull()
  })
  it('cannot, when it has no uninstaller beside it: a copy unpacked from the zip', () => {
    expect(setUp({ uninstaller: false }).installer.unsupportedReason()).toContain('not an installed copy')
  })
  it('cannot, when its folder cannot be written to: a copy installed for all users', () => {
    expect(setUp({ writable: false }).installer.unsupportedReason()).toContain('no permission')
  })
})

describe('what a program file says about itself', () => {
  const block = (pairs: Record<string, string>) => Buffer.concat(Object.entries(pairs).map(([key, value]) => Buffer.from(`\u0001${key}\0\0${value}\0\0`, 'utf16le')))
  it('is read from the version block', () => {
    const start = Buffer.concat([Buffer.alloc(512, 7), block({ FileVersion: '0.5.3', ProductName: 'Syllable', ProductVersion: '0.5.3' })])
    expect(versionStrings(start)).toEqual({ name: 'Syllable', version: '0.5.3' })
  })
  it('is nothing when the file has no such block', () => {
    expect(versionStrings(Buffer.from('a text file that is no program', 'utf16le'))).toBeNull()
    expect(versionStrings(block({ ProductName: 'Syllable' }))).toBeNull()
  })
})

describe('making a fetched installer ready', () => {
  it('keeps it as the one waiting, and removes an older one', async () => {
    const { installer, directory, fetched, stage } = setUp()
    stage('0.5.2')
    const file = fetched()
    await installer.prepare(file, '0.5.3', directory)
    expect(readdirSync(path.join(directory, 'staged'))).toEqual(['0.5.3'])
    expect(readFileSync(path.join(directory, 'staged', '0.5.3', 'Syllable-0.5.3-Setup.exe'), 'utf8')).toBe('installer 0.5.3')
    expect(existsSync(file)).toBe(false)
  })
  it.each([
    ['says nothing about itself', null, 'could not be read'],
    ['is another program', { name: 'Another', version: '0.5.3' }, 'is not Syllable'],
    ['is another version than the list named', { name: 'Syllable', version: '0.5.2' }, 'is not version 0.5.3']
  ])('refuses a file that %s, and keeps what was waiting', async (_what, stated, reason) => {
    const { installer, directory, fetched, stage } = setUp({ stated })
    stage('0.5.2')
    await expect(installer.prepare(fetched(), '0.5.3', directory)).rejects.toThrow(reason)
    expect(readdirSync(path.join(directory, 'staged'))).toEqual(['0.5.2'])
  })
})

describe('what is waiting at a start', () => {
  it('is the newest installer above the running version; older ones and unfinished fetches are removed', async () => {
    const { installer, directory, stage, fetched } = setUp()
    for (const version of ['0.5.2', '0.5.3', '0.5.10', 'not-a-version']) stage(version)
    mkdirSync(path.join(directory, 'staged', '0.6.0'), { recursive: true })
    fetched('0.5.11')
    writeFileSync(path.join(directory, 'Syllable-0.5.11-Setup.exe.part'), 'half')
    expect(await installer.pending(directory, '0.5.2')).toEqual({ version: '0.5.10' })
    expect(readdirSync(path.join(directory, 'staged'))).toEqual(['0.5.10'])
    expect(readdirSync(directory).filter(name => name !== 'staged')).toEqual([])
  })
  it('is nothing once the waiting version runs', async () => {
    const { installer, directory, stage } = setUp()
    stage('0.5.3')
    expect(await installer.pending(directory, '0.5.3')).toBeNull()
    expect(readdirSync(path.join(directory, 'staged'))).toEqual([])
  })
  it('is nothing in an empty or missing folder', async () => {
    const { installer, directory } = setUp()
    expect(await installer.pending(directory, '0.5.2')).toBeNull()
    expect(await installer.pending(path.join(directory, 'missing'), '0.5.2')).toBeNull()
  })
})

describe('installing', () => {
  it('starts the script with the running process, the installer, the folder and how to come back', async () => {
    const { installer, directory, home, started, stage } = setUp()
    stage('0.5.3')
    await installer.install(directory, '0.5.3', 'background')
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ directory, script: 'install.cmd', logFile: path.join(directory, 'install.log') })
    expect(started[0].variables).toEqual({
      SYLLABLE_UPDATE_PID: '4242',
      SYLLABLE_UPDATE_INSTALLER: path.join(directory, 'staged', '0.5.3', 'Syllable-0.5.3-Setup.exe'),
      SYLLABLE_UPDATE_FOLDER: home,
      SYLLABLE_UPDATE_PROGRAM: path.join(home, 'Syllable.exe'),
      SYLLABLE_UPDATE_RELAUNCH: 'background',
      SYLLABLE_UPDATE_ARGUMENTS: '--syllable-autostart'
    })
    expect(readFileSync(path.join(directory, 'install.cmd'), 'latin1')).toBe(WINDOWS_INSTALL_SCRIPT)
    expect(JSON.parse(readFileSync(path.join(directory, 'attempt.json'), 'utf8'))).toEqual({ version: '0.5.3' })
  })
  it('passes the arguments of a restart on, quoting one that holds a space', async () => {
    const { installer, directory, started, stage } = setUp({ relaunchArguments: ['--user-data-dir=D:\\a folder\\profile', '--syllable-hidden-test'] })
    stage('0.5.3')
    await installer.install(directory, '0.5.3', 'foreground')
    expect(started[0].variables.SYLLABLE_UPDATE_ARGUMENTS).toBe('"--user-data-dir=D:\\a folder\\profile" --syllable-hidden-test')
  })
  it('refuses a version that is not ready, and a copy that cannot replace itself', async () => {
    const { installer, directory, started } = setUp()
    await expect(installer.install(directory, '0.5.3', 'none')).rejects.toThrow('not ready')
    const portable = setUp({ uninstaller: false })
    portable.stage('0.5.3')
    await expect(portable.installer.install(portable.directory, '0.5.3', 'none')).rejects.toThrow('not an installed copy')
    expect(started).toEqual([])
    expect(portable.started).toEqual([])
  })
  it('forgets the attempt when the script could not be started', async () => {
    const { installer, directory, stage } = setUp({ startFails: true })
    stage('0.5.3')
    await expect(installer.install(directory, '0.5.3', 'foreground')).rejects.toThrow('no command processor')
    expect(existsSync(path.join(directory, 'attempt.json'))).toBe(false)
  })
})

describe('an installer that did not do its work', () => {
  it('is not run again by the app itself, only when the user asks', async () => {
    const { installer, directory, started, stage } = setUp()
    stage('0.5.3')
    await installer.install(directory, '0.5.3', 'background')
    // The next start is still the old version: the installer stays ready, the attempt stays written down.
    expect(await installer.pending(directory, '0.5.2')).toEqual({ version: '0.5.3' })
    await expect(installer.install(directory, '0.5.3', 'background')).rejects.toThrow('could not be installed')
    await expect(installer.install(directory, '0.5.3', 'none')).rejects.toThrow('could not be installed')
    expect(started).toHaveLength(1)
    await installer.install(directory, '0.5.3', 'foreground')
    expect(started).toHaveLength(2)
  })
  it('does not hold back a later version', async () => {
    const { installer, directory, started, stage } = setUp()
    stage('0.5.3')
    await installer.install(directory, '0.5.3', 'background')
    stage('0.5.4')
    expect(await installer.pending(directory, '0.5.2')).toEqual({ version: '0.5.4' })
    await installer.install(directory, '0.5.4', 'background')
    expect(started).toHaveLength(2)
  })
  it('is forgotten once the version tried is the one running', async () => {
    const { installer, directory, stage } = setUp()
    stage('0.5.3')
    await installer.install(directory, '0.5.3', 'background')
    expect(await installer.pending(directory, '0.5.3')).toBeNull()
    expect(existsSync(path.join(directory, 'attempt.json'))).toBe(false)
  })
})

describe('what the script is handed', () => {
  it('quotes an argument with a space, and doubles a backslash before the closing quote', () => {
    expect(scriptArgument('--syllable-autostart')).toBe('--syllable-autostart')
    expect(scriptArgument('--folder=C:\\a b\\')).toBe('"--folder=C:\\a b\\\\"')
    expect(scriptArgument('')).toBe('""')
  })
  it.each(['a"b', '100%', 'a&b', 'a|b', 'a>b', 'a^b', 'a!b', 'a\nb'])('refuses the argument %j', value => {
    expect(() => scriptArgument(value)).toThrow('cannot be started again')
  })
  it('marks the command line\'s own characters in a folder as plain', () => {
    expect(scriptFolder('C:\\Users\\name\\AppData\\Local\\Programs\\Syllable')).toBe('C:\\Users\\name\\AppData\\Local\\Programs\\Syllable')
    expect(scriptFolder('D:\\Tom & Co (new)\\Syllable')).toBe('D:\\Tom ^& Co ^(new^)\\Syllable')
    expect(() => scriptFolder('D:\\100%\\Syllable')).toThrow('cannot be handed')
  })
  it('is a script of plain characters with the line ends the command processor wants', () => {
    expect(/^[\x20-\x7e\r\n]+$/.test(WINDOWS_INSTALL_SCRIPT)).toBe(true)
    expect(WINDOWS_INSTALL_SCRIPT.split('\r\n').every(line => !line.includes('\n'))).toBe(true)
    // The folder comes last and unquoted: the installer reads everything after /D= as the folder.
    expect(WINDOWS_INSTALL_SCRIPT).toContain('/S --updated /D=%SYLLABLE_UPDATE_FOLDER%\r\n')
  })
})
