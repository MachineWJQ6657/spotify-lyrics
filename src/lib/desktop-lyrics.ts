import { useAppStore } from '../store/useAppStore'

/** Show or hide the desktop lyrics: the setting first, so every window agrees, then the window itself. */
export async function toggleDesktopLyrics() {
  const { settings, patchSettings } = useAppStore.getState()
  const visible = !settings.overlayVisible
  patchSettings({ overlayVisible: visible })
  await (visible ? window.syllable.overlay.show() : window.syllable.overlay.hide())
}
