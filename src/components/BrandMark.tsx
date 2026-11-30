import { useId } from 'react'
import { useAppStore } from '../store/useAppStore'
import { APP_ICON_TONES, appIconOf, type AppIcon } from '../lib/app-icon'

type BrandMarkProps = {
  size?: number
  className?: string
  title?: string
  /** One colouring by name (the choices on the settings page); the chosen one otherwise. */
  icon?: AppIcon
}

/**
 * Syllable's mark: three lyric lines set as an S on a rounded tile. The first has been sung, the second is half
 * sung, the third is still to come. The same drawing as the app's icon (scripts/generate-icon.ps1).
 */
export function BrandMark({ size = 24, className, title, icon }: BrandMarkProps) {
  const chosen = useAppStore(state => state.settings.appIcon)
  const tones = APP_ICON_TONES[icon ?? appIconOf(chosen)]
  const gradient = `brand-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  return <svg
    className={className}
    width={size}
    height={size}
    viewBox="0 0 256 256"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    role={title ? 'img' : undefined}
    aria-hidden={title ? undefined : true}
    aria-label={title}
    focusable="false"
  >
    {title && <title>{title}</title>}
    <defs><linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={tones.tileFrom} /><stop offset="1" stopColor={tones.tileTo} /></linearGradient></defs>
    <rect x="12" y="12" width="232" height="232" rx="58" fill={`url(#${gradient})`} />
    {tones.edge && <rect x="13.5" y="13.5" width="229" height="229" rx="56.5" stroke={tones.edge} strokeOpacity={tones.edgeOpacity} strokeWidth="3" />}
    <rect x="94" y="42" width="116" height="48" rx="24" fill={tones.sung} />
    <rect x="46" y="104" width="164" height="48" rx="24" fill={tones.rest} />
    <rect x="46" y="104" width="92" height="48" rx="24" fill={tones.sung} />
    <rect x="46" y="166" width="116" height="48" rx="24" fill={tones.next} fillOpacity={tones.nextOpacity} />
  </svg>
}
