import { describe, expect, it } from 'vitest'
import { listenBarState, listenBarTitle, parseListenBarState } from './listen-bar'

describe('listening calibration on the bar over the desktop lyrics', () => {
  it('carries the status of the 同步 tab and whether the song is being listened to', () => {
    expect(listenBarState({ text: 'what it found', action: 'again', canRun: true }, false))
      .toEqual({ action: 'again', text: 'what it found', canRun: true, listening: false })
    expect(listenBarState({ text: 'listening', action: 'again', canRun: false }, true).listening).toBe(true)
  })

  it('accepts a state from another window and nothing else', () => {
    const state = { action: 'again', text: 'what it found', canRun: true, listening: false }
    expect(parseListenBarState(state)).toEqual(state)
    expect(parseListenBarState({ ...state, extra: 1 })).toEqual(state)
    for (const value of [null, undefined, 'again', 3, [], {}, { ...state, canRun: 'yes' }, { ...state, action: 3 }, { ...state, listening: undefined }, { ...state, text: null }]) {
      expect(parseListenBarState(value)).toBeNull()
    }
  })

  it('cuts texts to what a tooltip holds', () => {
    const parsed = parseListenBarState({ action: 'a'.repeat(500), text: 't'.repeat(5000), canRun: false, listening: false })
    expect(parsed?.action.length).toBe(80)
    expect(parsed?.text.length).toBe(400)
  })

  it('names the button and says what listening last did', () => {
    expect(listenBarTitle({ action: 'again', text: 'what it found', canRun: true, listening: false })).toBe('again\nwhat it found')
    expect(listenBarTitle({ action: 'again', text: '', canRun: true, listening: false })).toBe('again')
  })
})
