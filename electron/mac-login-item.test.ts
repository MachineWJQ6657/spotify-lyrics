import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAC_LOGIN_LABEL, MacLoginItem, macLoginItemPlist } from './mac-login-item'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
const setUp = (program = '/Applications/Syllable.app/Contents/MacOS/Syllable') => {
  const home = mkdtempSync(path.join(tmpdir(), 'syllable-login-test-'))
  folders.push(home)
  const directory = path.join(home, 'Library', 'LaunchAgents')
  return { directory, file: path.join(directory, `${MAC_LOGIN_LABEL}.plist`), item: new MacLoginItem(directory, program, ['--syllable-autostart']) }
}

describe('start at login on macOS', () => {
  it('is off until it is turned on, and off again when turned off', () => {
    const { item, file } = setUp()
    expect(item.enabled()).toBe(false)
    item.set(true)
    expect(item.enabled()).toBe(true)
    expect(readFileSync(file, 'utf8')).toContain('<string>--syllable-autostart</string>')
    item.set(false)
    expect(item.enabled()).toBe(false)
    expect(existsSync(file)).toBe(false)
    item.set(false)
  })

  it('names the program and its arguments, with signs of the markup written out', () => {
    const text = macLoginItemPlist('/Applications/R&D <test>/Syllable.app/Contents/MacOS/Syllable', ['--syllable-autostart'])
    expect(text).toContain('<string>/Applications/R&amp;D &lt;test&gt;/Syllable.app/Contents/MacOS/Syllable</string>')
    expect(text).toContain(`<string>${MAC_LOGIN_LABEL}</string>`)
    expect(text).toContain('<key>RunAtLoad</key>\n  <true/>')
  })

  it('points an agent written by a copy in another place at this copy, and makes none by itself', () => {
    const { directory, file, item } = setUp('/Applications/Syllable.app/Contents/MacOS/Syllable')
    item.refresh()
    expect(existsSync(file)).toBe(false)
    new MacLoginItem(directory, '/Users/someone/Downloads/Syllable.app/Contents/MacOS/Syllable', ['--syllable-autostart']).set(true)
    expect(item.enabled()).toBe(true)
    item.refresh()
    expect(readFileSync(file, 'utf8')).toBe(macLoginItemPlist('/Applications/Syllable.app/Contents/MacOS/Syllable', ['--syllable-autostart']))
  })

  it.skipIf(process.platform !== 'darwin')('is a description macOS accepts', () => {
    const { file, item } = setUp('/Applications/R&D/Syllable.app/Contents/MacOS/Syllable')
    item.set(true)
    const checked = spawnSync('/usr/bin/plutil', ['-lint', file], { encoding: 'utf8' })
    expect(checked.stdout).toContain('OK')
    const read = spawnSync('/usr/bin/plutil', ['-extract', 'ProgramArguments.0', 'raw', file], { encoding: 'utf8' })
    expect(read.stdout.trim()).toBe('/Applications/R&D/Syllable.app/Contents/MacOS/Syllable')
    writeFileSync(file, 'not a description')
    expect(spawnSync('/usr/bin/plutil', ['-lint', file]).status).not.toBe(0)
  })
})
