import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { applyFuriganaReadings, romanizeJapaneseWords } from './japanese-romaji'
import { t } from '../src/lib/i18n'
import { kanaOfMarked } from '../src/lib/reading-marks'

const nodeRequire = createRequire(import.meta.url)
export interface JapaneseWord {
  surface_form: string
  reading?: string
  pronunciation?: string
  pos?: string
  pos_detail_1?: string
}

type JobOutput = { romanize: string[]; analyze: JapaneseWord[][] }
type JobMode = keyof JobOutput
const jobs = new Map<string, Promise<unknown>>()
let queue: Promise<unknown> = Promise.resolve()
let sequence = 0
let blockedWorker: Worker | null = null
const queuedRejectors = new Set<(error: Error) => void>()

function abortError() {
  const error = new Error('日文分析已取消') // i18n-ignore: kept in Chinese: lyric-offset-session matches /已取消/ to tell a cancellation from a failure
  error.name = 'AbortError'
  return error
}

/** Readings the song's own romaji gives for kanji of a line (src/lib/sung-readings.ts): where they start, the kanji, the reading. */
export type SungLine = ReadonlyArray<readonly [at: number, kanji: string, reading: string]>

/** One entry for each line, none for a line that is read as the dictionary reads it. */
function validSung(sung: unknown, lines: number): sung is Array<SungLine | null | undefined> {
  return Array.isArray(sung) && sung.length <= lines && sung.every(line => line == null || (Array.isArray(line) && line.length <= 60
    && line.every(reading => Array.isArray(reading) && reading.length === 3 && Number.isInteger(reading[0]) && reading[0] >= 0
      && typeof reading[1] === 'string' && reading[1].length > 0 && reading[1].length <= 20
      && typeof reading[2] === 'string' && /^[ぁ-ゖー]{1,40}$/.test(reading[2]))))
}

