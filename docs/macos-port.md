# Porting Syllable to macOS

Notes for whoever starts the macOS version, written on 2026-11-30 from the Windows side (0.5.1) **without access to a
Mac**: what is said about macOS below comes from documentation and memory, not from a run. Lines marked *(check)*
must be confirmed on the machine before code is built on them.

## The recommendation

Keep this Electron code and add a macOS layer under it. The interface, the lyric sources, translation alignment,
romaji and kana, the lyric clock and the calibration logic do not depend on the system. A native rewrite would feel
better as a floating window and use less power, and would mean writing all of that a second time and keeping two
programs.

One rule for the whole port: **the Windows build must not change.** Every macOS path sits behind a platform check;
`npx tsc --noEmit -p .`, `npx vitest run` and `node scripts/verify-package.cjs` on a Windows package (156 checks at
0.5.1) keep passing.

## Step 0: make it install and start

Done on 2026-11-30 on an Apple Silicon Mac (Node 22, Electron 44.2.0). What was found:

- `libspotifyctl` declares `"os": ["win32"]`, `"cpu": ["x64"]`, and `npm ci` on macOS stops there (`EBADPLATFORM`).
  It is now in `optionalDependencies`: macOS skips it, and the lockfile changed in flags only (no version moved).
  Confirmed on Windows the same day: `npm ci` installs it with its DLL, all 1698 tests pass, the package passes
  `scripts/verify-package.cjs` (156 checks) and holds `libspotifyctl` under `app.asar.unpacked`, and the packaged
  program starts its worker from there (Spotify was not running, so no song was read in that run).
- This Electron version does not fetch its program at install. The first `electron` run does, or
  `node node_modules/electron/install.js`.
- `koffi` is only loaded inside the worker that `electron/local-spotify.ts` starts, and `LocalSpotifyService.start`
  returns `false` when `process.platform !== 'win32'`. `npm run build` passes, and the build starts on macOS as it is:
  as a test instance without windows (`--syllable-hidden-test`, its own profile) the main page, the overlay and the
  overlay toolbar load, the main page shows the demo song, nothing is written to `error.log`, and `--syllable-quit`
  ends it. Following playback through the Spotify Web API was not tried: it needs a client id *(check)*.
