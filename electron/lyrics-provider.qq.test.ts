import { describe, expect, it, vi } from 'vitest'
import { fetchLyrics, parseTimedRows, qqTitleNamesOtherVersion } from './lyrics-provider'
import { isLyricCredit } from '../src/lib/lyric-metadata'

describe('the recording a QQ Music title names', () => {
  const song = { name: '光年之外 (電影 《Passengers》 中國區主題曲)', album: '光年之外' }

  it('takes an addition that names a version for another recording', () => {
    for (const title of ['光年之外 (热爱版)', '光年之外 (G.E.M.重生版)', '晴天 (Live)', '晴天 (DJ 阿若版)', 'たぶん (大概) (2023云思妙想音乐艺术节洛杉矶站)',
      'たぶん (15秒片段)', 'Shout Baby (Inst.)', 'Shout Baby - TV Edit - (TV Version)', '夜に駆ける - From THE FIRST TAKE', 'Shape Of You (Elephante Remix)',
      '春を告げる (试听版)', '心做し (心理作用) (カバー)', '十年 (2023 Fear and Dreams巡演台北站)', '夜曲 (钢琴版)', '稻香 (伴奏)', '光年之外 (cos：某歌手)']) {
      expect(qqTitleNamesOtherVersion(title, song), title).toBe(true)
    }
  })

  it('takes a Chinese rendering of the title, or a note on the song, for nothing of the kind', () => {
    for (const title of ['光年之外', '夜に駆ける (向夜晚奔去)', '春を告げる (宣告春天)', '光年之外 (《太空旅客（Passengers）》电影中国区主题曲)',
      '十年 (《明年今日》国语版|《隐婚男女》电影插曲|《摆渡人》电影插曲)', 'Shout Baby', '秒針を噛む (噬咬秒针)']) {
      expect(qqTitleNamesOtherVersion(title, song), title).toBe(false)
    }
  })

  it('accepts the version the playing song itself names, in either Chinese writing', () => {
    expect(qqTitleNamesOtherVersion('晴天 (Live)', { name: '晴天', album: '葉惠美' })).toBe(true)
    expect(qqTitleNamesOtherVersion('晴天 (Live)', { name: '晴天 - Live', album: '' })).toBe(false)
    expect(qqTitleNamesOtherVersion('晴天 (Live)', { name: '晴天 (Live)', album: '' })).toBe(false)
    expect(qqTitleNamesOtherVersion('夜に駆ける - From THE FIRST TAKE', { name: '夜に駆ける - From THE FIRST TAKE', album: '' })).toBe(false)
    expect(qqTitleNamesOtherVersion('倔强 (现场版)', { name: '倔強 (現場版)', album: '' })).toBe(false)
    expect(qqTitleNamesOtherVersion('Shape of You (Stormzy Remix)', { name: 'Shape of You', album: 'Shape of You (Stormzy Remix)' })).toBe(false)
  })
})

