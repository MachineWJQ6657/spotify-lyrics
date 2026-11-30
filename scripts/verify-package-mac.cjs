// Read-only check of a macOS package. Does not launch the app or touch user data. Runs on macOS only.
//   node scripts/verify-package-mac.cjs [release/mac-arm64/Syllable.app]
//
// scripts/verify-package.cjs checks what the program contains, on the Windows package; the program is the same
// here. This one checks what belongs to the macOS package alone: what the archive is allowed to hold, the bundle's
// description of itself, the macOS playback source, and the signature.
const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')
const asar = require('@electron/asar')

if (process.platform !== 'darwin') {
  console.error('verify-package-mac: needs macOS (plutil, codesign, lipo)')
  process.exit(1)
}
const bundle = path.resolve(process.argv[2] || 'release/mac-arm64/Syllable.app')
const contents = path.join(bundle, 'Contents')
const resources = path.join(contents, 'Resources')
const archive = path.join(resources, 'app.asar')
const expected = require('../package.json')
// codesign writes what it finds to the error stream, so both streams are read.
const run = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  return { ok: result.status === 0, text: `${result.stdout || ''}${result.stderr || ''}` }
}

const info = JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(contents, 'Info.plist')]).text || '{}')
const entries = asar.listPackage(archive).map(entry => entry.replace(/\\/g, '/'))
const read = entry => asar.extractFile(archive, entry.replace(/^\//, '')).toString()
const packaged = JSON.parse(read('/package.json'))
const topLevel = [...new Set(entries.map(entry => entry.split('/')[1]))].sort()
const macSource = entries.filter(entry => /^\/out\/main\/chunks\/local-spotify-mac-.*\.js$/.test(entry)).map(read).join('\n')
const main = read('/out/main/main.js')
const chunk = name => entries.filter(entry => new RegExp(`^/out/main/chunks/${name}-[^/]*\\.js$`).test(entry)).map(read).join('\n')
const executable = path.join(contents, 'MacOS', String(info.CFBundleExecutable))
const signature = run('/usr/bin/codesign', ['--display', '--verbose=2', bundle]).text
const entitlements = run('/usr/bin/codesign', ['--display', '--entitlements', '-', '--xml', bundle]).text
const architectures = run('/usr/bin/lipo', ['-archs', executable]).text.trim()

const checks = {
  // What the archive holds. A `files` list in the `mac` section replaces the general one instead of adding to it:
  // with only an exclusion there, the whole project folder was packed, test profiles included.
  archiveHoldsOnlyTheProgram: topLevel.join(' ') === 'node_modules out package.json',
  noHiddenEntries: !entries.some(entry => /\/\.(?!bin\/|package-lock\.json$)[^/]+/.test(entry) && !entry.startsWith('/node_modules/')),
  noSourcesOrTests: !entries.some(entry => !entry.startsWith('/node_modules/') && /\.(?:test\.[cm]?[jt]sx?|tsx?)$/.test(entry)),
  mainEntry: packaged.main === './out/main/main.js' && entries.includes('/out/main/main.js'),
  version: packaged.version === expected.version && info.CFBundleShortVersionString === expected.version,
  // The Windows playback library and the library it is called through are not used on macOS and stay out.
  noWindowsNativeModules: !entries.some(entry => /^\/node_modules\/(?:koffi|libspotifyctl)\//.test(entry))
    && !fs.existsSync(path.join(resources, 'app.asar.unpacked')),
  macPlaybackSource: macSource.includes('osascript') && macSource.includes("Application('Spotify')")
    && main.includes('com.spotify.client.PlaybackStateChanged'),
  ctcRunner: fs.existsSync(path.join(resources, 'audio-sync', 'romaji-ctc-runner.py')),
  // The three colourings for the Dock, beside the resources every system gets.
  dockIcons: ['icon.png', 'icon-light.png', 'icon-green.png'].every(name => fs.existsSync(path.join(resources, 'dock', name)))
    && fs.existsSync(path.join(resources, 'icon.png')),
  audioCaptureText: typeof info.NSAudioCaptureUsageDescription === 'string' && info.NSAudioCaptureUsageDescription.includes('Syllable'),
  // Keeping itself up to date: the part common to all systems, the macOS part, and the address of the releases.
  updater: main.includes('app:update-install') && chunk('app-updater').includes('the package does not match the list')
    && chunk('mac-update-install').includes('/usr/bin/codesign') && chunk('update-feed').includes('releases/latest/download'),

  identifier: info.CFBundleIdentifier === expected.build.appId,
  name: info.CFBundleName === expected.build.productName && fs.existsSync(executable),
  icon: info.CFBundleIconFile === 'icon.icns' && fs.statSync(path.join(resources, 'icon.icns')).size > 100_000,
  category: info.LSApplicationCategoryType === 'public.app-category.music',
  // Without this text macOS refuses the questions to Spotify without asking the user.
  appleEventsText: typeof info.NSAppleEventsUsageDescription === 'string' && info.NSAppleEventsUsageDescription.includes('Spotify'),

  architecture: architectures === 'arm64' || architectures === 'x86_64',
  signatureValid: run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]).ok,
  signedAsOneBundle: signature.includes(`Identifier=${expected.build.appId}`) && signature.includes('Sealed Resources version=2'),
  hardenedRuntime: /flags=0x[0-9a-f]+\([^)]*runtime[^)]*\)/.test(signature),
  // Under the hardened runtime, questions to another app need this entitlement as well as the text above.
  appleEventsEntitlement: /com\.apple\.security\.automation\.apple-events<\/key>\s*<true\/>/.test(entitlements),
  engineEntitlements: /com\.apple\.security\.cs\.allow-jit<\/key>\s*<true\/>/.test(entitlements)
    && /com\.apple\.security\.cs\.disable-library-validation<\/key>\s*<true\/>/.test(entitlements)
}
console.log(JSON.stringify({
  bundle, expectedVersion: expected.version, packagedVersion: packaged.version, architectures,
  signedBy: /Authority=([^\n]+)/.exec(signature)?.[1] ?? (signature.includes('Signature=adhoc') ? 'ad-hoc (no identity)' : 'unknown'),
  checks, archiveSha256: crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex')
}, null, 2))
if (Object.values(checks).some(value => !value)) process.exitCode = 1
