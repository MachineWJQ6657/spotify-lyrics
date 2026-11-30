// Draws Syllable's icon for macOS and writes build/icon.icns. Runs on macOS only (it ends with `iconutil`):
//   node scripts/generate-mac-icon.mjs
//
// The drawing is the one of scripts/generate-icon.ps1 (three lyric lines set as an S on a rounded tile, dark
// colouring) and its numbers are copied from there. Two things follow macOS instead: the tile takes 824 of 1024
// pixels with free room around it, and its corners have the radius of the system's icons. Every size is drawn on
// its own from the geometry, not scaled down from a large picture.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

// In the units of the 256-unit drawing: the tile's left/top and side, the top of each line, the lines' height,
// where they reach, how far the first is set in from the left and the last from the right, the sung part of the
// middle line, and the width of the tile's inner outline.
const DESIGN = { tile: 12, side: 232, rows: [42, 104, 166], height: 48, left: 46, right: 210, shift: 48, sung: 92, edge: 3 }
const COLOURS = {
  tileFrom: [0x33, 0x47, 0x3b], tileTo: [0x12, 0x1a, 0x15],
  edge: [255, 255, 255, 33 / 255],
  sung: [0x1e, 0xd7, 0x60, 1], rest: [0xf4, 0xf7, 0xf5, 1], next: [255, 255, 255, 77 / 255]
}
// macOS: the tile's share of the picture, and its corner radius as a share of the tile's side.
const MAC_TILE_SHARE = 824 / 1024
const MAC_CORNER_SHARE = 185.4 / 824

/** Whether a point lies in a rectangle with round corners. */
function inRounded(x, y, left, top, width, height, radius) {
  if (x < left || y < top || x > left + width || y > top + height) return false
  const nearestX = Math.max(left + radius, Math.min(left + width - radius, x))
  const nearestY = Math.max(top + radius, Math.min(top + height - radius, y))
  return (x - nearestX) ** 2 + (y - nearestY) ** 2 <= radius ** 2
}

/** The colour at a point of the drawing: red, green, blue and how solid, the last from 0 to 1. */
function colourAt(x, y) {
  const { tile, side, rows, height, left, right, shift, sung, edge } = DESIGN
  const corner = side * MAC_CORNER_SHARE
  if (!inRounded(x, y, tile, tile, side, side, corner)) return [0, 0, 0, 0]
  const along = Math.max(0, Math.min(1, (x - tile + y - tile) / (2 * side)))
  let colour = COLOURS.tileFrom.map((from, at) => from + (COLOURS.tileTo[at] - from) * along)
  const over = ([red, green, blue, solid]) => {
    colour = [colour[0] + (red - colour[0]) * solid, colour[1] + (green - colour[1]) * solid, colour[2] + (blue - colour[2]) * solid]
  }
  if (!inRounded(x, y, tile + edge, tile + edge, side - 2 * edge, side - 2 * edge, corner - edge)) over(COLOURS.edge)
  const span = right - left, round = height / 2
  if (inRounded(x, y, left + shift, rows[0], span - shift, height, round)) over(COLOURS.sung)
  if (inRounded(x, y, left, rows[1], span, height, round)) over(COLOURS.rest)
  if (inRounded(x, y, left, rows[1], sung, height, round)) over(COLOURS.sung)
  if (inRounded(x, y, left, rows[2], span - shift, height, round)) over(COLOURS.next)
  return [...colour, 1]
}

/** The icon as `pixels` × `pixels` bytes of red, green, blue and transparency; each pixel is the mean of 64 points. */
function drawIcon(pixels) {
  const steps = 8
  const scale = DESIGN.side / (pixels * MAC_TILE_SHARE)
  const margin = pixels * (1 - MAC_TILE_SHARE) / 2
  const picture = Buffer.alloc(pixels * pixels * 4)
  for (let row = 0; row < pixels; row += 1) for (let column = 0; column < pixels; column += 1) {
    let red = 0, green = 0, blue = 0, solid = 0
    for (let j = 0; j < steps; j += 1) for (let i = 0; i < steps; i += 1) {
      const colour = colourAt(DESIGN.tile + (column + (i + .5) / steps - margin) * scale, DESIGN.tile + (row + (j + .5) / steps - margin) * scale)
      red += colour[0] * colour[3]; green += colour[1] * colour[3]; blue += colour[2] * colour[3]; solid += colour[3]
    }
    const at = (row * pixels + column) * 4
    if (solid > 0) { picture[at] = Math.round(red / solid); picture[at + 1] = Math.round(green / solid); picture[at + 2] = Math.round(blue / solid) }
    picture[at + 3] = Math.round(255 * solid / (steps * steps))
  }
  return picture
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const chunk = Buffer.alloc(body.length + 8)
  chunk.writeUInt32BE(data.length, 0)
  body.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(body), body.length + 4)
  return chunk
}

function png(picture, pixels) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(pixels, 0); header.writeUInt32BE(pixels, 4)
  header[8] = 8; header[9] = 6
  const rows = Buffer.alloc((pixels * 4 + 1) * pixels)
  for (let row = 0; row < pixels; row += 1) picture.copy(rows, row * (pixels * 4 + 1) + 1, row * pixels * 4, (row + 1) * pixels * 4)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(rows, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))
  ])
}

if (process.platform !== 'darwin') {
  console.error('generate-mac-icon: needs macOS (iconutil)')
  process.exit(1)
}
const output = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'build', 'icon.icns')
const work = mkdtempSync(path.join(tmpdir(), 'syllable-icon-'))
const iconset = path.join(work, 'icon.iconset')
mkdirSync(iconset)
try {
  const drawn = new Map()
  for (const points of [16, 32, 128, 256, 512]) for (const density of [1, 2]) {
    const pixels = points * density
    if (!drawn.has(pixels)) drawn.set(pixels, png(drawIcon(pixels), pixels))
    writeFileSync(path.join(iconset, `icon_${points}x${points}${density === 2 ? '@2x' : ''}.png`), drawn.get(pixels))
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', output, iconset], { stdio: 'inherit' })
  // A copy of the largest picture for looking at, when asked for one: node scripts/generate-mac-icon.mjs <png>
  if (process.argv[2]) writeFileSync(path.resolve(process.argv[2]), drawn.get(1024))
  console.log(`wrote ${path.relative(process.cwd(), output)}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
