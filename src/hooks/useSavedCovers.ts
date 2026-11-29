import { useEffect, useState } from 'react'

/**
 * Covers kept on this computer for songs played here (electron/cover-store.ts),
 * by song id. A song's document holds no cover of its own unless it came with
 * a web address, so the library asks for the kept ones when its rows are shown.
 *
 * What was asked for once is remembered for the life of the window; a song
 * without a kept cover is asked for again the next time a list is opened, so
 * a cover kept meanwhile (the song was played) appears then.
 */
const known = new Map<string, string>()

/** Song ids of `ids` whose cover is neither known nor given with the song. */
export function coversToAsk(ids: string[], have: Pick<Map<string, string>, 'has'> = known): string[] {
  return [...new Set(ids)].filter(id => id && !have.has(id))
}

export function useSavedCovers(ids: string[]): (id: string | undefined) => string | undefined {
  const [, setRevision] = useState(0)
  const key = ids.join('\n')
  useEffect(() => {
    const ask = coversToAsk(key ? key.split('\n') : [])
    const covers = window.syllable.library?.covers
    if (!ask.length || !covers) return
    let current = true
    void covers(ask).then(found => {
      let added = false
      for (const [id, cover] of Object.entries(found ?? {})) {
        if (typeof cover === 'string' && cover.startsWith('data:image/') && known.get(id) !== cover) { known.set(id, cover); added = true }
      }
      if (added && current) setRevision(value => value + 1)
    }).catch(() => undefined)
    return () => { current = false }
  }, [key])
  return id => id ? known.get(id) : undefined
}
