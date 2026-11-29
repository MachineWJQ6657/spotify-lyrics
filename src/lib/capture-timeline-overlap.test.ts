import { expect, it } from 'vitest'
import { CaptureTimeline } from './capture-timeline'

it('dates windows that slide over the stream, and still refuses one that does not move on', () => {
  const sliding = new CaptureTimeline(true)
  expect(sliding.timestamp(0, 8, 8, 100_000)).toBe(100_000)
  // The last twelve seconds, four seconds later: it begins before the first window ended.
  expect(sliding.timestamp(0, 12, 12, 104_000)).toBe(104_000)
  expect(sliding.timestamp(4, 16, 16, 108_000)).toBe(108_000)
  expect(sliding.timestamp(4, 16, 16.1, 108_100)).toBeNull()
  // End to end, as before: a window that begins before the last one ended is out of order.
  const blocks = new CaptureTimeline()
  expect(blocks.timestamp(0, 12, 12, 112_000)).toBe(112_000)
  expect(blocks.timestamp(4, 16, 16, 116_000)).toBeNull()
})
