import { memo } from 'react'
import { t } from '../lib/i18n'
import { Library, Music2, Search, Settings } from 'lucide-react'

export type AppView = 'now' | 'browse' | 'library' | 'sources' | 'settings' | 'help'
/** The three pages behind the settings icon; they share one row of tabs (App.tsx). */
export const SETTINGS_VIEWS: AppView[] = ['settings', 'sources', 'help']

/**
 * The navigation rail: one icon per page. Each button keeps its name as text
 * (read by screen readers, shown as a tooltip), only not drawn.
 */
export const Sidebar = memo(function Sidebar({ active, onChange, news = false }: { active: AppView; onChange(view: AppView): void
  /** An update the user has not read about yet: marks the settings icon; the list is on its help tab. */
  news?: boolean }) {
  const item = (view: AppView, label: string, icon: React.ReactNode, on = active === view, extra?: React.ReactNode) =>
    <button onClick={() => onChange(view)} className={`nav-item ${on ? 'active' : ''}`} title={label} aria-current={on ? 'page' : undefined}>{icon}<span>{label}</span>{extra}</button>
  return <aside className="sidebar">
    <nav>
      {item('now', t('正在播放'), <Music2 size={19} />)}
      {item('browse', t('查歌词'), <Search size={19} />)}
      {item('library', t('歌词资料库'), <Library size={19} />)}
    </nav>
    <div className="sidebar-spacer" />
    <nav>
      {item(news ? 'help' : 'settings', t('设置'), <Settings size={19} />, SETTINGS_VIEWS.includes(active),
        news && <i className="nav-news" title={t('有新的更新内容')} aria-label={t('有新的更新内容')} />)}
    </nav>
  </aside>
})
