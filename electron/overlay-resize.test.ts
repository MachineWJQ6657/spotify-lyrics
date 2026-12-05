import { describe, expect, it } from 'vitest'
import { isResizeEdge, OVERLAY_MIN_HEIGHT, OVERLAY_MIN_WIDTH, resizedOverlayBounds, RESIZE_EDGES } from './overlay-resize'

const area = { x: 0, y: 0, width: 1920, height: 1040 }
const start = { x: 600, y: 60, width: 726, height: 200 }

describe('resizing the desktop lyrics by a handle', () => {
  it('moves only the pressed edge', () => {
    expect(resizedOverlayBounds(start, 'e', 100, 55, area)).toEqual({ x: 600, y: 60, width: 826, height: 200 })
    expect(resizedOverlayBounds(start, 's', 100, 55, area)).toEqual({ x: 600, y: 60, width: 726, height: 255 })
    expect(resizedOverlayBounds(start, 'w', -100, 55, area)).toEqual({ x: 500, y: 60, width: 826, height: 200 })
    expect(resizedOverlayBounds(start, 'n', 100, -40, area)).toEqual({ x: 600, y: 20, width: 726, height: 240 })
  })

  it('moves both edges of a corner and keeps the opposite corner in place', () => {
    for (const edge of ['ne', 'nw', 'se', 'sw'] as const) {
      const next = resizedOverlayBounds(start, edge, edge.includes('e') ? 80 : -80, edge.includes('s') ? 50 : -50, area)
      expect(next.width).toBe(806)
      expect(next.height).toBe(250)
      if (edge.includes('w')) expect(next.x + next.width).toBe(start.x + start.width); else expect(next.x).toBe(start.x)
      if (edge.includes('n')) expect(next.y + next.height).toBe(start.y + start.height); else expect(next.y).toBe(start.y)
    }
  })

  it('stops at the smallest size, with the opposite edge where it was', () => {
    expect(resizedOverlayBounds(start, 'e', -2000, 0, area)).toEqual({ x: 600, y: 60, width: OVERLAY_MIN_WIDTH, height: 200 })
    expect(resizedOverlayBounds(start, 'w', 2000, 0, area)).toEqual({ x: 600 + 726 - OVERLAY_MIN_WIDTH, y: 60, width: OVERLAY_MIN_WIDTH, height: 200 })
    expect(resizedOverlayBounds(start, 'n', 0, 2000, area)).toEqual({ x: 600, y: 60 + 200 - OVERLAY_MIN_HEIGHT, width: 726, height: OVERLAY_MIN_HEIGHT })
    expect(resizedOverlayBounds(start, 'se', -2000, -2000, area)).toEqual({ x: 600, y: 60, width: OVERLAY_MIN_WIDTH, height: OVERLAY_MIN_HEIGHT })
  })

  it('stops at the border of the work area', () => {
    expect(resizedOverlayBounds(start, 'e', 5000, 0, area)).toEqual({ x: 600, y: 60, width: 1320, height: 200 })
    expect(resizedOverlayBounds(start, 'w', -5000, 0, area)).toEqual({ x: 0, y: 60, width: 1326, height: 200 })
    expect(resizedOverlayBounds(start, 'n', 0, -5000, area)).toEqual({ x: 600, y: 0, width: 726, height: 260 })
    expect(resizedOverlayBounds(start, 's', 0, 5000, area)).toEqual({ x: 600, y: 60, width: 726, height: 980 })
  })

  it('works on a screen left of the main one', () => {
    const left = { x: -2560, y: -65, width: 1707, height: 1027 }
    const placed = { x: -2000, y: 100, width: 726, height: 200 }
    expect(resizedOverlayBounds(placed, 'w', -5000, 0, left)).toEqual({ x: -2560, y: 100, width: 1286, height: 200 })
    expect(resizedOverlayBounds(placed, 'e', 5000, 0, left)).toEqual({ x: -2000, y: 100, width: 1147, height: 200 })
  })

  it('does not jump when the window already reaches past the screen', () => {
    const past = { x: 1500, y: 60, width: 726, height: 200 }
    // The right edge lies outside: pressing the right handle without moving leaves it there.
    expect(resizedOverlayBounds(past, 'e', 0, 0, area)).toEqual(past)
    expect(resizedOverlayBounds(past, 'e', 40, 0, area)).toEqual(past)
    expect(resizedOverlayBounds(past, 'e', -100, 0, area)).toEqual({ ...past, width: 626 })
    // Another edge of the same window resizes as usual.
    expect(resizedOverlayBounds(past, 's', 0, 30, area)).toEqual({ ...past, height: 230 })
  })

  it('never returns a window smaller than it was when it started below the smallest size', () => {
    const small = { x: 100, y: 100, width: 300, height: 100 }
    expect(resizedOverlayBounds(small, 'e', -50, 0, area)).toEqual(small)
    expect(resizedOverlayBounds(small, 'se', 200, 60, area)).toEqual({ x: 100, y: 100, width: 500, height: 160 })
  })

  it('knows its edges', () => {
    for (const edge of RESIZE_EDGES) expect(isResizeEdge(edge)).toBe(true)
    for (const value of ['', 'x', 'north', 'nn', null, undefined, 3, {}]) expect(isResizeEdge(value)).toBe(false)
  })
})
