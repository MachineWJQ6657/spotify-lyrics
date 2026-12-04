import { isRomanizationOf } from '../src/lib/romaji-check'
import type { PlaybackSnapshot } from './spotify'
import { isLyricCredit } from '../src/lib/lyric-metadata'
import { secondaryTrackShift } from '../src/lib/secondary-shift'
import { simplifiedForm } from '../src/lib/chinese-forms'
import { compareOriginalText, type TextReferenceCheck } from './lyrics-text-reference'
import { inflateSync } from 'node:zlib'

export interface SupplementalLyrics {
  language: string
  label: string
  kind: 'translation' | 'romanization'
  syncedLyrics: string
  source: string
}

/** A provider the user can pick as the timed original in the source menu. */
export type LyricsSourceId = 'spotify' | 'lrclib' | 'netease' | 'kugou' | 'qq'
export const LYRICS_SOURCE_IDS: readonly LyricsSourceId[] = ['spotify', 'lrclib', 'netease', 'kugou', 'qq']
const LYRICS_SOURCE_PREFIX: Record<LyricsSourceId, string> = { spotify: 'Spotify', lrclib: 'LRCLIB', netease: '网易云音乐', kugou: '酷狗音乐', qq: 'QQ音乐' }

/** Which provider a result's `source` label belongs to (labels may carry suffixes). */
export function lyricsSourceId(source: string | null | undefined): LyricsSourceId | undefined {
  return source ? LYRICS_SOURCE_IDS.find(id => source.startsWith(LYRICS_SOURCE_PREFIX[id])) : undefined
}

export function isLyricsSourceId(value: unknown): value is LyricsSourceId {
  return typeof value === 'string' && (LYRICS_SOURCE_IDS as readonly string[]).includes(value)
}

export interface LyricsResult {
  /** Providers that returned a timed original for this song, with their line counts. */
  availableSources?: Array<{ id: LyricsSourceId; lines: number; agrees?: boolean }>
  /** The requested source had no timed lyrics for this song; the automatic choice was used. */
  preferredSourceUnavailable?: boolean
  /** Providers that had a Chinese translation fitting the chosen original, with the lines each translates. */
  availableTranslations?: Array<{ id: LyricsSourceId; lines: number }>
  /** The requested translation source had none for this song; the automatic choice was used. */
  preferredTranslationUnavailable?: boolean
  textReference?: TextReferenceCheck
  syncedLyrics: string | null
  plainLyrics: string | null
  source: string
  confidence: number
  matchedDurationMs?: number
  additionalTracks?: SupplementalLyrics[]
  /** At least one community provider failed or exceeded this request budget. */
  transient?: boolean
  /** A verified provider record says this recording has no vocals/lyrics. */
  instrumental?: boolean
  /**
   * Sung words (alignment text) and their Chinese translation, from every
   * entry of this song the provider looked at. Used only while merging, to
   * translate displayed rows that the chosen translation track left empty.
   */
  translationMemory?: Array<[string, string]>
}

export interface LyricsCandidate {
  id: number; trackName: string; artistName: string; albumName: string; durationMs: number
  instrumental: boolean; syncedLyrics: string | null; plainLyrics: string | null; provider: string; score: number
}

const LRC_TIMESTAMP = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?]/g
const KANA = /[\u3040-\u30ff]/
const HAN = /[\u3400-\u9fff]/
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/
const LATIN = /[a-z]/i
const isRomanizedText = (value: string) => LATIN.test(value) && !KANA.test(value) && !HAN.test(value) && !HANGUL.test(value)

function timestampMs(timestamp: string) {
  const match = timestamp.match(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?]/)
  return match
    ? Number(match[1]) * 60_000 + Number(match[2]) * 1000 + Number(`0.${match[3] ?? 0}`) * 1000
    : Number.NaN
}

export interface TimedLyricsRow {
  readonly timeMs: number
  readonly text: string
  readonly normalizedText: string
}

/**
 * One lookup parses the same few lyric texts dozens of times while it compares
 * candidates (about 100 ms of one busy stretch of the main process, measured
 * at a song change). The parsed rows of the most recent texts are kept; each
 * call gets its own array of the shared, frozen rows.
 */
const PARSED_ROWS_LIMIT = 64
const parsedRows = new Map<string, readonly TimedLyricsRow[]>()

/** Expand every timestamp on a physical LRC row into its own logical row. */
export function parseTimedRows(value: string | null | undefined): TimedLyricsRow[] {
  if (!value) return []
  const known = parsedRows.get(value)
  if (known) return known.slice()
  const rows = parseTimedRowsOf(value)
  for (const row of rows) Object.freeze(row)
  parsedRows.set(value, rows)
  if (parsedRows.size > PARSED_ROWS_LIMIT) parsedRows.delete(parsedRows.keys().next().value!)
  return rows.slice()
}

function parseTimedRowsOf(value: string): TimedLyricsRow[] {
  return value.split(/\r?\n/).flatMap(raw => {
    const timestamps = raw.match(LRC_TIMESTAMP) ?? []
    const text = raw.replace(LRC_TIMESTAMP, '').trim()
    if (!timestamps.length || !text || isLyricCredit(text)) return []
    const normalizedText = text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
    return timestamps.flatMap(timestamp => {
      const timeMs = timestampMs(timestamp)
      return Number.isFinite(timeMs) ? [{ timeMs, text, normalizedText }] : []
    })
  }).sort((left, right) => left.timeMs - right.timeMs)
}

/** Split community LRC files that embed Japanese and Chinese at one timestamp. */
/** Characters of everyday Chinese that Japanese does not use (or not on their own) in a kanji-only lyric row. */
const CHINESE_ONLY_WORD = /[的了你们們这這哪吗嗎呢吧啊着没沒么麼她很还還说說让讓给給谁誰把被]/

export function splitEmbeddedTranslation(result: LyricsResult): LyricsResult {
  if (!result.syncedLyrics) return result
  // NetEase occasionally publishes two representations of the same
  // translation at once: Chinese rows are interleaved into `lrc`, while the
  // same rows also exist in the dedicated `tlyric` track. Those interleaved
  // rows may be several seconds after their Japanese source, so the usual
  // same-timestamp bilingual splitter cannot identify them. Use the dedicated
  // translation timestamps as strong evidence, but only after at least three
  // Han-only rows next to Japanese rows agree. This avoids treating a genuine
  // multilingual song as provider noise.
  const knownChineseTimes = (result.additionalTracks ?? [])
    .filter(track => track.language === 'zh-Hans' && track.kind === 'translation')
    .flatMap(track => parseTimedRows(track.syncedLyrics).map(row => row.timeMs))
  const sourcePhysicalRows = result.syncedLyrics.replace(/\r/g, '').split('\n')
  const sourceTimedRows = sourcePhysicalRows.flatMap((raw, physicalIndex) => {
    const timestamp = raw.match(LRC_TIMESTAMP)?.[0]
    const content = raw.replace(LRC_TIMESTAMP, '').trim()
    const timeMs = timestamp ? timestampMs(timestamp) : Number.NaN
    return timestamp && content && Number.isFinite(timeMs) ? [{ physicalIndex, timeMs, content, prefix: timestamp }] : []
  })
  const knownTranslationRows = new Set<number>()
  if (knownChineseTimes.length >= 3) {
    for (let index = 0; index < sourceTimedRows.length; index += 1) {
      const row = sourceTimedRows[index]
      if (!HAN.test(row.content) || KANA.test(row.content)) continue
      const nearestDistance = knownChineseTimes.reduce((best, timeMs) => Math.min(best, Math.abs(timeMs - row.timeMs)), Infinity)
      if (nearestDistance > 250) continue
      const neighboringJapanese = [sourceTimedRows[index - 1], sourceTimedRows[index + 1]].some(neighbor =>
        Boolean(neighbor && KANA.test(neighbor.content) && Math.abs(neighbor.timeMs - row.timeMs) <= 12_000))
      if (neighboringJapanese) knownTranslationRows.add(row.physicalIndex)
    }
  }
  const hasKnownEmbeddedTranslation = knownTranslationRows.size >= 3
    && knownTranslationRows.size / Math.max(1, knownChineseTimes.length) >= .3
  // Some providers expose only the interleaved LRC. Four or more repeated
  // Japanese -> Han-only adjacent pairs establish the same export layout even
  // when each translated line uses a variable reading-duration offset. Real
  // bilingual performances can still be represented more usefully as two
  // selectable tracks, while three isolated pairs remain untouched.
  const alternatingPairs = sourceTimedRows.slice(0, -1).flatMap((original, index) => {
    const translation = sourceTimedRows[index + 1]
    const gapMs = translation.timeMs - original.timeMs
    return KANA.test(original.content) && HAN.test(translation.content) && !KANA.test(translation.content)
      && gapMs >= 180 && gapMs <= 8500
      ? [{ original, translation }]
      : []
  })
  const japaneseRowCount = sourceTimedRows.filter(row => KANA.test(row.content)).length
  const hanOnlyRowCount = sourceTimedRows.filter(row => HAN.test(row.content) && !KANA.test(row.content) && !isLyricCredit(row.content)).length
  // The layout also has to run through the song. Measured against the smaller
  // count alone, four kanji-only sung rows (a hook like 「東京 東京」 after a
  // kana row in each chorus) were the whole "translation": they left the
  // original and appeared as the Chinese of the row before.
  // A translation of only some lines covers less of the song. It is told from
  // sung kanji-only rows (a repeated hook, or different words such as 永遠 /
  // 運命 / 約束) by being Chinese: most of its rows differ from one another and
  // carry a word Japanese lyrics do not write in kanji alone.
  const alternatingCoverage = alternatingPairs.length / Math.max(1, japaneseRowCount)
  const distinctTranslations = new Set(alternatingPairs.map(pair => pair.translation.content)).size / Math.max(1, alternatingPairs.length)
  const chineseTranslations = alternatingPairs.filter(pair => CHINESE_ONLY_WORD.test(pair.translation.content)).length / Math.max(1, alternatingPairs.length)
  const hasAlternatingEmbeddedTranslation = alternatingPairs.length >= 4
    && alternatingPairs.length / Math.max(1, Math.min(japaneseRowCount, hanOnlyRowCount)) >= .55
    && (alternatingCoverage >= .4 || (alternatingCoverage >= .2 && distinctTranslations >= .6 && chineseTranslations >= .5))
  const alternatingTranslationRows = new Set(hasAlternatingEmbeddedTranslation ? alternatingPairs.map(pair => pair.translation.physicalIndex) : [])
  const strippedRows = new Set([...knownTranslationRows, ...alternatingTranslationRows])
  const primaryLyrics = (hasKnownEmbeddedTranslation || hasAlternatingEmbeddedTranslation)
    ? sourcePhysicalRows.filter((_, index) => !strippedRows.has(index)).join('\n')
    : result.syncedLyrics
  const inferredTracks: SupplementalLyrics[] = hasAlternatingEmbeddedTranslation
    && !(result.additionalTracks ?? []).some(track => track.language === 'zh-Hans' && track.kind === 'translation')
    ? [{
        language: 'zh-Hans', label: '中文', kind: 'translation',
        syncedLyrics: alternatingPairs.map(pair => `${pair.original.prefix}${pair.translation.content}`).join('\n'),
        source: `${result.source} · 交错双语拆分`
      }]
    : []
  const initialAdditionalTracks = [...(result.additionalTracks ?? []), ...inferredTracks]
  type Entry = { raw: string; prefix: string; content: string; index: number }
  type Group = { prefix: string; startMs: number; order: number; entries: Entry[] }
  const groups: Group[] = []
  const exactGroups = new Map<string, Group>()
  const metadata: string[] = []
  let order = 0
  const physicalRows = primaryLyrics.replace(/\r/g, '').split('\n')
  const timedPhysicalRows = physicalRows.flatMap(raw => {
    const timestamp = raw.match(LRC_TIMESTAMP)?.[0]
    const content = raw.replace(LRC_TIMESTAMP, '').trim()
    const startMs = timestamp ? timestampMs(timestamp) : Number.NaN
    return timestamp && content && Number.isFinite(startMs) ? [{ startMs, content }] : []
  })
  const translationOffsets = timedPhysicalRows.slice(1).flatMap((row, index) => {
    const previous = timedPhysicalRows[index]
    const offset = row.startMs - previous.startMs
    return KANA.test(previous.content) && HAN.test(row.content) && !KANA.test(row.content) && offset > 220 && offset <= 1200
      ? [offset]
      : []
  }).sort((left, right) => left - right)
  const medianOffset = translationOffsets[Math.floor(translationOffsets.length / 2)]
  const offsetDeviations = Number.isFinite(medianOffset)
    ? translationOffsets.map(value => Math.abs(value - medianOffset)).sort((left, right) => left - right)
    : []
  const offsetMad = offsetDeviations[Math.floor(offsetDeviations.length / 2)] ?? Infinity
  // A repeated stable sub-second offset is a bilingual export convention. A
  // single nearby Chinese row can instead be a real alternating lyric, so it
  // intentionally does not teach the splitter a wider tolerance.
  const stableTranslationOffsetMs = translationOffsets.length >= 3 && offsetMad <= 150 ? medianOffset : undefined

  for (const raw of physicalRows) {
    const timestamps = raw.match(LRC_TIMESTAMP) ?? []
    const content = raw.replace(LRC_TIMESTAMP, '').trim()
    if (!timestamps.length || !content) {
      // A few community files put an untimed Chinese translation immediately
      // below its timed Japanese row. Adopt it only when the shape is clear;
      // ordinary LRC metadata stays untouched.
      const previous = groups.at(-1)
      if (content && !raw.trimStart().startsWith('[') && previous?.entries.length === 1 && KANA.test(previous.entries[0].content) && HAN.test(content) && !KANA.test(content)) {
        previous.entries.push({ raw: `${previous.prefix}${content}`, prefix: previous.prefix, content, index: 1 })
      } else if (raw) metadata.push(raw)
      order++
      continue
    }
    const prefix = timestamps.join('')
    const startMs = timestampMs(timestamps[0]!)
    const pieces = content.split(/(?:\s*\/{2,}\s*|\s+[\/]\s+|\s*[|｜]\s*)/).filter(Boolean)
    const inlinePair = pieces.length >= 2 && pieces.some(piece => KANA.test(piece)) && pieces.some(piece => !KANA.test(piece) && HAN.test(piece))
    let group = exactGroups.get(prefix)
    if (!group) {
      const previous = groups.at(-1)
      // Translation and romanization timestamps from different tools are
      // often rounded by 10–200 ms. Cluster only adjacent rows that appear to
      // use different scripts; the repeated-pair gate below prevents this
      // from altering an ordinary monolingual file.
      const previousHasJapanese = Boolean(previous?.entries.some(entry => KANA.test(entry.content)))
      const previousHasChinese = Boolean(previous?.entries.some(entry => HAN.test(entry.content) && !KANA.test(entry.content)))
      const previousHasRomanized = Boolean(previous?.entries.some(entry => isRomanizedText(entry.content)))
      const stableTranslationPair = Boolean(previous && stableTranslationOffsetMs != null
        && previousHasJapanese && HAN.test(content) && !KANA.test(content)
        && Math.abs(startMs - previous.startMs - stableTranslationOffsetMs) <= 150)
      const complementaryScript = Boolean(previous && previous.entries.length < 4 && (Math.abs(previous.startMs - startMs) <= 220 || stableTranslationPair) && (
        (previousHasJapanese && ((HAN.test(content) && !KANA.test(content)) || isRomanizedText(content)))
        || (KANA.test(content) && (previousHasChinese || previousHasRomanized))
      ))
      const resolvedGroup: Group = complementaryScript && previous ? previous : { prefix, startMs, order, entries: [] }
      group = resolvedGroup
      if (!(complementaryScript && previous)) groups.push(resolvedGroup)
      exactGroups.set(prefix, resolvedGroup)
    }
    for (const piece of inlinePair ? pieces : [content]) group!.entries.push({ raw: inlinePair ? `${prefix}${piece}` : raw, prefix, content: piece, index: group!.entries.length })
    order++
  }

  const explicitPairs = groups.flatMap(group => {
    const original = group.entries.find(entry => KANA.test(entry.content))
    const translation = group.entries.find(entry => !KANA.test(entry.content) && HAN.test(entry.content))
    return original && translation ? [{ original, translation }] : []
  })
  const explicitRomanizations = groups.flatMap(group => {
    const original = group.entries.find(entry => KANA.test(entry.content))
    const romanization = group.entries.find(entry => isRomanizedText(entry.content))
    return original && romanization ? [{ original, romanization }] : []
  })
  // One duplicated timestamp can be an annotation; two establish a bilingual
  // layout and also teach us the row order for kanji-only Japanese lines.
  const hasTranslation = explicitPairs.length >= 2
  const hasRomanization = explicitRomanizations.length >= 2
  if (!hasTranslation && !hasRomanization) return primaryLyrics === result.syncedLyrics && !inferredTracks.length
    ? result
    : { ...result, syncedLyrics: primaryLyrics, additionalTracks: initialAdditionalTracks }
  const modeIndex = (values: number[]) => [...new Set(values)].sort((a, b) => values.filter(value => value === b).length - values.filter(value => value === a).length)[0] ?? 0
  const originalIndex = modeIndex([...explicitPairs.map(pair => pair.original.index), ...explicitRomanizations.map(pair => pair.original.index)])
  const translationIndex = modeIndex(explicitPairs.map(pair => pair.translation.index))
  const romanizationIndex = modeIndex(explicitRomanizations.map(pair => pair.romanization.index))
  const originalLines = [...metadata]
  const translationLines: string[] = []
  const romanizationLines: string[] = []

  for (const group of groups.sort((a, b) => a.order - b.order)) {
    if (group.entries.length < 2) { if (group.entries[0]) originalLines.push(group.entries[0].raw); continue }
    const original = group.entries.find(entry => KANA.test(entry.content)) ?? group.entries[originalIndex] ?? group.entries[0]
    const translation = hasTranslation ? group.entries.find(entry => entry !== original && !KANA.test(entry.content) && HAN.test(entry.content)) ?? group.entries[translationIndex] : undefined
    const romanization = hasRomanization ? group.entries.find(entry => entry !== original && isRomanizedText(entry.content)) ?? group.entries[romanizationIndex] : undefined
    originalLines.push(`${original.prefix}${original.content}`)
    if (translation && translation !== original) translationLines.push(`${original.prefix}${translation.content}`)
    if (romanization && romanization !== original) romanizationLines.push(`${original.prefix}${romanization.content}`)
  }
  // The second row may be a translation in a language written in Latin letters (one file carried Vietnamese):
  // it is romaji only when it reads like the lines (src/lib/romaji-check.ts). Otherwise it is left out.
  const romajiFits = !romanizationLines.length || isRomanizationOf(
    explicitRomanizations.map((pair, index) => ({ startMs: index, text: pair.original.content })),
    explicitRomanizations.map((pair, index) => ({ startMs: index, text: pair.romanization.content }))) !== false
  if (!romajiFits) romanizationLines.length = 0
  const existing = initialAdditionalTracks
  const embedded: SupplementalLyrics[] = []
  if (translationLines.length >= 2 && !existing.some(track => track.language === 'zh-Hans' && track.kind === 'translation')) embedded.push({
    language: 'zh-Hans', label: '中文', kind: 'translation', syncedLyrics: translationLines.join('\n'), source: `${result.source} · 内嵌双语拆分`
  })
  if (romanizationLines.length >= 2 && !existing.some(track => track.language === 'romaji' && track.kind === 'romanization')) embedded.push({
    language: 'romaji', label: 'Romaji', kind: 'romanization', syncedLyrics: romanizationLines.join('\n'), source: `${result.source} · 内嵌罗马音拆分`
  })
  if (!embedded.length && !translationLines.length && !romanizationLines.length && romajiFits) return result
  return {
    ...result,
    syncedLyrics: originalLines.filter(Boolean).join('\n'),
    additionalTracks: [...existing, ...embedded]
  }
}

export function isTimedLyrics(value: string | null | undefined) {
  return Boolean(value && /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?]/.test(value))
}

/** NetEase/Kugou publish "纯音乐，请欣赏" as the only line of an instrumental.
 * It is a provider notice, not lyrics, and must never become the original. */
