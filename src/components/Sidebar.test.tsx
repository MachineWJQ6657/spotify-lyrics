import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Sidebar } from './Sidebar'

describe('navigation rail', () => {
  it('has four pages, each named in its button', () => {
    const html = renderToStaticMarkup(<Sidebar active="now" onChange={() => {}} />)
    expect(html.match(/class="nav-item/g)).toHaveLength(4)
    for (const name of ['正在播放', '查歌词', '歌词资料库', '设置']) expect(html).toContain(`title="${name}"`)
    expect(html).toMatch(/class="nav-item active" title="正在播放" aria-current="page"/)
  })

  it('marks the settings icon for each of the pages behind it', () => {
    for (const view of ['settings', 'sources', 'help'] as const) {
      expect(renderToStaticMarkup(<Sidebar active={view} onChange={() => {}} />)).toMatch(/class="nav-item active" title="设置"/)
    }
    expect(renderToStaticMarkup(<Sidebar active="library" onChange={() => {}} />)).toMatch(/class="nav-item " title="设置"/)
  })

  it('carries the mark of unread updates on the settings icon', () => {
    expect(renderToStaticMarkup(<Sidebar active="now" onChange={() => {}} news />)).toContain('nav-news')
    expect(renderToStaticMarkup(<Sidebar active="now" onChange={() => {}} />)).not.toContain('nav-news')
  })
})
