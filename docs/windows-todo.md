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
  No tag was pushed and no release has been published; the Release workflow has still never run. Publishing
  packages is the user's decision: ask before pushing a tag.
- Still to do, in order: section 1 (the Windows installer part of the updater), then section 2 (release both
  systems together, under a version above the one the Macs have installed).
- Two checks of `scripts/verify-package.cjs` looked for the exact text of lines the port changed
  (`Menu.setApplicationMenu(null)`, `new Tray(iconPath)`); they now accept the macOS branch beside it. A change to
  `electron/main.ts` made on the Mac can fail that script without failing a test: it only runs on a Windows package.

The rule of the port still holds the other way round: nothing here may change how the macOS build behaves. Code for
one system sits behind a check of `process.platform`, and the tests of both systems run in CI.

## 1. Automatic updates (built on macOS, not yet on Windows)

An installed macOS copy keeps itself up to date from the releases on GitHub. On Windows the settings page does not
show the row yet, because nothing can install a fetched package there.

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

What Windows needs:

- [ ] `electron/windows-update-install.ts`, an `UpdateInstaller` (the macOS one is `electron/mac-update-install.ts`,
  with its tests beside it):
  - `unsupportedReason()`: only a copy put in place by the installer can be updated by the installer. Find how to
    tell it from the portable zip and from a copy deployed by `scripts/qa/deploy.ps1` *(check: the uninstaller beside
    the program file, or the uninstall key the installer writes)*.
  - `prepare()`: keep the fetched `Setup.exe` in the updates folder as the one that is ready. Its bytes are already
    checked against the list. The packages are not signed, so there is no signature to check; consider reading the
    file's version *(decide)*.
  - `pending()`: report a kept installer whose version is above the running one; clear away older ones.
  - `install()`: start the installer detached and let the app quit. The NSIS installer electron-builder makes takes
    `/S` (no pages) and `--force-run` (start the app afterwards) *(check both with this project's settings:
    `oneClick: false`, and whether a copy installed for all users asks for elevation)*. For the quiet install the app
    has to come back with `--syllable-autostart`; find how the installer passes arguments on *(check)*.
- [ ] In `startUpdater()` choose the installer by system, and remove `process.platform === 'darwin'` from the line
  that starts it. `relaunchArguments` and the rest stay.
- [ ] Add checks for it to `scripts/verify-package.cjs` (through `scripts/qa/bump.py`, as usual).
- [ ] Rehearse it as on the Mac, without publishing anything: build the installed version and a stand-in newer one
  (`electron-builder -c.extraMetadata.version=0.5.99`), serve the newer one's folder on `127.0.0.1`, and start a
  test instance with `--syllable-hidden-test --user-data-dir=… --syllable-update-feed=http://127.0.0.1:<port>/`.
  The flag is honoured only by a test instance without windows. Rehearse a changed package too: it must be refused.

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
