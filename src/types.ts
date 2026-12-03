export type LanguageCode = 'ja' | 'romaji' | 'zh-Hans' | 'en' | string

export interface LyricWord { text: string; startMs: number; endMs?: number }
export interface LyricLine {
  startMs: number; endMs?: number; text: string; words?: LyricWord[]
  /**
   * The line in stretches with the readings that go over its kanji (furigana); in a line timed word by word each
   * stretch also has the pieces that light up one after another. Only on a document as it is shown, never stored (lib/kana-row.ts).
   */
  ruby?: Array<{ text: string; reading?: string; words?: Array<{ text: string; startMs: number }> }>
}
export interface LyricTrack {
  id: string; language: LanguageCode; label: string; kind: 'original' | 'translation' | 'romanization' | 'kana'; lines: LyricLine[]; source: string
  /** Generated readings only. Provider or explicitly edited romaji retain ownership. */
  generatedRomanizationRevision?: number
  /**
   * On romaji that a lyric source gave and that was written anew here: how that source's romaji reads kanji of the
   * song where the analysis reads them otherwise, under the text of the line (lib/sung-readings.ts). Each reading is
   * where the kanji start in the analysed line, the kanji, their reading. Empty when the source reads the song the same.
   */
  sungReadings?: Record<string, Array<[number, string, string]>>
}
/** A lyric provider the user can pick as the timed original. */
export type LyricsSourceId = 'spotify' | 'lrclib' | 'netease' | 'kugou' | 'qq'

export interface LyricsDocument {
  /** The user's choice in the source menu for this song; absent = automatic. */
  sourcePreference?: LyricsSourceId
  /** Providers that had timed lyrics for this song at the last lookup. */
  availableSources?: Array<{ id: LyricsSourceId; lines: number
    /** Whether this provider's words and length agree with the automatic choice (absent in documents saved before 0.4.65). */
    agrees?: boolean }>
  /** The chosen source had no timed lyrics at the last lookup; the automatic choice is shown. */
  sourceUnavailable?: boolean
  /**
   * The user's choice of where the Chinese translation comes from; absent = automatic: the translation of the
   * original's own provider when that was chosen, else the fullest, with gaps filled from the others.
   */
  translationPreference?: LyricsSourceId
  /** Providers that had a Chinese translation for this song at the last lookup, with the lines each translates. */
  availableTranslations?: Array<{ id: LyricsSourceId; lines: number }>
  /** The chosen translation source had none at the last lookup; the automatic choice is shown. */
  translationUnavailable?: boolean
  /** Who set sourcePreference: the user in the menu, or listening calibration after another source proved inconsistent. */
  sourceChosenBy?: 'user' | 'listening'
  /** Listening's verdict per provider timeline for this song; an inconsistent source is not listened to again. */
  sourceTrials?: Partial<Record<LyricsSourceId, 'consistent' | 'inconsistent' | 'unmeasurable'>>
  /** Actual original words without trusted timing; never drive active-line playback. */
  untimedOriginal?: { text: string; language: string; source: string }
  textReference?: { referenceSource: string; status: 'consistent' | 'partial' | 'conflict'; matchedLines: number; referenceLines: number }
  trackId: string
  track?: TrackInfo
  tracks: LyricTrack[]
  /** Per-song visual calibration. Positive values delay the lyrics. */
  offsetMs?: number
  /** Automatic calibration measured by listening to Spotify's audio. Applies
   * only while the original lyric timing still has this key; a manual
   * offsetMs always wins. */
  listenedOffset?: ListenedOffset
  updatedAt?: number
  providerRevision?: number
  /** The translation-matching revision at which this song was last looked up (see usePlayback's TRANSLATION_RECHECK_REVISION). */
  translationRecheck?: number
  /** Provider release duration retained for matching and diagnostics only. */
  sourceDurationMs?: number
  /** Invalidates cached lyrics when Spotify later reveals its source recording. */
  providerContext?: string
  /** Tracks whose text/timing was explicitly supplied or edited by the user. */
  userEditedTrackIds?: string[]
  /** Providers confirm the recording is instrumental; nothing to retry. */
  instrumental?: boolean
  /** View only, never saved: the lookup and its one automatic retry both failed and nothing is pending. */
  lookupFailed?: boolean
  /** View-only: the listened offset of the play going on (see PlayOffset). */
  playOffset?: PlayOffset
}

export interface ListenedOffset {
  timingKey: string
  /** dismissed: the user reset this song's calibration; keep the measurement, never re-apply. */
  state: 'decided' | 'inconsistent' | 'dismissed'
  /** Positive values delay the lyrics. 0 when inconsistent or already in sync. */
  offsetMs: number
  /** Median of (sung - file timestamp) over the located lines. */
  measuredDeltaMs?: number
  spreadMs?: number
  lines: number
  measuredAt: number
  /** A large offset that a second play measured the same (src/lib/listen-confirmation.ts). */
  confirmed?: boolean
  /** The conditions of the play it was measured in (src/lib/play-conditions.ts); absent on results older than 0.4.98. */
  measuredUnder?: string
  /** Other conditions under which a later play measured the same (src/lib/listen-verification.ts). */
  conditions?: string[]
  /** Conditions under which the song measures differently, seen on two plays: the offset for plays under them. */
  byCondition?: Record<string, { offsetMs: number; measuredDeltaMs?: number }>
  /** A different measurement seen once under some conditions (its delta), waiting for a second play to agree. */
  pending?: Record<string, number>
}

