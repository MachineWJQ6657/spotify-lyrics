# Syllable

English · [中文](README.md)

Syllable is a desktop lyrics client for Spotify on Windows and macOS. Play a song in the Spotify desktop app and Syllable finds synced lyrics for it, showing them line by line in its main window and in a transparent, always-on-top overlay. The original, a Chinese translation and Japanese romaji can be shown together.

Current version: 0.5.7

## Features

- **Works out of the box**: reads the playback state of the Spotify desktop app on this computer directly, with no developer account. Connecting the Spotify Web API is optional.
- **Automatic lyric matching**: asks LRCLIB, NetEase Cloud Music, Kugou and QQ Music at once and picks the best match by title, artist, length and the words themselves. The source menu next to the song title switches sources by hand.
- **Several lyric tracks**: original, Chinese translation, romaji and kana (readings for Japanese lyrics are generated with Kuromoji and corrected from the romaji that comes with the lyrics; kana goes in a row of its own or as furigana over the kanji) side by side, with the translation aligned to each line of the original.
- **Desktop lyrics**: a transparent, always-on-top overlay you can drag and resize. When locked, clicks pass through it. Font size, weight, the colour of each row, outline, background and alignment are adjustable; it can preview the next line and hide while paused.
- **Automatic listening calibration**: for Japanese, Chinese and English songs the app listens to a few passages and shifts the lyrics earlier or later as a whole (needs a local recognition model, which is not part of this repository).
- **Find lyrics**: read lyrics without playing anything. Search by title or artist, or open a song from the library.
- **Lyrics library**: the lyrics and calibration of the songs you played are kept on your computer and can be exported as a backup and imported again.
- **Editing and import**: search candidate lyrics, edit words and timing line by line, or drop LRC files into the window.
- **Pasting a translation**: when a song has no translation in a language (English, say), find one in your browser, copy it and paste it in; the app puts it on the lyrics line by line. An English translation of a Japanese song is matched by meaning, so its line breaks need not be the song's.
- **Interface language**: Chinese or English, chosen under Preferences on the settings page; follows the system by default.

## Usage

1. Open the Spotify desktop app and play a song.
2. Start Syllable. The main window shows the song's lyrics.
3. Open the "Display and sync" panel with the sliders button right of the song title and pick the languages to show; the "Desktop lyrics" switch at the right of the player bar opens the overlay.
4. If the lyrics are wrong, switch sources in the menu next to the song title, or click the pencil button to search and retime by hand.

| Shortcut | Action |
|---|---|
| `Ctrl + Alt + S` | Open the main window |
| `Ctrl + Alt + L` | Show or hide desktop lyrics |
| `Ctrl + Alt + M` | Lock or unlock desktop lyrics (clicks pass through when locked) |
| `Ctrl + Alt + U` | Unlock and show the lyrics toolbar |
| `F11` | Focus mode: lyrics only |
| `Ctrl + F` | Find in the lyrics |
| `Space`, `←` `→` | Play / pause, back / forward 5 seconds |

Closing the main window keeps the app in the tray; desktop lyrics stay on screen.

### Windows

