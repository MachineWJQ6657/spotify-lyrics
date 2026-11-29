/**
 * Hands values on at most once per `ms`: the first at once, then the latest
 * one when the time is up. The last value is always handed on.
 *
 * For a control that reports every pointer move (a colour being dragged in the
 * picker), where each value handed on writes the settings and redraws windows.
 */
export function trailingThrottle<T>(send: (value: T) => void, ms: number) {
  let sentAt = -Infinity
  let timer: ReturnType<typeof setTimeout> | undefined
  let waiting: { value: T } | undefined
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (!waiting) return
    const { value } = waiting
    waiting = undefined
    sentAt = Date.now()
    send(value)
  }
  return {
    push(value: T) {
      waiting = { value }
      const wait = sentAt + ms - Date.now()
      if (wait <= 0) flush()
      else if (timer === undefined) timer = setTimeout(flush, wait)
    },
    /** Hands on a value that is still waiting, now. */
    flush,
    /** Whether a value is waiting for its turn. */
    pending: () => waiting !== undefined
  }
}
