import { describe, expect, it } from 'vitest'
import { commandKeyHeld, keyNames, onMac } from './platform'

describe('what differs on a Mac', () => {
  it('is nothing outside a page that was marked as a Mac', () => {
    expect(onMac()).toBe(false)
    expect(keyNames('Ctrl+Alt+U')).toBe('Ctrl+Alt+U')
  })
  it('names the keys by their signs on a Mac, and only whole key names', () => {
    expect(keyNames('Ctrl+Alt+U', true)).toBe('⌘+⌥+U')
    expect(keyNames('Ctrl + F', true)).toBe('⌘ + F')
    expect(keyNames('解锁（Ctrl+Alt+M）', true)).toBe('解锁（⌘+⌥+M）')
    expect(keyNames('Alternative Controls', true)).toBe('Alternative Controls')
    expect(keyNames('Ctrl+Alt+U', false)).toBe('Ctrl+Alt+U')
  })
  it('takes Command for Ctrl on a Mac only', () => {
    expect(commandKeyHeld({ ctrlKey: false, metaKey: true }, true)).toBe(true)
    expect(commandKeyHeld({ ctrlKey: true, metaKey: false }, true)).toBe(true)
    expect(commandKeyHeld({ ctrlKey: false, metaKey: true }, false)).toBe(false)
    expect(commandKeyHeld({ ctrlKey: true, metaKey: false }, false)).toBe(true)
  })
})
