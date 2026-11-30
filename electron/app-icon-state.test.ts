import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseAppIcon, readAppIcon, writeAppIcon } from './app-icon-state'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
const folder = () => { const made = mkdtempSync(path.join(tmpdir(), 'syllable-icon-')); folders.push(made); return made }

describe('the chosen app icon, kept by the main process', () => {
  it('reads back what was written', async () => {
    const file = path.join(folder(), 'nested', 'app-icon.json')
    await writeAppIcon(file, 'green')
    expect(readAppIcon(file)).toBe('green')
    await writeAppIcon(file, 'light')
    expect(readAppIcon(file)).toBe('light')
  })

  it('is the dark tile without a file, and with one that cannot be read', () => {
    const file = path.join(folder(), 'app-icon.json')
    expect(readAppIcon(file)).toBe('dark')
    writeFileSync(file, '{ not json', 'utf8')
    expect(readAppIcon(file)).toBe('dark')
    expect(parseAppIcon('{"icon":"purple"}')).toBe('dark')
    expect(parseAppIcon('null')).toBe('dark')
  })
})
