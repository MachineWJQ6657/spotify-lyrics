import type { LyricLine } from '../types'

export interface VocalCapture {
  trackId: string
  capturedAtMs: number
  captureDurationMs: number
  sampleRate: number
  language: string
  pcm: Float32Array
  lines: LyricLine[]
  /** Listening calibration only: the delta an earlier play measured for these lines, when this session checks it (a few lines there settle it). */
  expectedDeltaMs?: number
  /** Listening calibration only: the way this play goes (lib/play-conditions.ts), under which lines of an unfinished session may count in the next; absent when the crossfade setting changed in this play. */
  carryKey?: string
}
export interface VocalResult {
  decision: 'locked' | 'confirming' | 'rejected'
  reason: string
  linesMatched: number
  elapsedMs: number
  score: number
  rate: number
  calibration?: { state: 'updated' | 'holding'; positionMs: number; expiresAtMs: number }
  matching?: 'text' | 'pronunciation' | 'combined'
  phoneticElapsedMs?: number
  clockReason?: string
}
