import { describe, expect, it, vi } from 'vitest'
import { fetchLyrics, looksLikeRomaji, weightedScore } from './lyrics-provider'

// Spotify shows a title in English or in Latin letters where a Chinese service lists the native one. With no word in
// common, only the artist, the album and the length can say that an entry is the playing song.
describe('an entry whose title shares no writing with the playing one', () => {
  const playing = { track: 'A Title In English', artist: 'Same Singer', album: 'A Title In English', durationMs: 201_437 }
  const score = (lengthMs: number, album: string, query = playing) => weightedScore('別の文字の題名', 'Same Singer', lengthMs, query, true, album)

  it('is the song when its length is the recording own to the millisecond', () => {
    expect(score(201_437, '別の文字の題名')).toBeGreaterThanOrEqual(58)
    expect(score(201_431, '別の文字の題名')).toBeGreaterThanOrEqual(58)
  })

  it('is not the song for being some hundredths of a second away: another song of the artist is that close one time in twenty', () => {
    for (const lengthMs of [201_390, 201_500, 201_366]) expect(score(lengthMs, '別の文字の題名'), String(lengthMs)).toBeLessThan(58)
  })

  it('is not the song for being a second or two away: the artist has other songs of that length', () => {
    for (const lengthMs of [201_900, 203_682, 199_200]) expect(score(lengthMs, '別の文字の題名'), String(lengthMs)).toBeLessThan(58)
  })

  it('is not the song on a length stated in whole seconds, on either side', () => {
    expect(score(201_000, '別の文字の題名')).toBeLessThan(58)
    expect(score(201_000, '別の文字の題名', { ...playing, durationMs: 201_000 })).toBeLessThan(58)
  })

  it('is the song on the same album at about the same length', () => {
    const onAlbum = { ...playing, album: '同じアルバム' }
    expect(score(203_000, '同じアルバム', onAlbum)).toBeGreaterThanOrEqual(58)
    expect(score(215_000, '同じアルバム', onAlbum)).toBeLessThan(58)
  })
})

describe('a title in Latin letters read as romanized Japanese', () => {
  it('is one made of Japanese syllables, with doubled consonants and the m before b and p', () => {
    for (const title of ['Asa no Kaze', 'Kekkon Shiki', 'Zasshi no Hito', 'Matcha to Yuki', 'Shimbun wo Yomu', 'Hontou no Koto']) expect(looksLikeRomaji(title), title).toBe(true)
  })

  it('is not an English word with two different consonants in a row', () => {
    for (const title of ['Untrue', 'Action', 'Station', 'Pasta Night', 'Fantastic']) expect(looksLikeRomaji(title), title).toBe(false)
  })

  const playing = { track: 'Parade', artist: 'Same Singer', album: 'Parade', durationMs: 201_437 }
  // The native title is the English word in katakana: its kana are not a spelling of "parade".
  const score = (lengthMs: number, query = playing) => weightedScore('パレード', 'Same Singer', lengthMs, query, true, 'パレード')

  it('is still the song when it is an English word and the length is the recording own', () => {
    expect(looksLikeRomaji('Parade')).toBe(true)
    expect(score(201_437)).toBeGreaterThanOrEqual(58)
  })

  it('rules an entry out when its kana are not the title and the length only comes close', () => {
    expect(score(201_390)).toBe(0)
    expect(score(203_100)).toBe(0)
    expect(score(201_000, { ...playing, durationMs: 201_000 })).toBe(0)
  })
})

describe('a song only one service lists, under another title of the artist', () => {
  it('is not shown with the words of that other song', async () => {
    const rows = Array.from({ length: 24 }, (_, index) => `[00:${String(index * 2 + 10).padStart(2, '0')}.00]这是为测试写的第${index + 1}行`).join('\n')
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      if (url.hostname === 'lrclib.net') return url.pathname.endsWith('/get') ? new Response('', { status: 404 }) : new Response('[]')
      if (url.hostname === 'music.163.com' && url.pathname.includes('search')) {
        return new Response(JSON.stringify({ result: { songs: [{ id: 77, name: '另一首歌', artists: [{ name: 'SAME SINGER' }], album: { name: '另一张专辑' }, duration: 174_000 }] } }))
      }
      if (url.hostname === 'music.163.com') return new Response(JSON.stringify({ lrc: { lyric: rows } }))
      if (url.hostname === 'lyrics.kugou.com') return new Response('{"candidates":[]}')
      if (url.hostname.endsWith('y.qq.com')) return new Response(JSON.stringify({ code: 0, data: { song: { list: [] } } }))
      return new Response('{"data":{"lists":[]}}')
    }))
    try {
      const result = await fetchLyrics({ id: 'qa-guess', name: 'A Title In English', artist: 'Same Singer', album: 'A Title In English', durationMs: 176_245, coverUrl: '' }, null, true)
      expect(result?.syncedLyrics ?? null).toBeNull()
    } finally { vi.unstubAllGlobals() }
  })
})
