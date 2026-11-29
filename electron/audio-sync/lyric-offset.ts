import type { CtcOutput } from './ctc-tokens'

/**
 * Listening-based lyric offset.
 *
 * Community LRC files (LRCLIB, NetEase, Kugou) are often timed against another
 * master of the recording or deliberately ahead of the vocal. On Spotify's
 * audio the whole file is then early or late by a near-constant amount.
 *
 * Given the KNOWN lyric text, a CTC acoustic model can locate each line in a
 * captured window (forced alignment; no free transcription). Each located
 * line gives "sung at media position X, file says Y". Their median over
 * several windows is the per-song offset. Nothing here moves the Spotify
 * clock: the result only shifts when lines are displayed.
 */

export interface PhoneLine {
  /** Index in the original lyric track. */
  index: number
  startMs: number
  /** RomajiASR vocabulary labels for the line's leading supported words ("a|b" alternatives, "?x" optional). */
  phones: string[]
}

export interface LineAlignment {
  index: number
  onsetFrame: number
  endFrame: number
  /** Mean best per-phone log-probability relative to the frame maximum (<= 0; 0 is a perfect match). */
  score: number
  phones: number
}

export interface AlignOptions {
  /** Per-frame cost of the "not singing any of these lines" filler state. */
  fillerCost?: number
  /** Cost per phone of leaving a line unaligned (outside the window, not sung). */
  skipCostPerPhone?: number
  /** Extra cost of starting line k's first phone at frame f (weak timing prior). */
  onsetCost?: (line: number, frame: number) => number
  /** Cost of passing over one optional ("?") phone. */
  optionalSkipCost?: number
}

const ALTERNATES: Record<string, string[]> = {
  shi: ['si'], chi: ['ti'], tsu: ['tu'], fu: ['hu'], ji: ['zi', 'di'], zu: ['du'], wo: ['o'], o: ['wo'],
  ha: ['wa'], he: ['e'],
}
// Isolated consonant labels the model emits for devoiced or clipped morae.
const CONSONANT: Record<string, string> = { shi: 'sh', su: 's', ku: 'k', ki: 'k', tsu: 't', chi: 'ch', fu: 'f', hi: 'h' }

export interface LogProbabilities { frames: number; width: number; values: Float32Array; frameMax: Float32Array; blankId: number; vocabulary: string[] }

export function logSoftmax(output: CtcOutput): LogProbabilities | null {
  const width = output.vocabulary?.length ?? 0
  const logits = output.logits
  if (!width || !(logits instanceof Float32Array) || logits.length % width !== 0) return null
  const frames = logits.length / width
  const values = new Float32Array(logits.length)
  const frameMax = new Float32Array(frames)
  for (let f = 0; f < frames; f += 1) {
    const row = f * width
    let max = -Infinity
    for (let k = 0; k < width; k += 1) max = Math.max(max, logits[row + k])
    if (!Number.isFinite(max)) return null
    let sum = 0
    for (let k = 0; k < width; k += 1) sum += Math.exp(logits[row + k] - max)
    const log = Math.log(sum)
    let best = -Infinity
    for (let k = 0; k < width; k += 1) { const value = logits[row + k] - max - log; values[row + k] = value; if (value > best) best = value }
    frameMax[f] = best
  }
  return { frames, width, values, frameMax, blankId: output.blankId, vocabulary: output.vocabulary }
}

/** Labels a phone accepts: "a|b" lists alternatives; Japanese morae add known variants. */
function phoneIds(phone: string, index: Map<string, number>) {
  const ids = new Set<number>()
  for (const base of phone.split('|')) {
    for (const label of [base, ...(ALTERNATES[base] ?? []), ...(CONSONANT[base] ? [CONSONANT[base]] : [])]) {
      const id = index.get(label)
      if (id !== undefined) ids.add(id)
    }
  }
  return [...ids]
}

/** "?x" marks a phone the singer may not articulate as its own mora. */
export function isOptionalPhone(phone: string) { return phone.startsWith('?') }
/** Phones that must be heard; lines are judged by these. */
export function requiredPhones(phones: string[]) { return phones.filter(phone => !isOptionalPhone(phone)).length }

/**
 * Monotonic forced alignment of several lines inside one window. Between and
 * around lines a filler state absorbs instrumentals and noise at a fixed cost;
 * any line may be skipped. Optional phones may be passed over at a small cost.
 * Returns one entry per input line (null = skipped).
 */
