import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { hasOverlayColors, OVERLAY_ROWS, overlayColorVariables, overlayColorsWithSungRow, overlayHex, overlayRowColor, withOverlayColor } from './overlay-colors'

describe('a colour for each row of the desktop lyrics', () => {
  it('shows every row in its default colour until one is chosen', () => {
    expect(OVERLAY_ROWS.map(item => [item.row, overlayRowColor(undefined, item.row)])).toEqual([
      ['original', '#ffffff'], ['sung', '#1ed760'], ['kana', '#b8f5cc'], ['romaji', '#b8f5cc'], ['translation', '#ffffff'], ['next', '#ffffff']
    ])
    expect(hasOverlayColors(undefined)).toBe(false)
    expect(overlayColorVariables(undefined)).toEqual({})
  })

  it('keeps a chosen colour for its row only', () => {
    const colors = withOverlayColor(undefined, 'translation', '#FFD166')
    expect(colors).toEqual({ translation: '#ffd166' })
    expect(overlayRowColor(colors, 'translation')).toBe('#ffd166')
    expect(overlayRowColor(colors, 'original')).toBe('#ffffff')
    expect(hasOverlayColors(colors)).toBe(true)
    expect(overlayColorVariables(colors)).toEqual({ '--overlay-color-translation': '#ffd166' })
    expect(withOverlayColor(colors, 'romaji', '#80c8ff')).toEqual({ translation: '#ffd166', romaji: '#80c8ff' })
  })

  it('forgets a row that was put back on its default colour', () => {
    const colors = withOverlayColor({ translation: '#ffd166', kana: '#ff0000' }, 'kana', '#B8F5CC')
    expect(colors).toEqual({ translation: '#ffd166' })
    expect(withOverlayColor(colors, 'translation', '#ffffff')).toBeUndefined()
  })

  it('takes nothing but a six-digit colour', () => {
    for (const value of ['red', '#fff', '#12345g', 'url(x)', '#ffffff;color:red', '', null, 7]) expect(overlayHex(value)).toBeUndefined()
    expect(overlayColorVariables({ original: 'red', next: '#ABCDEF' } as never)).toEqual({ '--overlay-color-next': '#abcdef' })
    expect(overlayRowColor({ original: 'javascript:1' } as never, 'original')).toBe('#ffffff')
    expect(withOverlayColor({ kana: 'nonsense' } as never, 'original', 'also nonsense')).toBeUndefined()
  })

  it('has a rule in the overlay style sheet for every row, falling back to the default it lists', () => {
    const css = readFileSync(path.resolve(__dirname, '../styles.css'), 'utf8')
    const fallback: Record<string, string> = { original: '#fff', sung: 'var(--spotify)', kana: '#b8f5cc', romaji: '#b8f5cc', translation: '#fff', next: '#fff' }
    // The rows that follow the colour of the song's cover fall back to it first, then to their default.
    const viaCover = new Set(['sung', 'kana', 'romaji'])
    for (const item of OVERLAY_ROWS) {
      expect(css).toContain(viaCover.has(item.row)
        ? `var(--overlay-color-${item.row}, var(--overlay-accent, ${fallback[item.row]}))`
        : `var(--overlay-color-${item.row}, ${fallback[item.row]})`)
      // The short form in the style sheet is the same colour as the default in the list.
      const short = fallback[item.row] === 'var(--spotify)' ? /--spotify:\s*(#[0-9a-f]{6})/.exec(css)![1] : fallback[item.row]
      const long = short.length === 4 ? `#${[...short.slice(1)].map(digit => digit + digit).join('')}` : short
      expect(long).toBe(item.color)
    }
  })

  it('lets the words already sung be white, and be another colour than the line', () => {
    // 0.4.88 painted them in the original's colour, and white (its default) could not be chosen.
    const colors = withOverlayColor(undefined, 'sung', '#ffffff')
    expect(colors).toEqual({ sung: '#ffffff' })
    expect(overlayColorVariables(colors)).toEqual({ '--overlay-color-sung': '#ffffff' })
    expect(overlayColorVariables({ original: '#ff9ecd' })).toEqual({ '--overlay-color-original': '#ff9ecd' })
    expect(withOverlayColor(colors, 'sung', '#1ED760')).toBeUndefined()
  })

  it('keeps the sung words of a 0.4.88 choice in the colour they had', () => {
    expect(overlayColorsWithSungRow({ original: '#ff9ecd', kana: '#80c8ff' })).toEqual({ original: '#ff9ecd', sung: '#ff9ecd', kana: '#80c8ff' })
    // Nothing chosen for the original: the sung words were green and stay on the default.
    expect(overlayColorsWithSungRow(undefined)).toBeUndefined()
    expect(overlayColorsWithSungRow({ translation: '#ffd166' })).toEqual({ translation: '#ffd166' })
    // The original in the green of the default: still the same colour, nothing to store for it.
    expect(overlayColorsWithSungRow({ original: '#1ed760' })).toEqual({ original: '#1ed760' })
    // A choice made since is left alone.
    expect(overlayColorsWithSungRow({ original: '#ff9ecd', sung: '#ffffff' })).toEqual({ original: '#ff9ecd', sung: '#ffffff' })
    expect(overlayColorsWithSungRow({ original: 'red' } as never)).toEqual({ original: 'red' })
  })
})