const INSTRUMENTAL_NOTICE = /纯音乐|請欣賞|请欣赏|没有填词|沒有填詞|instrumental/i
export function isInstrumentalPlaceholder(value: string | null | undefined) {
  const rows = parseTimedRows(value)
  const plain = rows.length ? rows.map(row => row.text) : (value ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  return plain.length > 0 && plain.length <= 3 && plain.every(line => INSTRUMENTAL_NOTICE.test(line))
}

export function timedLyricsStats(value: string | null | undefined, durationMs = 0) {
  // Decorative ♪ / separator rows may legitimately render during an
  // instrumental break, but they are not evidence that a provider covers the
  // missing verse or the end of a song.
  const timestamps = parseTimedRows(value).filter(row => row.normalizedText.length > 0).map(row => row.timeMs)
  const unique = [...new Set(timestamps)].sort((a, b) => a - b)
  const firstMs = unique[0] ?? 0
  const lastMs = unique.at(-1) ?? 0
  const tailCoverage = durationMs > 0 ? Math.min(1, lastMs / durationMs) : 1
  const gaps = unique.slice(1).map((stamp, index) => stamp - unique[index]).filter(gap => gap > 0)
  const orderedGaps = [...gaps].sort((a, b) => a - b)
  const medianGapMs = orderedGaps.length ? orderedGaps[Math.floor(orderedGaps.length / 2)] : 0
  // A normal instrumental break should not count as missing lyrics. Penalize
  // only the portion of unusually large internal holes beyond four cadences.
  const gapAllowanceMs = Math.max(18_000, medianGapMs * 4)
  const excessiveGapMs = gaps.reduce((total, gap) => total + Math.max(0, gap - gapAllowanceMs), 0)
  const maxGapMs = gaps.length ? Math.max(...gaps) : 0
  const continuity = durationMs > 0 ? Math.max(0, 1 - excessiveGapMs / durationMs) : 1
  return { lineCount: unique.length, firstMs, lastMs, tailCoverage, maxGapMs, excessiveGapMs, continuity }
}

function equivalentTimelineDurationOrder(a: LyricsResult, b: LyricsResult) {
  // Identical timed content can be published with contradictory durations.
  // Prefer internally consistent metadata, not the duration nearest transport.
  if (!a.syncedLyrics || a.syncedLyrics !== b.syncedLyrics) return 0
  const lastMs = timedLyricsStats(a.syncedLyrics).lastMs
  const contradicts = (item: LyricsResult) => Boolean(item.matchedDurationMs && lastMs > item.matchedDurationMs + 12_000)
  const consistent = (item: LyricsResult) => Boolean(item.matchedDurationMs && lastMs <= item.matchedDurationMs)
  if (contradicts(a) && consistent(b)) return 1
  if (contradicts(b) && consistent(a)) return -1
  return 0
}

function lyricQuality(result: LyricsResult, durationMs = 0) {
  const stats = timedLyricsStats(result.syncedLyrics, durationMs)
  const tailPenalty = durationMs > 0 && stats.lastMs < durationMs * .58 ? 55 : 0
  const durationDelta = durationMs > 0 && result.matchedDurationMs ? Math.abs(durationMs - result.matchedDurationMs) : 0
  // A custom transition can shorten the media-session endpoint by several
  // seconds. Duration remains useful for rejecting a different edit, but it
  // must not overwhelm exact title/artist identity or full-text evidence.
  const durationPenalty = Math.min(30, Math.max(0, durationDelta - 8000) / 750)
  const trustedTimelineBonus = result.source.startsWith('Spotify') ? 20 : 0
  // An LRCLIB /get response has already matched title, artist and (when
  // available) album. When two providers contain the same lyric text, a
  // search result must not win merely because it split five sentences into
  // ten shorter display rows. Proven missing blocks are removed separately by
  // isProvenIncomplete, so this authority bonus cannot preserve a genuinely
  // truncated exact result.
  const exactMetadataBonus = result.source.startsWith('LRCLIB · 精确匹配') ? 12 : 0
  return Math.min(stats.lineCount, 70) * 1.65 + stats.tailCoverage * 42 + stats.continuity * 35 + result.confidence * .22 + trustedTimelineBonus + exactMetadataBonus - tailPenalty - durationPenalty
}

/** Bracketed kana after a word is a furigana reading, not sung text. */
const FURIGANA_READING = /[（(][\u3040-\u30ffー・]+[)）]/g

/** Providers write the same sung word in kana or kanji. These canonical
 * spellings are used only to decide which rows correspond, never displayed. */
const SPELLING_VARIANTS: Array<[RegExp, string]> = [
  [/皆/g, 'みんな'], [/塵/g, 'ごみ'], [/為/g, 'ため'], [/真面/g, 'まとも'], [/貴方/g, 'あなた'],
  [/何処/g, 'どこ'], [/此処/g, 'ここ'], [/其処/g, 'そこ'], [/何時/g, 'いつ'], [/1人/g, 'ひとり'], [/2人/g, 'ふたり'], [/一人/g, 'ひとり'], [/独り/g, 'ひとり'],
  [/二人/g, 'ふたり'], [/僕等/g, 'ぼくら'], [/僕ら/g, 'ぼくら'], [/君等/g, 'きみら'], [/事/g, 'こと'], [/物/g, 'もの'],
  [/想い出/g, 'おもいで'], [/思い出/g, 'おもいで'], [/無い/g, 'ない'], [/無く/g, 'なく'], [/良い/g, 'いい']
]

function alignmentText(text: string) {
  let value = text.replace(FURIGANA_READING, '').normalize('NFKC')
  for (const [pattern, canonical] of SPELLING_VARIANTS) value = value.replace(pattern, canonical)
  // Katakana and hiragana spellings of one word (サヨナラ/さよなら) compare equal.
  value = value.replace(/[ァ-ヶ]/g, character => String.fromCharCode(character.charCodeAt(0) - 0x60))
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

function timelineRows(value: string | null | undefined) {
  return parseTimedRows(value).flatMap(row => row.normalizedText.length >= 3
    ? [{ timeMs: row.timeMs, text: row.normalizedText, rawText: row.text }]
    : [])
}

function timelineDistance(left: LyricsResult, right: LyricsResult) {
  const leftRows = timelineRows(left.syncedLyrics)
  const rightRows = timelineRows(right.syncedLyrics)
  const directionalDifferences = (from: typeof leftRows, to: typeof rightRows) => from.flatMap(row => {
    const matches = to.filter(other => row.text === other.text || (Math.min(row.text.length, other.text.length) >= 4 && (row.text.includes(other.text) || other.text.includes(row.text))))
    return matches.length ? [Math.min(...matches.map(other => Math.abs(row.timeMs - other.timeMs)))] : []
  })
  // Combining both directions keeps the score symmetric when one provider
  // splits a sentence that another provider stores as a single timed row.
  const differences = [...directionalDifferences(leftRows, rightRows), ...directionalDifferences(rightRows, leftRows)]
  if (differences.length < 3) return null
  differences.sort((a, b) => a - b)
  return differences[Math.floor(differences.length / 2)]
}

function rowsCompatible(left: ReturnType<typeof timelineRows>[number], right: ReturnType<typeof timelineRows>[number]) {
  if (left.text === right.text) return true
  const shortest = Math.min(left.text.length, right.text.length)
  const longest = Math.max(left.text.length, right.text.length)
  return shortest >= 5 && shortest / longest >= .55 && (left.text.includes(right.text) || right.text.includes(left.text))
}

function median(values: number[]) {
  if (!values.length) return 0
  const ordered = [...values].sort((left, right) => left - right)
  return ordered[Math.floor(ordered.length / 2)]
}

type TimelineAnchor = { subjectIndex: number; referenceIndex: number }
type MissingBlock = {
  before: TimelineAnchor
  after: TimelineAnchor
  referenceRows: ReturnType<typeof timelineRows>
}

type AlignmentRow = ReturnType<typeof timelineRows>[number]

function lcsTimelineAnchors(subjectRows: AlignmentRow[], referenceRows: AlignmentRow[], compatible = rowsCompatible) {
  const table = Array.from({ length: subjectRows.length + 1 }, () => new Uint16Array(referenceRows.length + 1))
  for (let subjectIndex = subjectRows.length - 1; subjectIndex >= 0; subjectIndex -= 1) {
    for (let referenceIndex = referenceRows.length - 1; referenceIndex >= 0; referenceIndex -= 1) {
      table[subjectIndex][referenceIndex] = compatible(subjectRows[subjectIndex], referenceRows[referenceIndex])
        ? table[subjectIndex + 1][referenceIndex + 1] + 1
        : Math.max(table[subjectIndex + 1][referenceIndex], table[subjectIndex][referenceIndex + 1])
    }
  }
  const anchors: TimelineAnchor[] = []
  let subjectIndex = 0
  let referenceIndex = 0
  while (subjectIndex < subjectRows.length && referenceIndex < referenceRows.length) {
    if (compatible(subjectRows[subjectIndex], referenceRows[referenceIndex])
      && table[subjectIndex][referenceIndex] === table[subjectIndex + 1][referenceIndex + 1] + 1) {
      anchors.push({ subjectIndex, referenceIndex })
      subjectIndex += 1
      referenceIndex += 1
    } else if (table[subjectIndex + 1][referenceIndex] >= table[subjectIndex][referenceIndex + 1]) subjectIndex += 1
    else referenceIndex += 1
  }
  return anchors
}

function durationCompatible(left: LyricsResult, right: LyricsResult) {
  return !left.matchedDurationMs || !right.matchedDurationMs || Math.abs(left.matchedDurationMs - right.matchedDurationMs) <= 10_000
}

/**
 * A strong title/artist score is not enough to identify the recording. Search
 * providers can return a different song with the same English title, a live
 * medley, or an extended edit. Mapping a 376-second result onto a 208-second
 * Spotify item makes every line appear catastrophically early even though the
 * metadata confidence looks high. Use a conservative 0.82–1.18 identity range
 * (not a playback-speed estimate), with a 12-second absolute allowance for
 * short tracks and provider duration rounding. Candidates without duration
 * metadata remain eligible and must be judged by identity/text evidence.
 */
export function durationPlausibleForPlayback(result: LyricsResult, durationMs = 0) {
  if (!durationMs || durationMs <= 0 || !result.matchedDurationMs || result.matchedDurationMs <= 0) return true
  const deltaMs = Math.abs(result.matchedDurationMs - durationMs)
  const ratio = result.matchedDurationMs / durationMs
  return deltaMs <= 12_000 || (ratio >= .82 && ratio <= 1.18)
}

function timelineTextSimilarity(left: LyricsResult, right: LyricsResult) {
  const text = (result: LyricsResult) => timelineRows(result.syncedLyrics).map(row => row.text).join('')
  return normalizedTextSimilarity(text(left), text(right))
}

function normalizedTextSimilarity(leftText: string, rightText: string) {
  if (!leftText || !rightText) return 0
  if (leftText === rightText) return 1
  const bigrams = (value: string) => {
    const counts = new Map<string, number>()
    for (let index = 0; index < value.length - 1; index += 1) {
      const gram = value.slice(index, index + 2)
      counts.set(gram, (counts.get(gram) ?? 0) + 1)
    }
    return counts
  }
  const leftBigrams = bigrams(leftText)
  const rightBigrams = bigrams(rightText)
  let intersection = 0
  for (const [gram, count] of leftBigrams) intersection += Math.min(count, rightBigrams.get(gram) ?? 0)
  const total = Math.max(1, leftText.length - 1) + Math.max(1, rightText.length - 1)
  return 2 * intersection / total
}

function timelineRelation(subject: LyricsResult, reference: LyricsResult) {
  if (!durationCompatible(subject, reference)) return null
  const subjectRows = timelineRows(subject.syncedLyrics)
  const referenceRows = timelineRows(reference.syncedLyrics)
  const anchors = lcsTimelineAnchors(subjectRows, referenceRows)
  if (anchors.length < 4 || anchors.length / Math.max(1, Math.min(subjectRows.length, referenceRows.length)) < .3) return null
  const first = anchors[0]
  const last = anchors.at(-1)!
  const spanMs = Math.max(
    subjectRows[last.subjectIndex].timeMs - subjectRows[first.subjectIndex].timeMs,
    referenceRows[last.referenceIndex].timeMs - referenceRows[first.referenceIndex].timeMs
  )
  if (spanMs < 30_000) return null
  const deltas = anchors.map(anchor => subjectRows[anchor.subjectIndex].timeMs - referenceRows[anchor.referenceIndex].timeMs)
  const medianDeltaMs = median(deltas)
  const madMs = median(deltas.map(delta => Math.abs(delta - medianDeltaMs)))
  if (madMs > 900) return null

  const missingBlocks: MissingBlock[] = []
  for (let index = 0; index < anchors.length - 1; index += 1) {
    const before = anchors[index]
    const after = anchors[index + 1]
    if (after.subjectIndex - before.subjectIndex !== 1 || after.referenceIndex - before.referenceIndex < 3) continue
    const inside = referenceRows.slice(before.referenceIndex + 1, after.referenceIndex)
    const intervalMs = referenceRows[after.referenceIndex].timeMs - referenceRows[before.referenceIndex].timeMs
    const contentLength = inside.reduce((total, row) => total + row.text.length, 0)
    const subjectSpan = subjectRows[after.subjectIndex].timeMs - subjectRows[before.subjectIndex].timeMs
    const slope = intervalMs > 0 ? subjectSpan / intervalMs : 0
    if (inside.length >= 2 && contentLength >= 10 && intervalMs >= 8000 && slope >= .94 && slope <= 1.06) {
      missingBlocks.push({ before, after, referenceRows: inside })
    }
  }
  const subjectPrefixRows = first.subjectIndex
  const referencePrefixRows = first.referenceIndex
  const referencePrefix = referenceRows.slice(0, first.referenceIndex)
  const missingPrefix = subjectPrefixRows <= 1 && referencePrefixRows >= subjectPrefixRows + 2
    && referenceRows[first.referenceIndex].timeMs - (referencePrefix[0]?.timeMs ?? referenceRows[first.referenceIndex].timeMs) >= 8000
    && referencePrefix.reduce((total, row) => total + row.text.length, 0) >= 10
  const subjectSuffixRows = subjectRows.length - 1 - last.subjectIndex
  const referenceSuffixRows = referenceRows.length - 1 - last.referenceIndex
  const referenceSuffix = referenceRows.slice(last.referenceIndex + 1)
  const missingSuffix = subjectSuffixRows <= 1 && referenceSuffixRows >= subjectSuffixRows + 2
    && (referenceSuffix.at(-1)?.timeMs ?? referenceRows[last.referenceIndex].timeMs) - referenceRows[last.referenceIndex].timeMs >= 8000
    // Repeated outro refrains are often only three or four characters long
    // (for example two additional 「やれるわ」 rows). Requiring ten
    // novel characters treated those real timed repetitions as decoration and
    // let an otherwise exact provider silently truncate the sung ending. Two
    // rows spanning at least eight seconds plus the stable preceding anchors
    // are sufficient evidence; timelineRows has already removed separators.
    && referenceSuffix.reduce((total, row) => total + row.text.length, 0) >= 6
  return { subjectRows, referenceRows, anchors, medianDeltaMs, madMs, missingBlocks, missingPrefix, missingSuffix }
}

/** Restore omitted tandem repetitions without replacing an authoritative clock. */
export function repairRepeatedWords(base: LyricsResult, candidates: LyricsResult[]) {
  if (base.source.startsWith('Spotify')) return base
  const rows = parseTimedRows(base.syncedLyrics)
  const baseText = rows.map(row => row.normalizedText).join('')
  const proposals = new Map<number, Map<string, string>>()
  for (const reference of candidates) {
    if (reference === base || reference.confidence < base.confidence - 20
      || !base.matchedDurationMs || !reference.matchedDurationMs
      || Math.abs(base.matchedDurationMs - reference.matchedDurationMs) > 2000) continue
    const otherRows = parseTimedRows(reference.syncedLyrics)
    const otherText = otherRows.map(row => row.normalizedText).join('')
    const relation = timelineRelation(base, reference)
    if (!relation || Math.abs(relation.medianDeltaMs) > 700
      || normalizedTextSimilarity(baseText, otherText) < .97) continue
    const changes: Array<{ index: number; text: string; normalized: string }> = []
    rows.forEach((row, index) => {
      const nearby = otherRows.filter(other => Math.abs(other.timeMs - row.timeMs) <= 700)
      if (nearby.length !== 1) return
      const other = nearby[0]
      if (other.normalizedText.length > 240 || other.normalizedText.length <= row.normalizedText.length) return
      // Only an exact one-row expansion of an existing 1–4-character word
      // into at least three consecutive repetitions qualifies. New phrases,
      // punctuation, row splitting and spelling differences are not repairs.
      for (const match of other.normalizedText.matchAll(/(.{1,4})\1{2,}/gu)) {
        const unit = match[1]
        for (let count = 1; count < match[0].length / unit.length; count++) {
          const reduced = other.normalizedText.slice(0, match.index) + unit.repeat(count)
            + other.normalizedText.slice(match.index! + match[0].length)
          if (reduced === row.normalizedText) {
            changes.push({ index, text: other.text, normalized: other.normalizedText })
            return
          }
        }
      }
    })
    // A lone disagreement is insufficient evidence to rewrite provider text.
    if (changes.length < 2) continue
    for (const change of changes) {
      const variants = proposals.get(change.index) ?? new Map<string, string>()
      variants.set(change.normalized, change.text)
      proposals.set(change.index, variants)
    }
  }
  const replacements = new Map([...proposals].flatMap(([index, variants]) => variants.size === 1
    ? [[index, [...variants.values()][0]] as const] : []))
  if (!replacements.size) return base
  const byRow = new Map([...replacements].map(([index, text]) => [`${rows[index].timeMs}\0${rows[index].text}`, text]))
  return { ...base, source: `${base.source} + 重复词补全`,
    syncedLyrics: base.syncedLyrics!.split('\n').map(raw => {
      const timestamps = raw.match(LRC_TIMESTAMP) ?? []
      const text = raw.replace(LRC_TIMESTAMP, '').trim()
      if (!timestamps.some(stamp => byRow.has(`${timestampMs(stamp)}\0${text}`))) return raw
      return timestamps.map(stamp => `${stamp}${byRow.get(`${timestampMs(stamp)}\0${text}`) ?? text}`).join('\n')
    }).join('\n') }
}

/**
 * The words of the reference, ending well before it does, on a recording that runs as long as the reference says:
 * a file made for a shorter cut of the song. Its rows drift against the full recording as well (the cut leaves
 * bars out), so no stable relation between the two exists to show a missing ending, and a last row at 60 % of the
 * recording still passed for complete (Darling (2022): lyrics seconds late from the first verse on, none after 1:53).
 */
function isShorterCutOf(subject: LyricsResult, reference: LyricsResult, durationMs: number) {
  if (!durationMs || reference === subject || reference.confidence < subject.confidence - 20) return false
  const own = timelineRows(subject.syncedLyrics)
  const full = timelineRows(reference.syncedLyrics)
  if (own.length < 4 || full.length < own.length + 4) return false
  const ownEnd = own.at(-1)!.timeMs
  const fullEnd = full.at(-1)!.timeMs
  if (ownEnd >= durationMs * .7 || fullEnd < durationMs * .8 || fullEnd > durationMs + 2000 || fullEnd - ownEnd < 30_000) return false
  if (full.filter(row => row.timeMs > ownEnd + 5000).length < 4) return false
  const words = new Set(full.map(row => row.text))
  return own.filter(row => words.has(row.text)).length >= own.length * .7
}

function isProvenIncomplete(subject: LyricsResult, candidates: LyricsResult[], durationMs = 0) {
  return candidates.some(reference => {
    if (reference === subject || reference.confidence < subject.confidence - 20) return false
    if (isShorterCutOf(subject, reference, durationMs)) return true
    const forward = timelineRelation(subject, reference)
    const reverse = timelineRelation(reference, subject)
    const forwardMissing = Boolean(forward && (forward.missingBlocks.length || forward.missingPrefix || forward.missingSuffix))
    const reverseMissing = Boolean(reverse && (reverse.missingBlocks.length || reverse.missingPrefix || reverse.missingSuffix))
    return forwardMissing && !reverseMissing
  })
}

function timelineConsensusScore(result: LyricsResult, candidates: LyricsResult[]) {
  const distances = candidates.filter(other => other !== result).map(other => timelineDistance(result, other)).filter((value): value is number => value != null)
  // With two sources the comparison is symmetric and ordinary quality remains
  // decisive. With three, an offset outlier disagrees twice while the two
  // agreeing timelines reinforce each other.
  return distances.reduce((score, distance) => score + Math.max(-32, 18 - distance / 300), 0)
}

/**
 * Treat a timeline as a global-offset outlier only with a real three-source
 * quorum: it must disagree with two comparable timelines while those two
 * agree with each other. One community file can be wrong or derived from a
 * different release, so a lone disagreement must never defeat exact metadata.
 */
function isTimelineConsensusOutlier(result: LyricsResult, candidates: LyricsResult[]) {
  const others = candidates.filter(candidate => candidate !== result)
  if (others.length < 2) return false
  // timelineRelation supplies ordered LCS anchors spanning at least 30 seconds
  // and rejects unstable deltas (MAD > 900 ms). This is deliberately stricter
  // than the broad quality score: three repeated/common phrases are not enough
  // evidence to overrule an exact metadata match.
  const offsetDistance = (left: LyricsResult, right: LyricsResult) => {
    const relation = timelineRelation(left, right)
    return relation ? Math.abs(relation.medianDeltaMs) : null
  }
  // The two that overrule it are two it disagrees with, and they are two timings. This used to count any two
  // disagreements and then any agreeing pair among the rest: in a pool of one provider's search hits, a short
  // shifted file listed under three albums made every copy of the song's ordinary file an "outlier" (two of the
  // ordinary copies agreed with each other), and the one copy left was an entry with a wrong length whose
  // translations then failed the length check (残響散歌: 173 s for 185 s, shown without a translation).
  const apart = others.filter(candidate => (offsetDistance(result, candidate) ?? -1) >= 2500)
  if (apart.length < 2) return false
  const oneFile = (left: LyricsResult, right: LyricsResult) => {
    const provider = lyricsSourceId(left.source)
    return provider !== undefined && provider === lyricsSourceId(right.source) && isTimelineCopy(left, right)
  }
  return apart.some((left, index) => apart.slice(index + 1)
    .some(right => (offsetDistance(left, right) ?? Infinity) <= 1200 && !oneFile(left, right)))
}

/**
 * One file under two names: most rows of the shorter timeline stand in the other with the same words at the same
 * hundredth of a second. Two people who time a song by ear do not agree like that on more than a stray row.
 */
export function isTimelineCopy(left: LyricsResult, right: LyricsResult) {
  const leftRows = timelineRows(left.syncedLyrics)
  const rightRows = timelineRows(right.syncedLyrics)
  const [fewer, more] = leftRows.length <= rightRows.length ? [leftRows, rightRows] : [rightRows, leftRows]
  if (fewer.length < 4) return false
  const stamped = new Set(more.map(row => `${row.timeMs}\0${row.text}`))
  return fewer.filter(row => stamped.has(`${row.timeMs}\0${row.text}`)).length >= fewer.length * .6
}

function lrcTimestamp(milliseconds: number) {
  const safe = Math.max(0, Math.round(milliseconds / 10) * 10)
  const minutes = Math.floor(safe / 60_000)
  const seconds = Math.floor((safe % 60_000) / 1000)
  const centiseconds = Math.floor((safe % 1000) / 10)
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}]`
}

/**
 * A translation inherits its provider's original-language timestamps. When a
 * different provider wins as the primary timeline, remap the translation via
 * matching original-language rows. This keeps NetEase Chinese attached to the
 * Spotify/LRCLIB line instead of dropping it outside the renderer's tolerance.
 */
export function alignSupplementalTimeline(track: SupplementalLyrics, owner: LyricsResult, base: LyricsResult): SupplementalLyrics {
  if (owner === base || !owner.syncedLyrics || !base.syncedLyrics) return track
  // Keep short original rows too: they can own real translations even though
  // they are intentionally excluded from whole-song similarity scoring.
  // Alignment text ignores furigana readings that only one provider prints,
  // e.g. "海月（くらげ）" versus "海月"; display text is never changed here.
  const rows = (lrc: string) => parseTimedRows(lrc).map(row => ({ timeMs: row.timeMs, text: alignmentText(row.text), rawText: row.text }))
  const ownerRows = rows(owner.syncedLyrics)
  const baseRows = rows(base.syncedLyrics)
  // Providers transcribe the same sung line with small differences (1人/一人,
  // 思い出/想い出, だろう/だろ). Bigram similarity accepts those variants while
  // the monotonic LCS still keeps repeated choruses in order.
  const alignable = (left: AlignmentRow, right: AlignmentRow) => rowsCompatible(left, right)
    || (Math.min(left.text.length, right.text.length) >= 6 && normalizedTextSimilarity(left.text, right.text) >= .8)
  const sameText = (joined: string, target: string) => joined === target
    || (Math.min(joined.length, target.length) >= 8 && normalizedTextSimilarity(joined, target) >= .85)
  // Repeated choruses require a globally monotonic alignment. The previous
  // greedy matcher fell back to an earlier target when a unique verse appeared
  // after an extra repeated line, producing a backwards translation timeline.
  const anchors = lcsTimelineAnchors(ownerRows, baseRows, alignable).map(anchor => ({
    ...anchor,
    sourceMs: ownerRows[anchor.subjectIndex].timeMs,
    targetMs: baseRows[anchor.referenceIndex].timeMs
  }))
  type SupplementalAnchor = typeof anchors[number] & { targetIndices?: number[]; grouped?: boolean }
  // How well two texts already explain each other. A grouping replaces a row's
  // own one-to-one match only by explaining it better: "A" equal to "A" must
  // not also take a short neighbour, although "A" + "Yeah" is still 90 %
  // similar to "A". The neighbour then showed both surrounding translations.
  const closeness = (left: string, right: string) => left === right ? 1 : Math.min(.999, normalizedTextSimilarity(left, right))
  const byOwner = new Map<number, SupplementalAnchor>(anchors.map(anchor => [anchor.subjectIndex, anchor]))
  // Prefer exact ordered-text proof; accept a near-identical grouping only
  // when it is the single candidate between the surrounding anchors.
  const uniqueGrouping = <T,>(candidates: Array<{ value: T; exact: boolean }>) => {
    const exact = candidates.filter(candidate => candidate.exact)
    const pool = exact.length ? exact : candidates
    return pool.length === 1 ? pool[0].value : null
  }
  const mapGroup = (start: number, end: number, referenceIndex: number) => {
    if (Array.from({ length: end - start + 1 }, (_, offset) => byOwner.get(start + offset))
      .some(existing => existing && existing.referenceIndex !== referenceIndex)) return
    for (let index = start; index <= end; index += 1) {
      byOwner.set(index, { subjectIndex: index, referenceIndex, sourceMs: ownerRows[start].timeMs, targetMs: baseRows[referenceIndex].timeMs, grouped: true })
    }
  }
  // A base row may combine several provider rows. Recover those translations
  // only when the complete ordered original text proves the grouping, not
  // merely because the timestamps happen to be nearby. The grouping is found
  // between the surrounding anchors, whether or not one of its rows is itself
  // an anchor (a half sentence is usually too short to anchor on its own).
  for (let referenceIndex = 0; referenceIndex < baseRows.length; referenceIndex += 1) {
    if (!baseRows[referenceIndex].text) continue
    const own = anchors.filter(anchor => anchor.referenceIndex === referenceIndex)
    const before = anchors.filter(anchor => anchor.referenceIndex < referenceIndex).at(-1)
    const after = anchors.find(anchor => anchor.referenceIndex > referenceIndex)
    const low = Math.max((before?.subjectIndex ?? -1) + 1, own.length ? own[0].subjectIndex - 3 : 0)
    const high = Math.min(after?.subjectIndex ?? ownerRows.length, own.length ? own[0].subjectIndex + 4 : ownerRows.length)
    const ownCloseness = own.length ? closeness(ownerRows[own[0].subjectIndex].text, baseRows[referenceIndex].text) : 0
    const candidates: Array<{ value: [number, number]; exact: boolean }> = []
    for (let start = low; start < high; start += 1) {
      // Empty rows (instrumental "♪", blank separators) contribute no text,
      // so a group may not begin or end on one: that would only duplicate a
      // shorter proven grouping and make the proof look ambiguous.
      if (!ownerRows[start].text) continue
      for (let end = start + 1; end < Math.min(high, start + 4); end += 1) {
        if (!ownerRows[end].text) continue
        if (own.length && (own[0].subjectIndex < start || own[0].subjectIndex > end)) continue
        const joined = ownerRows.slice(start, end + 1).map(row => row.text).join('')
        if (sameText(joined, baseRows[referenceIndex].text) && closeness(joined, baseRows[referenceIndex].text) > ownCloseness) {
          candidates.push({ value: [start, end], exact: joined === baseRows[referenceIndex].text })
        }
      }
    }
    const group = uniqueGrouping(candidates)
    if (group) mapGroup(group[0], group[1], referenceIndex)
  }
  // Inverse grouping: a translation of one complete provider sentence can
  // cover several displayed phrases, but only after exact ordered-text proof.
  // Bound candidates by surrounding monotonic anchors to disambiguate choruses.
  for (let ownerIndex = 0; ownerIndex < ownerRows.length; ownerIndex += 1) {
    if (!ownerRows[ownerIndex].text) continue
    const before = anchors.filter(anchor => anchor.subjectIndex < ownerIndex).at(-1)
    const after = anchors.find(anchor => anchor.subjectIndex > ownerIndex)
    const own = anchors.find(anchor => anchor.subjectIndex === ownerIndex)
    const ownCloseness = own ? closeness(baseRows[own.referenceIndex].text, ownerRows[ownerIndex].text) : 0
    const candidates: Array<{ value: number[]; exact: boolean }> = []
    for (let start = (before?.referenceIndex ?? -1) + 1; start < (after?.referenceIndex ?? baseRows.length); start += 1) {
      // An instrumental "♪" row normalizes to empty text. Letting a candidate
      // start or end on it produced a second, textually identical candidate,
      // so every merged sentence next to an interlude lost its translation.
      if (!baseRows[start].text) continue
      for (let end = start + 1; end < Math.min(start + 4, after?.referenceIndex ?? baseRows.length); end += 1) {
        if (!baseRows[end].text) continue
        const joined = baseRows.slice(start, end + 1).map(row => row.text).join('')
        // A near-identical grouping has to include the row's own match. An
        // exact one need not: 「本当に本当に綺麗だろうから」 matched the earlier row
        // 「本当に綺麗だろうから」 by containment, while the two rows after it
        // spell it out exactly.
        if (own && joined !== ownerRows[ownerIndex].text && (own.referenceIndex < start || own.referenceIndex > end)) continue
        if (sameText(joined, ownerRows[ownerIndex].text) && closeness(joined, ownerRows[ownerIndex].text) > ownCloseness) {
          candidates.push({ value: Array.from({ length: end - start + 1 }, (_, index) => start + index).filter(index => baseRows[index].text),
            exact: joined === ownerRows[ownerIndex].text })
        }
      }
    }
    const targetIndices = uniqueGrouping(candidates)
    if (!targetIndices) continue
    byOwner.set(ownerIndex, { subjectIndex: ownerIndex, referenceIndex: targetIndices[0], sourceMs: ownerRows[ownerIndex].timeMs,
      targetMs: baseRows[targetIndices[0]].timeMs, targetIndices })
  }
  // A chorus repeated back-to-back as merged rows ("A B", "C D", "A B", "C D")
  // leaves every inverse candidate ambiguous. Split multi-phrase provider rows
  // into phrases and align the whole phrase sequence monotonically instead; a
  // row is mapped only when each of its phrases lands on consecutive base rows.
  const phrases = ownerRows.flatMap((row, ownerIndex) => {
    const parts = row.rawText.trim().split(/\s+/).map(alignmentText).filter(Boolean)
    return (parts.length > 1 ? parts : [row.text]).map(text => ({ timeMs: row.timeMs, text, rawText: row.rawText, ownerIndex }))
  })
  if (phrases.length > ownerRows.length) {
    const targets = new Map<number, number[]>()
    for (const anchor of lcsTimelineAnchors(phrases, baseRows, alignable)) {
      const ownerIndex = phrases[anchor.subjectIndex].ownerIndex
      targets.set(ownerIndex, [...(targets.get(ownerIndex) ?? []), anchor.referenceIndex])
    }
    for (const [ownerIndex, indices] of targets) {
      if (byOwner.has(ownerIndex)) continue
      const expected = phrases.filter(phrase => phrase.ownerIndex === ownerIndex).length
      if (expected < 2 || indices.length !== expected) continue
      const consecutive = indices.every((index, position) => position === 0
        || baseRows.slice(indices[position - 1] + 1, index).every(row => !row.text))
      if (!consecutive) continue
      byOwner.set(ownerIndex, { subjectIndex: ownerIndex, referenceIndex: indices[0], sourceMs: ownerRows[ownerIndex].timeMs,
        targetMs: baseRows[indices[0]].timeMs, targetIndices: indices })
    }
  }
  // The two timelines can cut a sentence at different places: the displayed
  // rows 「A」「B C」 against the provider's 「A B」「C」. 「A B」 is matched through
  // its phrases; 「C」 alone matches nothing, and used to be taken for a part of
  // the row after it. It belongs to the displayed row its neighbour maps to
  // when that row ends (or starts) with exactly its words.
  const textualOwner = ownerRows.flatMap((row, index) => row.text ? [index] : [])
  for (const [position, ownerIndex] of textualOwner.entries()) {
    // Four characters: an echo of the row's last words (「だけ」, 「好きだ」) is not a cut sentence.
    if (byOwner.has(ownerIndex) || ownerRows[ownerIndex].text.length < 4) continue
    const previous = byOwner.get(textualOwner[position - 1] ?? -1)
    const next = byOwner.get(textualOwner[position + 1] ?? -1)
    const previousTarget = previous ? previous.targetIndices?.at(-1) ?? previous.referenceIndex : -1
    const nextTarget = next ? next.targetIndices?.[0] ?? next.referenceIndex : -1
    const text = ownerRows[ownerIndex].text
    const referenceIndex = previousTarget >= 0 && baseRows[previousTarget].text.length > text.length && baseRows[previousTarget].text.endsWith(text) ? previousTarget
      : nextTarget >= 0 && baseRows[nextTarget].text.length > text.length && baseRows[nextTarget].text.startsWith(text) ? nextTarget : -1
    if (referenceIndex < 0) continue
    byOwner.set(ownerIndex, { subjectIndex: ownerIndex, referenceIndex, sourceMs: ownerRows[ownerIndex].timeMs, targetMs: baseRows[referenceIndex].timeMs, grouped: true })
  }
  // Rows still unmatched once the groupings are settled, judged by the place
  // they occupy between their matched neighbours:
  // - a displayed row there with exactly the same words (the monotonic match
  //   gave 「本当に本当に綺麗だろうから」 the row 「本当に綺麗だろうから」 that the
  //   provider's own 「本当に綺麗だろうから」 should have had, then moved on);
  // - or, when the place holds as many free rows as unmatched ones, at the same distance
  //   from the row before, and either both are short (the same sung moment
  //   written two ways: 「U&I」 / 「You and I」, 「嗚呼」 / 「ああ」) or most of
  //   the words agree (a spelling the row match is too strict for:
  //   「ずっと想っていたこと」 / 「ずっと思っていたこと」, 「聞いてほしくって」 /
  //   「聞いて欲しくて」). Rows with other words stay unpaired: a different
  //   verse between two shared lines keeps no translation.
  const targetsOf = (anchor: SupplementalAnchor) => anchor.targetIndices ?? [anchor.referenceIndex]
  const targeted = new Set([...byOwner.values()].flatMap(targetsOf))
  for (const [position, ownerIndex] of textualOwner.entries()) {
    if (byOwner.has(ownerIndex)) continue
    let before = position - 1
    while (before >= 0 && !byOwner.has(textualOwner[before])) before -= 1
    let after = position + 1
    while (after < textualOwner.length && !byOwner.has(textualOwner[after])) after += 1
    if (before < 0 || after >= textualOwner.length) continue
    const previous = byOwner.get(textualOwner[before])!
    const next = byOwner.get(textualOwner[after])!
    const low = Math.max(...targetsOf(previous))
    const high = Math.min(...targetsOf(next))
    const free = Array.from({ length: Math.max(0, high - low - 1) }, (_, offset) => low + 1 + offset)
      .filter(candidate => baseRows[candidate].text && !targeted.has(candidate))
    const text = ownerRows[ownerIndex].text
    const sameWords = free.filter(candidate => baseRows[candidate].text === text)
    let referenceIndex = sameWords.length === 1 ? sameWords[0] : -1
    // As many free rows as unmatched ones (three at most): the first goes
    // with the first, and so on.
    const unmatched = after - before - 1
    const candidate = free.length === unmatched && unmatched <= 3 ? free[position - before - 1] : undefined
    if (referenceIndex < 0 && !sameWords.length && candidate != null
      && (Math.max(text.length, baseRows[candidate].text.length) <= 8 || normalizedTextSimilarity(text, baseRows[candidate].text) >= .6)) {
      const ownerLag = ownerRows[ownerIndex].timeMs - previous.sourceMs
      const baseLag = baseRows[candidate].timeMs - previous.targetMs
      if (Math.abs(ownerLag - baseLag) <= 1200) referenceIndex = candidate
    }
    if (referenceIndex < 0) continue
    byOwner.set(ownerIndex, { subjectIndex: ownerIndex, referenceIndex, sourceMs: ownerRows[ownerIndex].timeMs, targetMs: baseRows[referenceIndex].timeMs })
    targeted.add(referenceIndex)
  }
  const ownerAt = (sourceMs: number) => {
    let ownerIndex = -1
    for (let index = 0; index < ownerRows.length; index += 1) {
      if (ownerRows[index].timeMs === sourceMs) return index
      if (ownerRows[index].timeMs <= sourceMs + 200) ownerIndex = index
      else break
    }
    return ownerIndex
  }
  const translatedRows = parseTimedRows(track.syncedLyrics)
  const translationCounts = new Map<number, number>()
  for (const row of translatedRows) {
    const index = ownerAt(row.timeMs)
    translationCounts.set(index, (translationCounts.get(index) ?? 0) + 1)
  }
  const remap = (sourceMs: number, text: string): Array<{ timeMs: number; text: string }> => {
    const ownerIndex = ownerAt(sourceMs)
    const anchor = byOwner.get(ownerIndex)
    if (!anchor) return []
    // The whole sentence translation is shown on every phrase row it covers.
    // Do not split "译文A 译文B" by spaces: translators often reorder clauses
    // (Japanese→Chinese), so the first half need not belong to the first row.
    if (anchor.targetIndices && translationCounts.get(ownerIndex) === 1 && Math.abs(sourceMs - anchor.sourceMs) <= 200) {
      return anchor.targetIndices.map(index => ({ timeMs: baseRows[index].timeMs, text }))
    }
    // A translated phrase belongs to its original provider row, not the
    // nearest shared anchor. Never extrapolate a divergent verse from a
    // whole-song median offset or snap an extra chorus to the beginning.
    const offsetMs = anchor.targetMs + sourceMs - anchor.sourceMs
    const targetEnd = baseRows[(anchor.targetIndices?.at(-1) ?? anchor.referenceIndex) + 1]?.timeMs
    // Provider rows merged into one displayed row: the text proves that their
    // translations are that row's. A later half stamped within 1.2 s of the
    // next row was taken for that row's early translation (by the bucket rule
    // below and by the renderer), so it stays clear of that window.
    const mapped = anchor.grouped && targetEnd != null
      ? Math.max(anchor.targetMs, Math.min(offsetMs, targetEnd - 1300))
      : offsetMs
    return mapped >= 0 && (targetEnd == null || mapped < targetEnd) ? [{ timeMs: mapped, text }] : []
  }
  const syncedLyrics = translatedRows.flatMap(row => remap(row.timeMs, row.text))
    .sort((left, right) => left.timeMs - right.timeMs)
    .map(row => `${lrcTimestamp(row.timeMs)}${row.text}`).join('\n')
  const alignedTo = base.source.startsWith('Spotify') ? 'Spotify' : '主歌词'
  return { ...track, syncedLyrics, source: `${track.source} · 对齐${alignedTo}时轴` }
}

function dominantLyricScript(rows: TimedLyricsRow[]) {
  const joined = rows.map(row => row.text).join('')
  const kana = [...joined].filter(character => KANA.test(character)).length
  const han = [...joined].filter(character => HAN.test(character)).length
  const latin = [...joined].filter(character => LATIN.test(character)).length
  const hangul = [...joined].filter(character => HANGUL.test(character)).length
  if (hangul > kana + han && hangul >= 3) return 'ko'
  if (kana >= 3) return 'ja'
  if (han > latin) return 'han'
  return latin ? 'latin' : 'other'
}

/**
 * Conservatively fill only a bounded hole proven by two stable shared anchors.
 * No beginning/end extrapolation is allowed, and a different script/version is
 * never mixed into the selected original track.
 */
export function repairBoundedGaps(base: LyricsResult, candidates: LyricsResult[]) {
  if (!base.syncedLyrics) return base
  const basePhysicalRows = parseTimedRows(base.syncedLyrics)
  const baseScript = dominantLyricScript(basePhysicalRows)
  const additions: TimedLyricsRow[] = []
  const sources = new Set<string>()
  const maximumAdditions = Math.max(2, Math.floor(basePhysicalRows.length * .35))

  for (const rawReference of candidates) {
    if (rawReference === base || rawReference.confidence < base.confidence - 20 || additions.length >= maximumAdditions) continue
    const reference = splitEmbeddedTranslation(rawReference)
    if (!reference.syncedLyrics || dominantLyricScript(parseTimedRows(reference.syncedLyrics)) !== baseScript) continue
    const relation = timelineRelation(base, reference)
    if (!relation?.missingBlocks.length) continue
    for (const block of relation.missingBlocks) {
      const beforeSubject = relation.subjectRows[block.before.subjectIndex]
      const afterSubject = relation.subjectRows[block.after.subjectIndex]
      const beforeReference = relation.referenceRows[block.before.referenceIndex]
      const afterReference = relation.referenceRows[block.after.referenceIndex]
      const referenceSpan = afterReference.timeMs - beforeReference.timeMs
      if (referenceSpan <= 0) continue
      for (const row of block.referenceRows) {
        if (additions.length >= maximumAdditions) break
        const ratio = (row.timeMs - beforeReference.timeMs) / referenceSpan
        const timeMs = beforeSubject.timeMs + ratio * (afterSubject.timeMs - beforeSubject.timeMs)
        // Repeated choruses are valid at different positions, so de-duplicate
        // only the same text near the mapped timestamp. Keep the reference's
        // original spacing and punctuation in the rendered LRC.
        const duplicate = [...basePhysicalRows, ...additions].some(existing =>
          Math.abs(existing.timeMs - timeMs) <= 900 && existing.normalizedText === row.text)
        if (!duplicate) additions.push({ timeMs, text: row.rawText, normalizedText: row.text })
      }
      if (additions.length) sources.add(reference.source)
    }
  }
  if (!additions.length) return base
  const syncedLyrics = [...basePhysicalRows, ...additions]
    .sort((left, right) => left.timeMs - right.timeMs)
    .map(row => `${lrcTimestamp(row.timeMs)}${row.text}`)
    .join('\n')
  return { ...base, syncedLyrics, source: `${base.source} + ${[...sources].join(' / ')} 补全` }
}

type OwnedSupplemental = { owner: LyricsResult; track: SupplementalLyrics }

function supplementalOwnerCompatible(owner: LyricsResult, base: LyricsResult) {
  if (owner === base || timelineRelation(owner, base)) return true
  if (durationCompatible(owner, base) && timelineTextSimilarity(owner, base) >= .68) return true
  // Another edit of the same song: a music-video cut or a Mix-stretched length
  // is 15-30 s away from the album recording, beyond the same-recording
  // tolerance, so its translation used to be discarded (YOASOBI 群青: a 263 s
  // LRCLIB timeline for the video, a 248 s NetEase entry with the translation).
  // When the lengths can belong to one song and the words are the same, the
  // owner's rows are still the right words; they are re-timed onto the base by text.
  if (owner.matchedDurationMs && base.matchedDurationMs && lengthsCompatible(owner.matchedDurationMs, base.matchedDurationMs)) {
    const words = (result: LyricsResult) => parseTimedRows(result.syncedLyrics).map(row => alignmentText(row.text)).join('')
    if (normalizedTextSimilarity(words(owner), words(base)) >= SAME_WORDS_SIMILARITY) return true
  }
  const ownerRows = timelineRows(owner.syncedLyrics)
  const baseRows = timelineRows(base.syncedLyrics)
  // Endpoints can differ because of trailing silence or release metadata.
  // Exact ordered sung content plus distributed near-equal clock anchors is
  // stronger evidence for translation ownership than duration alone. This
  // exception never promotes the owner's original timeline or rescales time.
  const ownerText = parseTimedRows(owner.syncedLyrics).map(row => row.normalizedText).join('')
  const baseText = parseTimedRows(base.syncedLyrics).map(row => row.normalizedText).join('')
  if (ownerText.length >= 40 && ownerText === baseText) {
    // Partial-line LCS matches may begin several seconds inside a combined
    // sentence; only whole equal rows can prove clock compatibility here.
    const anchors = lcsTimelineAnchors(ownerRows, baseRows)
      .filter(anchor => ownerRows[anchor.subjectIndex].text === baseRows[anchor.referenceIndex].text)
    const first = anchors[0]
    const last = anchors.at(-1)
    if (anchors.length >= 4 && first && last
      && baseRows[last.referenceIndex].timeMs - baseRows[first.referenceIndex].timeMs >= 30_000
      && anchors.every(anchor => Math.abs(ownerRows[anchor.subjectIndex].timeMs - baseRows[anchor.referenceIndex].timeMs) <= 2000)) return true
  }
  if (!ownerRows.length || !baseRows.length || Math.min(ownerRows.length, baseRows.length) > 3) return false
  const anchors = lcsTimelineAnchors(ownerRows, baseRows)
  const needed = Math.min(ownerRows.length, baseRows.length)
  return anchors.length === needed && anchors.every(anchor => Math.abs(ownerRows[anchor.subjectIndex].timeMs - baseRows[anchor.referenceIndex].timeMs) <= 5000)
}

function supplementalBuckets(track: SupplementalLyrics, base: LyricsResult) {
  // Similarity scoring excludes tiny phrases, but display ownership must keep
  // every sung row or their translations collapse into an earlier sentence.
  const baseRows = parseTimedRows(base.syncedLyrics)
  const buckets = new Map<number, string>()
  const stampedRows = parseTimedRows(track.syncedLyrics)
  // A track that leads or trails its lines as a whole is put back first, as in
  // the renderer's alignSecondaryTrack.
  const shiftMs = secondaryTrackShift(baseRows.map(row => row.timeMs), stampedRows.map(row => row.timeMs))
  for (const stamped of stampedRows) {
    const row = shiftMs ? { ...stamped, timeMs: stamped.timeMs - shiftMs } : stamped
    // Assign by the source-line interval, not only by the nearest timestamp.
    // Providers sometimes split one translated sentence into two delayed
    // phrases; both legitimately belong to the same original row and must not
    // overwrite one another in a Map<number, string>.
    // Exact provider/renderer anchors outrank the early-translation tolerance.
    // Otherwise a rapid refrain is shifted into a later row on every merge.
    let index = baseRows.findIndex(candidate => candidate.timeMs === row.timeMs)
    if (index < 0) {
      // The row in progress, or the next one when it starts within 1.2 s and
      // nearer than the row in progress started (a translation stamped a
      // little early). The same rule as the renderer's alignSecondaryTrack: a
      // fixed 1.2 s look-ahead skipped whole rows in a fast passage.
      for (let candidate = 0; candidate < baseRows.length && baseRows[candidate].timeMs <= row.timeMs; candidate += 1) index = candidate
      const next = baseRows[index + 1]
      const leadMs = next ? next.timeMs - row.timeMs : Infinity
      if (leadMs <= 1200 && (index < 0 || leadMs < row.timeMs - baseRows[index].timeMs)) index += 1
    }
    if (index < 0) continue
    const startMs = baseRows[index].timeMs
    const endMs = baseRows[index + 1]?.timeMs ?? startMs + 12_000
    if (row.timeMs < startMs - 1200 || row.timeMs > endMs + 2200) continue
    const existing = buckets.get(index)?.split('　').filter(Boolean) ?? []
    if (!existing.includes(row.text)) buckets.set(index, [...existing, row.text].join('　'))
  }
  return { baseRows, buckets, coverage: baseRows.length ? buckets.size / baseRows.length : 0 }
}

/**
 * Sung words to their Chinese translation, from the entries of one song (the
 * chosen one first). Only rows whose translation carries exactly their
 * timestamp count, and not a row "translated" as itself (U&I / U&I).
 */
function translationMemoryOf(entries: LyricsResult[]): Array<[string, string]> {
  const memory = new Map<string, string>()
  for (const entry of entries) {
    const translation = entry.additionalTracks?.find(track => track.kind === 'translation' && track.language === 'zh-Hans')
    if (!translation || !entry.syncedLyrics) continue
    const translated = new Map(parseTimedRows(translation.syncedLyrics).map(row => [row.timeMs, row.text.trim()]))
    const rows = parseTimedRows(entry.syncedLyrics)
    // A timestamp shared by two sung rows (a lead line and its backing "(Yeah
    // yeah)") has one translation: whose it is cannot be told, and giving it
    // to both put the lead line's translation on every later "Yeah yeah".
    const rowsAt = new Map<number, number>()
    for (const row of rows) rowsAt.set(row.timeMs, (rowsAt.get(row.timeMs) ?? 0) + 1)
    for (const row of rows) {
      const words = alignmentText(row.text)
      const text = rowsAt.get(row.timeMs) === 1 ? translated.get(row.timeMs) : undefined
      if (words.length < 2 || !text || alignmentText(text) === words || memory.has(words)) continue
      memory.set(words, text)
    }
  }
  return [...memory]
}

/**
 * Translations for the rows that `covered` leaves empty, by identical words:
 * the translation another row of this song already has (translators often
 * translate a chorus once), then `memory`.
 */
function sameWordsFill(baseRows: TimedLyricsRow[], covered: ReadonlyMap<number, string>, memory: ReadonlyMap<string, string>) {
  const sameWords = new Map<string, string>()
  for (const [index, text] of [...covered].sort(([left], [right]) => left - right)) {
    // One translated sentence shown on each of the rows it spans is not the
    // translation of any one of them: 「说着智慧之语 让他去吧」 on "Speaking words
    // of wisdom" and on "Let it be" must not become every "Let it be".
    if (covered.get(index - 1) === text || covered.get(index + 1) === text) continue
    const words = alignmentText(baseRows[index].text)
    if (words.length >= 2 && !sameWords.has(words)) sameWords.set(words, text)
  }
  const filled = new Map<number, string>()
  baseRows.forEach((row, index) => {
    if (covered.has(index)) return
    const words = alignmentText(row.text)
    const text = words.length >= 2 ? sameWords.get(words) ?? memory.get(words) : undefined
    if (text) filled.set(index, text)
  })
  return filled
}

/** A translation track already on `base`'s timeline, with its empty rows filled by identical words. */
function withSameWordsFill(translation: SupplementalLyrics, base: LyricsResult, memory: ReadonlyMap<string, string>): SupplementalLyrics {
  const { baseRows, buckets } = supplementalBuckets(translation, base)
  const filled = sameWordsFill(baseRows, buckets, memory)
  if (!filled.size) return translation
  const rows = [...parseTimedRows(translation.syncedLyrics).map(row => ({ timeMs: row.timeMs, text: row.text })),
    ...[...filled].map(([index, text]) => ({ timeMs: baseRows[index].timeMs, text }))].sort((left, right) => left.timeMs - right.timeMs)
  return { ...translation, syncedLyrics: rows.map(row => `${lrcTimestamp(row.timeMs)}${row.text}`).join('\n') }
}

/** The provider a translation came from: the one of the entry that carried it. */
function translationProvider(item: OwnedSupplemental): LyricsSourceId | undefined {
  return lyricsSourceId(item.owner.source) ?? lyricsSourceId(item.track.source)
}

/** The Chinese translations on offer for a base, one per provider (its fullest), with the lines each translates. */
function describeTranslations(items: OwnedSupplemental[], base: LyricsResult): Array<{ id: LyricsSourceId; lines: number }> {
  const lines = new Map<LyricsSourceId, number>()
  for (const item of items) {
    const id = translationProvider(item)
    const count = supplementalBuckets(item.track, base).buckets.size
    if (id && count > (lines.get(id) ?? 0)) lines.set(id, count)
  }
  return LYRICS_SOURCE_IDS.flatMap(id => lines.has(id) ? [{ id, lines: lines.get(id)! }] : [])
}

/**
 * Which translation leads. `translation` is the user's choice of a translation source: that provider's wording
 * alone, with nothing taken from the others. `source` is the user's choice of the original: its provider's
 * translation leads when it covers at least half of what the fullest covers, and the others still fill its gaps.
 * A song used to show the same merged translation whichever version of the lyrics was chosen.
 * `timeline` is the provider of the original when nobody chose it: its own translation leads when no other covers
 * more. It was written for these very lines, and another provider's has to be laid over them by its timestamps.
 */
interface TranslationChoice { translation?: LyricsSourceId; source?: LyricsSourceId; timeline?: LyricsSourceId }

function mergeChineseSupplementals(items: OwnedSupplemental[], base: LyricsResult, memory: ReadonlyMap<string, string> = new Map(), choice: TranslationChoice = {}) {
  if (!items.length && !memory.size) return null
  const scored = items.map(item => ({ ...item, ...supplementalBuckets(item.track, base) }))
    .filter(item => item.buckets.size > 0)
    .sort((left, right) => right.coverage - left.coverage)
  if (!scored.length && !memory.size) return null
  const best = scored[0]
  const bestNetease = scored.filter(item => item.track.source.includes('网易云')).sort((left, right) => right.coverage - left.coverage)[0]
  const wanted = choice.translation ? scored.find(item => translationProvider(item) === choice.translation) : undefined
  if (wanted) memory = new Map(wanted.owner.translationMemory ?? [])
  const ofSource = choice.source ? scored.find(item => translationProvider(item) === choice.source) : undefined
  const following = ofSource && ofSource.coverage >= best.coverage * .5 ? ofSource : undefined
  const ofTimeline = choice.timeline ? scored.find(item => translationProvider(item) === choice.timeline) : undefined
  // Not LRCLIB's: what it has is split off from two-language lines, and NetEase's wording stays ahead of that.
  const own = ofTimeline && choice.timeline !== 'lrclib' && ofTimeline.coverage >= best.coverage ? ofTimeline : undefined
  // Prefer NetEase wording when it is nearly as complete, but never trade a
  // mostly populated translation for a sparse 2-line tlyric.
  const selected = wanted ?? following ?? own ?? (bestNetease && bestNetease.coverage + .2001 >= best.coverage ? bestNetease : best)
  const baseRows = selected?.baseRows ?? parseTimedRows(base.syncedLyrics)
  const merged = new Map(selected?.buckets ?? [])
  const usedSources = new Set(selected ? [selected.track.source] : [])
  for (const fallback of wanted ? [] : scored) {
    if (fallback === selected) continue
    for (const [index, text] of fallback.buckets) {
      if (!merged.has(index)) { merged.set(index, text); usedSources.add(fallback.track.source) }
    }
  }
  // A row still without a translation takes the one its exact words have
  // elsewhere: on another row of this song (translators often translate a
  // chorus once), or in another entry of the song that the provider looked at.
  // The second case was the larger one: 猫日 showed 18 of its 38 rows
  // translated because the translation came through an entry cut into 104
  // rows, while a third entry translated all 38 rows word for word.
  const fill = sameWordsFill(baseRows, merged, memory)
  const filled = fill.size
  for (const [index, text] of fill) merged.set(index, text)
  if (!merged.size) return null
  // Without a translation track of its own, the memory has to cover the song.
  const sungRows = baseRows.filter(row => alignmentText(row.text).length >= 2).length
  if (!selected && merged.size < Math.max(4, sungRows * .5)) return null
  const syncedLyrics = [...merged.entries()].sort(([left], [right]) => left - right)
    .map(([index, text]) => `${lrcTimestamp(baseRows[index].timeMs)}${text}`)
    .join('\n')
  const track: SupplementalLyrics = selected?.track ?? { language: 'zh-Hans', label: '中文', kind: 'translation', syncedLyrics: '', source: '网易云音乐 · 翻译（同曲其他条目）' }
  return {
    ...track,
    syncedLyrics,
    source: selected && (usedSources.size > 1 || filled > 0) ? `${track.source} + 缺行补全` : track.source
  }
}

/** Multi-track exports often duplicate each onset with different words.
 * Structural evidence only, never a blacklist of Korean or another language. */
export function hasParallelLyricRows(value: string | null | undefined) {
  const groups = new Map<number, Set<string>>()
  for (const row of parseTimedRows(value)) {
    const group = groups.get(row.timeMs) ?? new Set<string>()
    group.add(row.normalizedText); groups.set(row.timeMs, group)
  }
  const paired = [...groups.values()].filter(group => group.size >= 2).length
  return paired >= 4 && paired / Math.max(1, groups.size) >= .55
}

/**
 * Share of one timeline's words that the other also has (bigram containment,
 * the larger of both directions): near 1 for one song even when a copy stops
 * early or has a hole, low between different songs. Measured on a 213-song
 * library: 99.9 % of 45 000 different-song pairs under .30 (same artist: all
 * under .31), the same song cut to 40 % of its rows at .99.
 */
const SAME_SONG_CONTAINMENT = .5
function sharesLyricWords(left: LyricsResult, right: LyricsResult) {
  const grams = (result: LyricsResult) => {
    // One Chinese lyric in traditional and in simplified characters is one lyric.
    const text = simplifiedForm(timelineRows(result.syncedLyrics).map(row => alignmentText(row.rawText)).join(''))
    const counts = new Map<string, number>()
    for (let index = 0; index < text.length - 1; index += 1) {
      const gram = text.slice(index, index + 2)
      counts.set(gram, (counts.get(gram) ?? 0) + 1)
    }
    return counts
  }
  const contained = (subject: Map<string, number>, reference: Map<string, number>) => {
    let shared = 0
    let total = 0
    for (const [gram, count] of subject) {
      total += count
      shared += Math.min(count, reference.get(gram) ?? 0)
    }
    return total ? shared / total : 0
  }
  const leftGrams = grams(left)
  const rightGrams = grams(right)
  return Math.max(contained(leftGrams, rightGrams), contained(rightGrams, leftGrams)) >= SAME_SONG_CONTAINMENT
}

function bestLyricsCandidate(candidates: LyricsResult[], durationMs = 0) {
  // Filter before choosing a winner inside each provider as well as in the
  // final cross-provider merge. Otherwise an impossible high-score search hit
  // can hide a lower-ranked correct-duration candidate, then be rejected only
  // after the provider has already discarded that usable alternative.
  const durationMatched = candidates.filter(item => durationPlausibleForPlayback(item, durationMs))
  if (!durationMatched.length) return null
  const split = durationMatched.map(splitEmbeddedTranslation)
  // /get proves metadata, not that a user-uploaded body is the sung original.
  // A healthy near-equal-identity single-track source beats an unresolved
  // parallel export. A sole Korean source / real Korean song remains eligible.
  const prepared = split.filter(item => !hasParallelLyricRows(item.syncedLyrics) || !split.some(other => other !== item
    && other.confidence >= item.confidence - 5 && !hasParallelLyricRows(other.syncedLyrics)
    && timedLyricsStats(other.syncedLyrics, durationMs).lineCount >= 8
    && timedLyricsStats(other.syncedLyrics, durationMs).tailCoverage >= .7))
  const strongestIdentity = Math.max(...prepared.map(item => item.confidence))
  const wide = prepared.filter(item => item.confidence >= strongestIdentity - 20)
  // Six identity points is enough for an unrelated same-artist song with a
  // coincidentally close duration to enter the quality race and beat a
  // localized-title match simply by having more short lyric rows. Keep the
  // healthy top tier within five points; a demonstrably incomplete leader
  // still reopens the full 20-point pool below.
  const topTier = wide.filter(item => item.confidence >= strongestIdentity - 5)
  const coverage = (item: LyricsResult) => {
    const stats = timedLyricsStats(item.syncedLyrics, durationMs)
    if (stats.lineCount < 4 || stats.continuity < .82 || (durationMs > 0 && stats.tailCoverage < .55)) return 'truncated'
    return stats.excessiveGapMs > 0 ? 'long-gap' : 'healthy'
  }
  const topLooksTruncated = topTier.every(item => coverage(item) === 'truncated')
  const topHasLongGap = !topLooksTruncated && topTier.every(item => coverage(item) !== 'healthy')
  const topHasProvenHole = topTier.some(item => isProvenIncomplete(item, wide, durationMs))
  const topHasDetailedEquivalent = topTier.some(item => wide.some(reference => reference !== item
    && durationCompatible(item, reference)
    && parseTimedRows(item.syncedLyrics).map(row => row.normalizedText).join('')
      === parseTimedRows(reference.syncedLyrics).map(row => row.normalizedText).join('')
    && timelineRows(reference.syncedLyrics).length >= timelineRows(item.syncedLyrics).length * 1.25))
  const topIsTimelineOutlier = wide.length >= 3 && topTier.some(item => isTimelineConsensusOutlier(item, wide))
  // Identity is a hard gate while the strongest exact result is healthy. A
  // wider pool is considered only when independent timeline evidence proves a
  // hole/outlier, or simple coverage metrics show clear truncation.
  // Finer timing can reopen the pool only with identical ordered content;
  // approximate similarity must not replace a stronger original with omissions.
  // One silence beyond the 18 s allowance is usually an ordinary interlude,
  // and only the same song can show that it is a hole. It used to admit
  // anything within 20 identity points like real truncation does, so another
  // song by the artist whose title contains the played one (花 / 花に亡霊)
  // won on its row count. Such a candidate now has to share the leaders'
  // words, unless the two cannot be compared: a leader of under four usable
  // rows, or lyrics written in another script.
  const completesTop = (item: LyricsResult) => topTier.includes(item) || topTier.some(top =>
    timelineRows(top.syncedLyrics).length < 4
    || dominantLyricScript(parseTimedRows(top.syncedLyrics)) !== dominantLyricScript(parseTimedRows(item.syncedLyrics))
    || sharesLyricWords(top, item))
  const plausible = topLooksTruncated || topHasProvenHole || topHasDetailedEquivalent || topIsTimelineOutlier ? wide
    : topHasLongGap ? wide.filter(completesTop) : topTier
  const undominated = plausible.filter(item => !isProvenIncomplete(item, plausible, durationMs))
  const complete = undominated.length ? undominated : plausible
  const undominatedTimeline = complete.filter(item => !complete.some(other => equivalentTimelineDurationOrder(item, other) > 0
    || searchTimelineVersionDominated(item, other, durationMs)))
  // Two independent timelines agreeing with each other and both disagreeing
  // with a third by seconds prove the third is shifted or another edit (heard
  // 2026-11-12: an LRCLIB search file 1.5-4 s late while NetEase and Kugou
  // matched the audio). Reopening the pool is not enough: drop the outlier
  // whenever a consistent alternative remains.
  const consistent = topIsTimelineOutlier ? undominatedTimeline.filter(item => !isTimelineConsensusOutlier(item, wide)) : undominatedTimeline
  const settled = consistent.length ? consistent : undominatedTimeline
  // The race below is between files of one song. Entries found by a guess can be two songs of the artist: the
  // one of the recording's own length, to the millisecond, is the playing one, and another song must not take its
  // place for having more rows (子供騙し, 80 rows and 67 ms away, for 愛が灯る under its English title, which
  // then stood as a source that "disagreed" and left the song without a translation).
  const ownLength = (item: LyricsResult) => Boolean(durationMs % 1000 && item.matchedDurationMs && item.matchedDurationMs % 1000
    && Math.abs(item.matchedDurationMs - durationMs) <= 10)
  const anchors = settled.filter(ownLength)
  const otherSong = (item: LyricsResult) => anchors.every(anchor => timelineRows(anchor.syncedLyrics).length >= 4 && timelineRows(item.syncedLyrics).length >= 4
    && dominantLyricScript(parseTimedRows(anchor.syncedLyrics)) === dominantLyricScript(parseTimedRows(item.syncedLyrics))
    && !sharesLyricWords(anchor, item))
  const viable = anchors.length ? settled.filter(item => ownLength(item) || !otherSong(item)) : settled
  // A provider-side translation can masquerade as the original and win the
  // numeric score simply by splitting each sung line into two shorter rows.
  // LRCLIB /get has matched the requested title + artist directly, so retain a
  // healthy exact timeline unless another source can *prove* that it omits a
  // real block or two independent timelines prove that its entire clock is
  // shifted. Supplemental translations are still merged independently.
  const trustedExact = viable.filter(item => {
    if (!item.source.startsWith('LRCLIB · 精确匹配') || isProvenIncomplete(item, wide, durationMs) || isTimelineConsensusOutlier(item, wide)) return false
    const stats = timedLyricsStats(item.syncedLyrics, durationMs)
    return stats.lineCount >= 4 && stats.continuity >= .82 && (!durationMs || stats.tailCoverage >= .55)
  })
  if (trustedExact.length) {
    return [...trustedExact].sort((a, b) => {
      const qualityDelta = lyricQuality(b, durationMs) - lyricQuality(a, durationMs)
      if (Math.abs(qualityDelta) > .01) return qualityDelta
      const aDistance = durationMs && a.matchedDurationMs ? Math.abs(a.matchedDurationMs - durationMs) : Number.MAX_SAFE_INTEGER
      const bDistance = durationMs && b.matchedDurationMs ? Math.abs(b.matchedDurationMs - durationMs) : Number.MAX_SAFE_INTEGER
      return aDistance - bDistance
    })[0] ?? null
  }
  return [...viable].sort((a, b) => {
    const qualityDelta = lyricQuality(b, durationMs) + timelineConsensusScore(b, plausible)
      - lyricQuality(a, durationMs) - timelineConsensusScore(a, plausible)
    if (Math.abs(qualityDelta) > .01) return qualityDelta
    // Equal-quality releases are common when a provider republishes the same
    // LRC under both a single and soundtrack entry. Prefer the media session's
    // exact duration only as a final tie-breaker, never over stronger identity
    // or completeness evidence.
    const aDistance = durationMs && a.matchedDurationMs ? Math.abs(a.matchedDurationMs - durationMs) : Number.MAX_SAFE_INTEGER
    const bDistance = durationMs && b.matchedDurationMs ? Math.abs(b.matchedDurationMs - durationMs) : Number.MAX_SAFE_INTEGER
    return aDistance - bDistance
  })[0] ?? null
}

/** A denser search result is not a better recording version. Only prefer the
 * near-duration candidate when the SAME ordered words establish a stable,
 * large timeline disagreement. This selects an existing timeline unchanged;
 * it never derives a tempo or offset from a duration. Exact/Spotify originals
 * retain their separate content/consensus checks. */
function searchTimelineVersionDominated(subject: LyricsResult, reference: LyricsResult, durationMs: number) {
  if (subject === reference || !durationMs || subject.source.startsWith('Spotify')
    || subject.source.startsWith('LRCLIB · 精确匹配') || !subject.matchedDurationMs || !reference.matchedDurationMs
    || reference.confidence < subject.confidence - 2 || reference.confidence < 85
    || Math.abs(reference.matchedDurationMs - durationMs) > 750
    || Math.abs(subject.matchedDurationMs - durationMs) < 3000) return false
  const subjectText = parseTimedRows(subject.syncedLyrics).map(row => row.normalizedText).join('')
  const referenceText = parseTimedRows(reference.syncedLyrics).map(row => row.normalizedText).join('')
  if (normalizedTextSimilarity(subjectText, referenceText) < .94) return false
  const relation = timelineRelation(subject, reference)
  if (!relation || relation.anchors.length < 8 || relation.madMs > 600 || Math.abs(relation.medianDeltaMs) < 2500
    || relation.anchors.length / Math.min(relation.subjectRows.length, relation.referenceRows.length) < .6) return false
  const stats = timedLyricsStats(reference.syncedLyrics, durationMs)
  return stats.continuity >= .85 && stats.tailCoverage >= .7
}

/**
 * When no exact LRCLIB record or Spotify timeline anchors the song, the
 * quality race picks among search hits by density, so a Kugou file that
 * splits lines more finely beat the equivalent NetEase entry. NetEase is the
 * more complete, carefully timed catalogue for this audience and carries its
 * own translation and romaji on the same rows, which then need no re-timing.
 * Prefer it whenever it is the same song (near-identical whole text, no less
 * content), complete, and not contradicted by a timeline quorum.
 */
function preferredNeteaseTimeline(base: LyricsResult | null, pool: LyricsResult[], timed: LyricsResult[], durationMs: number) {
  if (!base || base.source.startsWith('网易云音乐') || base.source.startsWith('Spotify') || base.source.startsWith('LRCLIB · 精确匹配')) return null
  const netease = bestLyricsCandidate(pool.filter(item => item.source.startsWith('网易云音乐')), durationMs)
  if (!netease || netease.confidence < base.confidence - 5) return null
  const stats = timedLyricsStats(netease.syncedLyrics, durationMs)
  if (stats.lineCount < 4 || stats.continuity < .82 || (durationMs > 0 && stats.tailCoverage < .55)) return null
  if (isProvenIncomplete(netease, timed, durationMs) || isTimelineConsensusOutlier(netease, timed)) return null
  const text = (result: LyricsResult) => timelineRows(result.syncedLyrics).map(row => alignmentText(row.text)).join('')
  const neteaseText = text(netease), baseText = text(base)
  if (neteaseText.length < baseText.length * .9 || normalizedTextSimilarity(neteaseText, baseText) < .85) return null
  // Same words do not prove the same clock. With only two timelines a global
  // shift cannot be attributed, so keep the race winner unless they agree.
  const distance = onsetDistance(netease, base)
  if (distance == null || distance > 600) return null
  return netease
}

/**
 * Median start-time difference between rows that begin the same sentence
 * (one row's text is a prefix of the other's). Containment matching would let
 * the second half of a split line pose as the start of a shifted one.
 */
function onsetDistance(left: LyricsResult, right: LyricsResult) {
  const leftRows = timelineRows(left.syncedLyrics).filter(row => row.text.length >= 4)
  const rightRows = timelineRows(right.syncedLyrics).filter(row => row.text.length >= 4)
  const differences = (from: typeof leftRows, to: typeof rightRows) => from.flatMap(row => {
    const starts = to.filter(other => row.text.startsWith(other.text) || other.text.startsWith(row.text))
    return starts.length ? [Math.min(...starts.map(other => Math.abs(row.timeMs - other.timeMs)))] : []
  })
  const all = [...differences(leftRows, rightRows), ...differences(rightRows, leftRows)]
  if (all.length < Math.max(6, Math.min(leftRows.length, rightRows.length))) return null
  return median(all)
}

export function mergeProviderSet(results: Array<LyricsResult | null>, durationMs = 0, preferredScript?: 'ja' | 'han' | 'latin', forcedSource?: LyricsSourceId, forcedTranslation?: LyricsSourceId): LyricsResult | null {
  const normalized = results.flatMap(result => result ? [splitEmbeddedTranslation(result)] : [])
  // The user's explicit choice in the source menu: that provider's timed
  // original becomes the base. Translations and romaji are still merged from
  // every compatible provider, and bounded gaps are still repaired.
  const forcedBase = forcedSource
    ? normalized.find(item => lyricsSourceId(item.source) === forcedSource && isTimedLyrics(item.syncedLyrics))
    : undefined
  const spotifyText = normalized.find(item => item.source.startsWith('Spotify')
    && compareOriginalText(item.plainLyrics ?? '', item.plainLyrics ?? '', item.source))
  const textCheck = (item: LyricsResult) => spotifyText ? compareOriginalText(
    parseTimedRows(item.syncedLyrics).map(row => row.text).join('\n'), spotifyText.plainLyrics!, spotifyText.source) : null
  const authoritativePlain = normalized.filter(item => item.source.startsWith('LRCLIB · 精确匹配')
    && (item.plainLyrics?.replace(/\s+/g, '').length ?? 0) >= 40)
  const everyTimed = normalized.filter(item => {
    if (!isTimedLyrics(item.syncedLyrics)) return false
    if (!durationPlausibleForPlayback(item, durationMs)) return false
    const evidence = textCheck(item)
    if (evidence && evidence.status !== 'conflict' && evidence.matchedLines >= 4) return true
    if (item.confidence >= 78 || !authoritativePlain.length) return true
    const candidateText = timelineRows(item.syncedLyrics).map(row => row.text).join('')
    // A low-identity fallback must at least resemble the exact provider's
    // untimed lyric body. This rejects unrelated same-query search results
    // without blocking a high-confidence cross-script/credit match.
    return authoritativePlain.some(reference => normalizedTextSimilarity(
      normalize(reference.plainLyrics ?? '').replace(/\s+/g, ''),
      candidateText
    ) >= .25)
  })
  // QQ Music often carries the very file another provider has: it and Kugou belong to one company, and files travel
  // between the Chinese services and LRCLIB. The rules below count timelines that agree with each other, and a copy
  // is no second witness. It takes no part in choosing the timeline; its translation is still used, and its row of
  // the source menu remains (the user who picks it gets the same timeline).
  const fromQQ = (item: LyricsResult) => lyricsSourceId(item.source) === 'qq'
  const timed = everyTimed.filter(item => !(fromQQ(item) && everyTimed.some(other => !fromQQ(other) && isTimelineCopy(item, other))))
  const preferredTimed = preferredScript ? timed.filter(item => dominantLyricScript(parseTimedRows(item.syncedLyrics)) === preferredScript) : []
  const strongestIdentity = Math.max(0, ...timed.map(item => item.confidence))
  // A title written in kana is direct evidence that a Han-only LRC is a
  // translation, not a denser Japanese original. Keep the fallback when no
  // plausible Japanese source exists so rare community-only songs still show.
  const scriptPool = preferredTimed.some(item => item.confidence >= strongestIdentity - 20) ? preferredTimed : timed
  const consistentPool = timed.filter(item => textCheck(item)?.status === 'consistent')
  const partialPool = timed.filter(item => {
    const check = textCheck(item)
    return check?.status === 'partial' && check.matchedLines >= 4
  })
  const referencePool = consistentPool.length ? consistentPool : partialPool
  const nonConflicting = scriptPool.filter(item => textCheck(item)?.status !== 'conflict')
  // Actual Spotify words outrank metadata scores, including for kanji-only or
  // romanized song titles. Never synthesize timestamps from untimed words.
  const selectionPool = referencePool.length ? referencePool : nonConflicting
  const qualityBase = bestLyricsCandidate(selectionPool, durationMs)
  const spotifyBase = bestLyricsCandidate(selectionPool.filter(item => item.source.startsWith('Spotify')), durationMs)
  const spotifyStats = timedLyricsStats(spotifyBase?.syncedLyrics, durationMs)
  // A complete Spotify-provided timeline is the closest available reference
  // to what its client renders. Prefer it over a denser community LRC, but do
  // not let a genuinely truncated Spotify payload hide a better full source.
  const trustedSpotifyBase = spotifyBase && spotifyStats.lineCount >= 4 && spotifyStats.continuity >= .82
    && (!durationMs || spotifyStats.tailCoverage >= .55)
    && !isProvenIncomplete(spotifyBase, timed, durationMs)
    && !isTimelineConsensusOutlier(spotifyBase, timed)
    ? spotifyBase
    : null
  // Untimed plain text is useful search metadata but cannot drive the desktop
  // lyric clock. Returning it as a successful fetch used to poison the
  // in-memory cache after a temporary outage and suppress later provider
  // retries for the rest of the process lifetime.
  const selectedBase = forcedBase ?? trustedSpotifyBase ?? preferredNeteaseTimeline(qualityBase, selectionPool, timed, durationMs) ?? qualityBase ?? selectionPool[0]
  if (!selectedBase) {
    // Keep actual original words, but never attach a conflicting community
    // clock or fabricate timestamps. The renderer has a separate untimed view.
    if (!spotifyText) return null
    const rejected = timed.map(textCheck).find(check => check?.status === 'conflict')
    return { ...spotifyText, syncedLyrics: null, additionalTracks: [], ...(rejected ? { textReference: rejected } : {}) }
  }
  const repairPool = timed.filter(item => textCheck(item)?.status !== 'conflict')
  const timedBase = repairRepeatedWords(repairBoundedGaps(selectedBase, repairPool), repairPool)
  const compatibleSupplementalOwners = normalized.filter(owner => supplementalOwnerCompatible(owner, selectedBase))
  const supplementalCandidates: OwnedSupplemental[] = compatibleSupplementalOwners.flatMap(owner => (owner.additionalTracks ?? []).map(track => ({ owner, track: alignSupplementalTimeline(track, owner, timedBase) })))
  const translationMemory = new Map(compatibleSupplementalOwners.flatMap(owner => owner.translationMemory ?? []).reverse())
  const chineseCandidates = supplementalCandidates.filter(item => item.track.language === 'zh-Hans' && item.track.kind === 'translation')
  const availableTranslations = describeTranslations(chineseCandidates, timedBase)
  const translationOnOffer = Boolean(forcedTranslation && availableTranslations.some(item => item.id === forcedTranslation))
  const chinese = mergeChineseSupplementals(chineseCandidates, timedBase, translationMemory,
    { translation: translationOnOffer ? forcedTranslation : undefined, source: forcedBase ? forcedSource : undefined,
      timeline: forcedBase ? undefined : lyricsSourceId(selectedBase.source) })
  const supplementalSlots = new Map<string, OwnedSupplemental[]>()
  for (const item of supplementalCandidates) {
    if (item.track.language === 'zh-Hans') continue
    const slot = `${item.track.language}\0${item.track.kind}`
    supplementalSlots.set(slot, [...(supplementalSlots.get(slot) ?? []), item])
  }
  // Provider order is not a completeness signal. In particular, a sparse
  // embedded romaji track from the first result used to hide a complete human
  // NetEase track and force a slow generated replacement in the renderer.
  const additionalTracks = [...supplementalSlots.values()].flatMap(items => {
    const scored = items.map((item, order) => ({ item, order, coverage: supplementalBuckets(item.track, timedBase).coverage }))
      .filter(item => item.coverage > 0)
      .sort((left, right) => right.coverage - left.coverage || left.order - right.order)
    return scored[0] ? [scored[0].item.track] : []
  })
  if (chinese) additionalTracks.push(chinese)
  const textReference = spotifyText ? compareOriginalText(parseTimedRows(timedBase.syncedLyrics).map(row => row.text).join('\n'),
    spotifyText.plainLyrics!, spotifyText.source) : null
  // The memory served the merge; it is not part of the answer.
  const { translationMemory: _memory, ...answer } = timedBase
  return { ...answer, additionalTracks, ...(textReference ? { textReference } : {}),
    ...(availableTranslations.length ? { availableTranslations } : {}),
    ...(forcedTranslation && !translationOnOffer ? { preferredTranslationUnavailable: true } : {}) }
}

export function mergeProviderResults(primary: LyricsResult | null, supplemental: LyricsResult | null, durationMs = 0): LyricsResult | null {
  return mergeProviderSet([primary, supplemental], durationMs)
}

interface LrcLibRecord {
  id: number; trackName: string; artistName: string; albumName: string; duration: number
  instrumental: boolean; syncedLyrics: string | null; plainLyrics: string | null
}

interface NeteaseSong {
  id: number; name: string; duration?: number; dt?: number
  artists?: Array<{ name: string; alias?: string[] }>; ar?: Array<{ name: string; alias?: string[] }>
  album?: { name: string; alia?: string[] }; al?: { name: string; alia?: string[] }
}

interface NeteaseLyrics {
  lrc?: { lyric?: string }; tlyric?: { lyric?: string }; romalrc?: { lyric?: string }
}

interface KugouSong {
  FileHash: string; AlbumID?: string; Duration?: number; SongName: string; SingerName: string
}

interface KugouLyricCandidate {
  id: string; accesskey: string; duration?: number; singer?: string; song?: string
}

interface QQSong {
  mid?: string; name?: string; title?: string; interval?: number
  singer?: Array<{ name?: string; title?: string }>; album?: { name?: string }
}

const LRCLIB_API = 'https://lrclib.net/api'
const NETEASE_API = 'https://music.163.com/api'
const KUGOU_SEARCH_API = 'https://songsearch.kugou.com/song_search_v2'
const KUGOU_LYRICS_API = 'https://lyrics.kugou.com'
const QQ_SEARCH_API = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp'
const QQ_LYRICS_API = 'https://u.y.qq.com/cgi-bin/musicu.fcg'
const headers = { 'User-Agent': 'Syllable/0.4.19 (desktop lyrics client)' }
const cache = new Map<string, LyricsResult>()
const inflight = new Map<string, Promise<LyricsResult | null>>()
const providerGenerations = new Map<string, number>()
const MAX_CACHE_ENTRIES = 80

/** What each provider returned for one song, kept so switching source re-ranks without new requests. */
interface ProviderSet {
  at: number
  spotify: LyricsResult | null; lrclib: LyricsResult | null; netease: LyricsResult | null; kugou: LyricsResult | null; qq: LyricsResult | null
  transient: boolean
  instrumentalEvidence: boolean
  neteaseAnswered: boolean
}
const providerSets = new Map<string, ProviderSet>()
const PROVIDER_SET_TTL_MS = 30 * 60_000
const MAX_PROVIDER_SETS = 30

export interface FetchLyricsOptions {
  /** Use this provider's timed original when it has one. */
  preferredSource?: LyricsSourceId
  /** Show this provider's Chinese translation alone when it has one. */
  preferredTranslation?: LyricsSourceId
  /** A source switch: reuse the provider results already fetched for this song. */
  reuseProviderResults?: boolean
}

/**
 * The providers that have timed lyrics for a song, with their line counts and
 * whether each agrees with the automatic choice. A forced source skips the
 * version, length and text checks of the automatic merge, so `agrees` (same
 * words, plausible length) is what lets listening calibration move only to a
 * provider that is the same song. The user's own pick in the menu is not restricted.
 */
export function describeAvailableSources(set: Partial<Record<LyricsSourceId, LyricsResult | null>>, automatic: LyricsResult | null, durationMs = 0) {
  // The same words in traditional and in simplified characters are the same song: LRCLIB often has a Chinese song
  // the first way and the Chinese providers the second.
  const text = (lrc: string | null | undefined) => simplifiedForm(parseTimedRows(lrc).map(row => alignmentText(row.text)).join(''))
  const automaticText = text(automatic?.syncedLyrics)
  const agrees = (result: LyricsResult) => Boolean(automaticText) && durationPlausibleForPlayback(result, durationMs)
    && normalizedTextSimilarity(text(splitEmbeddedTranslation(result).syncedLyrics), automaticText) >= .75
  return LYRICS_SOURCE_IDS.flatMap(id => isTimedLyrics(set[id]?.syncedLyrics)
    ? [{ id, lines: timedLyricsStats(set[id]!.syncedLyrics, durationMs).lineCount, agrees: agrees(set[id]!) }] : [])
}

/** Merge one song's provider results, optionally around the user's chosen source. */
async function assembleProviderSet(set: ProviderSet, track: NonNullable<PlaybackSnapshot['track']>, durationMs: number, preferredSource?: LyricsSourceId, preferredTranslation?: LyricsSourceId): Promise<LyricsResult | null> {
  const preferredScript = KANA.test(track.name) ? 'ja' : undefined
  const supplemental = set.netease
  const forcedAvailable = Boolean(preferredSource && isTimedLyrics(set[preferredSource]?.syncedLyrics))
  const mergedSet = mergeProviderSet([set.spotify, set.lrclib, supplemental, set.kugou, set.qq], durationMs, preferredScript, forcedAvailable ? preferredSource : undefined, preferredTranslation)
  // Only a NetEase identity miss (romanized title/artist) warrants a lyric-text
  // lookup; a found NetEase entry already had its sibling entries checked.
  // A NetEase hit whose words disagree with the chosen original is a miss
  // too: a romanized title ("Haru wo Tsugeru") can match another song by the
  // same artist on duration alone, and the merge rightly discards it.
  const joinedText = (lrc: string | null | undefined) => parseTimedRows(lrc).map(row => alignmentText(row.text)).join('')
  const neteaseAgrees = Boolean(supplemental?.syncedLyrics && mergedSet?.syncedLyrics
    && normalizedTextSimilarity(joinedText(supplemental.syncedLyrics), joinedText(mergedSet.syncedLyrics)) >= .75)
  const neteaseMissed = set.neteaseAnswered && !neteaseAgrees
  const merged = neteaseMissed ? await enrichTranslationByLyricText(mergedSet, durationMs) : mergedSet
  const automatic = forcedAvailable ? mergeProviderSet([set.spotify, set.lrclib, supplemental, set.kugou, set.qq], durationMs, preferredScript) : mergedSet
  const availableSources = describeAvailableSources(set, automatic, durationMs)
  const annotate = (value: LyricsResult): LyricsResult => ({
    ...value,
    ...(availableSources.length ? { availableSources } : {}),
    ...(preferredSource && !forcedAvailable ? { preferredSourceUnavailable: true } : {})
  })
  return merged
    ? annotate({ ...merged, ...(set.transient ? { transient: true } : {}) })
    : set.transient
      ? annotate({ syncedLyrics: null, plainLyrics: null, source: '歌词源暂时不可用', confidence: 0, transient: true })
      // Only when no provider offered any lyric at all: a provider's
      // instrumental tag never hides real words from another provider.
      : set.instrumentalEvidence
        ? { syncedLyrics: null, plainLyrics: null, source: '纯音乐', confidence: 100, instrumental: true }
        : null
}

function referenceDurationMs(track: NonNullable<PlaybackSnapshot['track']>) {
  return track.sourceDurationMs && track.sourceDurationMs > 0 ? track.sourceDurationMs : track.durationMs
}

function remember(key: string, result: LyricsResult) {
  cache.delete(key)
  cache.set(key, result)
  if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!)
}

function normalize(value: string) {
  return value.toLowerCase().normalize('NFKC').replace(/\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function cleanTrackTitle(value: string) {
  return value.normalize('NFKC')
    .replace(/\s*[（([]\s*(?:feat(?:uring)?\.?|with|remaster(?:ed)?|live|acoustic|instrumental|version|edit|mix|from\b)[^)\]）]*[)\]）]/giu, '')
    .replace(/\s*[-–—]\s*(?:\d{4}\s+)?(?:remaster(?:ed)?|live|acoustic|instrumental|radio edit|single version|from\b).*$/giu, '')
    .replace(/\s+(?:feat(?:uring)?\.?|ft\.?)\s*.+$/giu, '')
    .replace(/\s+/g, ' ').trim()
}

export function primaryArtist(value: string) {
  return value.normalize('NFKC').split(/\s+(?:feat(?:uring)?\.?|ft\.?)\s+|\s*[,&;／/]\s*|\s+[x×]\s+/iu)[0]?.trim() || value.trim()
}

/**
 * Remove timed provider header rows such as
 * `[00:00.20]Artist - Track`, while retaining a real title refrain such as
 * `[00:02.00]言って`. The artist+title requirement makes this deliberately
 * narrower than a generic dash-row filter.
 */
export function stripTimedTrackMetadata(value: string | null | undefined, track: Pick<NonNullable<PlaybackSnapshot['track']>, 'name' | 'artist'>) {
  if (!value) return value ?? ''
  const titleVariants = [...new Set([track.name, cleanTrackTitle(track.name)].map(normalize).filter(item => item.length >= 2))]
  const artistVariants = [...new Set([track.artist, primaryArtist(track.artist)].map(normalize).filter(item => item.length >= 2))]
  const labelledMetadata = /^(?:title|track|song|artist|歌名|歌曲|曲名|歌手|艺人|藝人|演唱)\s*[:：]/i
  // A header row that is only the song's title in brackets: `[00:00.00]「空中散歩」`.
  // A sung title refrain is not written in brackets.
  const bracketedTitle = /^[「『《〈【［\[(（]\s*(.+?)\s*[」』》〉】］\])）]$/u
  return value.replace(/\r/g, '').split('\n').filter(raw => {
    const timestamps = raw.match(LRC_TIMESTAMP) ?? []
    if (!timestamps.length) return true
    const text = raw.replace(LRC_TIMESTAMP, '').trim()
    if (isLyricCredit(text)) return false
    const timeMs = timestampMs(timestamps[0]!)
    if (!Number.isFinite(timeMs) || timeMs > 15_000) return true
    if (labelledMetadata.test(text)) return false
    const bracketed = bracketedTitle.exec(text.normalize('NFKC'))
    if (bracketed && titleVariants.includes(normalize(bracketed[1]))) return false
    const normalizedText = normalize(text)
    const containsTitle = titleVariants.some(title => normalizedText.includes(title))
    const containsArtist = artistVariants.some(artist => normalizedText.includes(artist))
    return !(containsTitle && containsArtist)
  }).join('\n')
}

function similarity(left: string, right: string, wholeArtistTokens = false) {
  const normalizedLeft = normalize(left)
  const normalizedRight = normalize(right)
  if (!normalizedLeft || !normalizedRight) return 0
  if (normalizedLeft === normalizedRight) return 1
  // A short artist name is not an alias of an unrelated name containing it
  // (Eve / Steve, カナ / カナリア). Retain whole-token attribution such as
  // "Singer / Producer" and provider-supplied collaboration album aliases.
  const contains = (value: string, part: string) => wholeArtistTokens
    ? ` ${value} `.includes(` ${part} `)
    : value.includes(part)
  if (contains(normalizedLeft, normalizedRight) || contains(normalizedRight, normalizedLeft)) return .86
  const a = new Set(normalizedLeft.split(' ').filter(Boolean))
  const b = new Set(normalizedRight.split(' ').filter(Boolean))
  const intersection = [...a].filter(token => b.has(token)).length
  return (2 * intersection) / (a.size + b.size)
}

const BASIC_KANA_ROMAJI: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko', が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to', だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho', ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo', ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo', や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro', わ: 'wa', ゐ: 'wi', ゑ: 'we', を: 'wo', ん: 'n',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o', ゔ: 'vu'
}
const COMPOUND_KANA_ROMAJI: Record<string, string> = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho', じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho', にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo', びゃ: 'bya', びゅ: 'byu', びょ: 'byo', ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo', りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo', てぃ: 'ti', でぃ: 'di', とぅ: 'tu', どぅ: 'du',
  ゔぁ: 'va', ゔぃ: 'vi', ゔぇ: 've', ゔぉ: 'vo'
}

/** Small allocation-free kana fold used only for provider identity scoring. */
function romanizeKanaIdentity(value: string) {
  const characters = [...value.normalize('NFKC')].map(character => {
    const code = character.codePointAt(0) ?? 0
    return code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - 0x60) : character
  })
  let result = ''
  for (let index = 0; index < characters.length; index += 1) {
    const character = characters[index]
    if (character === 'っ') {
      const next = COMPOUND_KANA_ROMAJI[`${characters[index + 1] ?? ''}${characters[index + 2] ?? ''}`]
        ?? BASIC_KANA_ROMAJI[characters[index + 1] ?? ''] ?? ''
      result += next[0] && !'aeioun'.includes(next[0]) ? next[0] : ''
      continue
    }
    if (character === 'ー') {
      const vowel = result.match(/[aeiou](?!.*[aeiou])/i)?.[0]
      if (vowel) result += vowel
      continue
    }
    const pair = `${character}${characters[index + 1] ?? ''}`
    if (COMPOUND_KANA_ROMAJI[pair]) { result += COMPOUND_KANA_ROMAJI[pair]; index += 1; continue }
    result += BASIC_KANA_ROMAJI[character] ?? character
  }
  return result
}

function scriptAwareSimilarity(left: string, right: string, wholeArtistTokens = false) {
  const direct = similarity(left, right, wholeArtistTokens)
  // Spotify often localizes Japanese metadata to Latin script while Asian
  // providers retain a katakana artist/title. Kana has an unambiguous local
  // transliteration, so use it as identity evidence without attempting a
  // lossy machine translation of kanji lyric content.
  const romanizedLeft = KANA.test(left) ? romanizeKanaIdentity(left) : left
  const romanizedRight = KANA.test(right) ? romanizeKanaIdentity(right) : right
  const compactLeft = normalize(romanizedLeft).replace(/\s+/g, '')
  const compactRight = normalize(romanizedRight).replace(/\s+/g, '')
  const sameSpelling = compactLeft.length >= 6 && compactLeft === compactRight ? 1 : 0
  return Math.max(direct, sameSpelling, similarity(romanizedLeft, right, wholeArtistTokens), similarity(left, romanizedRight, wholeArtistTokens), similarity(romanizedLeft, romanizedRight, wholeArtistTokens))
}

export function recordingEdition(value: string) {
  const normalized = value.normalize('NFKC').toLowerCase()
  // Look for edition descriptors, not words in titles such as "Live Forever".
  const descriptors = [...normalized.matchAll(/[([]([^\])]+)[)\]]/g)].map(match => match[1])
  descriptors.push(...normalized.split(/\s+[-–—]\s+/).slice(1))
  if (/\blive\s+(?:at|from|in)\b/.test(normalized)) descriptors.push('live')
  const text = descriptors.join(' ')
  const language = languageEdition(value)
  const kind = /\blive\b|ライブ|现场|現場/.test(text) ? 'live'
    : /\binstrumental\b|\bkaraoke\b|伴奏|カラオケ/.test(text) ? 'instrumental'
    : /\bacoustic\b|アコースティック/.test(text) ? 'acoustic'
    : /\bremix\b|リミックス/.test(text) ? 'remix' : 'unspecified'
  return language ? `language:${language}:${kind}` : kind
}

/** Explicit recording language, not language inferred from title characters. */
export function languageEdition(value: string) {
  const normalized = value.normalize('NFKC').toLowerCase()
  const markers = [...normalized.matchAll(/[([]([^\])]+)[)\]]/g)].map(match => match[1])
  markers.push(...normalized.split(/\s+[-–—]\s+/).slice(1))
  const suffix = normalized.match(/(?:\s|^)((?:(?:english|eng|japanese|jpn|jp|korean|kor|kr|chinese|mandarin|chn)\s+ver(?:sion)?\.?|英语版|英語版|英文版|日语版|日本語版|日文版|韩语版|韓語版|中文版|国语版|國語版))\s*$/i)
  if (suffix) markers.push(suffix[1])
  const text = markers.join(' ')
  const languages: Array<[string, RegExp]> = [
    ['en', /\b(?:english|eng)\s*(?:ver(?:sion)?\.?|版)|英语版|英語版|英文版/],
    ['ja', /\b(?:japanese|jpn|jp)\s*(?:ver(?:sion)?\.?|版)|日语版|日本語版|日文版/],
    ['ko', /\b(?:korean|kor|kr)\s*(?:ver(?:sion)?\.?|版)|韩语版|韓語版|한국어/],
    ['zh', /\b(?:chinese|mandarin|chn)\s*(?:ver(?:sion)?\.?|版)|中文版|国语版|國語版/]
  ]
  return languages.find(([, pattern]) => pattern.test(text))?.[0] ?? null
}

export function lyricHeaderCompatible(value: string, title: string) {
  const header = value.match(/^\s*\[ti:([^\r\n]*)\]/im)?.[1]
  if (!header) return true
  const edition = recordingEdition(header)
  return edition === 'unspecified' || edition === recordingEdition(title)
}

/** True when every word of a Latin title splits into Japanese syllables
 * ("Haru wo Tsugeru", "Byoushinwo Kamu"), unlike English ("Fig Smoke"). */
export function looksLikeRomaji(title: string) {
  const words = title.normalize('NFKC').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean)
  // Two consonants in a row are a doubled one ("kekkon", "zasshi", "matcha") or the m some write before b, p and m.
  // Any pair used to pass, so "Untrue" and "Action" read as romanized Japanese and the kana of the native title,
  // which they are not a spelling of, ruled the song's own entry out.
  const syllables = /^(?:(?:ky|gy|sh|ch|ny|hy|by|py|my|ry|ts|j|f|k|g|s|z|t|d|n|h|b|p|m|y|r|w|v)?[aeiou]|n|([kgsztdhbpmrjcf])(?=\1)|t(?=ch)|m(?=[bpm]))+$/
  return words.length > 0 && words.join('').length >= 4 && words.every(word => syllables.test(word))
}

/** Kana runs of a native title have a fixed romanization, and a romanized
 * title of the same song contains them in order: 春を告げる → "wo", "geru" in
 * "haruwotsugeru". Returns null when the native title has no kana to check. */
export function kanaSkeletonMatches(nativeTitle: string, latinTitle: string): boolean | null {
  const runs = nativeTitle.normalize('NFKC').match(/[ぁ-ゖァ-ヺー]+/g)
  if (!runs?.length) return null
  const target = latinTitle.normalize('NFKC').toLowerCase().replace(/[^a-z]/g, '')
  let from = 0
  for (const run of runs) {
    const romaji = romanizeKanaIdentity(run).toLowerCase().replace(/[^a-z]/g, '')
    if (!romaji) continue
    // Romanized titles write particles as spoken and often drop long vowels.
    const variants = [...new Set([romaji, romaji.replace(/^ha$/, 'wa').replace(/^he$/, 'e').replace(/^wo$/, 'o'),
      romaji.replace(/ou/g, 'o').replace(/uu/g, 'u')])]
    const found = variants.map(variant => target.indexOf(variant, from)).filter(index => index >= 0).sort((left, right) => left - right)[0]
    if (found === undefined) return false
    from = found + 1
  }
  return true
}

/** The same master has the same length to the millisecond on Spotify and on a service that states milliseconds: of the
 * entries of a library's own songs, half were within 2 ms and the titles written in another script all within 1.
 * Within 100 ms, one song in twenty had ANOTHER song of its artist (within 10 ms, one in a hundred). */
const SAME_MASTER_MS = 10

/**
 * How well an entry of a lyric source fits the playing song, 0 to 100; 58 and more is taken for the song.
 *
 * Spotify shows many Chinese songs in traditional characters and the Chinese services list them in simplified ones
 * (the two ways of writing a three-character name can share one character). Names that differ only in that are the
 * same name: the entry is also scored with both sides written one way, and the better reading counts.
 *
 * Only where a title or an artist is written the traditional way. An album alone is not a reason: a Japanese album
 * that someone typed in simplified characters would bring one more file of a song into the choice, and for a song of
 * one library that changed which file was shown with nothing gained.
 */
export function weightedScore(candidateTrack: string, candidateArtist: string, candidateDurationMs: number, query: { track: string; artist: string; album?: string; durationMs?: number }, synced: boolean, candidateAlbum = '') {
  const asWritten = scoreAsWritten(candidateTrack, candidateArtist, candidateDurationMs, query, synced, candidateAlbum)
  const written = [candidateTrack, candidateArtist, query.track, query.artist, candidateAlbum, query.album ?? '']
  const folded = written.map(simplifiedForm)
  if (folded.slice(0, 4).every((value, index) => value === written[index])) return asWritten
  return Math.max(asWritten, scoreAsWritten(folded[0], folded[1], candidateDurationMs,
    { ...query, track: folded[2], artist: folded[3], album: query.album === undefined ? undefined : folded[5] }, synced, folded[4]))
}

function scoreAsWritten(candidateTrack: string, candidateArtist: string, candidateDurationMs: number, query: { track: string; artist: string; album?: string; durationMs?: number }, synced: boolean, candidateAlbum = '') {
  if (recordingEdition(`${candidateTrack} ${candidateAlbum}`) !== recordingEdition(`${query.track} ${query.album ?? ''}`)) return 0
  let track = Math.max(scriptAwareSimilarity(candidateTrack, query.track), scriptAwareSimilarity(cleanTrackTitle(candidateTrack), cleanTrackTitle(query.track)))
  const directArtist = Math.max(similarity(candidateArtist, query.artist, true), similarity(primaryArtist(candidateArtist), primaryArtist(query.artist), true))
  let artist = Math.max(scriptAwareSimilarity(candidateArtist, query.artist, true), scriptAwareSimilarity(primaryArtist(candidateArtist), primaryArtist(query.artist), true))
  const hasAlbumEvidence = Boolean(query.album && candidateAlbum)
  const album = hasAlbumEvidence ? scriptAwareSimilarity(candidateAlbum, query.album!) : 0
  const durationDelta = query.durationMs && candidateDurationMs ? Math.abs(candidateDurationMs - query.durationMs) : 0
  // A mixed-script brand may localize just its Han characters. Require the
  // same substantial Latin skeleton, a shared Han character, exact title and
  // album, and a close recording duration; never use this as an alias table.
  const latinSkeleton = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^a-z]/g, '')
  const queryLatin = latinSkeleton(query.artist)
  const sharedHan = [...query.artist].some(character => HAN.test(character) && candidateArtist.includes(character))
  if (artist < .78 && track >= .98 && album >= .98 && query.durationMs && candidateDurationMs
    && durationDelta <= 1500 && queryLatin.length >= 8 && HAN.test(query.artist) && HAN.test(candidateArtist)
    && queryLatin === latinSkeleton(candidateArtist) && sharedHan) artist = .78
  // Artist identity is a prerequisite, not a small term that exact title +
  // single-title album + duration can outvote. A different artist's namesake
  // used to score 77 and win by containing more short lines. Explicit provider
  // aliases, kana/Latin folding and the bounded mixed-script rule above remain
  // valid evidence; title/album alone must never manufacture an artist match.
  if (artist < .75) return 0
  // Spotify can localize a Japanese title while Asian providers keep its
  // native script. Artist+duration is useful retrieval evidence, but never a
  // near-exact identity: the same artist commonly has unrelated songs of
  // similar length. A matching album makes the cross-script inference safer.
  const titleWriting = (value: string) => {
    const hasLatin = /\p{Script=Latin}/u.test(value)
    const hasCjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(value)
    return hasLatin && !hasCjk ? 'latin' : hasCjk && !hasLatin ? 'cjk' : 'mixed'
  }
  const candidateWriting = titleWriting(cleanTrackTitle(candidateTrack))
  const queryWriting = titleWriting(cleanTrackTitle(query.track))
  const crossScriptTitle = candidateWriting !== 'mixed' && queryWriting !== 'mixed' && candidateWriting !== queryWriting
  const sameMaster = Boolean(query.durationMs && candidateDurationMs) && durationDelta <= SAME_MASTER_MS
    && candidateDurationMs % 1000 !== 0 && query.durationMs! % 1000 !== 0
  if (track < .3 && crossScriptTitle) {
    // A romanized title (not an English one) must agree with the native
    // title's kana: "Haru wo Tsugeru" is 春を告げる, never the same artist's
    // other song of similar length that the duration rule below would accept.
    const [native, latin] = candidateWriting === 'cjk' ? [cleanTrackTitle(candidateTrack), cleanTrackTitle(query.track)] : [cleanTrackTitle(query.track), cleanTrackTitle(candidateTrack)]
    // An English word can be spelled like one ("Paradise" for パラダイス): the recording's own length outweighs
    // that reading of the title.
    if (looksLikeRomaji(latin)) {
      const kana = kanaSkeletonMatches(native, latin)
      if (kana === false && !sameMaster) return 0
      if (kana === true && artist >= .86) track = .8
    }
  }
  if (track < .3 && crossScriptTitle && artist >= .86 && query.durationMs && candidateDurationMs && durationDelta <= 2500) {
    // If the artist match exists only after kana transliteration, the exact
    // millisecond duration is a useful release fingerprint. Degrade rapidly as
    // the delta grows so another same-artist song of merely similar length does
    // not become a false near-exact match.
    const transliteratedArtist = artist > directArtist + .15
    const durationFingerprint = Math.max(0, 1 - durationDelta / 2500)
    // Without the album, the length has to be the recording's own: the same master is the same to a few
    // milliseconds on Spotify and on a service that states milliseconds. Two and a half seconds used to do, and
    // on the songs of one library that named another song of the artist nine times in ten ("merry-go-round" for
    // あのころ見た光, three unrelated titles for one English one). Where another source had the song, its words
    // voted the guess out; where none had, the guess was what the listener saw: a Chinese rap under a Japanese
    // instrumental producer's title. A whole-second length says nothing of the kind, however close.
    if (album >= .72) track = .74
    else if (sameMaster) track = transliteratedArtist ? .42 + .30 * durationFingerprint : .58
  }
  const duration = query.durationMs && candidateDurationMs ? Math.max(0, 1 - durationDelta / 15_000) : .62
  // Custom Spotify transitions can make SMTC's endpoint differ from the
  // released recording by tens of seconds. Duration is therefore only a
  // tie-breaker after title/artist/album identity; allowing it to carry 16–23%
  // previously selected a closer-duration alternate over the exact release.
  return Math.round((hasAlbumEvidence
    ? track * .48 + artist * .22 + album * .20 + duration * .03 + (synced ? .07 : 0)
    : track * .58 + artist * .25 + duration * .10 + (synced ? .07 : 0)) * 100)
}

function score(record: LrcLibRecord, query: { track: string; artist: string; album?: string; durationMs?: number }) {
  return weightedScore(record.trackName, record.artistName, record.duration * 1000, query, Boolean(record.syncedLyrics), record.albumName)
}

function candidate(record: LrcLibRecord, query: { track: string; artist: string; album?: string; durationMs?: number }): LyricsCandidate {
  return {
    id: record.id, trackName: record.trackName, artistName: record.artistName, albumName: record.albumName,
    durationMs: Math.round(record.duration * 1000), instrumental: record.instrumental,
    syncedLyrics: record.syncedLyrics, plainLyrics: record.plainLyrics, provider: 'LRCLIB', score: score(record, query)
  }
}

function providerAbortError() {
  const error = new Error('歌词源请求超过本轮等待上限')
  error.name = 'AbortError'
  return error
}

const isTransientProviderStatus = (status: number) => [429, 502, 503, 504].includes(status)

function waitWithSignal(milliseconds: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(providerAbortError())
    const timer = setTimeout(() => { cleanup(); resolve() }, milliseconds)
    const abort = () => { cleanup(); reject(providerAbortError()) }
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

/**
 * Reads the whole body while the timeout and the caller's abort still apply.
 * `fetch` resolves on the headers; returning at that point left the later
 * `response.json()` unbounded, so a server that sent headers and then stalled
 * kept the lookup, its in-flight entry and the song's "searching" state alive
 * past every budget.
 */
async function bufferedResponse(response: Response): Promise<Response> {
  // Test doubles are plain objects with their own json(); they have nothing to buffer.
  if (typeof Response !== 'function' || !(response instanceof Response)) return response
  const body = await response.arrayBuffer()
  return new Response(body.byteLength ? body : null, { status: response.status, statusText: response.statusText, headers: response.headers })
}

export async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = 4200, retries = 2, parentSignal?: AbortSignal) {
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (parentSignal?.aborted) throw providerAbortError()
    const controller = new AbortController()
    const abortFromParent = () => controller.abort()
    parentSignal?.addEventListener('abort', abortFromParent, { once: true })
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(url, { ...init, signal: controller.signal })
      if (!isTransientProviderStatus(response.status) || attempt === retries) return await bufferedResponse(response)
      const retryAfter = Number(response.headers.get('retry-after')) * 1000
      await waitWithSignal(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 1800) : 300 * (attempt + 1), parentSignal)
    } catch (error) {
      lastError = error
      if (parentSignal?.aborted) throw providerAbortError()
      if (attempt === retries) throw error
      await waitWithSignal(300 * (attempt + 1), parentSignal)
    } finally {
      clearTimeout(timer)
      parentSignal?.removeEventListener('abort', abortFromParent)
    }
  }
  throw lastError
}

type LrcLibQuery = { track: string; artist: string; album?: string; durationMs?: number }

function lrclibSearchVariants(query: LrcLibQuery) {
  const cleanedTrack = cleanTrackTitle(query.track)
  const cleanedArtist = primaryArtist(query.artist)
  const variants = [
    new URLSearchParams({ track_name: query.track, artist_name: query.artist, ...(query.album ? { album_name: query.album } : {}) }),
    new URLSearchParams({ track_name: query.track, artist_name: query.artist }),
    new URLSearchParams({ track_name: cleanedTrack, artist_name: cleanedArtist }),
    new URLSearchParams({ q: `${cleanedTrack} ${cleanedArtist}` })
  ]
  // Mixed-script localized artist names can hide the exact release entirely.
  // Title-only retrieval still passes the strict identity/edition scorer.
  if (HAN.test(cleanedArtist) && /[a-z]{3}/i.test(cleanedArtist)) variants.push(new URLSearchParams({ track_name: query.track }))
  return [...new Map(variants.map(params => [params.toString(), params])).values()]
}

async function lrclibSearchRecords(variants: URLSearchParams[], records: Map<number, LrcLibRecord>, signal?: AbortSignal) {
  const settled = await Promise.allSettled(variants.map(async params => {
    const response = await fetchWithTimeout(`${LRCLIB_API}/search?${params}`, { headers }, 4200, 2, signal)
    if (!response.ok) throw new Error(`歌词搜索暂时不可用 (${response.status})`)
    return await response.json() as LrcLibRecord[]
  }))
  for (const result of settled) if (result.status === 'fulfilled') for (const item of result.value) records.set(item.id, item)
  return settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')?.reason as unknown
}

async function broadenLrcLibSearch(records: Map<number, LrcLibRecord>, query: LrcLibQuery, signal?: AbortSignal) {
  // Spotify romanization may join particles (Byoushinwo vs Byoushin wo).
  // Broaden retrieval only when empty/all-parallel, using artist + one stable
  // title word. Rank against the FULL original query, never the short token.
  if (records.size && [...records.values()].some(item => isTimedLyrics(item.syncedLyrics) && !hasParallelLyricRows(item.syncedLyrics))) return
  const words = cleanTrackTitle(query.track).match(/[a-z]{4,}/gi) ?? []
  if (words.length < 2) return
  const params = new URLSearchParams({ artist_name: primaryArtist(query.artist), track_name: words.at(-1)! })
  try {
    const response = await fetchWithTimeout(`${LRCLIB_API}/search?${params}`, { headers }, 2200, 0, signal)
    if (response.ok) for (const item of await response.json() as LrcLibRecord[]) records.set(item.id, item)
  } catch { /* Optional retrieval must not discard completed results. */ }
}

function rankLrcLibRecords(records: Map<number, LrcLibRecord>, query: LrcLibQuery) {
  return [...records.values()].map(item => candidate(item, query)).sort((a, b) => b.score - a.score).slice(0, 16)
}

export async function searchLyrics(query: LrcLibQuery, signal?: AbortSignal): Promise<LyricsCandidate[]> {
  const records = new Map<number, LrcLibRecord>()
  const failure = await lrclibSearchRecords(lrclibSearchVariants(query), records, signal)
  await broadenLrcLibSearch(records, query, signal)
  if (!records.size && failure) throw failure
  return rankLrcLibRecords(records, query)
}

async function fetchLrcLib(track: NonNullable<PlaybackSnapshot['track']>, signal?: AbortSignal): Promise<LyricsResult | null> {
  const durationMs = referenceDurationMs(track)
  const query: LrcLibQuery = { track: track.name, artist: track.artist, album: track.album, durationMs }
  const exactCandidates: LyricsResult[] = []
  const exactFailures: unknown[] = []
  const records = new Map<number, LrcLibRecord>()
  let searchFailure: unknown
  let instrumentalRecord = false
  const exactQueries = [...new Map([
    new URLSearchParams({ artist_name: track.artist, track_name: track.name, album_name: track.album, duration: String(Math.round(durationMs / 1000)) }),
    new URLSearchParams({ artist_name: track.artist, track_name: track.name, duration: String(Math.round(durationMs / 1000)) }),
    new URLSearchParams({ artist_name: primaryArtist(track.artist), track_name: cleanTrackTitle(track.name), duration: String(Math.round(durationMs / 1000)) }),
    // Automix duration_override is a hand-off point rather than the release
    // length. Duration-free exact queries prevent that private transition
    // value from hiding an otherwise exact LRCLIB record.
    new URLSearchParams({ artist_name: track.artist, track_name: track.name, ...(track.album ? { album_name: track.album } : {}) }),
    new URLSearchParams({ artist_name: primaryArtist(track.artist), track_name: cleanTrackTitle(track.name) })
  ].map(params => [params.toString(), params])).values()]
  const exactLookup = async (params: URLSearchParams) => {
    const response = await fetchWithTimeout(`${LRCLIB_API}/get?${params}`, { headers }, 4200, 2, signal)
    if (response.ok) {
      const data = await response.json() as LrcLibRecord
      // Cleaned /get variants may strip "Live" or "Acoustic". An HTTP
      // exact hit does not override a contradictory recording edition.
      if (recordingEdition(`${data.trackName ?? ''} ${data.albumName ?? ''}`)
        !== recordingEdition(`${track.name} ${track.album}`)) return null
      // /get is a retrieval method, not permission to ignore contradictory
      // response metadata. Apply the same artist identity gate as search.
      if (weightedScore(data.trackName ?? '', data.artistName ?? '', Math.round(data.duration * 1000),
        query, Boolean(data.syncedLyrics), data.albumName ?? '') === 0) return null
      // A same-artist, near-duration response can still be a different song.
      // Exact authority requires the actual returned title (or its cleaned /
      // deterministic kana spelling) to agree. A title inferred only from
      // album + duration is a search hypothesis, never a 100-point /get hit.
      const returnedTitleIdentity = Math.max(scriptAwareSimilarity(data.trackName ?? '', track.name),
        scriptAwareSimilarity(cleanTrackTitle(data.trackName ?? ''), cleanTrackTitle(track.name)))
      if (returnedTitleIdentity < .98) return null
      if (!lyricHeaderCompatible(data.syncedLyrics ?? data.plainLyrics ?? '', track.name)) return null
      if (data.syncedLyrics || data.plainLyrics) return { syncedLyrics: isTimedLyrics(data.syncedLyrics) ? data.syncedLyrics : null, plainLyrics: data.plainLyrics || data.syncedLyrics, source: 'LRCLIB · 精确匹配', confidence: 100, matchedDurationMs: Math.round(data.duration * 1000) } satisfies LyricsResult
      // A 200 record without text is LRCLIB's instrumental entry. It is a
      // definitive answer, not an outage: throwing here used to mark every
      // instrumental as transient, so it was never cached and kept retrying.
      if (data.instrumental) instrumentalRecord = true
      return null
    }
    if (response.status !== 404) throw new Error(`LRCLIB 暂时不可用 (${response.status})`)
    return null
  }
  const runStage = async (exact: URLSearchParams[], searches: URLSearchParams[]) => {
    const [exactResults, failure] = await Promise.all([
      Promise.allSettled(exact.map(exactLookup)),
      lrclibSearchRecords(searches, records, signal)
    ])
    for (const result of exactResults) {
      if (result.status === 'rejected') exactFailures.push(result.reason)
      else if (result.value) exactCandidates.push(result.value)
    }
    searchFailure ??= failure
  }
  // LRCLIB allows a burst of about 20 requests, refilled at about 3 per
  // second. Sending all ~7 lookups per song exhausted it after three quick
  // song changes: every later lookup then waited out two 429 retry rounds
  // (~2.4 s) or failed outright and fell back to a weaker provider. The full
  // /get (title, artist, album, duration) is the most specific query and, in
  // a corpus sample, hit whenever any variant hit. Ask it plus one title +
  // artist search first; the other variants only run when that does not
  // yield a healthy synced exact record.
  const searches = lrclibSearchVariants(query)
  const firstSearch = searches.find(params => params.has('track_name') && params.has('artist_name') && !params.has('album_name')) ?? searches[0]
  await runStage(exactQueries.slice(0, 1), [firstSearch])
  const settled = exactCandidates.some(item => isTimedLyrics(item.syncedLyrics) && !hasParallelLyricRows(item.syncedLyrics)
    && durationPlausibleForPlayback(item, durationMs) && lrclibTimelineHealthy(item, durationMs))
  if (!settled) {
    await runStage(exactQueries.slice(1), searches.filter(params => params !== firstSearch))
    await broadenLrcLibSearch(records, query, signal)
  }
  const fallback = rankLrcLibRecords(records, query)
    .filter(item => isTimedLyrics(item.syncedLyrics) && item.score >= 55 && lyricHeaderCompatible(item.syncedLyrics ?? '', track.name))
    .map(item => ({ syncedLyrics: item.syncedLyrics, plainLyrics: item.plainLyrics, source: 'LRCLIB · 搜索候选', confidence: item.score, matchedDurationMs: item.durationMs } satisfies LyricsResult))
  const candidates = [...exactCandidates, ...fallback]
  if (!candidates.length && instrumentalRecord) {
    return { syncedLyrics: null, plainLyrics: null, source: 'LRCLIB · 纯音乐', confidence: 100, instrumental: true }
  }
  if (!candidates.length) {
    const searchError = records.size ? undefined : searchFailure
    if (searchError || exactFailures.length) throw searchError ?? exactFailures[0]
  }
  const best = bestLyricsCandidate(candidates, durationMs)
  // A rate-limited or failed /get may have been the timed exact record. Do not
  // let a search fallback chosen in its absence be cached as the final answer.
  if (best && exactFailures.length && !exactCandidates.some(item => isTimedLyrics(item.syncedLyrics))) return { ...best, transient: true }
  return best
}

/**
 * The inverse of the "top tier looks truncated" test in bestLyricsCandidate.
 * Keep the gap condition: ignoring it (most songs have a long interlude) let
 * 109/201 corpus songs stop after two requests, but 10 of them then chose a
 * different same-song upload than the full variant set would. Only songs that
 * would not reopen the quality race may skip the remaining variants.
 */
function lrclibTimelineHealthy(item: LyricsResult, durationMs: number) {
  const stats = timedLyricsStats(item.syncedLyrics, durationMs)
  return stats.lineCount >= 4 && stats.excessiveGapMs <= 0 && stats.continuity >= .82 && (durationMs <= 0 || stats.tailCoverage >= .55)
}

function neteaseDuration(song: NeteaseSong) { return song.duration ?? song.dt ?? 0 }
function neteaseAlbum(song: NeteaseSong) { return (song.album ?? song.al)?.name ?? '' }
function neteaseAttribution(song: NeteaseSong) {
  const artists = song.artists ?? song.ar ?? []
  const album = song.album ?? song.al
  // Vocal-collaboration releases are frequently credited to the singer in
  // NetEase but to the producer in Spotify. NetEase's artist/album aliases
  // retain that missing producer credit (for example "Islet 1st Vocal Collab
  // EP"), providing much stronger evidence than a same-duration coincidence.
  return [...artists.map(item => item.name), ...artists.flatMap(item => item.alias ?? []), ...(album?.alia ?? [])]
    .filter(Boolean).join(' / ')
}

/** Words this close are the same lyrics even when the two entries differ in length. */
const SAME_WORDS_SIMILARITY = .9

/** Lengths that can belong to one song: within 12 s, or within the 0.82–1.18 ratio used for versions. */
function lengthsCompatible(leftMs: number, rightMs: number) {
  if (!leftMs || !rightMs) return true
  const ratio = leftMs / rightMs
  return Math.abs(leftMs - rightMs) <= 12_000 || (ratio >= .82 && ratio <= 1.18)
}

/**
 * NetEase often lists one recording several times (the official album plus
 * compilations such as "Rising Hits Mix"). Selection can prefer a denser
 * compilation upload that lacks the Chinese translation the official entry
 * carries. Borrow it from a sibling: an entry of the same length (within 3 s)
 * with near-identical words, or one of another plausible length whose words
 * are the same. The second case matters when the length Spotify reports is
 * not the recording's (a Mix-stretched track reports 263 s for a 248 s song):
 * selection then lands on an upload of that length, and the official entry,
 * the one with the translation, is 15 s away. The translation is re-timed
 * onto the selected timeline row by row, by text, so lengths do not matter to it.
 */
export function withSiblingTranslation(chosen: LyricsResult | null, candidates: LyricsResult[]): LyricsResult | null {
  if (!chosen?.syncedLyrics || chosen.additionalTracks?.some(extra => extra.kind === 'translation')) return chosen
  const joined = (lrc: string | null | undefined) => parseTimedRows(lrc).map(row => alignmentText(row.text)).join('')
  const chosenText = joined(chosen.syncedLyrics)
  const siblings = candidates.flatMap(candidate => {
    const translation = candidate.additionalTracks?.find(extra => extra.kind === 'translation' && extra.language.startsWith('zh'))
    if (!translation || !candidate.syncedLyrics || candidate.syncedLyrics === chosen.syncedLyrics) return []
    const sameLength = !candidate.matchedDurationMs || !chosen.matchedDurationMs || Math.abs(candidate.matchedDurationMs - chosen.matchedDurationMs) <= 3000
    if (!sameLength && !lengthsCompatible(candidate.matchedDurationMs!, chosen.matchedDurationMs!)) return []
    const similarity = normalizedTextSimilarity(chosenText, joined(candidate.syncedLyrics))
    return similarity >= (sameLength ? .75 : SAME_WORDS_SIMILARITY) ? [{ candidate, translation, similarity }] : []
  }).sort((left, right) => right.similarity - left.similarity)
  for (const { candidate, translation } of siblings) {
    const aligned = alignSupplementalTimeline(translation, candidate, chosen)
    const alignedRows = parseTimedRows(aligned.syncedLyrics).length
    if (alignedRows >= Math.max(3, parseTimedRows(translation.syncedLyrics).length * .6)) {
      return { ...chosen, additionalTracks: [...(chosen.additionalTracks ?? []), { ...aligned, source: '网易云音乐 · 翻译（同曲其他条目）' }] }
    }
  }
  return chosen
}

/**
 * Spotify often shows a Japanese song under an English/romanized title and
 * artist ("Shout Baby / Ryokuoushoku Shakai", "Fig Smoke / ZUTOMAYO"). LRCLIB
 * may still match it exactly while NetEase lists it as 緑黄色社会 / イチジク煙,
 * so the identity search finds no Chinese translation. When a trusted timed
 * original exists without any translation, search NetEase by two distinctive
 * sung lines and accept a candidate only on near-identical whole-song text and
 * a compatible duration. Failure is silent and never marks the result transient.
 */
export async function enrichTranslationByLyricText(result: LyricsResult | null, durationMs = 0): Promise<LyricsResult | null> {
  if (!result?.syncedLyrics || !isTimedLyrics(result.syncedLyrics)) return result
  if (result.additionalTracks?.some(extra => extra.kind === 'translation')) return result
  const rows = parseTimedRows(result.syncedLyrics)
  const script = dominantLyricScript(rows)
  if (script === 'han' || script === 'other' || rows.length < 6) return result
  const baseText = rows.map(row => alignmentText(row.text)).join('')
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.normalizedText, (counts.get(row.normalizedText) ?? 0) + 1)
  const distinctive = rows.filter(row => row.normalizedText.length >= 8 && counts.get(row.normalizedText) === 1)
  const probes = [distinctive[Math.floor(distinctive.length / 3)], distinctive[Math.floor(distinctive.length * 2 / 3)]]
    .filter((row, index, all): row is TimedLyricsRow => Boolean(row) && all.indexOf(row) === index)
  if (!probes.length) return result
  const controller = new AbortController()
  const deadline = setTimeout(() => controller.abort(), 4000)
  try {
    const songs = new Map<number, NeteaseSong>()
    await Promise.allSettled(probes.map(async probe => {
      const form = new URLSearchParams({ s: probe.text, type: '1006', limit: '8', offset: '0' })
      const response = await fetchWithTimeout(`${NETEASE_API}/search/get`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://music.163.com/' }, body: form
      }, 3500, 0, controller.signal)
      if (!response.ok) return
      const payload = await response.json() as { result?: { songs?: NeteaseSong[] } }
      for (const song of payload.result?.songs ?? []) songs.set(song.id, song)
    }))
    const reference = durationMs || result.matchedDurationMs || 0
    // A candidate more than 15 s from the playback length is still considered
    // when the lengths can belong to one song: the length Spotify reports for a
    // Mix-stretched track is not the recording's (218 s for a 198 s song). Such
    // a candidate must then carry the same words, not merely similar ones.
    const near = (song: NeteaseSong) => !reference || !neteaseDuration(song) || Math.abs(neteaseDuration(song) - reference) <= 15_000
    const ranked = [...songs.values()]
      .filter(song => near(song) || lengthsCompatible(neteaseDuration(song), reference))
      .sort((left, right) => Math.abs(neteaseDuration(left) - reference) - Math.abs(neteaseDuration(right) - reference))
      .slice(0, 4)
    const candidates = (await Promise.allSettled(ranked.map(async song => {
      const response = await fetchWithTimeout(`${NETEASE_API}/song/lyric?id=${song.id}&lv=-1&tv=-1&rv=-1`, { headers: { ...headers, Referer: 'https://music.163.com/' } }, 3500, 0, controller.signal)
      if (!response.ok) return null
      const lyrics = await response.json() as NeteaseLyrics
      const original = lyrics.lrc?.lyric?.trim() || null
      if (!isTimedLyrics(original) || !isTimedLyrics(lyrics.tlyric?.lyric) || isInstrumentalPlaceholder(original)) return null
      const similarity = normalizedTextSimilarity(baseText, parseTimedRows(original).map(row => alignmentText(row.text)).join(''))
      return similarity >= (near(song) ? .75 : SAME_WORDS_SIMILARITY) ? { song, lyrics, original: original!, similarity } : null
    }))).flatMap(settled => settled.status === 'fulfilled' && settled.value ? [settled.value] : [])
      .sort((left, right) => right.similarity - left.similarity)
    const best = candidates[0]
    if (!best) return result
    const owner: LyricsResult = { syncedLyrics: best.original, plainLyrics: null, source: '网易云音乐 · 歌词匹配', confidence: 80, matchedDurationMs: neteaseDuration(best.song) }
    const extras: SupplementalLyrics[] = []
    const translation = alignSupplementalTimeline({ language: 'zh-Hans', label: '中文', kind: 'translation', syncedLyrics: best.lyrics.tlyric!.lyric!, source: '网易云音乐 · 翻译' }, owner, result)
    if (parseTimedRows(translation.syncedLyrics).length >= Math.max(3, rows.length * .4)) {
      // Rows the matched entry leaves empty take the translation of the same
      // words: from another row, or from the other entries found by the text.
      const memory = new Map(translationMemoryOf(candidates.map(candidate => ({ syncedLyrics: candidate.original, plainLyrics: null, source: owner.source, confidence: 80,
        additionalTracks: [{ language: 'zh-Hans', label: '中文', kind: 'translation' as const, syncedLyrics: candidate.lyrics.tlyric!.lyric!, source: '网易云音乐 · 翻译' }] }))))
      extras.push({ ...withSameWordsFill(translation, result, memory), source: '网易云音乐 · 翻译（按歌词匹配）' })
    }
    const hasRomanization = result.additionalTracks?.some(extra => extra.kind === 'romanization')
    if (extras.length && !hasRomanization && script === 'ja' && isTimedLyrics(best.lyrics.romalrc?.lyric)) {
      const romaji = alignSupplementalTimeline({ language: 'romaji', label: 'Romaji', kind: 'romanization', syncedLyrics: best.lyrics.romalrc!.lyric!, source: '网易云音乐 · 罗马音' }, owner, result)
      if (parseTimedRows(romaji.syncedLyrics).length >= Math.max(3, rows.length * .4)) extras.push({ ...romaji, source: '网易云音乐 · 罗马音（按歌词匹配）' })
    }
    return extras.length ? { ...result, additionalTracks: [...(result.additionalTracks ?? []), ...extras] } : result
  } catch {
    return result
  } finally {
    clearTimeout(deadline)
  }
}

async function fetchNetease(track: NonNullable<PlaybackSnapshot['track']>, signal?: AbortSignal): Promise<LyricsResult | null> {
  const durationMs = referenceDurationMs(track)
  const allDetails: LyricsResult[] = []
  // Entries whose lyrics were already fetched. The artist page returns the
  // first search's entries again; fetched twice, one entry counted as two
  // agreeing timelines and could outvote the right recording.
  const fetched = new Set<number>()
  // A search or a lyric request failed while others answered: the best entry
  // may be among the missing ones, so the answer is not final.
  let incomplete = false
  // The translations of every entry with the chosen one's words, for rows the
  // chosen translation leaves empty once it is on the displayed timeline.
  const remember = (value: LyricsResult | null): LyricsResult | null => {
    if (!value?.syncedLyrics) return value
    const translationMemory = translationMemoryOf([value, ...allDetails.filter(entry => entry.syncedLyrics !== value.syncedLyrics && sharesLyricWords(value, entry))])
    return translationMemory.length ? { ...value, translationMemory } : value
  }
  const finish = (value: LyricsResult | null): LyricsResult | null => remember(value && incomplete ? { ...value, transient: true } : value)
  const collect = async (searches: string[], limit: number) => {
    const settled = await Promise.allSettled([...new Set(searches)].map(async search => {
      const form = new URLSearchParams({ s: search, type: '1', limit: String(limit), offset: '0' })
      const response = await fetchWithTimeout(`${NETEASE_API}/search/get`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://music.163.com/' }, body: form
      }, 4200, 2, signal)
      if (!response.ok) throw new Error(`网易云歌词搜索暂时不可用 (${response.status})`)
      const payload = await response.json() as { result?: { songs?: NeteaseSong[] } }
      return payload.result?.songs ?? []
    }))
    const songs = new Map<number, NeteaseSong>()
    for (const result of settled) if (result.status === 'fulfilled') for (const song of result.value) songs.set(song.id, song)
    const searchFailure = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (!songs.size && searchFailure) throw searchFailure.reason
    if (searchFailure) incomplete = true
    const ranked = [...songs.values()].map(song => ({
      song,
      score: weightedScore(song.name, neteaseAttribution(song), neteaseDuration(song), { track: track.name, artist: track.artist, album: track.album, durationMs }, true, neteaseAlbum(song))
    })).sort((a, b) => b.score - a.score)
    const wanted = ranked.filter(item => item.score >= 55 && !fetched.has(item.song.id)).slice(0, 8)
    for (const item of wanted) fetched.add(item.song.id)
    const detailResults = await Promise.allSettled(wanted.map(async match => {
      const lyricsResponse = await fetchWithTimeout(`${NETEASE_API}/song/lyric?id=${match.song.id}&lv=-1&tv=-1&rv=-1`, { headers: { ...headers, Referer: 'https://music.163.com/' } }, 4200, 2, signal)
      if (!lyricsResponse.ok) {
        if (isTransientProviderStatus(lyricsResponse.status)) throw new Error(`网易云歌词暂时不可用 (${lyricsResponse.status})`)
        return null
      }
      const lyrics = await lyricsResponse.json() as NeteaseLyrics
      const originalValue = lyrics.lrc?.lyric?.trim() || null
      const original = isTimedLyrics(originalValue) ? originalValue : null
      if (!original || isInstrumentalPlaceholder(original)) return null
      if (!lyricHeaderCompatible(original, track.name)) return null
      const additionalTracks: SupplementalLyrics[] = []
      if (isTimedLyrics(lyrics.romalrc?.lyric)) additionalTracks.push({ language: 'romaji', label: 'Romaji', kind: 'romanization', syncedLyrics: lyrics.romalrc!.lyric!, source: '网易云音乐 · 罗马音' })
      if (isTimedLyrics(lyrics.tlyric?.lyric)) additionalTracks.push({ language: 'zh-Hans', label: '中文', kind: 'translation', syncedLyrics: lyrics.tlyric!.lyric!, source: '网易云音乐 · 翻译' })
      return { syncedLyrics: original, plainLyrics: null, source: '网易云音乐 · 搜索候选', confidence: match.score, matchedDurationMs: neteaseDuration(match.song), additionalTracks } satisfies LyricsResult
    }))
    const details = detailResults.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : [])
    allDetails.push(...details)
    const detailFailure = detailResults.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (!details.length && detailFailure) throw detailFailure.reason
    if (detailFailure) incomplete = true
    return details
  }
  const primarySearches = [`${track.name} ${track.artist}`, `${cleanTrackTitle(track.name)} ${primaryArtist(track.artist)}`, cleanTrackTitle(track.name)]
  const primaryCandidates = await collect(primarySearches, 12)
  const primary = bestLyricsCandidate(primaryCandidates, durationMs)
  const primaryDurationDelta = primary?.matchedDurationMs && durationMs
    ? Math.abs(primary.matchedDurationMs - durationMs)
    : 0
  // A localized-title query can find a convincing single/cover first while
  // the exact soundtrack recording is reachable only from the artist page.
  // Search that bounded page when the otherwise-strong hit misses the media
  // endpoint by more than ordinary provider rounding. This costs one request
  // only on ambiguous releases and avoids baking a 2s version offset into the
  // lyric clock before cross-provider alignment even begins.
  if (primary && primary.confidence >= 88 && primaryDurationDelta <= 1200) return finish(withSiblingTranslation(primary, allDetails))
  // Localized titles can share no text at all (for example an English Spotify
  // title versus a Japanese provider title). A weak normal-query result can
  // also be an unrelated exact-Latin cover whose album contains the query.
  // Only when normal identity is absent/ambiguous, inspect a wider artist page.
  // Script-aware identity plus the duration fingerprint keeps this bounded.
  const artistSearches = [track.artist, primaryArtist(track.artist)].filter(Boolean)
  try {
    return finish(withSiblingTranslation(bestLyricsCandidate([...primaryCandidates, ...await collect(artistSearches, 50)], durationMs) ?? primary, allDetails))
  } catch (error) {
    // The first-stage result is already useful. If the shared provider budget
    // expires during the wider search, it is shown instead of turning a
    // completed NetEase timeline into a total provider failure, but as a
    // transient answer: the search that would have found the right entry (and
    // its translation) did not finish, and caching this as final left the
    // song without translation until the app restarted.
    const partial = signal?.aborted ? withSiblingTranslation(primary, allDetails) : null
    if (partial) return remember({ ...partial, transient: true })
    throw error
  }
}

async function fetchKugou(track: NonNullable<PlaybackSnapshot['track']>, signal?: AbortSignal): Promise<LyricsResult | null> {
  const durationMs = referenceDurationMs(track)
  // songsearch.kugou.com silently answers unsigned clients with an empty list
  // (byte-identical to a genuine miss) for a large share of requests, even at
  // one query every six seconds, so a Kugou-only song was often cached as "no
  // lyrics". The lyrics service's own keyword search is not throttled and
  // returns lyric candidates with title, singer and duration directly. Ask it
  // first; the file-hash route remains as a fallback.
  let keywordFailure: unknown
  try {
    const byKeyword = await fetchKugouByKeyword(track, durationMs, signal)
    if (byKeyword) return byKeyword
  } catch (error) {
    if (signal?.aborted) throw error
    keywordFailure = error
  }
  let byHash: LyricsResult | null
  try { byHash = await fetchKugouByFileHash(track, durationMs, signal) }
  catch (error) { throw keywordFailure ?? error }
  if (!byHash && keywordFailure) throw keywordFailure
  return byHash
}

function kugouCandidateAccepted(candidate: KugouLyricCandidate, track: NonNullable<PlaybackSnapshot['track']>, fallbackSong: string, durationMs: number) {
  return (!candidate.song || recordingEdition(candidate.song) === recordingEdition(track.name))
    && (!candidate.singer || weightedScore(candidate.song || fallbackSong, candidate.singer,
      candidate.duration ?? 0, { track: track.name, artist: track.artist, durationMs }, true) > 0)
}

async function downloadKugouCandidate(candidate: KugouLyricCandidate, track: NonNullable<PlaybackSnapshot['track']>, header: { name: string; artist: string }, signal?: AbortSignal) {
  if (!candidate?.id || !candidate.accesskey) return null
  const download = new URLSearchParams({ ver: '1', client: 'pc', id: String(candidate.id), accesskey: candidate.accesskey, fmt: 'lrc', charset: 'utf8' })
  const downloadResponse = await fetchWithTimeout(`${KUGOU_LYRICS_API}/download?${download}`, { headers }, 4200, 2, signal)
  if (!downloadResponse.ok) {
    if (isTransientProviderStatus(downloadResponse.status)) throw new Error(`酷狗歌词下载暂时不可用 (${downloadResponse.status})`)
    return null
  }
  const downloadPayload = await downloadResponse.json() as { content?: string }
  const syncedLyrics = downloadPayload.content ? Buffer.from(downloadPayload.content, 'base64').toString('utf8').replace(/^﻿/, '').trim() : null
  if (!syncedLyrics || !isTimedLyrics(syncedLyrics)) return null
  if (!lyricHeaderCompatible(syncedLyrics, track.name)) return null
  // Some search hits omit the edition while the downloaded file names it.
  // Only early track-header evidence qualifies; ordinary sung lyrics do not.
  const headerEdition = parseTimedRows(syncedLyrics).filter(row => row.timeMs <= 5000
    && (row.text.includes(' - ') || /^\s*(?:title|曲名|歌曲)\s*[:：]/i.test(row.text)))
    .map(row => recordingEdition(row.text)).find(edition => edition !== 'unspecified')
  if (headerEdition && headerEdition !== recordingEdition(`${track.name} ${track.album}`)) return null
  if (kugouTitleTagNamesOtherVersion(syncedLyrics, track)) return null
  return stripTimedTrackMetadata(syncedLyrics, header)
}

/** The key Kugou's own format is scrambled with, byte for byte in turn. */
const KUGOU_KRC_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105]

/**
 * The Chinese translation inside a file of Kugou's own format (`fmt=krc`), as timed lines; null when the file has
 * none. The plain format the original is read from does not carry it.
 *
 * The file is "krc1" followed by scrambled, compressed text. In the text each sung line starts with
 * `[start,length]` in milliseconds, and a `[language:…]` tag holds, as base64 JSON, one list per kind of extra line
 * (type 1: translation, type 0: romanisation), each with one entry per sung line in the same order.
 */
export function kugouTranslationFromKrc(content: string): string | null {
  let text: string
  try {
    const raw = Buffer.from(content, 'base64')
    if (raw.subarray(0, 4).toString('latin1') !== 'krc1' || raw.length > 2_000_000) return null
    text = inflateSync(raw.subarray(4).map((byte, at) => byte ^ KUGOU_KRC_KEY[at % KUGOU_KRC_KEY.length]), { maxOutputLength: 4_000_000 }).toString('utf8')
  } catch { return null }
  const starts = [...text.matchAll(/^\[(\d+),\d+\]/gm)].map(match => Number(match[1]))
  const tag = /^\[language:([A-Za-z0-9+/=]+)\]/m.exec(text)?.[1]
  if (!tag || !starts.length) return null
  let rows: unknown
  try {
    const parsed = JSON.parse(Buffer.from(tag, 'base64').toString('utf8')) as { content?: Array<{ type?: number; lyricContent?: unknown }> }
    rows = parsed.content?.find(item => item.type === 1)?.lyricContent
  } catch { return null }
  // One entry per sung line, or the entries cannot be told apart.
  if (!Array.isArray(rows) || rows.length !== starts.length) return null
  const lines = rows.flatMap((row, index) => {
    const words = (Array.isArray(row) ? row.filter((part): part is string => typeof part === 'string').join('') : '').trim()
    return words ? [`${lrcTimestamp(starts[index])}${words}`] : []
  })
  const chinese = lines.filter(line => /[\u4e00-\u9fff]/.test(line)).length
  return lines.length >= 4 && chinese >= lines.length / 2 ? lines.join('\n') : null
}

/** Kugou's translation of one lyric entry, when it has one. Never fails the lookup of the original. */
async function downloadKugouTranslation(candidate: KugouLyricCandidate, signal?: AbortSignal): Promise<SupplementalLyrics | null> {
  if (!candidate?.id || !candidate.accesskey) return null
  try {
    const download = new URLSearchParams({ ver: '1', client: 'pc', id: String(candidate.id), accesskey: candidate.accesskey, fmt: 'krc', charset: 'utf8' })
    const response = await fetchWithTimeout(`${KUGOU_LYRICS_API}/download?${download}`, { headers }, 3000, 1, signal)
    if (!response.ok) return null
    const payload = await response.json() as { content?: string }
    const syncedLyrics = payload.content ? kugouTranslationFromKrc(payload.content) : null
    return syncedLyrics ? { language: 'zh-Hans', label: '中文', kind: 'translation', syncedLyrics, source: '酷狗音乐 · 翻译' } : null
  } catch { return null }
}

/** The original of one Kugou entry and, asked for at the same time, its translation. */
async function downloadKugouLyrics(candidate: KugouLyricCandidate, track: NonNullable<PlaybackSnapshot['track']>, header: { name: string; artist: string }, signal?: AbortSignal) {
  const [syncedLyrics, translation] = await Promise.all([downloadKugouCandidate(candidate, track, header, signal), downloadKugouTranslation(candidate, signal)])
  return syncedLyrics ? { syncedLyrics, ...(translation ? { additionalTracks: [translation] } : {}) } : null
}

/**
 * Kugou files name their recording in an untimed `[ti:]` tag. A hash hit for
 * あたらよ「10月無口な君を忘れる」 downloaded "[ti:… (Piano ver.)]", 10 s
 * longer than the Spotify release, which won the merge and lost the
 * translation. Reject a file whose tag names a version descriptor that the
 * Spotify title and album do not contain.
 */
export function kugouTitleTagNamesOtherVersion(lrc: string, track: { name: string; album?: string }) {
  const tagged = lrc.match(/^\s*\[ti:([^\]]*)\]/im)?.[1]?.trim()
  if (!tagged) return false
  const VERSION = /\bver(?:sion)?\b|バージョン|piano|ピアノ|acoustic|アコースティック|\blive\b|ライブ|remix|リミックス|instrumental|inst\.|karaoke|カラオケ|伴奏|off\s*vocal|orchestra|オーケストラ|弾き語り|demo/
  const descriptors = (value: string) => {
    const normalized = value.normalize('NFKC').toLowerCase()
    return [...[...normalized.matchAll(/[([【]([^\])】]+)[)\]】]/g)].map(match => match[1]), ...normalized.split(/\s+[-–—]\s+/).slice(1)]
      .map(text => text.trim()).filter(text => VERSION.test(text))
  }
  const wanted = descriptors(`${track.name} ${track.album ?? ''}`).join(' ')
  return descriptors(tagged).some(text => !wanted.includes(text))
}

async function fetchKugouByKeyword(track: NonNullable<PlaybackSnapshot['track']>, durationMs: number, signal?: AbortSignal): Promise<LyricsResult | null> {
  const query = { track: track.name, artist: track.artist, durationMs }
  // The lyric search is literal about keyword shape: "ヨルシカ - 藍二乗"
  // finds nothing while "藍二乗 ヨルシカ" does, so ask both shapes. It does
  // not resolve Latin artist aliases (Atarayo for あたらよ); those still reach
  // the alias-aware song search below.
  const keywords = [...new Set([`${track.artist} - ${track.name}`, `${track.name} ${track.artist}`,
    `${cleanTrackTitle(track.name)} ${primaryArtist(track.artist)}`])]
  const settled = await Promise.allSettled(keywords.map(async keyword => {
    const search = new URLSearchParams({ ver: '1', man: 'yes', client: 'pc', keyword, duration: String(Math.round(durationMs)), hash: '' })
    const response = await fetchWithTimeout(`${KUGOU_LYRICS_API}/search?${search}`, { headers }, 4200, 2, signal)
    if (!response.ok) {
      if (isTransientProviderStatus(response.status)) throw new Error(`酷狗歌词搜索暂时不可用 (${response.status})`)
      return []
    }
    return (await response.json() as { candidates?: KugouLyricCandidate[] }).candidates ?? []
  }))
  const byId = new Map<string, KugouLyricCandidate>()
  for (const result of settled) {
    if (result.status === 'fulfilled') for (const item of result.value) if (item.id && !byId.has(String(item.id))) byId.set(String(item.id), item)
  }
  if (!byId.size) {
    const failure = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failure) throw failure.reason
    return null
  }
  // Keyword hits carry their own title and singer: require the same identity
  // score the song search uses (>= 58), never only Kugou's own ranking.
  const ranked = [...byId.values()]
    .filter(item => item.song && item.singer && kugouCandidateAccepted(item, track, item.song, durationMs))
    .map(item => ({ item, score: weightedScore(item.song!, item.singer!, item.duration ?? 0, query, true) }))
    .filter(entry => entry.score >= 58)
    .sort((left, right) => right.score - left.score
      || Math.abs((left.item.duration ?? 0) - durationMs) - Math.abs((right.item.duration ?? 0) - durationMs))
    .slice(0, 3)
  const downloads = await Promise.allSettled(ranked.map(async ({ item, score }) => {
    const lyrics = await downloadKugouLyrics(item, track, { name: item.song!, artist: item.singer! }, signal)
    return lyrics
      ? { ...lyrics, plainLyrics: null, source: '酷狗音乐 · 搜索候选', confidence: score, matchedDurationMs: item.duration ?? 0 } satisfies LyricsResult
      : null
  }))
  const results = downloads.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : [])
  if (!results.length) {
    const failure = downloads.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failure) throw failure.reason
    return null
  }
  return bestLyricsCandidate(results, durationMs)
}

async function fetchKugouByFileHash(track: NonNullable<PlaybackSnapshot['track']>, durationMs: number, signal?: AbortSignal): Promise<LyricsResult | null> {
  const searches = [...new Set([`${track.name} ${track.artist}`, `${cleanTrackTitle(track.name)} ${primaryArtist(track.artist)}`])]
  const settled = await Promise.allSettled(searches.map(async keyword => {
    const query = new URLSearchParams({ keyword, page: '1', pagesize: '12', platform: 'WebFilter' })
    const response = await fetchWithTimeout(`${KUGOU_SEARCH_API}?${query}`, { headers: { ...headers, Referer: 'https://www.kugou.com/' } }, 4200, 2, signal)
    if (!response.ok) throw new Error(`酷狗歌词搜索暂时不可用 (${response.status})`)
    const payload = await response.json() as { data?: { lists?: KugouSong[] } }
    return payload.data?.lists ?? []
  }))
  const songs = new Map<string, KugouSong>()
  for (const result of settled) if (result.status === 'fulfilled') for (const song of result.value) if (song.FileHash) songs.set(song.FileHash, song)
  if (!songs.size) {
    const failure = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failure) throw failure.reason
  }
  const ranked = [...songs.values()].map(song => ({
    song,
    score: weightedScore(song.SongName, song.SingerName, (song.Duration ?? 0) * 1000, { track: track.name, artist: track.artist, durationMs }, true)
  })).sort((a, b) => b.score - a.score)
  const detailResults = await Promise.allSettled(ranked.filter(item => item.score >= 58).slice(0, 5).map(async match => {
    const search = new URLSearchParams({ ver: '1', man: 'yes', client: 'pc', hash: match.song.FileHash })
    const lyricResponse = await fetchWithTimeout(`${KUGOU_LYRICS_API}/search?${search}`, { headers }, 4200, 2, signal)
    if (!lyricResponse.ok) {
      if (isTransientProviderStatus(lyricResponse.status)) throw new Error(`酷狗歌词搜索暂时不可用 (${lyricResponse.status})`)
      return null
    }
    const lyricPayload = await lyricResponse.json() as { candidates?: KugouLyricCandidate[] }
    const lyricCandidates = (lyricPayload.candidates ?? [])
      .filter(candidate => kugouCandidateAccepted(candidate, track, match.song.SongName, durationMs))
      .sort((a, b) => Math.abs((a.duration ?? 0) - durationMs) - Math.abs((b.duration ?? 0) - durationMs))
      .slice(0, 3)
    for (const lyricCandidate of lyricCandidates) {
      const lyrics = await downloadKugouLyrics(lyricCandidate, track, { name: match.song.SongName, artist: match.song.SingerName }, signal)
      if (!lyrics) continue
      return {
        ...lyrics, plainLyrics: null, source: '酷狗音乐 · 搜索候选', confidence: match.score,
        matchedDurationMs: lyricCandidate.duration || (match.song.Duration ?? 0) * 1000
      } satisfies LyricsResult
    }
    return null
  }))
  const results = detailResults.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : [])
  if (!results.length) {
    const failure = detailResults.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failure) throw failure.reason
  }
  return bestLyricsCandidate(results, durationMs)
}

/**
 * What an addition to a QQ Music title has to say to name another recording. The catalogue lists one song many times
 * over ("光年之外", "光年之外 (热爱版)", "光年之外 (G.E.M.重生版)", "晴天 (Live)", "たぶん (15秒片段)", a backing track
 * with the sung version's words), and it also puts a Chinese rendering of a foreign title in the same brackets
 * ("夜に駆ける (向夜晚奔去)"), which names nothing.
 */
const QQ_VERSION_WORDS = /版本?$|\bver(?:sion)?\b|バージョン|\bsize\b|片段|试听|試聽|铃声|鈴聲|ringtone|翻自|翻唱|\bcover\b|\bcos\b|カバー|remix|リミックス|\bmix\b|\bedit\b|\bdemo\b|\bdj\b|伴奏|纯音乐|純音樂|\binst\b|instrumental|off\s*vocal|演唱会|演唱會|音乐节|音樂節|艺术节|藝術節|巡演|(?:19|20)\d{2}|现场|現場|\blive\b|ライブ|\bpiano\b|ピアノ|钢琴|鋼琴|acoustic|アコースティック|弾き語り|orchestra|オーケストラ|karaoke|カラオケ|first take/i

/** The additions to a title that name a recording: what stands in brackets and what follows a dash. */
function qqVersionWords(title: string) {
  const text = simplifiedForm(title.normalize('NFKC').toLowerCase())
  return [...[...text.matchAll(/[([【]([^)\]】]+)[)\]】]/g)].map(match => match[1]), ...text.split(/\s+[-–—]\s+/).slice(1)]
    .map(part => part.replace(/[()[\]【】]/g, ' ').replace(/\s+/g, ' ').trim()).filter(part => QQ_VERSION_WORDS.test(part))
}

/** An entry whose title names a recording that the playing song's title and album do not. */
export function qqTitleNamesOtherVersion(title: string, track: { name: string; album?: string }) {
  const wanted = simplifiedForm(`${track.name} ${track.album ?? ''}`.normalize('NFKC').toLowerCase())
  return qqVersionWords(title).some(words => !wanted.includes(words))
}

/**
 * QQ Music opens every text with a row "title - singers" in its own spelling ("紙ひこうき - suis (suis from
 * ヨルシカ)/Evan Call"), which the general check for a title row does not always recognise as one.
 */
function withoutQQTitleRow(lrc: string, song: QQSong) {
  const titles = [song.name, song.title, /^\s*\[ti:([^\]\n]*)\]/im.exec(lrc)?.[1]].map(title => title?.trim()).filter((title): title is string => Boolean(title))
  let seen = false
  return lrc.split('\n').filter(line => {
    const stamp = seen ? undefined : line.match(LRC_TIMESTAMP)?.[0]
    if (!stamp) return true
    // Only the first timed row can be it.
    seen = true
    const text = line.replace(LRC_TIMESTAMP, '').trim()
    return !(timestampMs(stamp) <= 3000 && text.includes(' - ') && titles.some(title => text.startsWith(title)))
  }).join('\n')
}

/** One text of QQ Music's lyric answer, which arrives as base64. */
function qqText(encoded: unknown) {
  if (typeof encoded !== 'string' || !encoded || encoded.length > 2_000_000) return ''
  return Buffer.from(encoded, 'base64').toString('utf8').replace(/^﻿/, '').replace(/\r/g, '').trim()
}

/**
 * The Chinese translation QQ Music sends beside an original, as timed lines; null when it is not one.
 *
 * It has one row per row of the original, at the same timestamps: "//" where a row has no translation (the title
 * row, the credits, a line left alone) and sometimes the original's own words again. What remains has to read as
 * Chinese: a second copy of a Japanese or Korean original is not a translation, whatever the field is called.
 */
export function qqTranslationFrom(original: string, translation: string): string | null {
  const sung = new Map(parseTimedRows(original).map(row => [row.timeMs, row.normalizedText]))
  const rows = parseTimedRows(translation).filter(row => row.normalizedText && sung.get(row.timeMs) !== row.normalizedText)
  const chinese = rows.filter(row => HAN.test(row.text)).length
  const otherScript = rows.filter(row => KANA.test(row.text) || HANGUL.test(row.text)).length
  if (rows.length < 4 || chinese < rows.length / 2 || otherScript > rows.length * .2) return null
  return rows.map(row => `${lrcTimestamp(row.timeMs)}${row.text}`).join('\n')
}

function qqSongTitle(song: QQSong) { return (song.title || song.name || '').trim() }
function qqSingers(song: QQSong) {
  return [...new Set((song.singer ?? []).flatMap(singer => [singer.name, singer.title]).map(name => name?.trim()).filter(Boolean))].join(' / ')
}

/**
 * QQ Music: its song search, then the lyrics of the best few entries in one request.
 *
 * Both are asked the way a page would ask, with no account and no signature. The lyric request asks for the plain
 * timed text and the translation (`trans`); the word-timed and romanised texts come scrambled and are not asked for.
 * An entry's `title` carries what `name` leaves out ("晴天" / "晴天 (Live)"), so the edition is read from the title.
 */
async function fetchQQ(track: NonNullable<PlaybackSnapshot['track']>, signal?: AbortSignal): Promise<LyricsResult | null> {
  const durationMs = referenceDurationMs(track)
  // Spotify shows many Chinese songs in traditional characters (周杰倫) and QQ Music lists them in simplified ones
  // (周杰伦): both sides are compared in one writing. Only here: the other providers' matching is left as it was.
  const query = { track: simplifiedForm(track.name), artist: simplifiedForm(track.artist), album: simplifiedForm(track.album), durationMs }
  const keywords = [...new Set([`${track.name} ${track.artist}`, `${cleanTrackTitle(track.name)} ${primaryArtist(track.artist)}`])]
  const settled = await Promise.allSettled(keywords.map(async keyword => {
    const search = new URLSearchParams({ w: keyword, format: 'json', p: '1', n: '12', cr: '1', new_json: '1' })
    const response = await fetchWithTimeout(`${QQ_SEARCH_API}?${search}`, { headers: { ...headers, Referer: 'https://y.qq.com/' } }, 4200, 2, signal)
    if (!response.ok) throw new Error(`QQ音乐歌词搜索暂时不可用 (${response.status})`)
    const payload = await response.json() as { code?: number; data?: { song?: { list?: QQSong[] } } }
    // A refusal is not an empty result: saying so keeps "no such song" from being remembered for it.
    if (payload.code) throw new Error(`QQ音乐歌词搜索暂时不可用 (${payload.code})`)
    return payload.data?.song?.list ?? []
  }))
  const songs = new Map<string, QQSong>()
  for (const result of settled) if (result.status === 'fulfilled') for (const song of result.value) if (song.mid && !songs.has(song.mid)) songs.set(song.mid, song)
  if (!songs.size) {
    const failure = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failure) throw failure.reason
    return null
  }
  const scored = [...songs.values()]
    .filter(song => !qqTitleNamesOtherVersion(qqSongTitle(song), track))
    .map(song => {
      const lengthMs = (song.interval ?? 0) * 1000
      const singers = simplifiedForm(qqSingers(song))
      const album = simplifiedForm(song.album?.name ?? '')
      const byTitle = weightedScore(simplifiedForm(qqSongTitle(song)), singers, lengthMs, query, true, album)
      // The short name scores the words of the title; the edition was settled by the full title above.
      const score = byTitle > 0 && song.name ? Math.max(byTitle, weightedScore(simplifiedForm(song.name), singers, lengthMs, query, true, album)) : byTitle
      return { song, score, lengthMs }
    })
    .filter(entry => entry.score >= 58)
  // When the catalogue has the song at the playing length, an entry of another length is another recording, however
  // its title reads: such an entry with verses added used to win on its number of lines.
  // Only among the entries that match the song about as well as the best one does. The score also lets in another
  // song of the artist whose title is in another script and whose length is the playing one (a Spotify title is
  // often a translation of the native one): ReoNa's "Untitled world" for ないない, 59 points against 78. Where the
  // catalogue lists the song under its own title, that guess is not needed, and it must not win on its length.
  const best = Math.max(0, ...scored.map(entry => entry.score))
  // An entry that matches the song well on its own stays in as well: a cover that names the singer beside its own
  // (99 points, and no lyrics) must not keep out the song itself at 80.
  const leading = scored.filter(entry => entry.score >= Math.min(best - 12, 75))
  const sameLength = leading.filter(entry => entry.lengthMs > 0 && durationMs > 0 && Math.abs(entry.lengthMs - durationMs) <= 3000)
  const ranked = (sameLength.length ? sameLength : leading)
    .sort((left, right) => right.score - left.score || Math.abs(left.lengthMs - durationMs) - Math.abs(right.lengthMs - durationMs))
    .slice(0, 4)
  if (!ranked.length) return null
  const request = Object.fromEntries(ranked.map((entry, index) => [`song${index}`,
    { module: 'music.musichallSong.PlayLyricInfo', method: 'GetPlayLyricInfo', param: { songMID: entry.song.mid, trans: 1 } }]))
  const response = await fetchWithTimeout(QQ_LYRICS_API, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(request) }, 4200, 2, signal)
  if (!response.ok) {
    if (isTransientProviderStatus(response.status)) throw new Error(`QQ音乐歌词暂时不可用 (${response.status})`)
    return null
  }
  const payload = await response.json() as Record<string, unknown>
  // The whole request refused, as opposed to one song without lyrics (which has a code of its own below).
  if (typeof payload.code === 'number' && payload.code !== 0) throw new Error(`QQ音乐歌词暂时不可用 (${payload.code})`)
  const results = ranked.flatMap((entry, index) => {
    const answer = payload[`song${index}`] as { code?: number; data?: { lyric?: unknown; trans?: unknown } } | undefined
    if (!answer || typeof answer !== 'object' || answer.code) return []
    const original = qqText(answer.data?.lyric)
    if (!isTimedLyrics(original) || isInstrumentalPlaceholder(original)) return []
    // The text's own title tag can name a recording the catalogue entry does not ("… (Live)"). It is read by the
    // same rule as the entry's title: the tag also carries notes on the song ("十年 (《明年今日》国语版|…电影插曲)"),
    // which the general check of a title tag takes for another language's version.
    const tagged = /^\s*\[ti:([^\]\n]*)\]/im.exec(original)?.[1]
    if (tagged && qqTitleNamesOtherVersion(tagged, track)) return []
    const header = { name: entry.song.name || qqSongTitle(entry.song), artist: qqSingers(entry.song) }
    const syncedLyrics = stripTimedTrackMetadata(withoutQQTitleRow(original, entry.song), header)
    if (!isTimedLyrics(syncedLyrics)) return []
    const translation = qqTranslationFrom(syncedLyrics, stripTimedTrackMetadata(qqText(answer.data?.trans), header))
    return [{ syncedLyrics, plainLyrics: null, source: 'QQ音乐 · 搜索候选', confidence: entry.score, matchedDurationMs: entry.lengthMs,
      ...(translation ? { additionalTracks: [{ language: 'zh-Hans', label: '中文', kind: 'translation' as const, syncedLyrics: translation, source: 'QQ音乐 · 翻译' }] } : {}) } satisfies LyricsResult]
  })
  return bestLyricsCandidate(results, durationMs)
}

interface SpotifyLyricsPayload {
  lyrics?: {
    syncType?: string
    language?: string
    provider?: string
    lines?: Array<{ startTimeMs?: string; words?: string }>
  }
}

export function isSpotifySyncedLyricsType(value: string | null | undefined) {
  return value === 'LINE_SYNCED' || value === 'SYLLABLE_SYNCED'
}

export function spotifyLinesToLrc(lines: NonNullable<NonNullable<SpotifyLyricsPayload['lyrics']>['lines']>) {
  return lines.flatMap(line => {
    const startMs = Number(line.startTimeMs)
    const words = line.words?.trim()
    if (!Number.isFinite(startMs) || !words) return []
    const minutes = Math.floor(startMs / 60_000)
    const seconds = Math.floor((startMs % 60_000) / 1000)
    const centiseconds = Math.floor((startMs % 1000) / 10)
    return [`[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}]${words}`]
  }).join('\n')
}

async function fetchSpotifyLyrics(track: NonNullable<PlaybackSnapshot['track']>, accessToken?: string | null, signal?: AbortSignal): Promise<LyricsResult | null> {
  const spotifyId = track.spotifyId || (!track.id.startsWith('local-') && /^[A-Za-z0-9]{22}$/.test(track.id) ? track.id : '')
  if (!spotifyId) return null
  // Do not scrape the Web Player's private anonymous-token endpoint: it now
  // rejects third-party clients and only adds a failed request to first-load
  // latency. Spotify lyrics remain an optional reference for an explicit OAuth
  // session; the three independent providers do not require Spotify login.
  if (!accessToken) return null
  const query = new URLSearchParams({ format: 'json', vocalRemoval: 'false', market: 'from_token' })
  const response = await fetchWithTimeout(`https://spclient.wg.spotify.com/color-lyrics/v2/track/${spotifyId}?${query}`, {
    headers: { ...headers, Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'App-Platform': 'WebPlayer' }
  }, 3500, 0, signal)
  if (!response.ok) return null
  const payload = await response.json() as SpotifyLyricsPayload
  if (!payload.lyrics?.lines?.length) return null
  // UNSYNCED Musixmatch words still establish original content. They cannot
  // drive the lyric clock; do not fabricate [00:00] lines from that payload.
  const timedLyrics = isSpotifySyncedLyricsType(payload.lyrics.syncType) ? spotifyLinesToLrc(payload.lyrics.lines) : null
  const syncedLyrics = isTimedLyrics(timedLyrics) ? timedLyrics : null
  return {
    syncedLyrics,
    plainLyrics: payload.lyrics.lines.map(line => line.words ?? '').filter(Boolean).join('\n'),
    source: `Spotify${payload.lyrics.provider ? ` · ${payload.lyrics.provider}` : ''}`,
    confidence: 100,
    matchedDurationMs: referenceDurationMs(track)
  }
}

