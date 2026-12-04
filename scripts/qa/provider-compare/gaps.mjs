// What the lookup gives for every song of a saved library: which providers answered, which lyrics were chosen and
// whether a translation came with them. Replays the provider HTTP that compare.mjs cached (run compare.mjs over the
// whole library first: --every 1 --offset 0), so it is offline and takes a few minutes.
//
//   node scripts/qa/provider-compare/gaps.mjs .qa-scratch/provider-new.mjs .qa-scratch/library-originals.json .qa-scratch/http-cache .qa-scratch/gaps.json
//
// Prints a tally and writes one row per song (titles, artists and counts, never lyric text). Rows worth reading:
// songs without timed lyrics, songs in another language left untranslated, songs where a source disagrees with the
// chosen lyrics ("!" after its id), and lyrics whose writing is not the song's (a romanization as the original).
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'
const [bundle, libraryFile, cacheDir, outFile] = process.argv.slice(2)
const P = await import(pathToFileURL(path.resolve(bundle)).href)
const docs = JSON.parse(fs.readFileSync(libraryFile, 'utf8')).filter(doc => doc.track?.name)
let disk = {}
let missing = 0
globalThis.fetch = async (url, init = {}) => {
  const hit = disk[`${init.method || 'GET'} ${String(url)} ${init.body ? String(init.body) : ''}`]
  if (!hit) { missing += 1; throw new Error('not cached') }
  const body = Buffer.from(hit.body, 'base64')
  return new Response(body.length && hit.status !== 204 && hit.status !== 304 ? body : null, { status: hit.status, headers: { 'content-type': hit.type } })
}
const id = source => source?.startsWith('QQ音乐') ? 'qq' : source?.startsWith('网易云音乐') ? 'netease' : source?.startsWith('酷狗音乐') ? 'kugou' : source?.startsWith('LRCLIB') ? 'lrclib' : source?.startsWith('Spotify') ? 'spotify' : source ? 'other' : 'none'
const writing = text => {
  const kana = /[぀-ヿ]/.test(text), han = /\p{Script=Han}/u.test(text), hangul = /\p{Script=Hangul}/u.test(text), latin = /\p{Script=Latin}/u.test(text)
  return kana ? 'ja' : hangul ? 'ko' : han ? 'han' : latin ? 'latin' : 'other'
}
const rows = []
const seen = new Set()
for (const doc of docs) {
  const track = doc.track
  const key = `${track.name}\n${track.artist}\n${track.durationMs}`
  if (seen.has(key)) continue
  seen.add(key)
  const cacheFile = path.join(cacheDir, `${crypto.createHash('sha1').update(`${track.name}\n${track.artist}`).digest('hex').slice(0, 12)}.json`)
  if (!fs.existsSync(cacheFile)) continue
  disk = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  const before = missing
  let auto = null
  try { auto = await P.fetchLyrics(track, null, true) } catch (error) { auto = { error: String(error?.message ?? error) } }
  const text = (auto?.syncedLyrics || auto?.plainLyrics || '').replace(/\[[^\]]*\]/g, '')
  const extras = (auto?.additionalTracks ?? []).map(extra => `${extra.kind}:${extra.language}:${id(extra.source)}`)
  rows.push({
    name: track.name, artist: track.artist, album: track.album, s: Math.round((track.sourceDurationMs || track.durationMs) / 1000),
    base: id(auto?.source), timed: Boolean(auto?.syncedLyrics), lines: (auto?.syncedLyrics || '').split('\n').filter(line => /^\[\d+:\d+/.test(line)).length,
    lyricWriting: text ? writing(text) : 'none', nameWriting: writing(track.name), artistWriting: writing(track.artist),
    sources: (auto?.availableSources ?? []).map(item => `${item.id}${item.agrees ? '' : '!'}`), translations: (auto?.availableTranslations ?? []).map(item => item.id),
    extras, transient: Boolean(auto?.transient), missed: missing - before, error: auto?.error
  })
}
fs.writeFileSync(outFile, JSON.stringify(rows, null, 1))
const tally = {}
const add = key => { tally[key] = (tally[key] ?? 0) + 1 }
for (const row of rows) {
  add('songs')
  add(`base:${row.base}`)
  if (!row.timed) add('no timed lyrics')
  if (row.transient) add('transient')
  if (row.missed) add('replay missed a request')
  add(`sources:${row.sources.length}`)
  for (const provider of ['lrclib', 'netease', 'kugou', 'qq']) if (!row.sources.some(item => item.replace('!', '') === provider)) add(`without ${provider}`)
  if (row.sources.some(item => item.endsWith('!'))) add('a source disagrees')
  const translated = row.extras.some(item => item.startsWith('translation:zh'))
  if (row.timed && row.lyricWriting !== 'han' && !translated) add(`untranslated:${row.lyricWriting}`)
  if (row.timed && row.lyricWriting === 'ja' && !row.extras.some(item => item.startsWith('romanization'))) add('ja without romaji from a source')
}
console.log(JSON.stringify(tally, null, 1))
process.exit(0)
