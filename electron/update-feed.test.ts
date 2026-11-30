import { describe, expect, it } from 'vitest'
import { compareVersions, manifestUrl, parseUpdateManifest, releaseFileUrl, updateFileFor } from './update-feed'

const SHA = `${'A'.repeat(86)}==`
const LIST = `version: 0.6.0
files:
  - url: Syllable-0.6.0-mac-arm64.zip
    sha512: ${SHA}
    size: 1200
  - url: Syllable-0.6.0-mac-arm64.dmg
    sha512: ${SHA}
    size: 1300
  - url: Syllable-0.6.0-mac-x64.zip
    sha512: ${SHA}
    size: 1400
path: Syllable-0.6.0-mac-arm64.zip
sha512: ${SHA}
releaseDate: '2026-12-01T00:00:00.000Z'
`

describe('the list of a release', () => {
  it('gives the version and every package with its size and hash', () => {
    const manifest = parseUpdateManifest(LIST)
    expect(manifest?.version).toBe('0.6.0')
    expect(manifest?.files.map(file => [file.name, file.size])).toEqual([
      ['Syllable-0.6.0-mac-arm64.zip', 1200], ['Syllable-0.6.0-mac-arm64.dmg', 1300], ['Syllable-0.6.0-mac-x64.zip', 1400]
    ])
    expect(manifest?.files[0].sha512).toBe(SHA)
  })

  it('reads a list with Windows line ends and quoted values', () => {
    const manifest = parseUpdateManifest(`version: '0.6.0'\r\nfiles:\r\n  - url: "Syllable-0.6.0-Setup.exe"\r\n    sha512: ${SHA}\r\n    size: 9\r\n`)
    expect(manifest).toEqual({ version: '0.6.0', files: [{ name: 'Syllable-0.6.0-Setup.exe', sha512: SHA, size: 9 }] })
  })

  it.each([
    ['no version', LIST.replace('version: 0.6.0\n', '')],
    ['a version that is not plain numbers', LIST.replace('version: 0.6.0', 'version: 0.6.0-beta')],
    ['a package named with a folder', LIST.replace('url: Syllable-0.6.0-mac-arm64.zip', 'url: ../Syllable-0.6.0-mac-arm64.zip')],
    ['a package named with an address', LIST.replace('url: Syllable-0.6.0-mac-arm64.zip', 'url: https://example.com/a.zip')],
    ['a hash of the wrong length', LIST.replace(SHA, 'AAAA==')],
    ['a size that is not a number', LIST.replace('size: 1200', 'size: many')],
    ['an entry without a hash', LIST.replace(`    sha512: ${SHA}\n    size: 1200`, '    size: 1200')]
  ])('refuses a list with %s', (_what, text) => {
    expect(parseUpdateManifest(text)).toBeNull()
  })

  it('is not read from a page that is not a list', () => {
    expect(parseUpdateManifest('<html><body>Not Found</body></html>')).toBeNull()
    expect(parseUpdateManifest('')).toBeNull()
  })
})

describe('which version is newer', () => {
  it.each([
    ['0.5.1', '0.5.2', -1], ['0.5.10', '0.5.9', 1], ['0.4.100', '0.5.0', -1], ['1.0', '1.0.0', 0], ['0.5.1', '0.5.1', 0], ['1.0.0', '0.99.99', 1]
  ])('%s against %s', (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign)
  })
})

describe('the package for a system', () => {
  const manifest = parseUpdateManifest(LIST)!
  it('is the zip for the processor on macOS, never the dmg', () => {
    expect(updateFileFor(manifest, 'darwin', 'arm64')?.name).toBe('Syllable-0.6.0-mac-arm64.zip')
    expect(updateFileFor(manifest, 'darwin', 'x64')?.name).toBe('Syllable-0.6.0-mac-x64.zip')
  })
  it('is the installer on Windows, and nothing where the release has none', () => {
    expect(updateFileFor(manifest, 'win32', 'x64')).toBeNull()
    const windows = parseUpdateManifest(`version: 0.6.0\nfiles:\n  - url: Syllable-0.6.0-Setup.exe\n    sha512: ${SHA}\n    size: 9\n`)!
    expect(updateFileFor(windows, 'win32', 'x64')?.name).toBe('Syllable-0.6.0-Setup.exe')
    expect(updateFileFor(manifest, 'linux', 'x64')).toBeNull()
  })
})

describe('the addresses', () => {
  it('ask the latest release for the list and the tagged release for a package', () => {
    expect(manifestUrl('darwin')).toBe('https://github.com/MachineWJQ6657/spotify-lyrics/releases/latest/download/latest-mac.yml')
    expect(manifestUrl('win32')).toBe('https://github.com/MachineWJQ6657/spotify-lyrics/releases/latest/download/latest.yml')
    expect(manifestUrl('linux')).toBeNull()
    expect(releaseFileUrl('0.6.0', 'Syllable-0.6.0-mac-arm64.zip')).toBe('https://github.com/MachineWJQ6657/spotify-lyrics/releases/download/v0.6.0/Syllable-0.6.0-mac-arm64.zip')
  })
})
