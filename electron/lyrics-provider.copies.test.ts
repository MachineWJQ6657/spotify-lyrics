import { describe, expect, it, vi } from 'vitest'
import { fetchLyrics, mergeProviderSet, type LyricsResult } from './lyrics-provider'

describe('one file under several entries of a provider', () => {
  const stamp = (ms: number) => `[${String(Math.floor(ms / 60_000)).padStart(2, '0')}:${(ms % 60_000 / 1000).toFixed(2).padStart(5, '0')}]`
  // Sentences written for the test; every row differs so the rows of two files can be paired.
  const words = Array.from({ length: 30 }, (_, index) => `ここは試験のために書いた${index + 1}番目の行です`)
  const ordinary = words.map((text, index) => `${stamp(10_000 + index * 5_500)}${text}`).join('\n')
  // A shorter file of the same song, a good four seconds early: the kind a different cut leaves behind.
  const shifted = words.slice(5, 25).map((text, index) => `${stamp(10_000 + (index + 5) * 5_500 - 4_200)}${text}`).join('\n')
  const record = (id: number, albumName: string, duration: number, syncedLyrics: string) =>
    ({ id, trackName: '試験の歌', artistName: 'Test Singer', albumName, duration, instrumental: false, plainLyrics: null, syncedLyrics })

  it('does not make the ordinary file an outlier because a shifted one is listed twice', async () => {
    const records = [
      record(1, '試験のアルバム', 185, shifted), record(2, '試験のアルバム (限定盤)', 185, shifted),
      record(3, '試験の歌', 185, ordinary), record(4, '試験の歌 (single)', 185, ordinary),
      // The same file once more, under the playing album, with a length that is not the recording's.
      record(5, '試験のアルバム', 173, ordinary)
    ]
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      if (url.hostname === 'lrclib.net' && url.pathname.endsWith('/get')) {
        return new Response(JSON.stringify(url.searchParams.has('album_name') ? records[0] : records[2]))
      }
      if (url.hostname === 'lrclib.net') return new Response(JSON.stringify(records))
      if (url.hostname === 'music.163.com') return new Response('{"result":{"songs":[]}}')
      if (url.hostname === 'lyrics.kugou.com') return new Response('{"candidates":[]}')
      if (url.hostname.endsWith('y.qq.com')) return new Response(JSON.stringify({ code: 0, data: { song: { list: [] } } }))
      return new Response('{"data":{"lists":[]}}')
    }))
    try {
      const result = await fetchLyrics({ id: 'qa-copies', name: '試験の歌', artist: 'Test Singer', album: '試験のアルバム', durationMs: 185_000, coverUrl: '' }, null, true)
      expect(result?.syncedLyrics).toBe(ordinary)
      // The entry of the playing length, not the one that survived because its length kept it out of the comparison.
      expect(result?.matchedDurationMs).toBe(185_000)
    } finally { vi.unstubAllGlobals() }
  })
})

describe('a file made for a shorter cut of the song', () => {
  const stamp = (ms: number) => `[${String(Math.floor(ms / 60_000)).padStart(2, '0')}:${(ms % 60_000 / 1000).toFixed(2).padStart(5, '0')}]`
  const words = Array.from({ length: 30 }, (_, index) => `これは試験用に書いた${index + 1}行目の文です`)
  const full = words.map((text, index) => `${stamp(2_000 + index * 6_000)}${text}`).join('\n')
  // The cut leaves bars out: its rows run late against the full recording and stop where the cut ends.
  const cut = words.slice(0, 18).map((text, index) => `${stamp(2_000 + index * 6_300)}${text}`).join('\n')
  const entry = (source: string, syncedLyrics: string, confidence: number, matchedDurationMs: number): LyricsResult => ({ syncedLyrics, plainLyrics: null, source, confidence, matchedDurationMs })

  it('gives way to the complete file of a less exactly named entry when the recording runs that long', () => {
    const result = mergeProviderSet([entry('LRCLIB · 搜索候选', cut, 100, 188_000), entry('网易云音乐 · 搜索候选', full, 90, 188_300)], 188_300)
    expect(result?.syncedLyrics).toBe(full)
  })

  it('stays when the playing recording is the short one', () => {
    const result = mergeProviderSet([entry('LRCLIB · 搜索候选', cut, 100, 118_000), entry('网易云音乐 · 搜索候选', full, 90, 125_000)], 118_000)
    expect(result?.syncedLyrics).toBe(cut)
  })
})