/** Both consumers share the queue so only one expanded dictionary can be alive. */
function analyze<M extends JobMode>(mode: M, lines: string[], options?: { signal?: AbortSignal; sung?: Array<SungLine | null | undefined> }): Promise<JobOutput[M]> {
  const signal = options?.signal
  if (signal?.aborted) return Promise.reject(abortError())
  if (!Array.isArray(lines) || lines.some(line => typeof line !== 'string')) {
    return Promise.reject(new Error(t('日文分析输入格式无效')))
  }
  const sung = options?.sung?.some(line => line?.length) ? options.sung : undefined
  if (lines.length > 400 || lines.some(line => line.length > 500)
    || lines.reduce((length, line) => length + line.length, 0) > 16_000) {
    return Promise.reject(new Error(t('日文分析输入过大（最多 400 行、16000 字，每行 500 字）')))
  }
  if (!lines.length) return Promise.resolve([] as unknown as JobOutput[M])
  if (blockedWorker) return Promise.reject(new Error(t('上一次日文分析尚未确认退出，暂不启动新字典')))
  // Cancellable requests have independent ownership, even with identical input.
  const key = `${mode}:${JSON.stringify(lines)}${sung ? `:${JSON.stringify(sung)}` : ''}${signal ? `:${++sequence}` : ''}`
  const existing = jobs.get(key)
  if (existing) return existing as Promise<JobOutput[M]>
  if (jobs.size >= 8) return Promise.reject(new Error(t('罗马音分析任务较多，请稍后重试')))

  const input = [...lines]
  let resolveTask!: (output: JobOutput[M]) => void
  let rejectTask!: (error: unknown) => void
  const task = new Promise<JobOutput[M]>((resolve, reject) => { resolveTask = resolve; rejectTask = reject })
  let cancelled = false
  let finishActive: ((output?: JobOutput[M], error?: Error) => void) | undefined
  const rejectQueued = (error: Error) => {
    if (finishActive) return
    cancelled = true; rejectTask(error)
  }
  queuedRejectors.add(rejectQueued)
  const cancel = () => {
    cancelled = true
    if (finishActive) finishActive(undefined, abortError())
    else rejectTask(abortError())
  }
  signal?.addEventListener('abort', cancel, { once: true })
  const previous = queue
  let releaseQueue!: () => void
  queue = new Promise<void>(resolve => { releaseQueue = resolve })
  const fail = (error: unknown) => { releaseQueue(); rejectTask(error) }
  void previous.then(() => {
    if (cancelled) { releaseQueue(); return }
    const workerSource = `
      const { parentPort, workerData } = require('node:worker_threads')
      const AnalyzerModule = require(workerData.analyzerPath)
      const KuromojiAnalyzer = AnalyzerModule.default || AnalyzerModule
      const romanizeWords = (${romanizeJapaneseWords.toString()})
      const furiganaReadings = (${applyFuriganaReadings.toString()})

      ;(async () => {
        const analyzer = new KuromojiAnalyzer()
        await analyzer.init()
        const toRomaji = workerData.mode === 'romanize' ? require(workerData.wanakanaPath).toRomaji : undefined
        const output = []
        // The same analysis also gives each line as it is written in kana.
        const kana = []
        for (const [index, line] of workerData.lines.entries()) {
          // Only romanization reads the provider's printed furigana; analysis
          // keeps the original surface text for position-sensitive consumers.
          const tokens = await analyzer.parse(workerData.mode === 'romanize' ? furiganaReadings(line) : line)
          if (workerData.mode === 'analyze') {
            output.push(tokens.map(token => ({
              surface_form: token.surface_form,
              reading: token.reading,
              pronunciation: token.pronunciation,
              pos: token.pos,
              pos_detail_1: token.pos_detail_1
            })))
            continue
          }
          // The romaji with the readings that are sung otherwise; the marked line stays what the dictionary read,
          // it is remembered for the line whatever song asks for it.
          output.push(romanizeWords(tokens, toRomaji, false, workerData.sung && workerData.sung[index] || undefined))
          kana.push(romanizeWords(tokens, toRomaji, 'ruby'))
        }
        parentPort.postMessage(workerData.mode === 'romanize' ? { output, kana } : { output })
      })().catch(error => parentPort.postMessage({ error: error && error.message ? error.message : String(error) }))
    `
    const worker = new Worker(workerSource, {
      eval: true,
      workerData: {
        mode,
        lines: input,
        sung,
        analyzerPath: nodeRequire.resolve('kuroshiro-analyzer-kuromoji'),
        wanakanaPath: nodeRequire.resolve('wanakana')
      }
    })
    let finished = false, exited = false, settled = false
    let stopTimer: NodeJS.Timeout | undefined
    let finalOutput: JobOutput[M] | undefined, finalError: Error | undefined
    const settle = (error = finalError) => {
      if (settled) return
      settled = true
      if (stopTimer) clearTimeout(stopTimer)
      if (cancelled) rejectTask(abortError())
      else if (error) rejectTask(error)
      else resolveTask(finalOutput ?? [] as unknown as JobOutput[M])
    }
    const confirmExit = () => {
      exited = true
      if (blockedWorker === worker) blockedWorker = null
      releaseQueue()
      if (finished) settle()
    }
    const stopFailed = () => {
      if (settled || exited) return
      // Reject callers within a bounded cleanup budget, but do not release the
      // physical queue until exit is confirmed. Reject queued work too so a
      // broken dictionary cannot strand callers or stack expanded dictionaries.
      const error = new Error(t('日文分析字典未能在 2 秒内确认退出，已暂停新分析'))
      blockedWorker = worker
      worker.unref()
      settle(error)
      for (const reject of queuedRejectors) reject(error)
    }
    const finish = (output?: JobOutput[M], error?: Error) => {
      if (finished) return
      finished = true; finalOutput = output; finalError = error
      clearTimeout(timer)
      // Do not release the queue while the expanded dictionary still lives.
      if (exited) { settle(); return }
      stopTimer = setTimeout(stopFailed, 2000)
      // Node's successful terminate promise is itself confirmation of exit;
      // reject/throw/hang is not, and must not admit the next dictionary.
      try { void worker.terminate().then(confirmExit, stopFailed) }
      catch { stopFailed() }
    }
    finishActive = finish
    const timer = setTimeout(() => finish(undefined, new Error(t('日文分析超时'))), 20_000)
    worker.once('message', (message: { output?: JobOutput[M]; kana?: unknown; error?: string } | null) => {
      // Only a complete one-to-one answer is remembered: a short one would put readings on the wrong lines.
      if (message && Array.isArray(message.kana) && message.kana.length === input.length) {
        input.forEach((line, index) => { const value = (message.kana as unknown[])[index]; if (typeof value === 'string') rememberKana(line, value) })
      }
      if (message && typeof message === 'object' && Array.isArray(message.output)) finish(message.output)
      else finish(undefined, new Error(message?.error || t('日文分析失败')))
    })
    worker.once('error', error => finish(undefined, error))
    worker.once('exit', () => { confirmExit(); finish(undefined, new Error(t('日文分析进程提前退出'))) })
  }).catch(fail)
  jobs.set(key, task)
  void task.finally(() => {
    signal?.removeEventListener('abort', cancel)
    queuedRejectors.delete(rejectQueued)
    jobs.delete(key)
  }).catch(() => undefined)
  return task
}

