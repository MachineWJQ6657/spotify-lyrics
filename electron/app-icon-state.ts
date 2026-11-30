import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { appIconOf, type AppIcon } from '../src/lib/app-icon'

/**
 * The icon the user chose, kept in a file of the main process: the window and the tray are made before any window
 * has loaded its settings, and should come up with the chosen icon rather than change to it.
 */
export function parseAppIcon(raw: string): AppIcon {
  try { return appIconOf((JSON.parse(raw) as { icon?: unknown } | null)?.icon) } catch { return 'dark' }
}

export function readAppIcon(file: string): AppIcon {
  try { return parseAppIcon(readFileSync(file, 'utf8')) } catch { return 'dark' }
}

export async function writeAppIcon(file: string, icon: AppIcon) {
  try {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(`${file}.tmp`, JSON.stringify({ icon }), 'utf8')
    await rename(`${file}.tmp`, file)
  } catch { /* The choice still holds for this run; the settings of the window bring it back on the next. */ }
}
