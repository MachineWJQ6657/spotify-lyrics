import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { coverFileName, CoverStore } from './cover-store'

const made: string[] = []
const folder = async () => { const value = await mkdtemp(path.join(tmpdir(), 'syllable-covers-')); made.push(value); return value }
afterEach(async () => { for (const value of made.splice(0)) await rm(value, { recursive: true, force: true }) })
/** Stands in for the image shrinker: the "JPEG" is the text after the comma. */
const shrink = (dataUrl: string) => dataUrl.includes('broken') ? null : Buffer.from(dataUrl.split(',')[1] ?? '')
const until = async (check: () => Promise<boolean>) => { for (let n = 0; n < 100 && !await check(); n++) await new Promise(resolve => setTimeout(resolve, 10)) }

describe('covers kept for the library', () => {
  it('keeps a small cover per song and gives it back as a data URL', async () => {
    const directory = await folder()
    const store = new CoverStore(() => directory, shrink)
    expect(await store.save('song-1', 'data:image/png;base64,first')).toBe(true)
    expect(await store.save('song-2', 'data:image/png;base64,second')).toBe(true)
    expect((await readdir(directory)).sort()).toEqual([coverFileName('song-1'), coverFileName('song-2')].sort())
    expect(await store.read(['song-1', 'song-2', 'never-played'])).toEqual({
      'song-1': `data:image/jpeg;base64,${Buffer.from('first').toString('base64')}`,
      'song-2': `data:image/jpeg;base64,${Buffer.from('second').toString('base64')}`
    })
  })

  it('writes the cover again when the song is played again', async () => {
    const directory = await folder()
    const store = new CoverStore(() => directory, shrink)
    await store.save('song', 'data:image/png;base64,taken-too-early')
    await store.save('song', 'data:image/png;base64,right')
    expect(Object.values(await store.read(['song']))).toEqual([`data:image/jpeg;base64,${Buffer.from('right').toString('base64')}`])
    expect(await readdir(directory)).toHaveLength(1)
  })

  it('keeps nothing that is not an image, and never throws', async () => {
    const directory = await folder()
    const store = new CoverStore(() => directory, shrink)
    expect(await store.save('song', 'https://example.test/cover.jpg')).toBe(false)
    expect(await store.save('song', 'data:image/png;base64,broken')).toBe(false)
    expect(await store.save('', 'data:image/png;base64,cover')).toBe(false)
    expect(await new CoverStore(() => null, shrink).save('song', 'data:image/png;base64,cover')).toBe(false)
    expect(await new CoverStore(() => { throw new Error('no profile') }, shrink).save('song', 'data:image/png;base64,cover')).toBe(false)
    expect(await readdir(directory)).toEqual([])
  })

  it('reads only what it is asked for in a list of song ids', async () => {
    const directory = await folder()
    const store = new CoverStore(() => directory, shrink)
    await store.save('song', 'data:image/png;base64,cover')
    expect(await store.read('song')).toEqual({})
    expect(await store.read([42, null, '', '../song', 'x'.repeat(301)])).toEqual({})
    expect(Object.keys(await store.read(['song', 'song']))).toEqual(['song'])
  })

  it('drops the covers written longest ago past the limit', async () => {
    const directory = await folder()
    const store = new CoverStore(() => directory, shrink, 2)
    await store.save('oldest', 'data:image/png;base64,a')
    await utimes(path.join(directory, coverFileName('oldest')), new Date(2020, 0, 1), new Date(2020, 0, 1))
    await store.save('older', 'data:image/png;base64,b')
    await utimes(path.join(directory, coverFileName('older')), new Date(2021, 0, 1), new Date(2021, 0, 1))
    await store.save('newest', 'data:image/png;base64,c')
    await until(async () => (await readdir(directory)).length === 2)
    expect((await readdir(directory)).sort()).toEqual([coverFileName('older'), coverFileName('newest')].sort())
  })
})
