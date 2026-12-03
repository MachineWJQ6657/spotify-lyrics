// Completes and checks the list electron-builder writes beside the Windows packages (latest.yml):
//   node scripts/complete-release-list.cjs [folder, default: release]
//
// An installed Syllable reads this list to find a newer version (electron/update-feed.ts), and refuses a list whose
// package lacks a size. electron-builder leaves the size out when the installer is packed without a block map
// (nsis.differentialPackage: false, which makes the installer smaller). This adds each package's size from the file
// itself, checks that the SHA-512 in the list is the file's, and fails when the list is not one the app would read.
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const folder = path.resolve(process.argv[2] || 'release')
const listFile = path.join(folder, 'latest.yml')
const lines = fs.readFileSync(listFile, 'utf8').split(/\r?\n/)
const unquote = value => value.trim().replace(/^(['"])(.*)\1$/, '$2')
const fail = message => { console.error(`release list: ${message}`); process.exit(1) }

const version = unquote((lines.find(line => /^version:/.test(line)) || '').replace(/^version:/, ''))
if (!/^\d+(?:\.\d+){0,3}$/.test(version)) fail(`no plain version in ${listFile}`)

// The entries under `files:`, each from its `- url:` line to the next entry or the next top-level line.
const entries = []
let inFiles = false
lines.forEach((line, at) => {
  if (/^\S/.test(line)) { inFiles = /^files:\s*$/.test(line); return }
  if (!inFiles) return
  const part = /^(\s+)(-\s+)?(url|sha512|size):\s*(.+)$/.exec(line)
  if (!part) return
  if (part[2]) entries.push({ indent: part[1].length + part[2].length, last: at })
  const entry = entries[entries.length - 1]
  if (!entry) fail('a package line before the first package')
  entry[part[3]] = unquote(part[4])
  entry.last = at
})
if (!entries.length) fail('no package in the list')

let added = 0
for (const entry of [...entries].reverse()) {
  if (!entry.url || !/^[\w.+-]+$/.test(entry.url)) fail(`a package without a plain file name: ${entry.url}`)
  const file = path.join(folder, entry.url)
  if (!fs.existsSync(file)) fail(`${entry.url} is named in the list and is not in ${folder}`)
  const size = fs.statSync(file).size
  const sha512 = crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64')
  if (entry.sha512 !== sha512) fail(`the SHA-512 of ${entry.url} in the list is not the file's`)
  if (entry.size === undefined) { lines.splice(entry.last + 1, 0, `${' '.repeat(entry.indent)}size: ${size}`); added += 1 }
  else if (Number(entry.size) !== size) fail(`the size of ${entry.url} in the list is ${entry.size}, the file has ${size} bytes`)
}
if (!entries.some(entry => entry.url.endsWith('-Setup.exe'))) fail('the list names no installer (-Setup.exe)')
if (added) fs.writeFileSync(listFile, lines.join('\n'))
console.log(`release list: version ${version}, ${entries.length} package(s) checked, ${added} size(s) added`)