describe('the entry QQ Music is asked for', () => {
  const lines = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `[00:${String(i * 3 + 12).padStart(2, '0')}.00]${prefix}第${i + 1}行`)
  const encode = (text: string) => Buffer.from(text).toString('base64')
  const entry = (mid: string, title: string, interval: number) => ({ mid, name: '合成的歌', title, interval, singer: [{ name: '合成歌手', title: '合成歌手' }], album: { name: '合成专辑' } })
  const run = async (entries: ReturnType<typeof entry>[], texts: Record<string, string>, durationMs: number, id: string) => {
    const asked: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input))
      if (url.hostname === 'lrclib.net') return url.pathname.endsWith('/get') ? new Response('', { status: 404 }) : new Response('[]')
      if (url.hostname === 'music.163.com') return new Response('{"result":{"songs":[]}}')
      if (url.hostname === 'lyrics.kugou.com') return new Response('{"candidates":[]}')
      if (url.hostname === 'c.y.qq.com') return new Response(JSON.stringify({ code: 0, data: { song: { list: entries } } }))
      if (url.hostname === 'u.y.qq.com') {
        const request = JSON.parse(String(init?.body)) as Record<string, { param: { songMID: string } }>
        asked.push(...Object.values(request).map(item => item.param.songMID))
        return new Response(JSON.stringify({ code: 0, ...Object.fromEntries(Object.entries(request).map(([key, item]) => [key,
          texts[item.param.songMID] ? { code: 0, data: { lyric: encode(texts[item.param.songMID]), trans: '' } } : { code: 24001 }])) }))
      }
      return new Response('{"data":{"lists":[]}}')
    }))
    try {
      return { asked, result: await fetchLyrics({ id, name: '合成的歌', artist: '合成歌手', album: '合成专辑', durationMs, coverUrl: '' }, null, true) }
    } finally { vi.unstubAllGlobals() }
  }

  it('is the one of the playing length, not a longer-worded one of another length', async () => {
    const texts = { album: lines('专辑版本的歌词', 8).join('\n'), remix: lines('加了几段的歌词', 14).join('\n') }
    const { asked, result } = await run([entry('remix', '合成的歌', 44), entry('album', '合成的歌', 50)], texts, 50_000, 'qa-qq-length')
    expect(asked).toEqual(['album'])
    expect(result?.syncedLyrics).toBe(texts.album)
  })

  it('is the song itself at a slightly different length, not a loosely matching entry of the playing length', async () => {
    const texts = { song: lines('这首歌自己的歌词', 8).join('\n'), other: lines('另一首歌的歌词', 14).join('\n') }
    const loose = { ...entry('other', '合成的歌与别的歌', 50), name: '合成的歌与别的歌', album: { name: '别的专辑' } }
    const { asked, result } = await run([loose, entry('song', '合成的歌', 54)], texts, 50_000, 'qa-qq-standing')
    expect(asked).toEqual(['song'])
    expect(result?.syncedLyrics).toBe(texts.song)
  })

  it('is still the song itself when an entry with a second singer and no lyrics matches better', async () => {
    const texts = { song: lines('这首歌自己的歌词', 8).join('\n') }
    const joint = { ...entry('joint', '合成的歌', 50), singer: [{ name: '合成歌手', title: '合成歌手' }, { name: '另一个人', title: '另一个人' }], album: { name: '' } }
    const own = { ...entry('song', '合成的歌', 50), album: { name: '另一张专辑' } }
    const { asked, result } = await run([joint, own], texts, 50_000, 'qa-qq-joint')
    expect(asked).toContain('song')
    expect(result?.syncedLyrics).toBe(texts.song)
  })

  it('is any entry of the song when none has the playing length', async () => {
    const texts = { single: lines('单曲版本的歌词', 8).join('\n') }
    const { asked, result } = await run([entry('single', '合成的歌', 56)], texts, 50_000, 'qa-qq-other-length')
    expect(asked).toEqual(['single'])
    expect(result?.source).toBe('QQ音乐 · 搜索候选')
  })

  it('loses the title row QQ Music writes its own way, the credits and the publishers', async () => {
    const sung = lines('合成的歌词', 8)
    const text = ['[ti:合成的歌]', '[ar:合成歌手 (Stand-in Singer)/另一位]', '[00:00.18]合成的歌 - 合成歌手 (Stand-in Singer)/另一位', '[00:02.82]词：某人', '[00:04.34]曲：某人',
      '[00:05.29]歌曲制作人：某人', '[00:06.00]OP：某公司', '[00:07.00]SP：另一家公司', ...sung].join('\n')
    const { result } = await run([entry('only', '合成的歌', 50)], { only: text }, 50_000, 'qa-qq-title-row')
    expect(parseTimedRows(result?.syncedLyrics).map(row => row.text)).toEqual(sung.map(line => line.slice(10)))
  })

  it('is refused by a title tag that names another recording, and not by one that only describes the song', async () => {
    const sung = lines('合成的歌词', 8).join('\n')
    const live = await run([entry('live', '合成的歌', 50)], { live: `[ti:合成的歌 (Live)]\n${sung}` }, 50_000, 'qa-qq-tag-live')
    expect(live.result ?? null).toBeNull()
    const noted = await run([entry('noted', '合成的歌', 50)], { noted: `[ti:合成的歌 (《另一首歌》国语版|某电影插曲)]\n${sung}` }, 50_000, 'qa-qq-tag-note')
    expect(noted.result?.source).toBe('QQ音乐 · 搜索候选')
  })
})

describe('credit rows as the Chinese services write them', () => {
  it('knows the publisher rows and the producer of a song', () => {
    for (const row of ['OP：某音乐公司', 'SP：某娱乐公司', 'op: Some Publishing', '歌曲制作人：某人', '配唱制作人：某人', 'Strings Arrange：Someone', 'Mix Mastering：Someone']) {
      expect(isLyricCredit(row), row).toBe(true)
    }
  })

  it('leaves sung lines that only begin alike', () => {
    for (const row of ['a.m.3:21 眠れないまま', 'Open your eyes: see the morning', 'Spin：回る回る', '制作人生的方法：慢慢来']) {
      expect(isLyricCredit(row), row).toBe(false)
    }
  })
})
