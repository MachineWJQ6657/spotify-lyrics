/** English release notes by version, shown on the help page in English; a version without an entry shows the Chinese notes. */
export const CHANGELOG_EN: Record<string, string[]> = {
  '0.5.7': [
    'The desktop lyrics can be resized by hand: unlocked, each edge has a strip 12 pixels wide to drag and each corner an area of 28, and the pointer turns into the resize arrow over them. Only the outermost 5 pixels of the window could be dragged before, and the edges of the window could not be seen.',
    'The unlocked lyrics draw their own frame, a mark in each corner and a short bar on each edge: once the pointer has touched the lyrics or an edge, for as long as it stays inside the window, and for a few seconds after unlocking. The whole window can be dragged then, so a click on the way from the words to a corner no longer falls through to the window underneath. Locked, nothing is drawn and every click passes through, as before.',
    'The bar above the lyrics has a "Calibrate again" button: one click listens to the song that is playing and calibrates it anew. The button is green while the song is being listened to, and its tooltip shows the current result for the song.'
  ],
  '0.5.6': [
    'Some English titles (words with two different consonants in a row, such as Untrue or Action) used to be read as romanized Japanese. The kana of the Japanese title a source lists did not spell them, so the entry of the song itself was ruled out and no lyrics were found. They are found now, and an entry whose length equals that of this recording counts even when the title cannot be read as its kana.',
    'A length that "equals that of this recording" now means within a hundredth of a second: within a tenth, one song in twenty meets another song by the same artist.',
    'Chinese songs that Spotify names in traditional characters now also match the entries NetEase Cloud Music, Kugou and LRCLIB list in simplified ones (only QQ Music did before), so the source menu has their timelines too.',
    'Songs already in the library are looked up once more the next time they play.'
  ],
  '0.5.5': [
    'A song whose title Spotify shows in English or in Latin letters no longer gets the lyrics of another song by the same artist: such a song is matched only by an entry on the same album, or one whose length equals that of this recording to the millisecond. When one of several candidates has exactly that length, it is the one used, and its translation comes back with it.',
    'Lyrics matched that way before, and never confirmed by listening calibration, are taken out of the library when a new lookup finds nothing for the song.',
    'The same lyric file listed several times by one source counts once: for some songs this used to pick an entry with a wrong length, whose Chinese translation then did not fit, leaving the whole song untranslated. Those translations are back.',
    'Lyrics made for a shorter cut of a song (later and later as the song goes on, and ending halfway) give way to a complete file.',
    'Songs already in the library are looked up once more the next time they play.'
  ],
  '0.5.4': [
    'A new lyric source, QQ Music: it is asked along with LRCLIB, NetEase Cloud Music and Kugou, and the best match of them all is chosen automatically. Its timeline can also be chosen by itself in the source menu next to the song title.',
    'QQ Music\'s Chinese translations are read as well: "Chinese translation source" has a row for QQ Music, to use its translation alone, and with the automatic choice it fills lines the other sources leave out.',
    'Songs already in the library are looked up once more the next time they play; after that the source menu shows QQ Music\'s line counts for them.'
  ],
  '0.5.3': [
    'The Windows version updates itself as well: a copy put in place by the installer fetches the installer of a new release on GitHub, checks it, and installs it while nothing is playing and the main window is closed, then comes back in the tray. "Automatic updates" on the Settings page checks at once, or restarts into a version that has been fetched.',
    'When a new version has been fetched and Syllable is quit, it is installed after the quit, and the next start is the new version.',
    'The portable copy and a copy installed for all users have no "Automatic updates" row: they are updated by downloading the new package.',
    'The automatic choice of the Chinese translation now goes with the lyric source: when the lyrics are Kugou\'s version and Kugou\'s own translation covers no fewer lines than the others, that translation is used. Until now NetEase\'s translation still led in that case, the one with fewer lines.',
    'The installer went from 137 MB to 118 MB, and the installed app from 454 MB to 400 MB: the native modules of other systems and the copies of modules the window already carries are left out, and the installer is packed more tightly.'
  ],
  '0.5.2': [
    'New in the source menu: "Chinese translation source". The translation can come from NetEase Cloud Music alone or from Kugou alone. Until now the Chinese translation was the same merged one whichever lyric source was chosen.',
    'When a lyric source is chosen, the Chinese translation is that source\'s own by default, with missing lines filled from the others; choosing another lyric source changes the translation with it.',
    'Kugou\'s Chinese translations are now read as well, which gives many songs a second translation source.',
    'The rows that choose the source of the original are folded under "Source of the lyric timing" at the bottom of the menu: the sources give the same words, only their timing may differ a little.',
    'New: a macOS version. It follows the Spotify desktop app on the Mac and has the desktop lyrics, a menu-bar icon and start at login. A copy in Applications updates itself from new releases on GitHub.'
  ],
  '0.5.1': [
    'A new icon: three lyric lines set as the S of Syllable. The first has been sung, the second is half sung, the third is still to come. The earlier green disc with a note was easily taken for the icon of Spotify in the taskbar.',
    'The icon comes in dark, light and green; choose under "App icon" on the Settings page. The taskbar, the tray and the windows change together, and the next start comes up with the chosen one.',
    'The icon on shortcuts is taken from the program file: the dark one.'
  ],
  '0.5.0': [
    'New: the immersive lyric page (F11, or the button right of the song title). The main window fills the whole screen with the album cover behind it, the lyrics large and centred, the line being sung shading into the colour of the cover, romaji and kana in that colour. Made for a second screen or a television.',
    'On the immersive page the song title and the player bar lie over the top and bottom: they come when the pointer moves and go 2.5 seconds after it rests. Space, the arrow keys, clicking a line to play from it and Ctrl+F work as usual. Esc or F11 again leaves it.',
    'The earlier "focus mode" is now part of the immersive page.'
  ],
  '0.4.100': [
    'A listening result can be gathered over several plays: when a song is skipped or paused before enough was heard, the lines already heard are kept and count the next time the song is played in the same way, instead of starting over.',
    'Kept lines are used only for the same song, the same lyrics and the same way of playing; when three lines of the play going on do not agree with them they are dropped. A play in which the crossfade setting changed neither keeps lines nor uses them. They are not kept when the app is closed.'
  ],
  '0.4.99': [
    'Listening calibration adjusts early and settles later: once three lines agree, the lyrics of this play follow them at once while listening goes on; the result is saved when enough was heard.',
    'Sound is handled in sliding windows: three in the first sixteen seconds, then one every eight, so every line is heard whole at least once. The recognizer runs only a little more often than before.',
    'A check of a song that is already calibrated ends as soon as three lines sit at the saved offset.',
    'The song decides when it is listened to: a stretch without a line to sing by the lyric times (an intro, a break) is not recognized; listening waits for the singing.'
  ],
  '0.4.98': [
    'A lyric source sometimes puts a translation into another language where the romaji belongs (one song came with Vietnamese as its romaji). Such a row is no longer shown as it comes: a row labelled romaji has to read like the kana of the Japanese lines, or the romaji is made on this computer instead. Chinese and English translation rows are checked against their labels in the same way.',
    'Listening calibration follows how a song is played: a song that is calibrated is listened to once more when it is played in a way it has not been heard in (another crossfade setting in Spotify, or picked by hand instead of following the song before it). The same result: that way of playing is noted and not listened to again. Another result: it is used for this play only, and kept for plays of that kind once a second such play hears the same.',
    'When the crossfade setting of Spotify is changed in the middle of a song, that song is listened to again at once; what is heard holds for this play only and the calibration saved for the song stays. A song heard for the first time in such a play does not get its calibration from it.',
    'A check that could not place the lines no longer turns a calibrated song into "inconsistent".',
    'The lyric languages in the "Display and sync" panel look as they did before.'
  ],
  '0.4.97': [
    'The desktop lyrics take their colour from the album cover (when playing from Spotify on this computer): the lyric line shades from its own colour into the colour of the cover, and romaji, kana and furigana are in it, so each song has its own colour. A cover without a colour to speak of (black and white, grey) leaves the usual colours.',
    'New, off by default: "Sweep through the line". The part of the line already sung changes colour from the left, evenly over the time the line has, in ten steps a second.',
    'Both are switched under "Overlay" in the "Display and sync" panel. A row given a colour of its own keeps it; rows that follow the cover say "From the cover" in the list of row colours.'
  ],
  '0.4.96': [
    'The blurred album art is behind the main window again (0.4.94 had made the ground a plain colour). The layout and the other changes stay.'
  ],
  '0.4.95': [
    'The lyrics library is a compact list: about ten songs to a screen, each row naming the languages of the song, its lyric source and its timing correction at the right; the view, export and remove buttons appear when the pointer is on the row.',
    'The library and the Find lyrics page show album covers: a small copy of the cover is kept for songs played on this computer. Songs saved earlier get their cover the next time they are played.',
    'Find lyrics, Preferences, Lyric sources and Help lost their large page titles, and their contents are lists. Main buttons are light; green now only marks switches and what is selected.'
  ],
  '0.4.94': [
    'A new layout for the main window: the navigation is a column of icons (Now playing, Find lyrics, Lyrics library, Settings), the lyrics take the whole width, and the song title and source are one row. The ground is a plain colour; the album art is no longer behind the window.',
    'The "Display and sync" panel opens when it is wanted: the sliders button right of the song title opens it, the same button or the close button on the panel puts it away. Each group of settings is on a card, and the lyric languages are a list of tick boxes.',
    'The player bar has a "Desktop lyrics" switch at its right, so the overlay can be shown or hidden from any page. The song title and cover appear once on the Now playing page; on other pages they stay in the bar.',
    'Preferences, Lyric sources and Help are under the settings icon, as a row of tabs. Chinese interface text uses Noto Sans SC, which has the weights between regular and bold.'
  ],
  '0.4.93': [
    'A set of new rules for reading Japanese; the kana row, furigana and the romaji row change together. Words the dictionary cut in the middle are read as whole words: 失くす as "nakusu" (it was "shitsu kusu"), 愛おしい as "itooshii", 征く as "yuku", 彷徨う as "samayou". Spellings the dictionary does not know have readings now: 騒めく, 揺蕩う, 取り憑く, 儘 and others.',
    'A kanji that was taken for the end of a compound and read the Chinese-derived way is read as the word it is on its own: "iro" in 夏色, "ima" in 今 空の下, "toki" in もう時が, "ba" in 踏み場. 君の側に is "soba"; 向こう側 stays "gawa".',
    'Figures with their counters: 一歩 is "ippo", 何千回 "nanzen kai", 20分 "pun". The old attributive forms 流るる and 晴るる are "nagaruru" and "haruru".',
    'For Japanese songs already in the library the romaji is made again on this computer under the new rules the next time they are shown; no new lookup.'
  ],
  '0.4.92': [
    'Kana and romaji readings now take the romaji that comes with the lyrics into account: where the analysis read kanji the Chinese-derived way and the source writes a native word, the source is followed. 今 read as "kon" becomes "ima", 色 read as "shoku" becomes "iro", and a line that sings 他人 as "hito" is marked that way. Kanji the analysis could not read (騒 of 騒めく) get their reading. The kana row, furigana and the romaji row change together.',
    'Japanese songs already saved in the library are looked up once more the next time they play, to get these readings; each song once.'
  ],
  '0.4.91': [
    'Lyrics timed word by word now get furigana too: the readings stand over the kanji and the words still light up as they are sung. When the kanji under one reading are sung separately (今日 on two beats), the reading stands over them together. The main window and the desktop lyrics both show it.',
    'Lines that already print a reading in brackets stay as they are.'
  ],
  '0.4.90': [
    'New: furigana. With "Kana" switched on there is now "Where kana goes" below it: choose "Over the kanji" and each reading stands right over its kanji instead of in a row of its own; "A row of its own" is how it was. The main window, the "Find lyrics" page and the desktop lyrics all follow it.',
    'Furigana takes the color of "Kana" under "Row colors". Selecting and copying lyrics copies the lyrics themselves, without the readings above them.',
    'Lyrics timed word by word, and lines that already print a reading in brackets, stay as they are and get no furigana.'
  ],
  '0.4.89': [
    'Pasting a translation reads web pages better: a chorus the page wrote once is used every time it is sung; when the translation is shorter than the song (the first half only), the later lines stay empty and the earlier ones are no longer stretched out of place; the song title, links, lines such as "Translated by…", and the original or romaji printed alongside the translation are left out.',
    'The paste window: switching to another settings tab no longer loses what was pasted; it says so when the song has changed; selected text can be dragged into the box; pasting a whole page asks for the translation only; and after placing it says how many lines are empty.',
    '"Row colors" for the desktop lyrics has a new row, "Sung words": the words already sung in word-timed lyrics (green by default) can have a color of their own, white included. Dragging in the color picker is smoother for the settings window and the overlay.',
    'Kana and romaji readings: 何 is read "nan" only before the particle て (the last version also read 何照らす that way); 1人 and 2人 are read "hitori" and "futari", 月 after a figure "gatsu" (8月 is the month), and 君 at the start of a phrase "kimi". Romaji the app generated is made again with the new readings the next time the song plays.',
    'Editing lyrics with the kana row on no longer analyses the whole song at every keystroke; the lines you did not change keep their kana.'
  ],
  '0.4.88': [
    'Desktop lyrics can have a color for each row: under "Row colors" in the overlay settings there is a swatch for the original, kana, romaji, translation and the next line. A row you have not changed keeps its color, and "Restore defaults" brings back the original colors in one click.',
    'The former "Text color" choices (white / Spotify green / warm white) only ever colored the song title shown before the first line and never the lyric rows; "Row colors" replaces them, and the title follows the color of the original.'
  ],
  '0.4.87': [
    'New: a kana row. Switch on "Kana" under "Lyric languages" and Japanese lyrics get a row of kana below each line: kanji become hiragana, and what was already kana, katakana words included, stays as written. It shows in the main window, in desktop lyrics and on the "Find lyrics" page.',
    'The readings are made by the app from a dictionary, the same ones the generated romaji uses; a rare character the dictionary does not know keeps its kanji. A line without any kanji is not repeated.',
    'With "Kana" or "Romaji" on and a song that is not Japanese, the switch is marked "not here" and the note below no longer suggests looking for a translation on the web.'
  ],
  '0.4.86': [
    'The switches under "Lyric languages" are now one to a row. Side by side, a switch marked "not here" took room from the one next to it and its name broke into two lines. The name is now on the left and what is said about it on the right, on one line.'
  ],
  '0.4.85': [
    'A translation can now be pasted in: when a song has no translation in a language (English, say), switch that language on under "Lyric languages", use "Search the web" to find a translation in your browser, copy it and use "Paste a translation"; the app puts it on the lyrics line by line and saves it. An English translation of a Japanese song is matched by meaning, so it fits even when the page breaks its lines differently from the lyrics.',
    'Matching by meaning uses the open dictionary JMdict (EDRDG, CC BY-SA 4.0).'
  ],
  '0.4.84': [
    'The switches under "Lyric languages" now say what they can do for the song on screen: a language the song lacks is marked "not here" (most songs have no English translation, so switching it on looked like nothing happened), and the language the song is in is marked "original" (it is always shown). A language that is switched on but missing in this song is named below the switches.'
  ],
  '0.4.83': [
    'Looking up and matching lyrics now happens on a thread of its own. Matching a new song used to keep the app from anything else for 0.1–0.2 s (playback updates and the reaction of desktop lyrics to the mouse waited for it); the app no longer pauses for it.'
  ],
  '0.4.82': [
    'Fixed the mouse cursor stuttering now and then while Syllable was running, even in the background: desktop lyrics used to install a system-wide mouse hook, so every mouse movement on the computer waited for Syllable, and whenever it was busy (for example matching lyrics at a song change) the cursor hitched; the hook is no longer used',
    'Two short pauses of the app itself at a song change are gone as well: listening calibration used to ask Windows for the list of screens at every song (about 0.5 s) and now asks once until the displays change, and the same lyric text is no longer parsed over and over while candidates are compared.'
  ],
  '0.4.81': [
    'When listening calibration measures an offset of 1.5 s or more, it is used at once and measured again the next time the song plays: it is kept for good only when both agree, otherwise the newer one replaces it. An offset from a play that was itself off (for example after switching Spotify crossfade in the middle of a song) no longer stays'
  ],
  '0.4.80': [
    'Lyric matching is no longer thrown off by Spotify crossfade: Spotify reports every song shorter by the crossfade time, which could match another edit of the song, re-match it a few seconds into a play, and leave a saved calibration not applying after the setting changed or a song was picked directly; lyrics are now always matched by the real length of the recording',
    'The help page shows the crossfade time that was detected'
  ],
  '0.4.79': [
    'The interface is available in English: choose Chinese, English or Follow the system under "Language" on the Preferences page; the main window, desktop lyrics, tray menu and messages all follow',
    'On a system whose language is not Chinese, the interface starts in English'
  ],
  '0.4.78': [
    'New Find lyrics page: read lyrics without playing anything. Search by song title or artist and open a song to see the same lyrics as during playback, with translation and romaji; right-click to copy, Ctrl+F to find in the lyrics',
    'Songs in the lyrics library can be opened and read directly (the "View lyrics" button on the right of each song, or type the title on the Find lyrics page)',
    'When Spotify is not playing, the Now playing page has a Find lyrics button at the top right'
  ],
  '0.4.77': [
    'The desktop overlay uses fewer resources: word highlighting and the fade-in on a new line now happen in a few steps, look almost the same and draw 90% fewer frames; while playing word-by-word lyrics the overlay\'s CPU use dropped from about 28% to about 4% (of one core)',
    'The overlay toolbar no longer pops up at the slightest touch: it appears after the pointer rests on the lyrics for about half a second; a pointer just passing by does not show it, it hides after the pointer stays still on the lyrics for 2.5 seconds, and moving and resting again brings it back',
    'The main window uses fewer resources: scrolling to a new line and the progress bar only redraw when something actually changes; with both windows open overall use is about 30% lower'
  ],
  '0.4.76': [
    'Tightened several rules the last two versions made too wide: short tracks with only a few lines are no longer shifted by a whole line; kanji words inside the lyrics (永遠, 運命) are no longer taken for a Chinese translation; credits with lowercase names such as "编曲：fox capture plan" are hidden as before; after a long pause, playback resumes at the position Spotify reports, as before'
  ],
  '0.4.75': [
    'An overlay dragged to the bottom of the screen (over the taskbar) is no longer moved back up when you unlock the PC, wake it from sleep or restart',
    'Library: after removing several songs in a row you can undo them all at once; special characters (/ : ? etc.) in exported file names are replaced, so exports no longer fail'
  ],
  '0.4.74': [
    'Fixed problems from the previous versions: when a whole translation track ran 0.6–1.2 seconds ahead of the lyrics, fast passages got the previous line\'s translation (now the track\'s overall offset is estimated before lines are matched, so early or late both land right); when lead and backing vocals share a time, the lead line\'s translation appeared on the backing line after it; embedded translations covering only part of the lyrics were not split into a translation track',
    'Part markings in lyrics ("和声：啦啦啦" and the like) are no longer removed as credits',
    'Lyrics no longer lag half a beat when you resume right after pausing; the lyrics list no longer slides half a screen when the main window opens'
  ],
  '0.4.73': [
    'More lyric lines have Chinese translations: when the chorus was translated only once, the other repeats show it too; lines are no longer lost when the translation is split into lines differently (《猫日》 had translations on only 18 of 38 lines); the same line written slightly differently on each side (想って / 思って) is matched too',
    'Credits at the start of a song (Guitar:, 贝斯:, Lyrics by: etc.) are no longer shown as lyrics',
    'Sync: the position correction after a song change no longer waits 5 seconds; lyrics no longer flash back at the moment of pausing; lyrics no longer freeze for 5 seconds after changing songs while paused; clicking the same line repeatedly to jump no longer makes the lyrics run early',
    'LRC import: files without timestamps are no longer imported as empty tracks; GBK, Shift_JIS and UTF-16 files can be read; a file in the song\'s own language counts as the original rather than a translation; an LRC dropped onto a song without synced lyrics is shown as its lyrics directly',
    'Lyrics editing: after nudging times or editing words, listening calibration and "calibrate to the singing" keep working (before, the lyrics jumped back as a whole); word-by-word lyrics update after editing words; candidate lyrics can be applied while the automatic search is still running',
    'Restoring a backup keeps your edited lyrics and manual offsets rather than versions fetched automatically later'
  ],
  '0.4.72': [
    'The main window scrolls smoothly to the next line (before, it jumped to every line)',
    'Lyric text can be selected with the mouse, and the right-click menu can copy the selection',
    'Fixed: in fast passages, translations and romaji with slightly off timing shifted down a line as a whole (most visible after nudging a track by 100 ms or importing a translation from elsewhere)',
    'Fixed: the list stopped following playback after right-clicking a lyric; Esc sometimes did not close the find bar; words with curly quotes or accents (don’t, café) could not be found',
    'Fixed: the first word of each line of word-by-word lyrics was sometimes missing; of two lines at the same time the overlay showed only the second; after Spotify closed, the overlay sometimes stayed on the first line of the previous song',
    'Translation alignment: a translation identical to the lyric line is no longer missed because of a similar neighbouring line'
  ],
  '0.4.71': [
    'Translations line up better: very short lines (Yeah, ねえ and the like) no longer get the translations of both neighbours; when a line is split in two, the second half\'s translation no longer slips to the next line; for short lines less than 1.2 seconds apart, translations are no longer a line late',
    'Lyrics are chosen more reliably: a song with a long interlude is no longer replaced by another song by the same artist with a similar title; the same NetEase Cloud Music version is no longer counted twice and preferred over the one playing; all-kanji lines repeated in the chorus are no longer taken as a Chinese translation',
    'A lyric source that stalls halfway no longer leaves "Searching" on screen forever; unfinished NetEase Cloud Music results are looked up again later (before, such songs had no translation until a restart)',
    'Saved songs are matched once more under the new rules the next time they play'
  ],
  '0.4.70': [
    'Listening calibration is steadier: hearing too few lines no longer gives an "inconsistent offsets" verdict (songs judged that way are measured again); a fully repeated chorus no longer puts the offset on the wrong repeat; seeking no longer wastes a calibration attempt',
    'Main window lyrics can be centred (Settings → Lyrics → Main window lyrics alignment)',
    'The help page lists the main window\'s playback shortcuts: Space to play / pause, ← → to skip back / forward 5 seconds'
  ],
  '0.4.69': [
    'New focus mode in the main window (F11 or the button next to the song title): only the title, lyrics and playback bar remain',
    'In the overlay settings "Text transparency" and "Background transparency" are renamed "opacity": 100% is fully opaque and smaller values are fainter (the old names made people turn them the wrong way)'
  ],
  '0.4.68': [
    'More songs get Chinese translations: when Spotify plays a version of a different length, such as the music video version, the same song\'s translation is used and aligned line by line',
    'New "Hide while paused" for the overlay: a locked overlay fades out after 10 seconds of pause and comes back when playback resumes (Settings → Overlay)',
    'Production credits at the start of lyrics (歌唱：, 作詞/作曲/編曲： etc.) are no longer shown as lyrics',
    'Fixed: lyrics search results were applied to the next song after a song change; a playing song removed from the library came back by itself; a failed re-match left an empty entry'
  ],
  '0.4.67': [
    'Fixed: pressing Alt+F4 or Ctrl+W on the desktop lyrics closed the lyrics window until a restart',
    'The toolbar comes back by itself when the pointer stays on the lyrics after dragging them',
    'Opening the main window from the tray or a shortcut keeps its last position and maximized state',
    'New "Recent updates" on the help page, with a small green dot in the sidebar when there is something new; library songs without a cover show a coloured initial'
  ],
  '0.4.66': [
    'The library can be exported and imported as a backup, including lyrics, manual calibration and listening calibration results',
    'The Sync page lists the lyric sources listening calibration compared',
    'The source menu marks sources whose content differs from the automatic choice; fixed overflowing menu descriptions and squeezed song titles'
  ],
  '0.4.65': [
    'Right-click lyrics: copy the line or the whole song (optionally with romaji and translation), or play from that line',
    'The tray icon\'s tooltip shows the song playing',
    'Listening calibration switches sources more reliably: sources that cannot be measured are skipped, it only switches to sources with the same lyrics, and songs judged inconsistent before are handled too',
    'Fixed: the first click on "Recalibrate now" said it had already tried twice'
  ],
  '0.4.64': [
    'The overlay can preview the next line (Settings → Overlay → Show next line)',
    'Ctrl+F finds in the lyrics, searching the original, romaji and translation',
    'The library shows each song\'s lyric source'
  ],
  '0.4.63': [
    'When listening calibration finds that the current source\'s lines are offset inconsistently, it switches to another source and measures again'
  ],
  '0.4.62': [
    'Translation and romaji font sizes scale with the lyrics font size',
    'The help page shows recent errors'
  ],
  '0.4.61': [
    'Better main window fonts; the window size and position are remembered; the app can start at login'
  ],
  '0.4.60': [
    'The source tag next to the song title switches lyric sources',
    'The Sync page can rerun listening calibration right away'
  ]
}
