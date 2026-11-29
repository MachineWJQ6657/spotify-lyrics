import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * Small covers of songs played from this computer, kept as files next to the
 * profile's other data. Spotify's desktop client hands over a cover only while
 * the song plays, and it is far too large to save with the lyrics (the library
 * lives in the window's storage, which has a budget), so the library showed a
 * letter on a colour instead. A 128 px JPEG is a few kilobytes.
 *
 * One file per song, named by a hash of the song's id. A song played again
 * writes its cover again: a cover taken a moment too early (the previous
 * song's, while the next one starts) is put right the next time.
 */
export const COVER_LIMIT = 3000
/** Songs asked for in one call; the library shows what is on screen. */
export const COVER_READ_LIMIT = 600

export function coverFileName(trackId: string) {
  return `${createHash('sha1').update(trackId).digest('hex')}.jpg`
}

export class CoverStore {
  private pruning = false

  constructor(
    private readonly directory: () => string | null,
    /** Turns the cover as the player gives it (a data URL) into the bytes of a small JPEG; nothing when it is no image. */
    private readonly shrink: (dataUrl: string) => Buffer | null,
    private readonly limit = COVER_LIMIT
  ) {}

  /** Keeps the cover of a song. Answers whether a file was written. Never throws. */
  async save(trackId: string, dataUrl: string): Promise<boolean> {
    try {
      const directory = this.directory()
      if (!directory || !trackId || !dataUrl.startsWith('data:image')) return false
      const bytes = this.shrink(dataUrl)
      if (!bytes?.length) return false
      await mkdir(directory, { recursive: true })
      await writeFile(path.join(directory, coverFileName(trackId)), bytes)
      void this.prune(directory)
      return true
    } catch { return false }
  }

  /** The kept covers of these songs as data URLs; a song without one is left out. */
  async read(trackIds: unknown): Promise<Record<string, string>> {
    const covers: Record<string, string> = {}
    const directory = this.directory()
    if (!directory || !Array.isArray(trackIds)) return covers
    const ids = [...new Set(trackIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 300))].slice(0, COVER_READ_LIMIT)
    await Promise.all(ids.map(async id => {
      const bytes = await readFile(path.join(directory, coverFileName(id))).catch(() => null)
      if (bytes?.length) covers[id] = `data:image/jpeg;base64,${bytes.toString('base64')}`
    }))
    return covers
  }

  /** Past the limit the covers written longest ago go first. */
  private async prune(directory: string) {
    if (this.pruning) return
    this.pruning = true
    try {
      const names = (await readdir(directory)).filter(name => name.endsWith('.jpg'))
      if (names.length <= this.limit) return
      const files = await Promise.all(names.map(async name => ({ name, at: await stat(path.join(directory, name)).then(info => info.mtimeMs, () => 0) })))
      files.sort((a, b) => a.at - b.at)
      for (const file of files.slice(0, files.length - this.limit)) await unlink(path.join(directory, file.name)).catch(() => undefined)
    } catch { /* the covers are a convenience: a failed tidy-up is tried again with the next cover */ }
    finally { this.pruning = false }
  }
}