/**
 * A listened offset that holds for the play going on, in place of the song's
 * saved one: the crossfade setting changed in this play, or the song measures
 * differently under this play's conditions. Never saved with the song.
 */
export interface PlayOffset {
  timingKey: string
  offsetMs: number
  measuredDeltaMs?: number
  /** `provisional`: what the first lines heard in a session agree on, shown at once and replaced by the session's result. */
  because: 'fade-changed' | 'conditions' | 'provisional'
  /** Taken from what is saved for these conditions (not measured in this play). */
  savedFor?: string
}

export interface TrackInfo {
  id: string; name: string; artist: string; album: string; coverUrl: string; durationMs: number; isrc?: string
  spotifyId?: string
  /** Original recording duration; durationMs remains Spotify's mixed transport duration. */
  sourceDurationMs?: number
}
export interface SpotifyTransitionSpeedPoint { fromPositionMs: number; speed: number }
export interface SpotifyTransitionProfile {
  kind: 'spotify-mix'
  title: string
  trackUri?: string
  contextUri?: string
  transitionUri?: string
  /** Musical alignment cue used by Spotify's transition recipe. It is not a transport offset. */
  cuePointMs: number
  /** Media-session hand-off duration exposed by Spotify for this mixed playback. */
  outputDurationMs?: number
  /** A true release duration when independently known. Never infer this from fade metadata. */
  sourceDurationMs?: number
  fadeInStartMs?: number
  fadeInDurationMs?: number
  fadeOutStartMs?: number
  fadeOutDurationMs?: number
  overlapMs?: number
  speedAutomation: SpotifyTransitionSpeedPoint[]
}
export interface PlaybackSnapshot {
  /** Local playback: the crossfade time Spotify shortens reported lengths by, once seen (src/lib/fade-trim.ts). */
  fadeTrimMs?: number
  /** Local playback: this song began when the previous one ran out. */
  enteredAtEnd?: boolean
  acousticAnchor?: AcousticAnchor
  /** Local playback: a light tint in the hue of the song's cover (electron/cover-accent.ts); none for a cover without colour. */
  coverAccent?: string
  track: TrackInfo | null; positionMs: number; observedAtMs: number; isPlaying: boolean; deviceName?: string; sampleId?: number; playbackSource?: 'web' | 'local' | 'demo'; clockDriftMs?: number; transition?: SpotifyTransitionProfile; transitionResolved?: boolean; error?: string
}

export interface AcousticAnchor {
  /** Vocal matching already targets LRC coordinates; reference matching targets recording time. */
  coordinate?: 'recording' | 'lyrics'
  lyricTimingKey?: string
  trackId: string
  sourcePositionMs: number
  observedAtMs: number
  expiresAtMs: number
  rate: number
  score: number
}

/** Explicit user onset, scoped to this uninterrupted playback, never persisted. */
export interface SessionCalibration {
  trackId: string
  originalKey: string
  offsetMs: number
  createdAtMs: number
}

export interface LyricsCandidate {
  id: number; trackName: string; artistName: string; albumName: string; durationMs: number
  instrumental: boolean; syncedLyrics: string | null; plainLyrics: string | null; provider: string; score: number
}

export interface AppSettings {
  /** Interface language: follow the system (default), Chinese or English. */
  language?: 'auto' | 'zh' | 'en'
  /** Which colouring of the app's icon is shown in the taskbar, the tray and the windows: the dark tile unless chosen otherwise. */
  appIcon?: 'dark' | 'light' | 'green'
  /** Remember the one-time system-output capture opt-in across tracks and launches. */
  automaticAudioSync?: boolean
  /** Diagnostic CTC backend never publishes a playback/lyric clock anchor. */
  audioSyncBackend?: 'whisper' | 'phoneme-diagnostic'
  /** Automatic per-song lyric offset by listening (default on when the local model exists). */
  listenOffset?: boolean
  enabledLanguages: string[]
  romanization: boolean
  offsetMs: number
  fontSize: number
  alignment: 'left' | 'center'
  overlayVisible: boolean
  clickThrough: boolean
  blur: number
  overlayWidth: number
  overlayHeight: number
  backgroundEnabled: boolean
  backgroundOpacity: number
  textOpacity: number
  textEffect: 'none' | 'shadow' | 'outline'
  /** Kana for Japanese lyrics goes over the kanji (furigana) instead of in a row of its own. */
  kanaAbove?: boolean
  /** A colour (#rrggbb) for a row of the desktop lyrics; a row without one keeps its default (lib/overlay-colors.ts). */
  overlayColors?: Partial<Record<'original' | 'sung' | 'kana' | 'romaji' | 'translation' | 'next', string>>
  fontWeight: number
  lineHeight: number
  cornerRadius: number
  positionLocked: boolean
  /** Show the next line under the one being sung, when the overlay has room for it. */
  overlayNextLine?: boolean
  /** Desktop lyrics take the colour of the song's cover: a gradient on the line, the tint on the reading rows. On unless switched off. */
  overlayCoverTint?: boolean
  /** Desktop lyrics: the part of the line already sung changes colour, step by step. Off unless switched on. */
  overlayLineProgress?: boolean
  /** How lyric rows are aligned in the main window (the overlay has its own `alignment`). */
  mainAlignment?: 'left' | 'center'
  /** Fade the locked overlay out after playback has been paused for a while; it returns when playback resumes. */
  overlayHideWhenPaused?: boolean
}
