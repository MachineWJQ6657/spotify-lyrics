# To do on Windows

Written on the Mac on 2026-11-30 and brought up to date on 2026-12-02, for the session that works on the Windows
machine. The macOS port is described in `docs/macos-port.md`; this file lists what the Windows side has to do so
that both systems carry the same version with the same features. Tick an item off by replacing it with what was
found.

Where things stand on 2026-12-02:

- `main` holds the macOS package, the macOS updater, the changes of section 3 and the translation sources of
  section 4. All of it was built and tried on the Mac only; on Windows nothing but the tests in CI has seen
  it.
- **2026-12-02, from Windows:** sections 3 and 4 were gone through on the Windows machine (results below), and
  `main` now carries **0.5.2**: the Windows copy on that machine was deployed from it with `scripts/qa/deploy.ps1`.
  The user then asked for the release and for automatic updates on Windows ("发布并做更新"): `main` carries
  **0.5.3** with the Windows installer part (section 1) and a smaller package.
- Section 1 is done, and so is the first release: the workflow was run by hand on `main` (both jobs passed, the
  runner's Windows package included), then the tag `v0.5.3` was pushed and the release published with the
  packages of both systems, `latest.yml` (with its size) and `latest-mac.yml`. Macs with 0.5.1 installed should
  take it by themselves: see that one does. No installed Windows copy exists yet to take a later release.
- **2026-12-03, from Windows:** `main` carries **0.5.4**, which asks QQ Music as a fourth lyric source (`fetchQQ()` in
  `electron/lyrics-provider.ts`: its song search, then the lyrics and Chinese translations of the best entries in
  one request, with no account and no signature). Nothing in it belongs to one system: the Mac only has to pull.
  The provider revision is 48, so every saved song is looked up once more when it next plays. Released the same
  day as `v0.5.4` (the Release workflow built and checked both systems): installed Macs take it by themselves.
- **2026-12-04, from Windows:** `main` carries **0.5.5**, matching fixes found by running the lookup over a whole
  saved library (339 songs, 10 answers changed): an entry under another title of the artist counts only on its album
  or on the recording's own length to the millisecond, one provider's file listed several times is one witness, a
  file for a shorter cut gives way to a complete one, and a saved search result that nothing confirmed is withdrawn
  when the new lookup finds nothing (`src/lib/unconfirmed-search-result.ts`). Provider revision 49. Nothing in it
  belongs to one system.
- **2026-12-05, from Windows:** `main` carries **0.5.7**, the overlay's interaction: the lyrics page draws eight
  resize handles and the window's frame (`.overlay-handle`, `.framed` in `src/styles.css`), the main process says
  when the frame shows (`publishOverlayFrame()`) and sizes the window from the pointer's travel
  (`electron/overlay-resize.ts`), and an unlocked window takes input over its whole rectangle once the pointer has
  reached the words or an edge (`engaged` in `electron/overlay-input.ts`). The bar has a "立即重新校准" button
  (`src/lib/listen-bar.ts`, `src/hooks/useListenBridge.ts`, IPC `listen:*`); it is 322 wide now. A self-test view,
  `--syllable-qa-view=overlay-resize`, drives all of it with a pointer of its own (`qaCursor`). None of it is
  Windows-only code, and none of it was run on macOS. Not published as a release.
- **2026-12-04, from Windows:** `main` carries **0.5.6**, three more matching rules in `weightedScore()`: a Latin
  title counts as romanized Japanese only when its consonant pairs are doubled ones (an English word with "tr" or
  "ct" used to be vetoed by the kana of the native title), the recording's own length means within 10 ms (within
  100 ms one song in twenty met another song of its artist), and a title or artist written in traditional Chinese
  is also compared in simplified characters, for every provider. Provider revision 50. Neither 0.5.5 nor 0.5.6 is
  published as a release: the owner said not yet, so installed copies stay on 0.5.4. The library replay now uses
  the length the app looks a song up by (`dump-originals.cjs` restores a crossfade-shortened one). Nothing in it
  belongs to one system.
