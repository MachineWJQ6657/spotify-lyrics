import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { APP_ICONS, APP_ICON_TONES, appIconFile, appIconOf } from './app-icon'

describe('the app icon', () => {
  it('is the dark tile unless another was chosen', () => {
    expect(appIconOf(undefined)).toBe('dark')
    expect(appIconOf('blue')).toBe('dark')
    expect(appIconOf('light')).toBe('light')
    expect(appIconOf('green')).toBe('green')
  })

  it('names the files the build keeps for each colouring', () => {
    expect(appIconFile('dark', 'ico')).toBe('icon.ico')
    expect(appIconFile('light', 'ico')).toBe('icon-light.ico')
    expect(appIconFile('green', 'png')).toBe('icon-green.png')
  })

  it('has every file drawn, with all the sizes Windows asks for', () => {
    for (const icon of APP_ICONS) {
      const ico = readFileSync(`build/${appIconFile(icon, 'ico')}`)
      const count = ico.readUInt16LE(4)
      const sizes = Array.from({ length: count }, (_, index) => ico[6 + 16 * index] || 256)
      expect(sizes).toEqual([16, 20, 24, 32, 40, 48, 64, 128, 256])
      // A PNG file: its signature.
      expect(readFileSync(`build/${appIconFile(icon, 'png')}`).subarray(1, 4).toString('latin1')).toBe('PNG')
    }
  })

  it('is drawn in the window with the colours of the files', () => {
    const script = readFileSync('scripts/generate-icon.ps1', 'utf8').toLowerCase()
    for (const icon of APP_ICONS) {
      const tones = APP_ICON_TONES[icon]
      for (const colour of [tones.tileFrom, tones.tileTo, tones.sung, tones.rest, tones.next]) expect(script).toContain(colour)
    }
  })
})