- `electron/windows-tool-window.ts`, `electron/windows-window-region.ts` and the `hookWindowMessage` calls in
  `electron/main.ts` return early or are skipped off Windows (read, and seen in the test instance's log).
- `npx tsc --noEmit -p .` passes. `npx vitest run`: 36 test files mention `win32`, `.exe` or backslash paths, and
  all of them pass on macOS. The only failures were the four tests of `electron/local-spotify.worker.test.ts`:
  `spawnWorker` looks up where `libspotifyctl` is installed before it writes the Worker body, and the package is not
  there. The test now stands in for that lookup where the package is absent (the product code is unchanged):
  1695 tests pass, 42 are skipped (the online and live ones, which are opt-in everywhere).
- `scripts/qa/launch-test-instance.sh` and `quit-test-instance.sh` call `electron.exe` and `powershell.exe`. Until
  they know macOS, start the test instance by hand: `node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .`
  with the same arguments. Whether a test instance without windows still shows in the Dock was not looked at *(check)*.

## What is tied to Windows

| Part | Now | On macOS |
|---|---|---|
| Playback position | `electron/local-spotify.ts`: libspotifyctl + koffi read the Windows media session in a worker | AppleScript to the Spotify app, plus its distributed notification |
| Overlay window | Win32 calls for the tool-window style and the window region | Electron's own window options |
| Audio for listening calibration | `getDisplayMedia` with `audio: 'loopback'` (`setDisplayMediaRequestHandler` in main.ts) | ScreenCaptureKit through Electron, or a small helper with a Core Audio process tap |
| Local recognisers | `electron/audio-sync/local-asr.ts` (`whisper-cli.exe`), `local-ctc.ts` (`ctc-runtime/Scripts/python.exe`) | the same tools built for macOS, other paths |
| Packaging and QA scripts | nsis/zip, `.ico`, PowerShell | dmg, `.icns`, shell |

### 1. Playback position

What the rest of the app needs from a local source is small. `main.ts` calls `start(listener, statusListener)`,
`current()`, `hasTrack()`, `control()`, `seek()` and `close()` on `LocalSpotifyService`; the state behind it is
`LocalState`: title, artist, album, cover, `positionMs`, `durationMs`, a status name and `sampledAtMs`. Put that
behind an interface and write a second implementation (for example `electron/local-spotify-mac.ts`).

- The Spotify desktop app has an AppleScript dictionary: `player state`, `player position` (seconds), and for
  `current track` its `name`, `artist`, `album`, `duration` (ms), `id` (`spotify:track:…`) and `artwork url`;
  commands `play`, `pause`, `next track`, `previous track`, and setting `player position`. Having the track id is
  better than Windows, where only title, artist and album are known.
- Spotify posts the distributed notification `com.spotify.client.PlaybackStateChanged` when the song or the play state
  changes, with the track and position in its user info *(check the keys)*. Electron can listen without native code:
  `systemPreferences.subscribeNotification`.
- Suggested clock: take position and time at each notification, and ask AppleScript every few seconds to correct
  drift. Starting `osascript` for every question costs tens of milliseconds each time; one long-running
  `osascript -l JavaScript` process, or a small Swift helper, is steadier *(measure)*.
- Much of `local-spotify.ts` exists for quirks of the Windows media session (the start-up clock gate, queued-track
  durations, boundary resets). Do not carry those over on principle: find out which quirks the macOS source has.
- Permission: the first question to Spotify shows the system's "allow to control Spotify" prompt. The package needs
  `NSAppleEventsUsageDescription` (electron-builder `mac.extendInfo`), and a signed build with the hardened runtime
  needs the `com.apple.security.automation.apple-events` entitlement.
- `electron/spotify-transition.ts` reads Spotify's own state files for custom transitions; it looks only under
  `%APPDATA%\Spotify\Users` and the Store package folder (`findSpotifyTransitionStateFiles`). On macOS the same files
  are expected under `~/Library/Application Support/Spotify/Users` *(check)*. `src/lib/fade-trim.ts` (crossfade
  shortening the reported length) works from what the source reports and needs no path.

**Built on 2026-11-30** (Spotify 1.3.9, Apple Silicon): `electron/local-playback.ts` is the interface
(`LocalPlaybackSource`), `electron/local-spotify-mac.ts` the macOS source (`MacSpotifyService`), and `main.ts` picks
one by `process.platform`. `local-spotify.ts` was not touched: its built chunk is the same file, byte for byte, before
and after.

What was measured or seen:

- Starting `osascript` for a question takes about 100 ms. One open `osascript -l JavaScript` process that answers
  request lines on its input takes about 8 ms for each property it reads: about 25 ms for state, position and id,
  about 66 ms with the song's name, artist, album, length and cover address as well. The source uses the open process.
- `duration` of a track comes in milliseconds, although the dictionary says seconds. `player position` comes in seconds
  with a millisecond part.
- In the script, the length of what was read from the input arrives as text (`"0"` at the end of input), so a plain
  test for "nothing read" never holds and the process spins instead of ending. The script makes it a number first; a
  test runs the real script and expects it to end when its input closes.
- A song's `id` in a snapshot is made from artist, title and album exactly as on Windows (a test holds the two
  together), so a library brought over finds its songs where both systems name them alike; Spotify's own id goes in
  `spotifyId`. Whether the two systems do name every song alike (several artists, for one) is not known *(check)*.
- The cover address is on `i.scdn.co`. It is fetched once per song and handed on as a data URL, because the kept covers
  of the library and the colour taken from a cover work from data URLs.
- The announcement `com.spotify.client.PlaybackStateChanged` is subscribed to and only makes the source ask at once;
  its keys are not read. Whether it arrives was not seen: nothing changed in Spotify during the run *(check)*.
- No "allow to control Spotify" prompt appeared: the test instance was started from a program that already had the
  permission. A packaged app will be asked for itself *(check)*. A refusal (error −1743) is reported in the test log
  and asked again a minute later.
