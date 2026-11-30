import { t } from './i18n'

/** What the main process reports about keeping the installed app up to date (electron/app-updater.ts). */
export interface AppUpdateState {
  supported: boolean
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'error'
  currentVersion: string
  version?: string
  progress?: number
  checkedAtMs?: number
  message?: string
}

/** The line under "自动更新" on the settings page. */
export function updateStatusText(state: AppUpdateState): string {
  if (state.phase === 'checking') return t('正在检查更新')
  if (state.phase === 'downloading') return t('正在下载 {version}：{percent}%', { version: state.version ?? '', percent: Math.floor((state.progress ?? 0) * 100) })
  if (state.phase === 'ready') return t('{version} 已下载，不在播放且主窗口关闭时自动安装', { version: state.version ?? '' })
  if (state.phase === 'error') return t('检查更新失败，稍后会再试')
  return state.checkedAtMs ? t('当前版本 {version}，已是最新', { version: state.currentVersion }) : t('当前版本 {version}', { version: state.currentVersion })
}
