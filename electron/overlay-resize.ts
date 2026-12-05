/**
 * Resizing the desktop lyrics by a handle drawn in the window.
 *
 * The window's own resize border is five pixels of a transparent rectangle whose edges cannot be seen, which is
 * why the size was hard to change by hand. The handles are drawn by the lyrics page (Overlay.tsx); the size they
 * ask for is worked out here from how far the pointer has travelled since the handle was pressed.
 */
export interface ResizeRect { x: number; y: number; width: number; height: number }

export const RESIZE_EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const
export type ResizeEdge = typeof RESIZE_EDGES[number]

export const OVERLAY_MIN_WIDTH = 480
export const OVERLAY_MIN_HEIGHT = 140

export function isResizeEdge(value: unknown): value is ResizeEdge {
  return typeof value === 'string' && (RESIZE_EDGES as readonly string[]).includes(value)
}

/**
 * The window after the pressed edge has followed the pointer by (dx, dy). The opposite edge stays where it was.
 * The moved edge stops at the minimum size and at the border of the screen's work area; an edge that already lay
 * outside the work area when the drag began may stay there, so pressing a handle never makes the window jump.
 */
export function resizedOverlayBounds(start: ResizeRect, edge: ResizeEdge, dx: number, dy: number, area: ResizeRect): ResizeRect {
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
  let left = start.x, top = start.y, right = start.x + start.width, bottom = start.y + start.height
  const minWidth = Math.min(OVERLAY_MIN_WIDTH, start.width), minHeight = Math.min(OVERLAY_MIN_HEIGHT, start.height)
  if (edge.includes('e')) right = clamp(right + dx, left + minWidth, Math.max(right, Math.min(area.x + area.width, left + area.width)))
  if (edge.includes('w')) left = clamp(left + dx, Math.min(left, Math.max(area.x, right - area.width)), right - minWidth)
  if (edge.includes('s')) bottom = clamp(bottom + dy, top + minHeight, Math.max(bottom, Math.min(area.y + area.height, top + area.height)))
  if (edge.includes('n')) top = clamp(top + dy, Math.min(top, Math.max(area.y, bottom - area.height)), bottom - minHeight)
  return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) }
}