- In a test instance without windows, with a song paused in Spotify: the snapshot had the right song, position, length
  and play state, the lyrics were looked up and shown (48 lines with translation and romaji), the cover arrived, and
  quitting ended the `osascript` process. Spotify was left as it was.

Still open, all of it needing a song that plays:

- **The clock.** Between answers the position runs on the computer's time; an answer one second later moves it only
  when it disagrees (`advanceMacAnchor`: 600 ms or more is taken as a seek, within 40 ms nothing changes, in between
  half is taken up). These numbers are a first setting. A test instance with `--syllable-qa-log` writes a line
  `mac clock: …` for every thirty answers of a playing song: read those before trusting or changing them *(measure)*.
- A change of song, a seek made in Spotify, the end of a song, what the reported length does with crossfade on, and
  whether asking `running()` really leaves a closed Spotify closed *(check)*.
- `play`, `pause`, `next track`, `previous track` and setting the position were run against a stand-in only, not
  against Spotify.
- The line that is marked at a position: a window that is never shown does not run its visual clock, so the test
  instance without windows cannot show it.
- `enteredAtEnd` is not set by this source, so every play counts as "picked". Before listening calibration is used on
  macOS (part 4), the key of a play's conditions (`conditionsKey` in `src/lib/play-conditions.ts`) should name the
  system: offsets in a library from Windows were measured through another clock.

### 2. The overlay

The overlay is a frameless transparent `BrowserWindow` (`alwaysOnTop`, `skipTaskbar`, `thickFrame`, `resizable`).

- To stay above full-screen apps and on every desktop: `setAlwaysOnTop(true, 'screen-saver')` or `'floating'` and
  `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` *(check which level behaves)*.
- Electron documents transparent windows as not resizable. On Windows `thickFrame` gives the native resize border
  (five pixels of an invisible rectangle). Since 0.5.7 the page draws eight handles of its own on both systems
  (`.overlay-handle` in `src/styles.css`, `Overlay.tsx`), and the main process sizes the window from the pointer's
  travel (`electron/overlay-resize.ts`, `beginOverlayResize()` in `main.ts`, `setBounds`). Written and checked on
  Windows only (`--syllable-qa-view=overlay-resize`) *(run that view on macOS)*.
- Click-through is `setIgnoreMouseEvents(true)`. This repository never passes `forward: true`: on Windows it installs
  a system-wide mouse hook and made the cursor stutter (0.4.82). Keep to that unless a measurement on macOS says
  otherwise; the toolbar is shown by a resting pointer, polled.
- A transparent window is copied back from the GPU on every frame, so the overlay only uses stepped animations and no
  endless ones (`src/styles.css`). Whether that cost is the same on macOS is not known; do not relax it unmeasured.

**Seen and built on 2026-11-30** (one display; test windows were shown on it with the user's leave):

- The overlay and its toolbar come up on macOS as they are: transparent, on top, the three rows drawn with their
  outline, the toolbar opening on a resting pointer.
- The app's own acceptance views were run (`--syllable-qa-view=…` with `--syllable-qa-capture` and
  `--syllable-qa-log`, each ends by itself and writes `qa acceptance: …`): `overlay-startup`, `overlay-unlock`,
  `overlay-controls`, `reopen` and `overlay-drag-open-guard` pass on macOS.
  - Three of their checks read things only a Windows window has (the window region, the cloak, the
    `WS_EX_TRANSPARENT` style). Off Windows they now keep the part every system has; on Windows the expressions are
    the same as before.
  - They are not steady here: about one run in six fails one check, a different one each time (`state`, `bridge`,
    `guarded`). In the one looked into, the settings had not reached the main window's storage 900 ms after the
    unlock; the window is hidden during that view. A timing of the check, as far as seen, not a fault in the unlock.
    `--disable-renderer-backgrounding --disable-backgrounding-occluded-windows` did not remove it (one in six).
  - `overlay-click-through-physical` was not run: it moves the real pointer.
- On macOS both windows are now panels (`type: 'panel'`) and are set on every desktop and over full-screen apps
  (`setVisibleOnAllWorkspaces` with `visibleOnFullScreen` and `skipTransformProcessType`). The acceptance views pass
  with it. That the lyrics really stay over an app in full screen and follow to another desktop was not seen: nothing
  here can look at the screen *(check by eye)*.