export function alignLines(logp: LogProbabilities, lines: PhoneLine[], options: AlignOptions = {}): Array<LineAlignment | null> {
  const fillerCost = options.fillerCost ?? 1.2
  const skipPerPhone = options.skipCostPerPhone ?? 1.4
  const optionalCost = options.optionalSkipCost ?? 1.5
  const onsetCost = options.onsetCost
  const vocabulary = new Map(logp.vocabulary.map((label, id) => [label, id]))
  const layout = lines.map(line => {
    const optional = line.phones.map(isOptionalPhone)
    const labels = line.phones.map(phone => isOptionalPhone(phone) ? phone.slice(1) : phone)
    return { ids: labels.map(label => phoneIds(label, vocabulary)), labels, optional, required: optional.filter(item => !item).length }
  })
  if (!layout.length || layout.some(line => !line.ids.length || !line.required || line.ids.some(ids => !ids.length))) return lines.map(() => null)
  // State indices: filler(k) then 2n+1 CTC states per line, then a final filler.
  const fillerOf: number[] = [], firstOf: number[] = [], statesOf: number[] = []
  let size = 0
  for (const line of layout) { fillerOf.push(size); firstOf.push(size + 1); statesOf.push(2 * line.ids.length + 1); size += 2 + 2 * line.ids.length }
  const finalFiller = size
  size += 1
  const T = logp.frames
  if (T < 2 || size * T > 30_000_000) return lines.map(() => null)
  const skipCost = (k: number) => skipPerPhone * Math.max(1, layout[k].required)
  const fillerAfter = (k: number) => k + 1 < layout.length ? fillerOf[k + 1] : finalFiller
  // Ways to leave line k: its last label or trailing blank, or earlier when the tail is optional.
  const exits = layout.map((line, k) => {
    const first = firstOf[k], n = line.ids.length
    const list: Array<[number, number]> = [[first + 2 * n, 0], [first + 2 * n - 1, 0]]
    for (let p = n - 1, cost = optionalCost; p > 0 && line.optional[p]; p -= 1, cost += optionalCost) list.push([first + 2 * p, cost], [first + 2 * p - 1, cost])
    return list
  })
  const NEG = -1e300
  let previous = new Float64Array(size).fill(NEG)
  let current = new Float64Array(size)
  const back = new Int32Array(T * size)
  previous[fillerOf[0]] = 0
  for (let k = 0; k < layout.length; k += 1) previous[fillerAfter(k)] = Math.max(previous[fillerAfter(k)], previous[fillerOf[k]] - skipCost(k))
  const emit = (f: number, ids: number[]) => {
    const row = f * logp.width
    let best = -Infinity
    for (const id of ids) best = Math.max(best, logp.values[row + id])
    return best - logp.frameMax[f]
  }
  for (let f = 0; f < T; f += 1) {
    const blank = logp.values[f * logp.width + logp.blankId] - logp.frameMax[f]
    const base = f * size
    for (let k = 0; k < layout.length; k += 1) {
      const filler = fillerOf[k]
      let best = previous[filler], arg = filler
      if (k > 0) for (const [state, cost] of exits[k - 1]) if (previous[state] - cost > best) { best = previous[state] - cost; arg = state }
      current[filler] = best - fillerCost; back[base + filler] = arg
      const first = firstOf[k], { ids, labels, optional } = layout[k]
      const entry = onsetCost ? onsetCost(k, f) : 0
      for (let s = 0; s < statesOf[k]; s += 1) {
        const index = first + s
        let b = previous[index], a = index
        if (s === 0) {
          if (previous[filler] > b) { b = previous[filler]; a = filler }
        } else if (s % 2 === 0) {
          if (previous[index - 1] > b) { b = previous[index - 1]; a = index - 1 }
        } else {
          const q = (s - 1) / 2
          // Enter phone q after phone q-1, or over a run of optional phones before it.
          for (let j = q, cost = 0; j >= 0; j -= 1, cost += optionalCost) {
            // From the blank before phone j; the leading blank (j = 0) means the line starts here.
            const blankState = first + 2 * j
            const fromBlank = previous[blankState] - cost - (j === 0 ? entry : 0)
            if (fromBlank > b) { b = fromBlank; a = blankState }
            if (j === 0) {
              const fromFiller = previous[filler] - cost - entry
              if (fromFiller > b) { b = fromFiller; a = filler }
            } else if (labels[j - 1] !== labels[q]) {
              const labelState = first + 2 * (j - 1) + 1
              if (previous[labelState] - cost > b) { b = previous[labelState] - cost; a = labelState }
            }
            if (j === 0 || !optional[j - 1]) break
          }
        }
        current[index] = b + (s % 2 === 0 ? blank : emit(f, ids[(s - 1) / 2])); back[base + index] = a
      }
    }
    {
      const k = layout.length - 1
      let best = previous[finalFiller], arg = finalFiller
      for (const [state, cost] of exits[k]) if (previous[state] - cost > best) { best = previous[state] - cost; arg = state }
      current[finalFiller] = best - fillerCost; back[base + finalFiller] = arg
    }
    // Same-frame skips: filler k -> filler k+1 without aligning line k.
    for (let k = 0; k < layout.length; k += 1) {
      const to = fillerAfter(k), value = current[fillerOf[k]] - skipCost(k)
      if (value > current[to]) { current[to] = value; back[base + to] = -1 - fillerOf[k] }
    }
    ;[previous, current] = [current, previous]
  }
  const found: Array<{ onset: number; end: number; best: Map<number, number> } | null> = layout.map(() => null)
  const lineOf = (state: number) => {
    for (let k = layout.length - 1; k >= 0; k -= 1) if (state >= firstOf[k]) return state < firstOf[k] + statesOf[k] ? k : -1
    return -1
  }
  let state = finalFiller
  for (let f = T - 1; f >= 0; f -= 1) {
    let pointer = back[f * size + state]
    let hops = 0
    while (pointer < 0 && hops++ <= layout.length) { state = -1 - pointer; pointer = back[f * size + state] }
    const k = lineOf(state)
    if (k >= 0) {
      const s = state - firstOf[k]
      if (s % 2 === 1) {
        const phone = (s - 1) / 2
        const item = found[k] ?? (found[k] = { onset: f, end: f, best: new Map() })
        item.onset = f
        item.best.set(phone, Math.max(item.best.get(phone) ?? -Infinity, emit(f, layout[k].ids[phone])))
      }
    }
    state = pointer
  }
  return found.map((item, k) => {
    if (!item) return null
    // Required phones always count; optional ones only when they were heard.
    const counted = layout[k].ids.length - layout[k].optional.filter((flag, p) => flag && !item.best.has(p)).length
    return {
      index: lines[k].index, onsetFrame: item.onset, endFrame: item.end, phones: layout[k].required,
      score: [...item.best.values()].reduce((sum, value) => sum + value, 0) / Math.max(1, counted),
    }
  })
}

