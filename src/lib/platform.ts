/**
 * What differs in the interface on a Mac. The page learns the system once, in src/main.tsx, which sets the class
 * `platform-darwin` on the document; outside a page (tests, the main process) nothing here says "Mac".
 */
export const onMac = () => typeof document !== 'undefined' && document.documentElement?.classList?.contains('platform-darwin') === true

/**
 * The names of the keys in a text. The shortcuts are registered as Command where Windows has Ctrl, and the key
 * Windows calls Alt is Option; a Mac shows both as their signs ("Ctrl+Alt+U" becomes "⌘+⌥+U").
 */
export function keyNames(text: string, mac = onMac()): string {
  return mac ? text.replace(/\bCtrl\b/g, '⌘').replace(/\bAlt\b/g, '⌥') : text
}

/** Whether the key that goes with a shortcut's letter is held: Ctrl, and on a Mac Command as well. */
export function commandKeyHeld(event: { ctrlKey: boolean; metaKey: boolean }, mac = onMac()): boolean {
  return mac ? event.metaKey || event.ctrlKey : event.ctrlKey
}