- Two checks of `scripts/verify-package.cjs` looked for the exact text of lines the port changed
  (`Menu.setApplicationMenu(null)`, `new Tray(iconPath)`); they now accept the macOS branch beside it. A change to
  `electron/main.ts` made on the Mac can fail that script without failing a test: it only runs on a Windows package.

The rule of the port still holds the other way round: nothing here may change how the macOS build behaves. Code for
one system sits behind a check of `process.platform`, and the tests of both systems run in CI.

## 1. Automatic updates (both systems since 0.5.3)

An installed copy keeps itself up to date from the releases on GitHub: on macOS a copy in a folder it may write
to, on Windows a copy the installer put in place for the current user.

What is already there for both systems:

- `electron/update-feed.ts`: the addresses, and the reader of the list electron-builder writes beside the packages.
  It already knows Windows: the list is `latest.yml`, the package is the file ending in `-Setup.exe`.
- `electron/app-updater.ts`: asks for the latest release's list, fetches the package when the list names a higher
  version, checks its size and SHA-512 against the list, and hands it to an `UpdateInstaller`. Everything that
  belongs to one system is behind that interface (four functions: `unsupportedReason`, `pending`, `prepare`,
  `install`).
- `electron/main.ts`: `startUpdater()`, the three `app:update-*` handlers, the install on quit (in `before-quit`)
  and the quiet-moment install (nothing playing and the main window not open; the app comes back with
  `--syllable-autostart`).
- The row "自动更新" in `src/components/InfoView.tsx` with its texts (`src/lib/app-update.ts`), shown only when the
  main process reports `supported`.
- `.github/workflows/release.yml`: pushing the tag `v<version>` builds and checks the packages of both systems and
  publishes them as one release, `latest.yml` and `latest-mac.yml` included.

What Windows got (2026-12-02, version 0.5.3):