export interface WindowGeometry {
  /** Media (Spotify) position of the first captured sample. */
  startMediaMs: number
  sampleRate: number
  strideSamples: number
  receptiveFieldSamples: number
}

export interface LineDelta {
  index: number; lineMs: number; sungMs: number; deltaMs: number; score: number; phones: number
  /** The line's words are sung more than once in the song (see repeatedLineIndexes). */
  repeated?: boolean
}

/** Search range before anything is known: whole-file shifts of up to 30 s
 * occur (Spotify relinked ケセラセラ to a 305 s recording; every provider's
 * file is for the 272 s edit and runs 12.3 s early). */
export const WINDOW_SLACK_MS = 30_000
/** Once an offset estimate exists, only lines near it are considered. */
export const NARROW_SLACK_MS = 6_000
/**
 * Timing prior, in nats per phone, for starting a line `distanceMs` away from
 * where the file (plus the offset found so far) expects it. Linear and mild:
 * it only decides between acoustically equal choices, i.e. a line versus its
 * own repetition later in the song (the nearer one wins).
 */
export function timingPrior(distanceMs: number) {
  const seconds = Math.abs(distanceMs) / 1000
  return 0.05 * seconds
}
export const MIN_LINE_SCORE = -1.2
/** Chinese / English lines matched through approximate morae score lower when
 * correctly placed: measured 2026-11-12 on 12 songs, lines scoring >= -1.5
 * fell within 350 ms of their song's offset 90% of the time (below -1.8: none). */
export const PRONOUNCED_MIN_LINE_SCORE = -1.5
export const MIN_LINE_PHONES = 4

/** Lines worth aligning in a window: expected time within the window +/- slack. */
export function linesForWindow(lines: PhoneLine[], startMediaMs: number, endMediaMs: number, slackMs = WINDOW_SLACK_MS, expectedOffsetMs = 0) {
  return lines.filter(line => requiredPhones(line.phones) >= 3 && line.startMs + expectedOffsetMs >= startMediaMs - slackMs && line.startMs + expectedOffsetMs <= endMediaMs + slackMs)
}