/** Kuromoji's expanded dictionary is released as soon as the task finishes. */
// Romanization is a pure per-line function (furigana is applied per line), so
// a completed line can be reused. Each job otherwise reloads the expanded
// Kuromoji dictionary; caching lets a next-song prefetch make the visible
// romaji instant at the song change. Bounded LRU; failures are never cached.
const ROMANIZED_LINE_LIMIT = 4000
const romanizedLines = new Map<string, string>()

const kanaOfLines = new Map<string, string>()

function rememberKana(line: string, value: string) {
  kanaOfLines.delete(line)
  kanaOfLines.set(line, value)
  if (kanaOfLines.size > ROMANIZED_LINE_LIMIT) kanaOfLines.delete(kanaOfLines.keys().next().value!)
}

function rememberRomanized(line: string, value: string) {
  romanizedLines.delete(line)
  romanizedLines.set(line, value)
  if (romanizedLines.size > ROMANIZED_LINE_LIMIT) romanizedLines.delete(romanizedLines.keys().next().value!)
}

export function romanizeLines(lines: string[], sung?: unknown): Promise<string[]> {
  // Lines with readings that are sung otherwise are made for the song that asks: nothing of them is remembered for the line.
  if (sung != null) {
    if (!Array.isArray(lines) || !validSung(sung, lines.length)) return Promise.reject(new Error(t('日文分析输入格式无效')))
    if (sung.some(line => line?.length)) return analyze('romanize', [...lines], { sung: sung.map(line => line?.length ? line.map(([at, kanji, reading]) => [at, kanji, reading] as const) : null) })
  }
  if (lines.length && lines.every(line => romanizedLines.has(line))) {
    return Promise.resolve(lines.map(line => {
      const value = romanizedLines.get(line)!
      rememberRomanized(line, value)
      return value
    }))
  }
  // Return the shared job itself (callers rely on identical concurrent
  // requests coalescing); cache as a side effect. A short or malformed answer
  // must not shift readings onto the wrong lines, so only a complete
  // one-to-one result is remembered.
  // Snapshot: a caller may reuse/mutate its array before the job resolves.
  const snapshot = [...lines]
  const task = analyze('romanize', snapshot)
  task.then(output => {
    if (output.length === snapshot.length) snapshot.forEach((line, index) => rememberRomanized(line, output[index] ?? ''))
  }, () => undefined)
  return task
}

/**
 * Each line with its readings marked on the kanji they belong to (see
 * src/lib/reading-marks.ts and romanizeJapaneseWords): what the kana row and
 * furigana are both made from. It comes out of the same job as the romaji, so
 * a song that had its romaji made in this session needs no second dictionary,
 * and the other way round.
 */
export function readingLines(lines: string[]): Promise<string[]> {
  // A line that is used stays remembered, like its romaji.
  const remembered = (from: string[]) => from.every(line => kanaOfLines.has(line))
    ? from.map(line => { const value = kanaOfLines.get(line)!; rememberKana(line, value); return value })
    : undefined
  const ready = remembered(lines)
  if (ready) return Promise.resolve(ready)
  const snapshot = [...lines]
  return analyze('romanize', snapshot).then(output => {
    if (output.length === snapshot.length) snapshot.forEach((line, index) => rememberRomanized(line, output[index] ?? ''))
    const made = remembered(snapshot)
    if (!made) throw new Error(t('日文分析失败'))
    return made
  })
}

/** Each line as it is written in kana: words with kanji become their reading in hiragana, the rest stays. */
export const kanaLines = (lines: string[]): Promise<string[]> => readingLines(lines).then(marked => marked.map(kanaOfMarked))

/** Test hook: forget cached readings. */
export function clearRomanizedLineCache() { romanizedLines.clear(); kanaOfLines.clear() }

/** Word order is authoritative; Kuromoji's word_position is deliberately omitted. */
export function analyzeJapaneseLines(lines: string[], options?: { signal?: AbortSignal }): Promise<JapaneseWord[][]> {
  return analyze('analyze', lines, options)
}