- Not looked at: resizing the lyrics by their edge (Electron documents transparent windows as not resizable), a drag
  by hand, and what the overlay costs in frames.

### 3. Main window, menu bar, icon

- The main window is frameless with its own title bar (`src/components/Titlebar.tsx`, buttons on the right). On macOS
  use `titleBarStyle: 'hiddenInset'`, keep the system's buttons on the left, hide the three drawn ones and move the
  brand clear of them.
- Fonts in `src/app.css` and `src/styles.css` name Windows faces (Segoe UI, Microsoft YaHei UI, Yu Gothic). Add
  `-apple-system`, `PingFang SC` and `Hiragino Sans` to the chains; the overlay's font choice (settings) lists fonts
  too.
- The tray becomes a menu-bar item. It wants a template image: one colour with transparency, named `…Template.png`
  with an `@2x` copy. The coloured tile is not suitable: draw the three lines alone.
- The icon: `scripts/generate-icon.ps1` uses GDI+ and runs only on Windows. The same geometry and colours are in
  `src/components/BrandMark.tsx` and `src/lib/app-icon.ts`; produce a 1024 px picture from them and an `.icns`
  (`iconutil`). The choice of colouring (`settings.appIcon`) can reach the Dock with `app.dock.setIcon` while the app
  runs.
- Shortcuts are registered as `Ctrl+Alt+…` (`globalShortcut` in main.ts); choose macOS equivalents.
- Start at login: `app.setLoginItemSettings` works, but the Windows build tells a login start from a normal one by a
  command-line argument, which macOS login items do not carry *(find another signal)*.

**Built on 2026-11-30:**

- Title bar: on macOS the main window is made with `titleBarStyle: 'hiddenInset'` and the system's buttons at
  (14, 12); the page gets the class `platform-darwin`, which hides the drawn buttons and starts the brand after the
  system's (`src/app.css`). Measured in the page: content fills the whole window, the drawn buttons are gone, the
  brand starts at 84 px. The system's buttons themselves were not seen *(check by eye)*.
- Menu: `Menu.setApplicationMenu(null)` leaves macOS without the keys for copy, paste and quit, which it takes from
  a menu. macOS now gets the app's menu (hide, quit) and the edit menu, and nothing else of the default menu.
- Menu bar: the tray was given the coloured 256 px picture and took 272 points of the bar. It is now the mark's three
  lines alone as a template picture, drawn in code at 18 and 36 pixels (`electron/mac-tray-icon.ts`), 34 points wide
  with its padding. The tray menu names the shortcuts with Command, as they are registered.
- Fonts were left alone. Without the Windows faces the chains end in `sans-serif`, which the system fills, and the
  pages read well. `scripts/verify-package.cjs` and `scripts/verify-overlay-paint.cjs` look for the font chains as
  text, so macOS faces should come as rules of their own under `platform-darwin`, not as edits of those chains.
- Japanese lyrics (found by the user: the characters stood too close together). The faces of
  `Syllable Japanese Grid` are named as Windows names them (`Yu Gothic Bold` and so on) and are not found on a Mac,
  so the chain fell through to `monospace`, for which Chromium chose **PingFang SC**: a Chinese face, with Chinese
  forms of the characters and fuller glyphs. macOS carries the same typeface as Windows under its own names
  (`YuGothic Medium`, `YuGothic Bold`). `src/styles.css` now ends with two faces named `Syllable Japanese Grid Mac`
  and a rule under `platform-darwin`. Seen through the engine's own report of the fonts used: `YuGo-Bold` for the
  lyrics in the overlay and the main window. Latin words inside Japanese lines come from Hiragino Sans there.
- Key names: on a Mac every text of the interface shows `⌘` for Ctrl and `⌥` for Alt (`keyNames` in
  `src/lib/platform.ts`, applied to all translated texts in `t()` and to the few key names written outside it), and
  Command is taken where a shortcut inside a window wanted Ctrl (`commandKeyHeld`: resizing the lyrics with the
  wheel, playing from a found line). The global shortcuts were Command+Option already.
