import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { trailingThrottle } from './trailing-throttle'

describe('values handed on at most once per interval', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000) })
  afterEach(() => { vi.useRealTimers() })

  it('hands on the first value at once and the latest one when the time is up', () => {
    const sent: string[] = []
    const throttle = trailingThrottle<string>(value => sent.push(value), 80)
    throttle.push('a')
    expect(sent).toEqual(['a'])
    vi.advanceTimersByTime(10); throttle.push('b')
    vi.advanceTimersByTime(10); throttle.push('c')
    expect(sent).toEqual(['a'])
    expect(throttle.pending()).toBe(true)
    vi.advanceTimersByTime(59)
    expect(sent).toEqual(['a'])
    vi.advanceTimersByTime(1)
    expect(sent).toEqual(['a', 'c'])
    expect(throttle.pending()).toBe(false)
    // Nothing more comes on its own.
    vi.advanceTimersByTime(500)
    expect(sent).toEqual(['a', 'c'])
  })

  it('counts the interval from the value it last handed on', () => {
    const sent: number[] = []
    const throttle = trailingThrottle<number>(value => sent.push(value), 80)
    throttle.push(1)
    vi.advanceTimersByTime(40); throttle.push(2)
    vi.advanceTimersByTime(40)
    expect(sent).toEqual([1, 2])
    // 2 went out just now: 3 waits a whole interval.
    vi.advanceTimersByTime(10); throttle.push(3)
    vi.advanceTimersByTime(69)
    expect(sent).toEqual([1, 2])
    vi.advanceTimersByTime(1)
    expect(sent).toEqual([1, 2, 3])
    // A pause longer than the interval: the next value goes out at once.
    vi.advanceTimersByTime(200); throttle.push(4)
    expect(sent).toEqual([1, 2, 3, 4])
  })

  it('hands on a waiting value when asked to, once', () => {
    const sent: Array<string | undefined> = []
    const throttle = trailingThrottle<string | undefined>(value => sent.push(value), 80)
    throttle.push('a')
    throttle.push(undefined)
    throttle.flush()
    expect(sent).toEqual(['a', undefined])
    throttle.flush()
    vi.advanceTimersByTime(500)
    expect(sent).toEqual(['a', undefined])
  })
})
