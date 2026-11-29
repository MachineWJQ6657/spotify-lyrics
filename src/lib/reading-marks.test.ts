import { describe, expect, it } from 'vitest'
import { kanaOfMarked, READING_CLOSE, READING_MID, READING_OPEN, rubyOfMarked, textOfMarked } from './reading-marks'

const mark = (text: string, reading: string) => `${READING_OPEN}${text}${READING_MID}${reading}${READING_CLOSE}`

describe('a line with its readings marked on the kanji', () => {
  const line = `${mark('駅', 'えき')}まで${mark('歩', 'ある')}いて${mark('行', 'い')}く Love`

  it('gives the line in kana and the line as written', () => {
    expect(kanaOfMarked(line)).toBe('えきまであるいていく Love')
    expect(textOfMarked(line)).toBe('駅まで歩いて行く Love')
  })

  it('gives the stretches furigana is drawn from, in order', () => {
    expect(rubyOfMarked(line)).toEqual([
      { text: '駅', reading: 'えき' }, { text: 'まで' }, { text: '歩', reading: 'ある' }, { text: 'いて' }, { text: '行', reading: 'い' }, { text: 'く Love' }
    ])
    expect(rubyOfMarked(`ねえ${mark('君', 'きみ')}`)).toEqual([{ text: 'ねえ' }, { text: '君', reading: 'きみ' }])
  })

  it('leaves a line without marks as it is', () => {
    expect(kanaOfMarked('ねえ ねえ')).toBe('ねえ ねえ')
    expect(textOfMarked('ねえ ねえ')).toBe('ねえ ねえ')
    expect(rubyOfMarked('ねえ ねえ')).toEqual([{ text: 'ねえ ねえ' }])
    expect(rubyOfMarked('')).toEqual([])
  })

  it('keeps kanji whose mark holds no reading as plain text', () => {
    expect(rubyOfMarked(mark('黄昏', ''))).toEqual([{ text: '黄昏' }])
    expect(kanaOfMarked(mark('黄昏', ''))).toBe('')
  })
})
