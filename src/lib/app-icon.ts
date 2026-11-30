/**
 * The app's icon: three lyric lines set as an S on a rounded tile, in three colourings the user chooses between
 * (settings.appIcon). scripts/generate-icon.ps1 draws the files with these same colours.
 */
export const APP_ICONS = ['dark', 'light', 'green'] as const
export type AppIcon = typeof APP_ICONS[number]

/** The dark tile unless one of the others was chosen. */
export function appIconOf(value: unknown): AppIcon {
  return value === 'light' || value === 'green' ? value : 'dark'
}

/** The icon's file in build/ and in the packaged resources. */
export function appIconFile(icon: AppIcon, extension: 'ico' | 'png') {
  return `${icon === 'dark' ? 'icon' : `icon-${icon}`}.${extension}`
}

export interface AppIconTones {
  tileFrom: string; tileTo: string
  /** The tile's inner outline; none on the green tile. */
  edge?: string; edgeOpacity?: number
  /** The lines already sung. */
  sung: string
  /** The part of the middle line not sung yet. */
  rest: string
  /** The line to come. */
  next: string; nextOpacity: number
}

export const APP_ICON_TONES: Record<AppIcon, AppIconTones> = {
  dark: { tileFrom: '#33473b', tileTo: '#121a15', edge: '#ffffff', edgeOpacity: .13, sung: '#1ed760', rest: '#f4f7f5', next: '#ffffff', nextOpacity: .3 },
  light: { tileFrom: '#ffffff', tileTo: '#e2e9e5', edge: '#0b1f14', edgeOpacity: .14, sung: '#17c556', rest: '#18221d', next: '#18221d', nextOpacity: .235 },
  green: { tileFrom: '#3be27a', tileTo: '#12b24a', sung: '#06140b', rest: '#ffffff', next: '#06140b', nextOpacity: .28 }
}