- Start at login: a launch agent of the user (`electron/mac-login-item.ts`, one file in `~/Library/LaunchAgents`),
  because only that carries `--syllable-autostart`; the system's own login items start an app as from Finder. A test
  instance started through `launchctl bootstrap` with that argument ran and followed the song. The switch itself was
  not turned on on this Mac (it changes the user's login items), and no login was gone through.
- The Dock icon follows the chosen colouring while the app runs (`app.dock.setIcon`, pictures in `build/dock` drawn
  by `generate-mac-icon.mjs`). Not seen in the Dock *(check by eye)*.
- Not done: the immersive page in macOS's own full screen.

### 4. Audio for listening calibration

Do this after everything above works. Calibration is optional: offsets already saved in a lyrics library and manual
calibration work without it.

- The renderer asks `getDisplayMedia({ audio: true, video: … })` and the main process answers with
  `audio: 'loopback'`. Whether the installed Electron provides system audio this way on macOS, from which macOS
  version, and behind which switch must be read in Electron's documentation for that version *(check)*. It needs the
  Screen Recording permission, and recent macOS versions ask for it again from time to time.
- The other way is a small Swift helper using a Core Audio process tap (macOS 14.2 and later): it can record the
  Spotify app alone, needs `NSAudioCaptureUsageDescription`, and would hand 16 kHz mono samples to the app.
- From a `MediaStream` on, nothing is Windows-specific: `public/audio-sync-worklet.js`, `src/lib/listen-controller.ts`,
  `electron/audio-sync/*`.
- Saved offsets were measured on Windows. The delay between Spotify's reported position and the sound may differ on a
  Mac, so a library brought over may need its songs heard again *(unknown)*.
- The recognisers and their models are outside the repository and are never uploaded. `local-ctc.ts` expects a Python
  environment with onnxruntime at `ctc-runtime/Scripts/python.exe` (on macOS: `bin/python3`); `local-asr.ts` expects
  a `whisper-cli` executable and a GGML model chosen by the user.

**Built on 2026-11-30, as far as it goes without the model:**

- The model and its Python are not on this Mac, and the repository does not say where the model came from: it has to
  be copied from `.tools/audio-sync/romajiasr-v1.0.0` on the Windows machine. Until then the app does not listen on a
  Mac (`phonemeStatus` answers "not available") and nothing asks for a permission.
- Where the app looks on a Mac: `<profile>/audio-sync` as well (an installed app is replaced as a whole by an
  update), with the runtime's Python at `ctc-runtime/bin/python3` (`ctcPythonPath`). `sh scripts/audio-sync/setup-mac.sh`
  makes that environment (numpy and onnxruntime from PyPI) and says which model files are missing. Tried in a scratch
  folder: onnxruntime 1.32 installs on Apple Silicon and the recogniser's script starts with it.
- Capture: read in Electron's documentation for this version. From Electron 39 on, macOS 14.2 and later give the
  system's sound through a tap of their own; it needs `NSAudioCaptureUsageDescription` (now with Syllable's own
  text) and the "System Audio Recording" permission, and without the permission the audio track is there but ended,
  with no error. The handler in `main.ts` answers with `audio: 'loopback'` and, as the picture, the window's own
  frame instead of a screen, so that Screen Recording is not asked for as well.
