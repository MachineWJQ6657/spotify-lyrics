import type { ListenStatus } from './listen-status'

/**
 * Listening calibration as the bar over the desktop lyrics shows it: one button, "立即重新校准".
 *
 * Listening runs in the main window, which also knows what it found for the song. The bar is another window with
 * neither; the main window sends it this (through the main process) whenever it changes.
 */
export interface ListenBarState {
  /** The button's name: "立即校准" before a song has a result, "立即重新校准" after. */
  action: string
  /** What listening did or is doing for the song, as on the 同步 tab. */
  text: string
  /** Whether pressing the button does anything now. */
  canRun: boolean
  /** The song is being listened to. */
  listening: boolean
}

/** The bar's width in DIP with every button on it (the unlocked bar: handle, three for the player, five more). */
export const OVERLAY_CONTROLS_WIDTH = 322

export function listenBarState(status: ListenStatus, listening: boolean): ListenBarState {
  return { action: status.action, text: status.text, canRun: status.canRun, listening }
}

/** What arrived from another window, or null when it is not a state. Texts are cut to what a tooltip holds. */
export function parseListenBarState(value: unknown): ListenBarState | null {
  if (!value || typeof value !== 'object') return null
  const state = value as Record<string, unknown>
  if (typeof state.action !== 'string' || typeof state.text !== 'string' || typeof state.canRun !== 'boolean' || typeof state.listening !== 'boolean') return null
  return { action: state.action.slice(0, 80), text: state.text.slice(0, 400), canRun: state.canRun, listening: state.listening }
}

/** The button's tooltip: its name, then what listening last did for the song. */
export function listenBarTitle(state: ListenBarState): string {
  return state.text ? `${state.action}\n${state.text}` : state.action
}
