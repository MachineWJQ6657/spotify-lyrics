import { memo, useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Cloud, Search } from 'lucide-react'
import type { LyricsDocument, LyricsSourceId } from '../types'
import { sourceOptions, translationOptions } from '../lib/lyrics-source'
import { t } from '../lib/i18n'
import { localizeLabel } from '../lib/source-label'

interface Props {
  document: LyricsDocument | null
  /** Text of the badge: the source on screen, or the lookup state. */
  label: string
  disabled?: boolean
  onSelect(source: LyricsSourceId | null): void
  /** Where the Chinese translation comes from; null = automatic. */
  onSelectTranslation(source: LyricsSourceId | null): void
  onSearch(): void
}

/** The header's source badge, opening a menu to pick which provider supplies the timed lyrics. */
export const SourceMenu = memo(function SourceMenu({ document, label, disabled = false, onSelect, onSelectTranslation, onSearch }: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false) } }
    window.addEventListener('mousedown', outside)
    window.addEventListener('keydown', escape, true)
    return () => { window.removeEventListener('mousedown', outside); window.removeEventListener('keydown', escape, true) }
  }, [open])
  // A new song closes the menu: its rows describe the previous one.
  useEffect(() => setOpen(false), [document?.trackId])
  const options = sourceOptions(document)
  const automatic = !document?.sourcePreference
  const choose = (source: LyricsSourceId | null) => { setOpen(false); onSelect(source) }
  const translations = translationOptions(document)
  const automaticTranslation = !document?.translationPreference
  const chooseTranslation = (source: LyricsSourceId | null) => { setOpen(false); onSelectTranslation(source) }
  // The originals of the providers say the same words; what differs is their timing. So the rows that choose among
  // them are folded away, and open by themselves only where a choice was made or could not be kept.
  const sourceChosen = Boolean(document?.sourcePreference && document.sourceChosenBy !== 'listening') || Boolean(document?.sourceUnavailable)
  const [showSources, setShowSources] = useState(sourceChosen)
  useEffect(() => { if (open) setShowSources(sourceChosen) }, [open, sourceChosen])
  return <div className="source-menu" ref={root}>
    <button type="button" className="source-badge" disabled={disabled} aria-haspopup="menu" aria-expanded={open}
      title={t('翻译和歌词的来源')} onClick={() => setOpen(value => !value)}>
      <Cloud size={13} /><em>{label}</em><ChevronDown size={12} />
    </button>
    {open && <div className="source-popover" role="menu" aria-label={t('歌词来源')}>
      {translations.length > 0 && <>
        <div className="source-popover-title">{t('中文翻译来源')}</div>
        <button type="button" role="menuitemradio" aria-checked={automaticTranslation} className={automaticTranslation ? 'chosen' : ''} onClick={() => chooseTranslation(null)}>
          <span><strong>{t('自动选择')}</strong><small>{t('优先用歌词来源自己的翻译，缺的行用其他来源补')}</small></span>{automaticTranslation && <Check size={14} />}
        </button>
        {translations.map(option => <button type="button" role="menuitemradio" aria-checked={option.chosen} key={option.id}
          className={option.chosen ? 'chosen' : ''} disabled={!option.available} onClick={() => chooseTranslation(option.id)}>
          <span><strong>{localizeLabel(option.label)}</strong><small>{!option.available ? t('没有这首歌的中文翻译') : option.lines != null ? `${t('{count} 行', { count: option.lines })}${option.inUse ? ` · ${t('正在使用')}` : ''}` : option.inUse ? t('正在使用') : t('只用这个来源的翻译')}</small></span>
          {option.chosen && <Check size={14} />}
        </button>)}
        {document?.translationUnavailable && <p className="source-popover-note">{t('所选来源没有这首歌的中文翻译，当前显示的是自动选择的结果。')}</p>}
      </>}
      <button type="button" className={`source-popover-fold${translations.length ? ' source-popover-second' : ''}`} aria-expanded={showSources} onClick={() => setShowSources(value => !value)}>
        <span><strong>{t('歌词时间轴来源')}</strong><small>{t('各来源的原文相同，时间可能略有不同')}</small></span><ChevronDown size={14} className={showSources ? 'turned' : ''} />
      </button>
      {showSources && <>
        <button type="button" role="menuitemradio" aria-checked={automatic} className={automatic ? 'chosen' : ''} onClick={() => choose(null)}>
          <span><strong>{t('自动选择')}</strong><small>{t('比较各来源后选最合适的')}</small></span>{automatic && <Check size={14} />}
        </button>
        {options.map(option => <button type="button" role="menuitemradio" aria-checked={option.chosen} key={option.id}
          className={option.chosen ? 'chosen' : ''} disabled={!option.available} onClick={() => choose(option.id)}>
          <span><strong>{localizeLabel(option.label)}</strong><small>{!option.available ? t('没有这首歌的同步歌词') : option.lines != null ? `${t('{count} 行', { count: option.lines })}${option.inUse ? ` · ${t('正在使用')}` : ''}${option.differs ? ` · ${t('内容与自动选择的不同')}` : ''}` : option.inUse ? t('正在使用') : t('点击查询')}</small></span>
          {option.chosen && <Check size={14} />}
        </button>)}
        {document?.sourceUnavailable && <p className="source-popover-note">{t('所选来源没有这首歌的同步歌词，当前显示的是自动选择的结果。')}</p>}
        {document?.sourcePreference && document.sourceChosenBy === 'listening' && <p className="source-popover-note listening">{t('听音校准发现原来的来源各句偏差不一致，改用了这个来源。')}</p>}
      </>}
      <button type="button" role="menuitem" className="source-popover-search" onClick={() => { setOpen(false); onSearch() }}><Search size={13} />{t('手动搜索其他版本…')}</button>
    </div>}
  </div>
})
