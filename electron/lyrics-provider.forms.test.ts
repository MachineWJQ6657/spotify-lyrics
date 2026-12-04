import { describe, expect, it, vi } from 'vitest'
import { fetchLyrics, weightedScore } from './lyrics-provider'

// Spotify shows a Chinese song in traditional characters; NetEase and Kugou list it in simplified ones. The names
// below are made up for the test: four of the title's five characters and two of the singer's three are written
// differently in the two ways.
describe('a Chinese song named in traditional characters and listed in simplified ones', () => {
  const playing = { track: '風裡的燈籠', artist: '陳曉華', album: '風裡的燈籠', durationMs: 243_120 }

  it('is the same song', () => {
    expect(weightedScore('风里的灯笼', '陈晓华', 243_120, playing, true, '风里的灯笼')).toBeGreaterThanOrEqual(90)
    expect(weightedScore('风里的灯笼', '陈晓华', 243_000, { ...playing, album: undefined }, true)).toBeGreaterThanOrEqual(58)
  })

  it('is the same song the other way round', () => {
    expect(weightedScore('風裡的燈籠', '陳曉華', 243_120, { track: '风里的灯笼', artist: '陈晓华', album: '风里的灯笼', durationMs: 243_120 }, true, '風裡的燈籠')).toBeGreaterThanOrEqual(90)
  })

  it('is not another song of the singer, nor the title sung by someone else', () => {
    expect(weightedScore('河边的石头', '陈晓华', 243_120, playing, true, '河边的石头')).toBeLessThan(58)
    expect(weightedScore('风里的灯笼', '王小明', 243_120, playing, true, '风里的灯笼')).toBe(0)
  })

  it('scores names in one writing as before', () => {
    const simplified = { track: '风里的灯笼', artist: '陈晓华', album: '风里的灯笼', durationMs: 243_120 }
    expect(weightedScore('风里的灯笼', '陈晓华', 243_120, simplified, true, '风里的灯笼'))
      .toBe(weightedScore('風裡的燈籠', '陳曉華', 243_120, playing, true, '風裡的燈籠'))
  })

  it('gets the lyrics NetEase has under the simplified name', async () => {
    const rows = Array.from({ length: 24 }, (_, index) => `[00:${String(index * 2 + 10).padStart(2, '0')}.00]这是为测试写的第${index + 1}行`).join('\n')
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      if (url.hostname === 'lrclib.net') return url.pathname.endsWith('/get') ? new Response('', { status: 404 }) : new Response('[]')
      if (url.hostname === 'music.163.com' && url.pathname.includes('search')) {
        return new Response(JSON.stringify({ result: { songs: [{ id: 91, name: '风里的灯笼', artists: [{ name: '陈晓华' }], album: { name: '风里的灯笼' }, duration: 243_120 }] } }))
      }
      if (url.hostname === 'music.163.com') return new Response(JSON.stringify({ lrc: { lyric: rows } }))
      if (url.hostname === 'lyrics.kugou.com') return new Response('{"candidates":[]}')
      if (url.hostname.endsWith('y.qq.com')) return new Response(JSON.stringify({ code: 0, data: { song: { list: [] } } }))
      return new Response('{"data":{"lists":[]}}')
    }))
    try {
      const result = await fetchLyrics({ id: 'qa-forms', name: '風裡的燈籠', artist: '陳曉華', album: '風裡的燈籠', durationMs: 243_120, coverUrl: '' }, null, true)
      expect(result?.source).toContain('网易云音乐')
      expect(result?.syncedLyrics?.split('\n').length).toBe(24)
    } finally { vi.unstubAllGlobals() }
  })
})