const repeatedCache = new WeakMap<PhoneLine[], Set<number>>()
/**
 * Indexes of lines whose words are sung more than once in the song: the same
 * phones as another line, or phones that open another line. Hearing one of
 * them does not say which repetition it was, so when the file is off by more
 * than half the distance between two repetitions every line of the section
 * matches the wrong one, and they all agree on a wrong offset.
 */
export function repeatedLineIndexes(lines: PhoneLine[]): Set<number> {
  const cached = repeatedCache.get(lines)
  if (cached) return cached
  const keys = lines.map(line => `${line.phones.join(' ')} `)
  const repeated = new Set<number>()
  for (let left = 0; left < keys.length; left += 1) for (let right = left + 1; right < keys.length; right += 1) {
    if (keys[left].startsWith(keys[right]) || keys[right].startsWith(keys[left])) { repeated.add(lines[left].index); repeated.add(lines[right].index) }
  }
  repeatedCache.set(lines, repeated)
  return repeated
}

/** Located lines in one window, as sung-vs-file deltas (positive = file is early). */
export function measureWindow(output: CtcOutput, lines: PhoneLine[], geometry: WindowGeometry, options: AlignOptions & { expectedOffsetMs?: number; minScore?: number } = {}): LineDelta[] {
  const logp = logSoftmax(output)
  const expectedFrames = Math.floor((output.geometry.sampleCount - geometry.receptiveFieldSamples) / geometry.strideSamples) + 1
  if (!logp || logp.frames !== expectedFrames || output.geometry.sampleRate !== geometry.sampleRate) return []
  const frameMs = (frame: number) => (frame * geometry.strideSamples + geometry.receptiveFieldSamples / 2) / geometry.sampleRate * 1000
  const endMediaMs = geometry.startMediaMs + frameMs(logp.frames - 1)
  const expected = options.expectedOffsetMs ?? 0
  const selected = linesForWindow(lines, geometry.startMediaMs, endMediaMs, options.expectedOffsetMs == null ? WINDOW_SLACK_MS : NARROW_SLACK_MS, expected)
  if (!selected.length) return []
  const aligned = alignLines(logp, selected, {
    onsetCost: (k, frame) => selected[k].phones.length * timingPrior(geometry.startMediaMs + frameMs(frame) - (selected[k].startMs + expected)),
    ...options
  })
  const repeated = repeatedLineIndexes(lines)
  const deltas: LineDelta[] = []
  aligned.forEach((item, position) => {
    if (!item) return
    const line = selected[position]
    const sungMs = geometry.startMediaMs + frameMs(item.onsetFrame) - 10
    const endMs = geometry.startMediaMs + frameMs(item.endFrame)
    // A line cut by the window edge has an unreliable onset.
    if (sungMs < geometry.startMediaMs + 400 || endMs > endMediaMs - 300) return
    if (item.score < (options.minScore ?? MIN_LINE_SCORE) || item.phones < MIN_LINE_PHONES) return
    deltas.push({ index: line.index, lineMs: line.startMs, sungMs: Math.round(sungMs), deltaMs: Math.round(sungMs - line.startMs), score: item.score, phones: item.phones,
      ...(repeated.has(line.index) ? { repeated: true } : {}) })
  })
  return deltas
}

export function median(values: number[]) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export interface OffsetDecision {
  state: 'collecting' | 'decided' | 'inconsistent'
  /** Positive = delay lyrics (they were early). Only set when decided. */
  offsetMs?: number
  /** While collecting: the offset the lines heard so far agree on, to be shown for this play until the result is in. */
  provisionalOffsetMs?: number
  measuredDeltaMs?: number
  spreadMs?: number
  lines: number
  windows: number
}

/** Display target: show a line this long before its vocal starts. */
export const LISTEN_LEAD_MS = 150
/** Smaller corrections are not worth a visible change. */
export const LISTEN_MIN_CORRECTION_MS = 250
export const LISTEN_MIN_LINES = 6
export const LISTEN_MIN_WINDOWS = 2
export const LISTEN_MAX_SPREAD_MS = 160
/** Windows overlap since 0.4.99 (three in the first sixteen seconds, then one every eight): about the same minute and a half of listening before a file is called inconsistent. */
export const LISTEN_MAX_WINDOWS = 13
/**
 * Adjusted early, settled later (the listener's suggestion, 2026-11-29): once
 * this many lines that occur once in the song agree, their offset is offered
 * as provisional, to be shown for the play going on while listening continues.
 * The saved result still needs LISTEN_MIN_LINES lines.
 */
