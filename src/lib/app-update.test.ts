import { describe, expect, it } from 'vitest'
import { updateStatusText, type AppUpdateState } from './app-update'

const state = (patch: Partial<AppUpdateState>): AppUpdateState => ({ supported: true, phase: 'idle', currentVersion: '0.5.1', ...patch })

describe('the line under 自动更新', () => {
  it('names the running version, and says it is the latest only after the releases were asked', () => {
    expect(updateStatusText(state({}))).toBe('当前版本 0.5.1')
    expect(updateStatusText(state({ checkedAtMs: 1 }))).toBe('当前版本 0.5.1，已是最新')
  })
  it('follows a fetch and says when the new version installs itself', () => {
    expect(updateStatusText(state({ phase: 'checking' }))).toBe('正在检查更新')
    expect(updateStatusText(state({ phase: 'downloading', version: '0.5.2', progress: .456 }))).toBe('正在下载 0.5.2：45%')
    expect(updateStatusText(state({ phase: 'ready', version: '0.5.2' }))).toBe('0.5.2 已下载，不在播放且主窗口关闭时自动安装')
  })
  it('says a failed check will be tried again, without the technical reason', () => {
    expect(updateStatusText(state({ phase: 'error', message: 'the release list answered 503' }))).toBe('检查更新失败，稍后会再试')
  })
})
