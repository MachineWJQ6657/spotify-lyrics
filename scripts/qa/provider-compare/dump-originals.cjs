// Writes the songs of a saved Syllable profile (track metadata and the original
// lyric lines) to a JSON file for compare.mjs / inspect.mjs. Read-only.
//
//   npm run build
//   ./node_modules/electron/dist/electron.exe scripts/qa/provider-compare/dump-originals.cjs <profile directory> .qa-scratch/library-originals.json
//
// Use a COPY or a backup of a profile (for example a `.qa-user-data-preupdate-*`
// directory), never the profile of a running app: this script copies its Local
// Storage into a throwaway directory and opens it in a hidden window whose
// subresources are blocked, so the renderer and its IPC never run. The output
// is the user's library: keep it in .qa-scratch/ (git-ignored).
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const source = process.argv[2] && path.resolve(process.argv[2])
const outFile = process.argv[3] && path.resolve(process.argv[3])
if (!source || !outFile || !fs.existsSync(path.join(source, 'Local Storage'))) {
  console.error('usage: electron scripts/qa/provider-compare/dump-originals.cjs <profile directory> <out.json>')
  process.exit(1)
}
// A copy left by an earlier run (Chromium can still hold it when this process exits).
for (const name of fs.readdirSync(os.tmpdir())) {
  if (name.startsWith('syllable-dump-')) { try { fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true }) } catch { /* still in use */ } }
}
const target = fs.mkdtempSync(path.join(os.tmpdir(), 'syllable-dump-'))
fs.cpSync(path.join(source, 'Local Storage'), path.join(target, 'Local Storage'), { recursive: true, filter: name => path.basename(name) !== 'LOCK' })
app.setPath('userData', target)
const timeout = setTimeout(() => app.exit(2), 30000)
// The copy is still open while the window lives; remove it once the app has let go.
process.on('exit', () => { try { fs.rmSync(target, { recursive: true, force: true }) } catch { /* left in the temp folder */ } })

const collect = () => {
  const saved = JSON.parse(localStorage.getItem('syllable-preferences') || 'null')
  // With Spotify's crossfade on, the length saved with a song is the recording's own shortened by whole seconds
  // (src/lib/fade-trim.ts). The app looks lyrics up by the recording's length, so a replay has to as well: restored
  // here where the length of the lyric file matched for the song says the saved one is the short one. A third of one
  // library was saved that way, and replayed seven seconds short it tested other lookups than the app makes.
  const docs = Object.values(saved?.state?.library || {})
  // The crossfade time is one setting: the whole-second drop most of the shortened songs show.
  const fits = (doc, seconds) => {
    const reported = doc.track?.durationMs, matched = doc.sourceDurationMs
    if (!(reported > 0) || !(matched > 0)) return false
    const restored = Math.abs(reported + seconds * 1000 - matched)
    return restored <= 1500 && restored + 400 <= Math.abs(reported - matched)
  }
  const tally = Array.from({ length: 13 }, (_, seconds) => seconds < 3 ? 0 : docs.filter(doc => fits(doc, seconds)).length)
  const fadeSeconds = Math.max(...tally) >= 5 ? tally.indexOf(Math.max(...tally)) : 0
  const releaseLength = doc => fadeSeconds && fits(doc, fadeSeconds) ? doc.track.durationMs + fadeSeconds * 1000 : undefined
  return docs.map(doc => {
    const original = (doc.tracks || []).find(track => track.kind === 'original')
    const restored = releaseLength(doc)
    return { track: restored ? { ...doc.track, sourceDurationMs: restored } : doc.track, language: original?.language, source: original?.source,
      lines: (original?.lines || []).map(line => [line.startMs, line.text]),
      // Every saved track as the renderer has it, for saved-row-assignment.mjs.
      untimed: Boolean(doc.untimedOriginal),
      tracks: (doc.tracks || []).map(track => ({ id: track.id, kind: track.kind, language: track.language,
        lines: (track.lines || []).map(line => ({ startMs: line.startMs, endMs: line.endMs, text: line.text })) })) }
  })
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: details.resourceType !== 'mainFrame' }))
  // The same file origin as the app, so its localStorage is the one read.
  await window.loadURL(pathToFileURL(path.join(__dirname, '..', '..', '..', 'out', 'renderer', 'index.html')).href)
  const songs = await window.webContents.executeJavaScript(`(${collect.toString()})()`)
  fs.writeFileSync(outFile, JSON.stringify(songs, null, 1))
  console.log(`${songs.length} songs written to ${outFile}`)
  clearTimeout(timeout)
  app.exit(0)
}).catch(error => { console.error(error); clearTimeout(timeout); app.exit(1) })