export async function fetchLyrics(track: NonNullable<PlaybackSnapshot['track']>, spotifyAccessToken?: string | null, bypassCache = false, options: FetchLyricsOptions = {}): Promise<LyricsResult | null> {
  const durationMs = referenceDurationMs(track)
  const setKey = lyricsCacheKey(track, Boolean(spotifyAccessToken))
  const preferredSource = options.preferredSource
  const preferredTranslation = options.preferredTranslation
  // The merged result depends on the chosen sources; the provider results do not.
  const key = `${setKey}${preferredSource ? `\0source:${preferredSource}` : ''}${preferredTranslation ? `\0translation:${preferredTranslation}` : ''}`
  // A source switch, or a song whose saved source differs from the automatic
  // choice (e.g. after the next-song prefetch), re-ranks what is already known.
  if (options.reuseProviderResults || ((preferredSource || preferredTranslation) && !bypassCache && !cache.has(key))) {
    const known = providerSets.get(setKey)
    if (known && Date.now() - known.at < PROVIDER_SET_TTL_MS) {
      const reassembled = await assembleProviderSet(known, track, durationMs, preferredSource, preferredTranslation)
      if (reassembled?.syncedLyrics && isTimedLyrics(reassembled.syncedLyrics) && !reassembled.transient) remember(key, reassembled)
      return reassembled
    }
  }
  // A locally discovered Spotify id only affects the official-lyrics request,
  // which requires OAuth. Community lookups are identical with or without it;
  // omitting it here coalesces the two startup snapshots into one fetch.
  if (bypassCache) {
    // An explicit retry asks every provider again, whichever source is chosen.
    for (const cached of [...cache.keys()]) if (cached === setKey || cached.startsWith(`${setKey}\0source:`)) cache.delete(cached)
    providerSets.delete(setKey)
    providerGenerations.set(setKey, (providerGenerations.get(setKey) ?? 0) + 1)
    if (providerGenerations.size > MAX_CACHE_ENTRIES) {
      const oldest = providerGenerations.keys().next().value
      if (oldest && oldest !== setKey) providerGenerations.delete(oldest)
    }
  }
  const generation = providerGenerations.get(setKey) ?? 0
  if (!bypassCache && cache.has(key)) {
    const cached = cache.get(key)!
    remember(key, cached)
    return cached
  }
  const requestKey = bypassCache ? `${key}\0force:${generation}` : key
  const pending = inflight.get(requestKey)
  if (pending) return pending
  const request = (async () => {
    // A single unavailable service must not hold already-complete results from
    // the other providers for three retry cycles. Abort this fetch generation
    // after a shared 5.5-second budget; Promise.allSettled still retains every
    // provider that finished before the deadline.
    const providerController = new AbortController()
    const providerDeadline = setTimeout(() => providerController.abort(), 5500)
    let providerResults: PromiseSettledResult<LyricsResult | null>[]
    try {
      providerResults = await Promise.allSettled([
        fetchSpotifyLyrics(track, spotifyAccessToken, providerController.signal),
        fetchLrcLib(track, providerController.signal),
        fetchNetease(track, providerController.signal),
        fetchKugou(track, providerController.signal),
        fetchQQ(track, providerController.signal)
      ])
    } finally { clearTimeout(providerDeadline) }
    const [spotifyLyricsResult, lrclibResult, neteaseResult, kugouResult, qqResult] = providerResults
    const transient = [lrclibResult, neteaseResult, kugouResult, qqResult].some(result => result.status === 'rejected' || Boolean(result.value?.transient))
    let instrumentalEvidence = false
    const sanitize = (result: LyricsResult | null) => {
      if (result?.instrumental) { instrumentalEvidence = true; return null }
      if (result && isInstrumentalPlaceholder(result.syncedLyrics ?? result.plainLyrics)) { instrumentalEvidence = true; return null }
      return result?.syncedLyrics
        ? { ...result, syncedLyrics: stripTimedTrackMetadata(result.syncedLyrics, track) }
        : result
    }
    const spotifyLyrics = sanitize(spotifyLyricsResult.status === 'fulfilled' ? spotifyLyricsResult.value : null)
    const primary = sanitize(lrclibResult.status === 'fulfilled' ? lrclibResult.value : null)
    const supplemental = sanitize(neteaseResult.status === 'fulfilled' ? neteaseResult.value : null)
    const fallback = sanitize(kugouResult.status === 'fulfilled' ? kugouResult.value : null)
    const fromQQ = sanitize(qqResult.status === 'fulfilled' ? qqResult.value : null)
    if (process.env.SYLLABLE_PROVIDER_DIAGNOSTICS === '1') {
      const available = [spotifyLyrics, primary, supplemental, fallback, fromQQ].filter((item): item is LyricsResult => Boolean(item))
      console.log('provider-content-comparison', JSON.stringify(available.flatMap((left, index) => available.slice(index + 1).map(right => {
        const leftText = parseTimedRows(left.syncedLyrics).map(row => row.normalizedText).join('')
        const rightText = parseTimedRows(right.syncedLyrics).map(row => row.normalizedText).join('')
        // Diagnostics must not allocate an unbounded quadratic table on the
        // Electron main thread, even for a malformed provider response.
        if ((leftText.length + 1) * (rightText.length + 1) > 1_000_000) return {
          left: left.source, right: right.source, leftCharacters: leftText.length,
          rightCharacters: rightText.length, comparisonSkipped: 'diagnostic-cell-budget'
        }
        const table = Array.from({ length: leftText.length + 1 }, () => new Uint16Array(rightText.length + 1))
        for (let a = leftText.length - 1; a >= 0; a--) for (let b = rightText.length - 1; b >= 0; b--) table[a][b] = leftText[a] === rightText[b] ? 1 + table[a + 1][b + 1] : Math.max(table[a + 1][b], table[a][b + 1])
        let a = 0, b = 0, leftOnly = '', rightOnly = ''
        while (a < leftText.length && b < rightText.length) {
          if (leftText[a] === rightText[b]) { a++; b++ }
          else if (table[a + 1][b] >= table[a][b + 1]) leftOnly += leftText[a++]
          else rightOnly += rightText[b++]
        }
        leftOnly += leftText.slice(a); rightOnly += rightText.slice(b)
        return { left: left.source, right: right.source, leftCharacters: leftText.length, rightCharacters: rightText.length,
          identical: leftText === rightText, similarity: normalizedTextSimilarity(leftText, rightText), leftOnly, rightOnly,
          changedRows: parseTimedRows(right.syncedLyrics).flatMap(row => {
            const nearest = parseTimedRows(left.syncedLyrics).reduce<ReturnType<typeof parseTimedRows>[number] | undefined>((best, candidate) =>
              !best || Math.abs(candidate.timeMs - row.timeMs) < Math.abs(best.timeMs - row.timeMs) ? candidate : best, undefined)
            return nearest && Math.abs(nearest.timeMs - row.timeMs) < 700 && !nearest.normalizedText.includes(row.normalizedText)
              ? [{ timeMs: row.timeMs, left: nearest.normalizedText, right: row.normalizedText }] : []
          }),
          leftIncomplete: isProvenIncomplete(left, [right]), rightIncomplete: isProvenIncomplete(right, [left]) }
      }))))
      console.log(JSON.stringify([spotifyLyrics, primary, supplemental, fallback, fromQQ].map(item => item && ({
        source: item.source, confidence: item.confidence, duration: item.matchedDurationMs,
        stats: timedLyricsStats(item.syncedLyrics, durationMs),
        extras: item.additionalTracks?.map(track => `${track.language}:${timedLyricsStats(track.syncedLyrics, durationMs).lineCount}`),
        sample: parseTimedRows(item.syncedLyrics).filter(row => row.timeMs >= 55_000 && row.timeMs <= 85_000),
        shortRows: parseTimedRows(item.syncedLyrics).filter(row => row.normalizedText.length < 3),
        extraSamples: item.additionalTracks?.map(track => ({ language: track.language, rows: parseTimedRows(track.syncedLyrics).filter(row => row.timeMs >= 55_000 && row.timeMs <= 85_000) }))
      })), null, 2))
    }
    const set: ProviderSet = { at: Date.now(), spotify: spotifyLyrics, lrclib: primary, netease: supplemental, kugou: fallback, qq: fromQQ,
      transient, instrumentalEvidence, neteaseAnswered: neteaseResult.status === 'fulfilled' }
    // A partial (transient) set is never kept: a later source switch must not
    // rank around a provider that merely timed out.
    if (!transient && (providerGenerations.get(setKey) ?? 0) === generation) {
      providerSets.delete(setKey)
      providerSets.set(setKey, set)
      if (providerSets.size > MAX_PROVIDER_SETS) providerSets.delete(providerSets.keys().next().value!)
    }
    const result = await assembleProviderSet(set, track, durationMs, preferredSource, preferredTranslation)
    // Never let a temporary provider outage permanently cache away a language
    // track or a more reliable timing quorum. The renderer may display this
    // partial generation immediately and schedules one bounded retry.
    // A force-refresh may overtake an older ordinary request. Only the newest
    // generation may repopulate the shared stable cache.
    if (result?.syncedLyrics && isTimedLyrics(result.syncedLyrics) && !transient && (providerGenerations.get(setKey) ?? 0) === generation) remember(key, result)
    return result
  })()
  inflight.set(requestKey, request)
  try { return await request } finally { if (inflight.get(requestKey) === request) inflight.delete(requestKey) }
}

export function lyricsCacheKey(track: NonNullable<PlaybackSnapshot['track']>, hasSpotifyAccessToken: boolean) {
  const durationBucket = Math.round(referenceDurationMs(track) / 2000) * 2000
  // Album is part of recording identity. Omitting it allowed a studio, live,
  // acoustic, or remastered release with the same title/artist and duration
  // bucket to reuse another edition's cached timeline.
  return `${hasSpotifyAccessToken ? 'spotify-oauth' : 'community'}\0${hasSpotifyAccessToken ? track.spotifyId ?? '' : ''}\0${track.artist}\0${track.name}\0${track.album}\0${durationBucket}`
}