- **Install**: download `Syllable-<version>-Setup.exe` from [Releases](https://github.com/MachineWJQ6657/spotify-lyrics/releases), run it and choose "Only for me". To run it without installing, download `Syllable-<version>-Portable.zip`, unpack it and start `Syllable.exe`. Windows 10 or 11 (64-bit).
- **First start**: the packages carry no code signature. Windows may show "Windows protected your PC"; choose "More info → Run anyway".
- **Automatic updates**: when a new version is released on GitHub, a copy put in place by the installer fetches it, installs it while nothing is playing and the main window is closed, and comes back in the tray; "Automatic updates" on the settings page checks or installs at once. The portable copy and a copy installed for all users do not have that row: they are updated by downloading the new package.

### macOS

- **Installing**: open the dmg and drag Syllable into Applications. Use the `arm64` package on Apple Silicon and the `x64` package on Intel. macOS 13 or later is needed.
- **First start**: the packages carry no Apple developer signature. A downloaded copy is stopped at its first start; allow it under System Settings → Privacy & Security → "Open Anyway".
- **Permission**: the first time it reads a song, macOS asks whether Syllable may control Spotify. Allow it.
- **Shortcuts**: read `⌘` for `Ctrl` and `⌥` for `Alt` in the table above.
- **Menu bar**: the app stays in the menu bar (the icon with three lines), not in a tray.
- **Automatic updates**: when a new version is released on GitHub, a copy in Applications fetches it and installs it while nothing is playing and the main window is closed; "Automatic updates" on the settings page checks or installs at once.
- **Automatic listening calibration**: first run `sh scripts/audio-sync/setup-mac.sh`, which prepares the Python environment of the recogniser, and put the recognition model where it says. At the first calibration macOS asks whether Syllable may record the system's audio.

## Importing your own lyrics

Drop LRC files into the main window to import them for the song that is playing. The language suffix in the file name decides which track a file becomes:

```text
song.ja.lrc       Japanese original
song.romaji.lrc   romaji
song.zh.lrc       Chinese translation
song.en.lrc       English translation
```

The timestamps of the files need not match exactly; rows are aligned to the nearest line. Imported and edited lyrics are never replaced by automatic matches.

## Running from source

Requires Windows 10 / 11 or macOS 13 and later, and Node.js 22.

```bash
npm ci
npm run dev        # development mode
npm test           # unit and integration tests
npm run build      # type-check and build
npm run dist       # package the Windows app (on Windows)
npm run dist:mac   # package the macOS app (on macOS)
```

## Optional: Spotify Web API

When you need Spotify Connect (for example, the song plays on another device), connect the Web API:

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add the Redirect URI `http://127.0.0.1:43821/callback`.
3. Enter the Client ID under "Connect" in Syllable's "Display and sync" panel and connect.

The PKCE flow is used; no Client Secret is needed or stored.

## Project layout

```text
Spotify desktop app (this computer) ─────────┐
Spotify Web API (optional) ──────────────────┴─> playback state ─> lyric clock ─┬─> main window
LRCLIB / NetEase Cloud Music ─────────┐                                          │
Kugou / QQ Music ─────────────────────┤                                          │
Local LRC files / editor ─────────────┴─> lyric matching and track alignment ────┴─> desktop lyrics
```

| Path | Contents |
|---|---|
| `electron/local-spotify.ts` | Windows: reads the Spotify desktop app's playback state through the media session and controls playback |
| `electron/local-spotify-mac.ts` | macOS: the same through AppleScript |
| `electron/app-updater.ts` | Automatic updates from the releases on GitHub; the installing parts are `mac-update-install.ts` and `windows-update-install.ts` |
| `electron/lyrics-provider.ts` | Lyric source queries, selection and translation alignment |
| `electron/song-search.ts` | Song search for the "Find lyrics" page |
| `electron/audio-sync/` | Listening calibration |
| `src/components/`, `src/Overlay.tsx` | Main window and desktop lyrics interface |
| `src/lib/lyrics.ts`, `src/lib/clock.ts` | LRC parsing, track alignment and the lyric clock |
| `src/i18n/` | Interface languages (see [src/i18n/README.md](src/i18n/README.md)) |
| `scripts/qa/` | Test instance, performance measurement and release scripts (see [scripts/qa/README.md](scripts/qa/README.md)) |

## What is and is not in this repository

The repository holds the source code and the resources needed to build it. Packaged builds, recognition models, recordings, test profiles and user data are not committed. `scripts/git-hooks/pre-push` checks this before every push; enable it after cloning:

```bash
git config core.hooksPath scripts/git-hooks
```

Lyrics come from LRCLIB, NetEase Cloud Music, Kugou and QQ Music and belong to their respective rights holders. `src/data/ja-en-lexicon.json` is derived from [JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project) (EDRDG) and is licensed CC BY-SA 4.0; see [src/data/README.md](src/data/README.md).
