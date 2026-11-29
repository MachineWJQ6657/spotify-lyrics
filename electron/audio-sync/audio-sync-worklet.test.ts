import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

interface CaptureBlock {
  pcm: Float32Array
  sampleRate: number
  startContextTime: number
  endContextTime: number
  continuityId: number
}

function captureHarness(processorOptions?: Record<string, unknown>) {
  const blocks: CaptureBlock[] = []
  const gaps: Array<{ type: 'gap'; continuityId: number }> = []
  let Capture!: new (options?: unknown) => { process(inputs: Float32Array[][]): boolean; port: { onmessage(event: unknown): void } }
  const context = {
    sampleRate: 8000, currentFrame: 0, currentTime: 0,
    AudioWorkletProcessor: class { port = { postMessage: (block: CaptureBlock | { type: 'gap'; continuityId: number }) => 'type' in block ? gaps.push(block) : blocks.push(block) } },
    registerProcessor: (_name: string, processor: typeof Capture) => { Capture = processor },
  }
  runInNewContext(readFileSync(new URL('../../public/audio-sync-worklet.js', import.meta.url), 'utf8'), context)
  const capture = new Capture(processorOptions ? { processorOptions } : undefined)
  const step = (value: number | null, frameCount = 128) => {
    context.currentTime = context.currentFrame / context.sampleRate
    capture.process(value === null ? [] : [[new Float32Array(frameCount).fill(value)]])
    context.currentFrame += frameCount
  }
  const seconds = (duration: number, value: number | null) => {
    for (let remaining = Math.round(duration * context.sampleRate); remaining > 0; remaining -= 128) step(value, Math.min(128, remaining))
  }
  return { blocks, gaps, context, step, seconds, reset: () => capture.port.onmessage({ data: { type: 'reset' } }) }
}

describe('continuous audio capture blocks', () => {
  it('notifies once per missing-input episode and does not echo a controller reset', () => {
    const capture = captureHarness()
    capture.seconds(8, .25)
    capture.seconds(5, null)
    expect(capture.gaps).toEqual([{ type: 'gap', continuityId: 1 }])
    capture.reset()
    capture.seconds(3, null)
    expect(capture.gaps).toHaveLength(1)
    capture.seconds(12, .5)
    expect(capture.blocks[0].continuityId).toBe(2)
    expect(capture.blocks[0].startContextTime).toBe(16)
  })
  it('preserves uninterrupted twelve-second block timestamps and samples', () => {
    const capture = captureHarness()
    capture.seconds(24, .25)
    expect(capture.blocks).toHaveLength(2)
    for (const [index, block] of capture.blocks.entries()) {
      expect(block.pcm).toHaveLength(96000)
      expect(block.pcm.every(value => value === .25)).toBe(true)
      expect(block.startContextTime).toBeCloseTo(index * 12)
      expect(block.endContextTime).toBeCloseTo((index + 1) * 12)
      expect(block.continuityId).toBe(0)
    }
  })

  it('discards audio preceding absent input instead of compressing the missing time', () => {
    const capture = captureHarness()
    capture.seconds(8, .25)
    capture.seconds(5, null)
    capture.seconds(4, .5)
    expect(capture.blocks).toHaveLength(0)
    capture.seconds(8, .5)
    expect(capture.blocks).toHaveLength(1)
    const block = capture.blocks[0]
    expect(block.pcm.every(value => value === .5)).toBe(true)
    expect(block.startContextTime).toBeCloseTo(13)
    expect(block.endContextTime).toBeCloseTo(25)
    expect(block.continuityId).toBe(1)
  })

  it('also discards a partial block after an unreported render-frame jump', () => {
    const capture = captureHarness()
    capture.seconds(8, .25)
    capture.context.currentFrame += 5 * capture.context.sampleRate
    capture.seconds(4, .5)
    expect(capture.blocks).toHaveLength(0)
    capture.seconds(8, .5)
    expect(capture.blocks[0].startContextTime).toBeCloseTo(13)
    expect(capture.blocks[0].endContextTime).toBeCloseTo(25)
    expect(capture.blocks[0].continuityId).toBe(1)
    expect(capture.blocks[0].pcm.every(value => value === .5)).toBe(true)
  })

  it('marks a gap between full blocks so downstream clocks can discard old evidence', () => {
    const capture = captureHarness()
    capture.seconds(12, .25)
    capture.seconds(2, null)
    capture.seconds(12, .5)
    expect(capture.blocks.map(block => block.continuityId)).toEqual([0, 1])
    expect(capture.blocks[1].startContextTime).toBeCloseTo(14)
    expect(capture.blocks[1].endContextTime).toBeCloseTo(26)
  })
})

describe('sliding windows for listening calibration', () => {
  it('hands over the last twelve seconds: three windows in the first sixteen seconds, then one every eight', () => {
    const capture = captureHarness({ sliding: true })
    capture.seconds(41, .25)
    const ends = capture.blocks.map(block => Math.round(block.endContextTime))
    expect(ends).toEqual([8, 12, 16, 24, 32, 40])
    expect(capture.blocks.map(block => Math.round(block.pcm.length / capture.context.sampleRate))).toEqual([8, 12, 12, 12, 12, 12])
    // Each window says when its first sample was heard.
    for (const block of capture.blocks) expect(block.endContextTime - block.startContextTime).toBeCloseTo(block.pcm.length / capture.context.sampleRate, 5)
  })

  it('carries the sound across the turn of its ring', () => {
    const capture = captureHarness({ sliding: true })
    capture.seconds(10, .25)
    capture.seconds(14, .5)
    // 24 s in: the last twelve seconds are all of the second level.
    const last = capture.blocks[capture.blocks.length - 1]
    expect(Math.round(last.endContextTime)).toBe(24)
    expect(last.pcm.every(sample => sample === .5)).toBe(true)
    // 16 s in: six seconds of the first level, then six of the second.
    const mixed = capture.blocks.find(block => Math.round(block.endContextTime) === 16)!
    expect(mixed.pcm[0]).toBe(.25)
    expect(mixed.pcm[mixed.pcm.length - 1]).toBe(.5)
    expect(mixed.pcm.filter(sample => sample === .25).length).toBe(6 * capture.context.sampleRate)
  })

  it('starts over after a gap', () => {
    const capture = captureHarness({ sliding: true })
    capture.seconds(10, .25)
    capture.seconds(1, null)
    capture.seconds(9, .25)
    expect(capture.blocks.map(block => Math.round(block.pcm.length / capture.context.sampleRate))).toEqual([8, 8])
    expect(capture.blocks[1].continuityId).toBe(1)
  })

  it('keeps windows end to end when it is not asked to slide', () => {
    const capture = captureHarness()
    capture.seconds(37, .25)
    expect(capture.blocks.map(block => Math.round(block.endContextTime))).toEqual([12, 24, 36])
    expect(capture.blocks.every(block => block.pcm.length === 12 * capture.context.sampleRate)).toBe(true)
  })
})
