/**
 * The mark for the macOS menu bar: the three lyric lines of Syllable's icon alone, without the tile.
 *
 * A menu-bar picture is a template: one colour, and only its transparency is drawn (black on a light bar, white on
 * a dark one). The coloured tile of the app's icon is not suitable there. The lines are those of
 * src/components/BrandMark.tsx (a 256-unit drawing); how much of a line has been sung is told by how solid it is.
 */

/** The lines in the units of the mark's drawing; `tone` is how solid a line is drawn. */
const LINES = [
  { x: 94, y: 42, width: 116, height: 48, tone: 1 },
  { x: 46, y: 104, width: 164, height: 48, tone: .5 },
  { x: 46, y: 104, width: 92, height: 48, tone: 1 },
  { x: 46, y: 166, width: 116, height: 48, tone: .32 }
] as const
/** The box the lines fill in that drawing. */
const BOX = { x: 46, y: 42, width: 164, height: 172 }
/** Points of a menu-bar picture, and the room left free around the lines. */
export const MAC_TRAY_POINTS = 18
const MARGIN_POINTS = 1.5

/** Whether a point lies in a line: a rectangle whose ends are half circles. */
function inLine(line: typeof LINES[number], x: number, y: number) {
  const radius = line.height / 2
  const middle = line.y + radius
  const nearest = Math.max(line.x + radius, Math.min(line.x + line.width - radius, x))
  return (x - nearest) ** 2 + (y - middle) ** 2 <= radius ** 2
}

/**
 * The mark as a square bitmap of `pixels` × `pixels`, four bytes a pixel: black, with the transparency in the fourth
 * byte. Black has the same bytes in every byte order and with or without premultiplied transparency.
 */
export function macTrayBitmap(pixels: number): Buffer {
  const bitmap = Buffer.alloc(pixels * pixels * 4)
  const scale = (pixels - 2 * MARGIN_POINTS * pixels / MAC_TRAY_POINTS) / Math.max(BOX.width, BOX.height)
  const left = (pixels - BOX.width * scale) / 2, top = (pixels - BOX.height * scale) / 2
  // Each pixel is the mean of sixteen points in it, so the round ends are smooth at this size.
  const steps = 4
  for (let row = 0; row < pixels; row += 1) for (let column = 0; column < pixels; column += 1) {
    let sum = 0
    for (let j = 0; j < steps; j += 1) for (let i = 0; i < steps; i += 1) {
      const x = BOX.x + (column + (i + .5) / steps - left) / scale
      const y = BOX.y + (row + (j + .5) / steps - top) / scale
      let tone = 0
      for (const line of LINES) if (line.tone > tone && inLine(line, x, y)) tone = line.tone
      sum += tone
    }
    bitmap[(row * pixels + column) * 4 + 3] = Math.round(255 * sum / (steps * steps))
  }
  return bitmap
}
