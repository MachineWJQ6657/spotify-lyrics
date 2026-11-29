// Checks on the ISOLATED test instance what listening calibration does when the
// crossfade setting changes in the middle of a song (src/lib/listen-verification.ts).
// It touches nothing of the player: the change is announced through the QA hook, and
// the results are either really listened to (when music is playing) or given through
// the hook. What it leaves in the test profile is what a real play would leave.
//
//   node scripts/qa/verify-play-check.mjs
const targets = await (await fetch('http://127.0.0.1:9333/json')).json()
const target = targets.find(t => t.type === 'page' && t.url.endsWith('index.html'))
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise(resolve => ws.addEventListener('open', resolve, { once: true }))
let id = 0
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const requestId = ++id
  const on = event => { const m = JSON.parse(event.data); if (m.id !== requestId) return; ws.removeEventListener('message', on); m.error ? reject(new Error(m.error.message)) : resolve(m.result) }
  ws.addEventListener('message', on)
  ws.send(JSON.stringify({ id: requestId, method, params }))
})
const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const failures = []
const check = (label, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` | ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); if (!ok) failures.push(label) }
const state = async () => JSON.parse(await evaluate('JSON.stringify(window.__syllableListenQa?.state() ?? null)'))
const brief = s => ({ decision: s.decision.reason ?? 'listen', saved: s.saved && { state: s.saved.state, offsetMs: s.saved.offsetMs, under: s.saved.measuredUnder, also: s.saved.conditions, pending: s.saved.pending, by: s.saved.byCondition }, playOffset: s.playOffset, conditions: s.conditions, fadeChangedAt: s.play?.fadeChangedAt })
const listening = () => evaluate(`Boolean(document.querySelector('.timing-chip.tone-listening'))`)

await send('Page.enable')
await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__syllableQa = true' })
await send('Page.reload')
let start = null
for (let n = 0; n < 60; n++) {
  await wait(500)
  start = await state().catch(() => null)
  if (start?.trackId && start.revision !== null && start.play) break
}
check('a song with lyrics is on screen', Boolean(start?.trackId && start.play), start && brief(start))
if (!start?.trackId) { ws.close(); process.exit(1) }
const playing = await evaluate(`document.querySelector('.play-button')?.title === '暂停'`)
console.log(`     playing: ${playing}; conditions of this play: ${start.conditions}`)

// 1. Let whatever the reload started finish (a first measurement, or the check of conditions not heard under before).
const settle = async label => {
  for (let n = 0; n < 240; n++) {
    const now = await state()
    if (!(await listening()) && now.decision.reason) return now
    await wait(500)
  }
  check(`${label}: listening came to an end`, false)
  return state()
}
let now = await settle('after the reload')
console.log('     settled:', JSON.stringify(brief(now)))
const measurable = now.saved?.state === 'decided'
if (!measurable) {
  console.log('     this song has no decided measurement in the test profile: nothing to check against')
  ws.close(); process.exit(failures.length ? 1 : 0)
}
check('a measured song is not listened to again in the same play', now.decision.reason === 'already-measured', now.decision)
const savedBefore = JSON.stringify(now.saved)

// 2. The crossfade setting changes in the middle of the song.
check('the change is announced', await evaluate('window.__syllableListenQa.fadeChanged()'))
await wait(600)
const after = await state()
check('the play is marked', after.play.fadeChangedAt > 0, brief(after))
if (playing) {
  check('the song is listened to again', !after.decision.reason || await listening(), after.decision.reason ?? 'listening')
  now = await settle('after the change')
  console.log('     heard again:', JSON.stringify(brief(now)))
  check('what was saved for the song is untouched', JSON.stringify(now.saved) === savedBefore)
  check('the play agrees with the saved calibration (the clock did not really change)', now.playOffset === null, now.playOffset)
  check('and is not listened to a third time', now.decision.reason === 'already-measured', now.decision)
}

// 3. A play that measures 4.2 s off after such a change (given through the hook, as on 2026-11-22).
check('the change is announced again', await evaluate('window.__syllableListenQa.fadeChanged()'))
await wait(300)
const off = now.saved.offsetMs + 4200
check('a result is given', await evaluate(`window.__syllableListenQa.verdict('decided', ${off})`))
await wait(700)
now = await state()
console.log('     after a play 4.2 s off:', JSON.stringify(brief(now)))
check('this play follows what was heard', now.playOffset?.offsetMs === off && now.playOffset.because === 'fade-changed', now.playOffset)
check('what was saved for the song is untouched', JSON.stringify(now.saved) === savedBefore)
const shownChip = await evaluate(`document.querySelector('.timing-chip')?.textContent ?? ''`)
check('the header names the offset in use', shownChip.includes((Math.abs(off) / 1000).toFixed(2)), shownChip)
const saved = JSON.parse(await evaluate(`JSON.stringify(JSON.parse(localStorage.getItem('syllable-preferences')).state.library?.[${JSON.stringify(now.trackId)}] ?? null)`))
check('the saved copy of the song has no trace of it', saved !== null && saved.playOffset === undefined && saved.listenedOffset?.offsetMs === now.saved.offsetMs, saved && { playOffset: saved.playOffset, offsetMs: saved.listenedOffset?.offsetMs })

// 4. The same play heard once more, in agreement: back to the song's own calibration.
await evaluate('window.__syllableListenQa.fadeChanged()')
await wait(300)
await evaluate(`window.__syllableListenQa.verdict('decided', ${now.saved.offsetMs + 60})`)
await wait(700)
now = await state()
check('a play that agrees again uses the saved calibration', now.playOffset === null && JSON.stringify(now.saved) === savedBefore, brief(now))

// Leave the window as an ordinary one (the hooks go with the reload).
await send('Page.reload')
ws.close()
console.log(failures.length ? `play check FAILED: ${failures.join(', ')}` : 'play check passed')
process.exit(failures.length ? 1 : 0)