- **Not tried:** whether sound really arrives that way. The capture is only granted while a song plays, and Spotify
  was paused when the probe ran *(check: play a song, start a test instance, call `audioSync.prepare('listen')` and
  `getDisplayMedia` from the page, and look at the track's state and level)*. Whether the hardened runtime wants an
  entitlement for it is part of the same check.
- Results are kept apart by system: on a Mac the play conditions of the Spotify app begin with `m` (`mf0p`), so an
  offset measured on Windows is heard again once on a Mac instead of being trusted (`conditionsKey`).
- The clock, measured at last with songs playing (the installed app's own log, four windows of thirty answers): the
  position Spotify reports stays within 1 ms of the app's clock at the median and 4 ms at most; one window with a
  change of song in it showed 21 ms and 85 ms. The numbers of `advanceMacAnchor` were left as they are.

### 5. Packaging and tools

- `package.json`: `dist` is `electron-builder --win` and `build` has only a `win` section. Add `mac` (dmg; arm64 and
  x64, or universal), the `.icns`, and the usage descriptions above.
- Signing: an unsigned app must be allowed by hand in System Settings by everyone who downloads it; distribution
  without that needs an Apple Developer account for signing and notarisation. Apple Silicon wants at least an ad-hoc
  signature *(check what electron-builder does without an identity)*.
- `scripts/qa/*.sh` call `powershell.exe` (to count displays and list processes), `deploy.ps1` and `perf.ps1` are
  PowerShell, and `scripts/verify-package.cjs` expects the `win-unpacked` layout. The idea carries over: an isolated
  test instance with its own profile and a debugging port, shown only on a secondary display or without a window.

**Built on 2026-11-30:**

- `npm run dist:mac` builds and writes `release/Syllable-<version>-mac-arm64.dmg` and `…-mac-x64.dmg` (about 150 MB
  each; the app is about 350 MB, of which Electron's framework is 285 MB). `npm run dist` and everything outside the
  `mac` section of `package.json` are as they were.
- A `files` list in the `mac` section **replaces** the general one; it does not add to it. With only an exclusion
  there, the first package held the whole project folder, test profiles included. The `mac` list therefore repeats
  `out/**/*` and `package.json` before it excludes `koffi`, which only the Windows code loads.
- `node scripts/verify-package-mac.cjs [<…>/Syllable.app]` (19 checks) reads a package without starting it: the
  archive holds `out`, `package.json` and `node_modules` and nothing else, no Windows native module, the macOS
  playback source, the bundle's description of itself, the signature and its entitlements. Both packages pass, and
  so does the app inside the dmg.
- The icon: `node scripts/generate-mac-icon.mjs` draws the dark colouring from the numbers of `generate-icon.ps1`,
  with the tile at 824 of 1024 pixels and the corner radius of the system's icons, each size on its own, and writes
  `build/icon.icns` through `iconutil`. macOS 26 shows it as drawn (asked through `NSWorkspace`), with no tile of its
  own around it.
- Signing, the answer to the check above: without an identity electron-builder 26 **does not sign at all** and has no
  ad-hoc fallback; `"identity": "-"` asks for an ad-hoc signature. The package is signed that way, with the hardened
  runtime and `build/entitlements.mac.plist`, as a signed and notarised one would be, so a Developer ID later changes
  `identity` and nothing else. `codesign --verify --deep --strict` passes; Gatekeeper answers `rejected`, as it does
  for every app without a Developer ID.
- Questions to Spotify from a packaged app need two things, and both are in: the text
  `NSAppleEventsUsageDescription` (macOS shows it when it asks the user) and, under the hardened runtime, the
  entitlement `com.apple.security.automation.apple-events`.
- Run on this Mac as test instances without a window, started from a shell: the arm64 app, and the x64 app under
  Rosetta. Both load from the archive, follow the song in Spotify, and show its cover, lyrics and generated
  readings; both leave no process behind on quit.
- Not seen: macOS asking for the permission in the app's own name. Started from a shell, the questions count as the
  shell's, which already had the permission. Started from Finder the app has to ask once *(check by eye)*. An ad-hoc
  signature gives the app no lasting identity, so macOS may ask again after each update *(check)*.
- On another Mac, a downloaded copy is stopped by Gatekeeper at the first start. From macOS 15 on the way through is
  System Settings → Privacy & Security → "Open Anyway"; opening from the context menu no longer does it. A copy
  built on the same Mac carries no quarantine mark and so is not asked about. Not tried on another Mac.
- Electron's own `Info.plist` carries general texts for the microphone, the camera, Bluetooth and audio capture
  ("This app needs access to …"). They were left; the one for audio capture wants its own text when part 4 is built.
- "开机启动" is offered in a packaged app and calls `setLoginItemSettings` with a path and arguments, which macOS
  ignores: the app would start at login as from Finder, main window and all. Not tried (it changes the user's login
  items).
- The publication guard and `.gitignore` now also refuse `.dmg` and `.pkg` files.
- Seen since, and settling one check above: the installed copy was replaced twice by a newer ad-hoc build at
  the same place, and each time it followed the song within a second of starting. macOS 26.4 did not ask for the
  Spotify permission again.

**Automatic updates, built on 2026-11-30:**

- An installed copy keeps itself up to date from the releases on GitHub: `electron/update-feed.ts` (addresses, the
  release list), `electron/app-updater.ts` (ask, fetch, check; the same on every system) and
  `electron/mac-update-install.ts` (make ready, replace). Windows has no installer part yet: `docs/windows-todo.md`.
- Why not the system's way: Squirrel.Mac, which Electron's `autoUpdater` uses, refuses a copy without a Developer ID.
  So the app replaces itself. The zip of a release is unpacked into `<profile>/updates/staged/<version>/` and
  checked there (`codesign --verify --deep --strict`, the bundle identifier, the version the list named). A shell
  script waits for the app to end, moves the old copy out, the new one in, and starts it again when asked; if the
  new copy cannot be put in place, the old one is put back.
- When it installs: on "重启并安装" in the settings, when the app quits, or by itself in a quiet moment (nothing
  playing and the main window not open), coming back with `--syllable-autostart`. It asks the releases 20 seconds
  after the start and every six hours.
- The packages now include a zip per processor (`mac.target` in `package.json`); the dmg stays for the first
  install. `verify-package-mac.cjs` has a check for the updater (22 checks by now).
- Releases: `.github/workflows/release.yml` builds and checks the packages of both systems when the tag
  `v<version>` is pushed and publishes them as one release. Run by hand it publishes nothing. No release has been
  published yet, so the installed copy finds nothing to fetch ("no list published").
- Rehearsed in the background on this Mac with a stand-in version 0.5.99 served from `127.0.0.1` to a test instance
  (`--syllable-update-feed=`, honoured only together with `--syllable-hidden-test`): fetched, checked, replaced in
  two seconds and running again as 0.5.99; installed on quit without coming back; and a package changed after
  signing, with an honest list, refused ("its signature does not hold") with nothing kept.
- A trap: inside Electron, Node's file functions take `app.asar` for a folder, and `fs.rm` on an app bundle fails
  with `ENOTEMPTY`. The installer part removes folders with `/bin/rm`. The unit tests could not show this.
- What the check does not give: without a Developer ID nothing proves who built a package. A copy is trusted
  because GitHub served it over HTTPS for this repository, the same trust as a download by hand.
- Not seen: the quiet-moment install by itself (a song was playing during the rehearsals; the same code ran from the
  button), the Intel package updating, and an update from a real release.
- The package is not published yet. CI runs the tests on macOS; the Release workflow builds the packages.

## Order of work

1. Step 0 (done), then the macOS playback source: lyrics following the song in the main window (built; its checks
   with a playing song are open, see part 1).
2. The overlay: on top, on all desktops, click-through, resizing, the toolbar (the acceptance views pass; resizing
   and the checks by eye are open, see part 2).
3. Title bar, fonts, menu-bar item, icon, shortcuts, start at login (built; the checks by eye and the immersive
   page in full screen are open, see part 3).
4. A package that installs on another Mac (both packages are built, checked and run on this Mac, and an installed
   copy updates itself; not tried on another Mac and nothing is released yet, see part 5).
5. Listening calibration: audio capture, then the recognisers (prepared; waits for the model from the Windows
   machine and for one check of the capture with a song playing, see part 4).

## Rules of this repository that still hold

- The repository is public. Never commit profiles, recordings, models, packages, or anything naming a person, a
  machine or a local path. `git push` runs a publication guard; read its output.
- Tests, comments and the changelog use sentences written for the purpose, never lines of real lyrics.
- A test instance uses its own profile, never the user's, and never shows windows on the primary display.
- What a lyric source labels a row is a claim: rows are checked against their label before they are shown
  (`src/lib/track-label-check.ts`).
- The lyrics library and the settings live in the user's profile, not here. To bring them to another computer use
  "导出备份" and "导入备份" on the library page.
