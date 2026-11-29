import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PlayerBar } from './PlayerBar'

it('has the switch of the desktop lyrics in the player bar, saying which way it is', () => {
  const html = renderToStaticMarkup(<PlayerBar playback={null} position={0} demoMode={false} />)
  expect(html).toMatch(/class="bar-overlay" title="(隐藏|显示)桌面歌词"><span>桌面歌词<\/span><button aria-label="桌面歌词" aria-pressed="(true|false)" class="switch/)
  // The switch and the tooltip agree.
  expect(/title="隐藏桌面歌词"/.test(html)).toBe(/aria-pressed="true" class="switch on"/.test(html))
})
