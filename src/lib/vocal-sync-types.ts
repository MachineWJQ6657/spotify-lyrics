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
