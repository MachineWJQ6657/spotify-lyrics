import type { PlaybackSnapshot } from './spotify'

export type LocalPlaybackCommand = 'play' | 'pause' | 'next' | 'previous'

/**
 * What the main process needs from a playback source on this computer: the
 * Spotify desktop app, followed without the Web API.
 *
 * On Windows it is `LocalSpotifyService` (local-spotify.ts, the system's media
 * session); on macOS `MacSpotifyService` (local-spotify-mac.ts, Spotify's
 * AppleScript dictionary). Snapshots carry `playbackSource: 'local'`, and the
 * windows take their positions as they are: a source keeps its own clock steady.
 */
export interface LocalPlaybackSource {
  /**
   * Begins following the player. `listener` gets a snapshot when the song, the
   * play state or the clock changes, and `null` when there is no song any more.
   * Answers false when this source does not work on this system.
   */
  start(listener: (snapshot: PlaybackSnapshot | null) => void, statusListener?: (message: string) => void): boolean
  /** The song and its position now; null when the player has none. */
  current(): PlaybackSnapshot | null
  hasTrack(): boolean
  control(command: LocalPlaybackCommand): Promise<void>
  seek(positionMs: number): Promise<void>
  close(): Promise<void>
}