- [x] `electron/windows-update-install.ts`, with its tests beside it:
  - `unsupportedReason()`: a copy is updated when the installer's uninstaller (`Uninstall <name>.exe`) lies beside
    the program file and a file can be made in that folder. The portable zip and a copy put in place by
    `scripts/qa/deploy.ps1` have no uninstaller; a copy installed for all users sits in a folder the user cannot
    write to. Those copies do not show the row "自动更新". A silent run on a copy installed for all users would
    raise the system's consent prompt (the installer template elevates itself); that was left out on purpose.
  - `prepare()`: reads the product name and version the fetched file states about itself (the version block,
    read as UTF-16 from the file's first megabytes: no PowerShell) and refuses another program or another
    version than the list named. The installer is then kept in `updates/staged/<version>/`.
  - `install()`: writes `updates/install.cmd` and starts it detached and hidden. The script waits for the app's
    process to end, runs `Setup.exe /S --updated /D=<the app's folder>`, and starts the program file again with
    the arguments the main process gave. `--force-run` is not used: the installer starts the app without
    arguments, and the quiet install has to come back with `--syllable-autostart`. Everything reaches the script
    in environment variables, so the script file is the same plain text whatever the folders are called.
  - An installer that did not do its work is not run again by the app itself: `attempt.json` names the version
    tried, and a later start that is still older leaves it in place. The button on the settings page still runs it.
- [x] `startUpdater()` chooses the installer by system and starts on Windows too.
- [x] `scripts/verify-package.cjs`: `windowsUpdater`, and `onlyNeededModules` for the smaller package (below).
- [x] Rehearsed on the Windows machine without publishing: an installed stand-in 0.5.90 (built under another
  product name and app id, so that it shared nothing with the user's own copy) fetched 0.5.99 from `127.0.0.1`,
  checked it, quit, was replaced, and came back as 0.5.99 with the same arguments 16 s later. A package changed by
  one byte was refused ("the package does not match the list"), and so was a list naming another version's
  installer ("the fetched installer is not version …"). A deliberately failed install was not retried.
  `scripts/qa/serve-folder.mjs <folder> <port>` is the server used.
- Not seen: the quiet-moment install by itself (a song was playing; the same `install()` ran from the settings
  page's request and on quit), a folder with characters the command line acts on (`&`, `(`: covered by tests
  only), and a real release.

The package also got smaller (installer 137 MB to 118 MB, installed 454 MB to 400 MB):

- `lucide-react`, `react`, `react-dom` and `zustand` are `devDependencies` now. The window's bundle already holds
  them; the main process never loaded them. This holds for the macOS package too *(check the first workflow run)*.
- `build.win.files` leaves out koffi's builds for other systems (`win32_x64` stays), koffi's sources, the browser
  builds of kuromoji and zlibjs, and source maps. `build.win.compression` is `maximum`.
- `build.nsis.differentialPackage` is `false`: the installer is packed as one solid archive instead of in blocks
  for electron-updater's partial downloads, which this app does not use. **electron-builder then leaves the
  package's size out of `latest.yml`**, and the app refuses a list without it. `scripts/complete-release-list.cjs`
  adds it and checks the list against the files; the Release workflow and `npm run dist` run it.
- Left alone: Chromium's 55 locale files (`app.getLocale()` depends on them, and the queue request sends it),
  `dxcompiler.dll` and the licence file.

Found on the Mac, and likely to matter on Windows as well:

- Inside Electron, Node's file functions take an `app.asar` for a folder. `fs.rm` on an app folder failed with
  `ENOTEMPTY`, and no unit test shows it, because tests run outside Electron. Remove such folders with a system
  tool, or with `original-fs`.
- Fetch with Electron's `net.fetch`, as `startUpdater()` does: it follows the system's proxy settings, Node's
  `fetch` does not.
- A release without packages for a system, or no release at all, answers 404 for the list. That is "nothing newer",
  not an error.

## 2. One version, released together

- A version is released by pushing its tag: `git tag v<version> && git push origin v<version>`, on the commit of
  `main` whose `package.json` carries that version. The Release workflow refuses a tag that does not match.
- Run by hand from the Actions page, the same workflow builds and checks both packages and publishes nothing. Use
  it before a tag when the packaging changed.
- The Windows job runs `electron-builder --win --publish never` and then `scripts/verify-package.cjs` on
  `release/win-unpacked`, on a GitHub runner. Until now Windows packages were only built on the Windows machine
  *(check on the first run that the runner's package passes, `libspotifyctl` under `app.asar.unpacked` included)*.
- Local deploys (`scripts/qa/deploy.ps1`) can stay for candidates. Once Windows updates itself, a copy installed by
  the installer follows the releases.
- The changelog (`src/lib/changelog.ts`) is shown on both systems. Say so in an entry when it concerns one system
  only.
- [ ] The first release has to carry a version above 0.5.1: the copies installed on Macs are 0.5.1 and take only a
  higher one. `src/lib/changelog.ts` already has an entry for 0.5.2, hidden until the version is 0.5.2. Bump with
  `scripts/qa/bump.py` when both systems are ready, run the workflow by hand once, then push the tag.
- [ ] After the first release, see an installed copy take it: until now the Mac's updater was only rehearsed with a
  stand-in version served from `127.0.0.1`.

## 3. To confirm on Windows after the Mac's changes

None of these should change anything on Windows; each is a place where that was reasoned, not seen.

- [x] The settings page looks as before: no row "自动更新" (seen in the test instance).
- [x] `src/styles.css` ends with rules for macOS (`.platform-darwin …`); the class is not set on Windows. Both
  overlay checks pass (run them with Electron, not Node: `node_modules/electron/dist/electron.exe scripts/…`).
- [x] CI now runs the tests on macOS as well (`test-mac`). A change that breaks the Mac shows there; the Windows
  session does not need a Mac to see it.

- [ ] Listening calibration reads its Python through `ctcPythonPath()` now (`electron/audio-sync/local-ctc.ts`):
  `ctc-runtime\Scripts\python.exe` on Windows as before. Its tests pass on Windows; a listening session with the
  real model was **not** run after the change. Confirm the model is still found.
- [x] `conditionsKey()`: the tests pass on Windows, and the user's library (saved by 0.5.1) loaded in 0.5.2
  without an entry in `error.log`. No listening session was watched.
- [ ] Texts go through `keyNames()`, which changes nothing off a Mac. `Ctrl+wheel` on the lyrics and `Ctrl+Enter`
  in the find box go through `commandKeyHeld()`, which is `event.ctrlKey` off a Mac.
- [x] Both READMEs now describe macOS as well.

## 4. Translation sources (2026-12-02, both systems, tried on the Mac only)

Until now the Chinese translation was one merged text whichever lyric source was chosen, so choosing another source
never changed it. Now it can be chosen by itself, per song.

What changed:

- The source menu (`src/components/SourceMenu.tsx`) leads with "中文翻译来源": automatic, or one provider's
  translation alone, each with the lines it covers. The rows that choose the original are folded under one line,
  "歌词时间轴来源", closed until asked for: the providers' words are the same, only their timing differs. It
  opens by itself when a source was chosen by the user or the chosen one had nothing.
- `electron/lyrics-provider.ts`: `mergeChineseSupplementals()` follows the choice. A chosen translation source
  gives its wording alone, without lines from the others. Without a choice, a chosen lyric source's own translation
  leads when it covers at least half of what the fullest covers, and gaps are filled from the others. Without
  either, the rule is the one from before.
- Kugou's translations are read now (`kugouTranslationFromKrc()`): one more request per Kugou entry, for its own
  format, beside the request for the timed text.
- A song's document carries `translationPreference`, `availableTranslations` and `translationUnavailable`
  (`src/types.ts`); the choice is saved in the library with the song. `setTranslationSource()` in the store looks
  the song up again and keeps the offsets, the lyric source and the calibrations.

To look at on Windows:

- [x] The menu, on a Japanese song that both NetEase and Kugou translate (39 lines each): choosing Kugou, then
  NetEase, then "自动选择" changed the translation on the page each time and came back to the first text; the
  chosen row carries "正在使用" and the song's `translationPreference` is saved. The desktop lyrics were not looked
  at.
- [ ] A song with Chinese lyrics, and one whose translation the user supplied: the menu shows no translation part.
- [x] A change of translation source took about 0.5 s on that song (provider results are reused). The first
  lookup of a new song with the extra Kugou requests was not timed.
- [ ] A library saved by 0.5.1 is read as before, and a choice made now is still there after a restart.
- [ ] The menu's size and the fold at 100 % and 150 % scaling; the page was looked at on one Mac display only.
- [x] NetEase's and Kugou's translations do differ: on the song tried the two texts were not the same (compared
  by fingerprint, 39 lines each), and the automatic choice equalled NetEase's.

## 5. Needed from the Windows machine

- [ ] The recognition model, for listening calibration on the Mac: the folder `.tools/audio-sync/romajiasr-v1.0.0`
  (`unpacked/model.onnx`, `unpacked/model.with-logits.onnx`, `unpacked/phoneme_vocab.json`, about 380 MB). It goes
  to `~/Library/Application Support/Syllable/audio-sync/` on the Mac. It is never committed.
- [ ] Where the model came from and how `model.with-logits.onnx` is made from it, written down in the repository
  (without the files), so that the next computer does not need the first.

## 6. What macOS still lacks

For the overview only; the details are in `docs/macos-port.md`.

- Listening calibration: prepared, but it waits for the model (section 5) and for one check of the capture.
- The immersive page in macOS's own full screen.
- Several checks by eye (the Dock icon, the menu-bar icon, the system's window buttons, the overlay over full-screen
  apps).