export const LISTEN_PROVISIONAL_LINES = 3
/** A check of a result that is already saved: this many lines at the saved offset (two of them occurring once) settle it. */
export const LISTEN_CHECK_LINES = 3
export const LISTEN_CHECK_REACH_MS = 350
/** Lines that occur once in the song and must agree with an offset taken mostly from repeated words. */
export const LISTEN_MIN_UNIQUE_LINES = 2

/**
 * Accumulates located lines across windows of one song with one lyric timing.
 * Decides once enough lines from at least two windows agree on a constant
 * offset. A spread that stays large means the file is not a shifted copy of
 * this recording (another edit, wrong song, tempo change): never guess then.
 */
export class LyricOffsetEstimator {
  private deltas: Array<LineDelta & { window: number; carried?: boolean }> = []
  private windows = 0
  private windowsWithLines = 0
  /**
   * Lines located in an earlier, unfinished session of the same song, file and
   * way of playing (0.4.100). A song takes about half a minute of singing to
   * give six lines; one that is skipped or paused before that used to start
   * from nothing every time. They count as one earlier window. This play's own
   * hearing of a line replaces the carried one, and when three of this play's
   * lines sit elsewhere the carried ones are dropped: they were another clock.
   */
  seed(lines: readonly LineDelta[]) {
    if (this.deltas.length || !lines.length) return
    this.deltas = lines.map(line => ({ ...line, carried: true, window: 0 }))
    this.windowsWithLines = 1
  }
  dropCarried() {
    if (!this.deltas.some(item => item.carried)) return
    this.deltas = this.deltas.filter(item => !item.carried)
    this.windowsWithLines = Math.max(0, this.windowsWithLines - 1)
  }
  /** What a session leaves for the next one: its lines, without the mark of having been carried. */
  get evidence(): LineDelta[] {
    return this.deltas.map(({ window: _window, carried: _carried, ...line }) => line)
  }
  /** `expectedDeltaMs`: the delta saved for this file by an earlier play, when this session only checks it. */
  add(window: LineDelta[], expectedDeltaMs?: number) {
    this.windows += 1
    // One line counts once (the best-scoring observation): overlapping
    // windows cannot double-weight a single sung line.
    let added = false
    for (const delta of window) {
      const existing = this.deltas.findIndex(item => item.index === delta.index)
      if (existing >= 0) {
        // Heard in this play: that is the line's place now, whatever an earlier session had.
        if (this.deltas[existing].carried) { this.deltas[existing] = { ...delta, window: this.windows }; added = true }
        else if (delta.score > this.deltas[existing].score) this.deltas[existing] = { ...delta, window: this.windows }
        continue
      }
      this.deltas.push({ ...delta, window: this.windows }); added = true
    }
    if (added) this.windowsWithLines += 1
    const own = this.deltas.filter(item => !item.carried), kept = this.deltas.filter(item => item.carried)
    if (kept.length && own.length >= 3 && Math.abs(median(own.map(item => item.deltaMs))! - median(kept.map(item => item.deltaMs))!) > LISTEN_CHECK_REACH_MS) this.dropCarried()
    return this.decision(expectedDeltaMs)
  }
  decision(expectedDeltaMs?: number): OffsetDecision {
    const settled = this.settle(expectedDeltaMs)
    return settled.state === 'collecting' ? { ...settled, ...this.provisional() } : settled
  }
  /** What the lines heard so far point to, before there are enough of them for a result. */
  private provisional(): { provisionalOffsetMs?: number } {
    const values = this.deltas.filter(item => !item.repeated).map(item => item.deltaMs)
    if (values.length < LISTEN_PROVISIONAL_LINES) return {}
    const center = median(values)!
    if (values.filter(value => Math.abs(value - center) <= LISTEN_CHECK_REACH_MS).length < Math.ceil(values.length * 0.7)) return {}
    const correction = center - LISTEN_LEAD_MS
    return { provisionalOffsetMs: Math.abs(correction) < LISTEN_MIN_CORRECTION_MS ? 0 : Math.round(correction / 10) * 10 }
  }
  private settle(expectedDeltaMs?: number): OffsetDecision {
    const lines = this.deltas.length
    const base = { lines, windows: this.windowsWithLines }
    const decided = (center: number, values: number[]): OffsetDecision => {
      const correction = center - LISTEN_LEAD_MS
      return { state: 'decided', offsetMs: Math.abs(correction) < LISTEN_MIN_CORRECTION_MS ? 0 : Math.round(correction / 10) * 10,
        measuredDeltaMs: Math.round(center), spreadMs: Math.round(median(values.map(value => Math.abs(value - center)))!), ...base }
    }
    // A check of a saved result: a few lines at the saved offset are enough to say it still holds. A play that is
    // off (or a file that changed) does not put its lines there, and goes on to the full rule below.
    if (expectedDeltaMs !== undefined && Number.isFinite(expectedDeltaMs)) {
      const near = this.deltas.filter(item => Math.abs(item.deltaMs - expectedDeltaMs) <= LISTEN_CHECK_REACH_MS)
      if (near.length >= LISTEN_CHECK_LINES && near.filter(item => !item.repeated).length >= LISTEN_MIN_UNIQUE_LINES && near.length >= Math.ceil(lines * 0.7)) {
        const values = near.map(item => item.deltaMs)
        return decided(median(values)!, values)
      }
    }
    // Too little evidence is never a verdict. An intro, an instrumental break
    // or lines cut by block edges only mean that not enough was heard yet;
    // calling that "inconsistent" marked the file as bad (6 of the first 10
    // such verdicts in real use had 4-5 lines and no spread) and, later, sent
    // listening to another provider. The caller's block limit ends such a
    // session without a result.
    if (lines < LISTEN_MIN_LINES || this.windowsWithLines < LISTEN_MIN_WINDOWS) return { state: 'collecting', ...base }
    // Words sung once place themselves; repeated words can all match another
    // repetition and still agree with each other. Once enough once-only lines
    // were heard they alone decide, and only they can call a file inconsistent.
    const unique = this.deltas.filter(item => !item.repeated)
    const conclusive = unique.length >= LISTEN_MIN_LINES && new Set(unique.map(item => item.window)).size >= LISTEN_MIN_WINDOWS
    const values = (conclusive ? unique : this.deltas).map(item => item.deltaMs)
    const center = median(values)!
    const spread = median(values.map(value => Math.abs(value - center)))!
    const measured = { measuredDeltaMs: Math.round(center), spreadMs: Math.round(spread) }
    // Most lines must sit near the center, not just half of them.
    const close = values.filter(value => Math.abs(value - center) <= 350).length
    if (spread > LISTEN_MAX_SPREAD_MS || close < Math.ceil(values.length * 0.7)) {
      return { state: conclusive && this.windows >= LISTEN_MAX_WINDOWS ? 'inconsistent' : 'collecting', ...base, ...measured }
    }
    // Mostly repeated words so far: the offset stands only if lines that occur
    // once agree with it; otherwise it may be the offset of another repetition.
    if (!conclusive && unique.filter(item => Math.abs(item.deltaMs - center) <= 350).length < LISTEN_MIN_UNIQUE_LINES) {
      return { state: 'collecting', ...base, ...measured }
    }
    const correction = center - LISTEN_LEAD_MS
    const offsetMs = Math.abs(correction) < LISTEN_MIN_CORRECTION_MS ? 0 : Math.round(correction / 10) * 10
    return { state: 'decided', offsetMs, ...measured, ...base }
  }
  get observations() { return this.deltas.slice() }
  /** Current median delta. */
  get center() { return median(this.deltas.map(item => item.deltaMs)) ?? undefined }
  /**
   * The offset to search around in the next window: the median, once at least
   * three located lines mostly agree on it. One line can be a false match, and
   * narrowing the search to +/-6 s around it kept every later window from
   * finding the real lines (one line 24 s off on a correctly timed file ended
   * the session with a single line). Until then the search stays wide.
   * Repeated words do not count: they can agree on the wrong repetition.
   */
  get prior() {
    // Lines that occur once only: repeated words may sit on another repetition.
    const values = this.deltas.filter(item => !item.repeated).map(item => item.deltaMs)
    if (values.length < 3) return undefined
    const center = median(values)!
    const close = values.filter(value => Math.abs(value - center) <= 350).length
    return close >= Math.ceil(values.length * 0.6) ? center : undefined
  }
}
