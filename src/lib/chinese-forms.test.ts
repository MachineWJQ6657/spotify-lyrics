import { describe, expect, it } from 'vitest'
import { simplifiedForm } from './chinese-forms'
import { SIMPLIFIED_FORMS, TRADITIONAL_FORMS } from './chinese-forms-table'
import { weightedScore } from '../../electron/lyrics-provider'

describe('names in traditional and in simplified Chinese', () => {
  it('writes traditional characters the simplified way and leaves everything else alone', () => {
    expect(simplifiedForm('周杰倫')).toBe('周杰伦')
    expect(simplifiedForm('陳奕迅')).toBe('陈奕迅')
    expect(simplifiedForm('張國榮 - 當年情 (Live)')).toBe('张国荣 - 当年情 (Live)')
    expect(simplifiedForm('周杰伦')).toBe('周杰伦')
    expect(simplifiedForm('Plain Latin, かな and 한글')).toBe('Plain Latin, かな and 한글')
    expect(simplifiedForm('')).toBe('')
  })

  it('brings the characters with several simplified forms and the older variants to one form on both sides', () => {
    for (const [traditional, simplified] of [['後來', '后来'], ['乾杯', '干杯'], ['什麼', '什么'], ['為什麽', '为什么'], ['鍾無艷', '钟无艳'], ['高峯', '高峰']]) {
      expect(simplifiedForm(traditional)).toBe(simplifiedForm(simplified))
    }
  })

  it('has a table whose two halves run in step, with no character on both sides', () => {
    const traditional = [...TRADITIONAL_FORMS]
    const simplified = [...SIMPLIFIED_FORMS]
    expect(traditional.length).toBe(simplified.length)
    expect(traditional.length).toBeGreaterThan(2000)
    expect(new Set(traditional).size).toBe(traditional.length)
    const written = new Set(simplified)
    expect(traditional.filter(character => written.has(character))).toEqual([])
  })

  it('lets a song listed in simplified characters match the one Spotify shows in traditional ones', () => {
    const query = { track: '聽見下雨的聲音', artist: '周杰倫', album: '哎呦，不錯哦', durationMs: 279_000 }
    const folded = { ...query, track: simplifiedForm(query.track), artist: simplifiedForm(query.artist), album: simplifiedForm(query.album) }
    // The scorer writes both sides one way itself (0.5.6); a caller that has done so already gets the same answer.
    expect(weightedScore('听见下雨的声音', '周杰伦', 279_000, query, true, '哎呦，不错哦')).toBe(100)
    expect(weightedScore('听见下雨的声音', '周杰伦', 279_000, folded, true, '哎呦，不错哦')).toBe(100)
    // Another singer stays another singer, and another title another title.
    expect(weightedScore('听见下雨的声音', '魏如昀', 279_000, folded, true, '哎呦，不错哦')).toBe(0)
    expect(weightedScore('手写的从前', '周杰伦', 279_000, folded, true, '哎呦，不错哦')).toBeLessThan(58)
  })
})
