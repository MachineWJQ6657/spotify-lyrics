// Checks the overlay's row colours on the ISOLATED test instance: the defaults,
// a colour chosen for one row arriving in the overlay window, the other rows
// staying as they were, and "restore defaults". It works through the settings
// panel (the overlay window only hears of settings changed there) and leaves
// the test profile as it found it: the colours it had are put back, and the
// panel tab. Needs a song with lyrics on screen; the player is not touched.
//
// A row that is not on screen cannot be checked (kana and romaji need a
// Japanese song, the translation a song that has one, the next line its
// switch, the sung words lyrics timed word by word). The last line names the
// rows that were not checked; with --strict a missing kana, romaji,
// translation or next-line row fails the run.
//
//   bash scripts/qa/launch-test-instance.sh
//   node scripts/qa/verify-overlay-colors.mjs [--strict] [screenshot prefix]
//   bash scripts/qa/quit-test-instance.sh
import fs from 'node:fs'
const strict = process.argv.includes('--strict')
const shots = process.argv.slice(2).find(item => !item.startsWith('--'))
const targets = await (await fetch('http://127.0.0.1:9333/json')).json()
const connect = async suffix => {
  const target = targets.find(item => item.type === 'page' && item.url.endsWith(suffix))
  if (!target) { console.error(`window not found: ${suffix}`); process.exit(1) }
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise(resolve => ws.addEventListener('open', resolve, { once: true }))
  let id = 0
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id
    const onMessage = event => {
      const message = JSON.parse(event.data)
      if (message.id !== requestId) return
      ws.removeEventListener('message', onMessage)
      message.error ? reject(new Error(message.error.message)) : resolve(message.result)
    }
    ws.addEventListener('message', onMessage)
    ws.send(JSON.stringify({ id: requestId, method, params }))
  })
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'evaluation failed')
    return result.result.value
  }
  const shot = async name => {
    if (!shots) return
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(`${shots}-${name}.png`, Buffer.from(data, 'base64'))
  }
  return { evaluate, shot, close: () => ws.close() }
}
const main = await connect('index.html')
const overlay = await connect('#/overlay')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const failures = []
const check = (name, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` | ${JSON.stringify(detail)}`}`); if (!ok) failures.push(name) }

// The colour each overlay row is painted in, by row.
const painted = () => overlay.evaluate(`(() => {
  const color = selector => { const element = document.querySelector(selector); return element ? getComputedStyle(element).color : null }
  return { original: color('.overlay-primary.karaoke-line'), sung: color('.overlay-primary.karaoke-line span.sung'), kana: color('.overlay-secondary.kana'), romaji: color('.overlay-secondary.romanization'), translation: color('.overlay-secondary.translation'), next: color('.overlay-secondary.next-line') }
})()`)
// The swatches of the settings panel: colour and code per row, in order.
const swatches = () => main.evaluate(`[...document.querySelectorAll('.color-row')].map(row => [row.querySelector('input').value, row.querySelector('code').textContent])`)
const choose = (index, value) => main.evaluate(`(() => {
  const input = document.querySelectorAll('.color-row input')[${index}]
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)})
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return true
})()`)
const saved = () => main.evaluate(`JSON.stringify(JSON.parse(localStorage.getItem('syllable-preferences')).state.settings.overlayColors ?? null)`)
const clickPanel = text => main.evaluate(`(() => { const button = [...document.querySelectorAll('.settings-panel button')].find(item => item.textContent.trim() === ${JSON.stringify(text)}); button?.click(); return Boolean(button) })()`)
const rgb = hex => `rgb(${[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`
const WHITE = 'rgb(255, 255, 255)', READING = 'rgb(184, 245, 204)', GREEN = 'rgb(30, 215, 96)'
const ROWS = ['original', 'sung', 'kana', 'romaji', 'translation', 'next']
// With "colour from the cover" on and a cover that has a colour, the reading rows and the sung words are in it (0.4.97).
const accent = (await overlay.evaluate(`getComputedStyle(document.querySelector('.overlay-shell')).getPropertyValue('--overlay-accent').trim()`)) || ''
if (accent) console.log(`     the playing song's cover colour: ${accent}`)
const DEFAULTS = accent
  ? { original: WHITE, sung: rgb(accent), kana: rgb(accent), romaji: rgb(accent), translation: WHITE, next: WHITE }
  : { original: WHITE, sung: GREEN, kana: READING, romaji: READING, translation: WHITE, next: WHITE }
const followsCover = await main.evaluate(`JSON.parse(localStorage.getItem('syllable-preferences')).state.settings.overlayCoverTint !== false`)
const coverSwatch = fallback => followsCover ? [accent || fallback, '跟随封面'] : [fallback, fallback.toUpperCase()]
// A row on screen has the expected colour; one that is not on screen is noted, never counted as right.
const unchecked = new Set()
const rowsAre = (seen, expected) => ROWS.every(row => { if (seen[row] === null) { unchecked.add(row); return true } return seen[row] === expected[row] })

const coloursBefore = JSON.parse(await saved())
const tabBefore = await main.evaluate(`document.querySelector('.panel-tabs [aria-selected="true"]')?.textContent.trim() ?? null`)
const overlayTab = await main.evaluate(`[...document.querySelectorAll('.panel-tabs button')][2]?.textContent.trim() ?? null`)
try {
  check('the overlay tab opens', overlayTab ? await clickPanel(overlayTab) : false, overlayTab)
  await wait(400)
  // Colours the test profile already had are put aside (and put back at the end).
  if (coloursBefore) { await main.evaluate(`document.querySelector('.label-action')?.click()`); await wait(500) }
  const before = await swatches()
  check('six rows, each with its default colour', JSON.stringify(before) === JSON.stringify([['#ffffff', '#FFFFFF'], coverSwatch('#1ed760'), coverSwatch('#b8f5cc'), coverSwatch('#b8f5cc'), ['#ffffff', '#FFFFFF'], ['#ffffff', '#FFFFFF']]), before)
  check('nothing to restore yet', await main.evaluate(`document.querySelector('.label-action')?.disabled === true`))
  const start = await painted()
  check('the original is on screen', start.original !== null, start)
  check('the overlay paints the defaults', rowsAre(start, DEFAULTS), start)
  await main.shot('1-defaults')

  // One row gets a colour: the original.
  await choose(0, '#ffd166'); await wait(700)
  const one = await painted()
  check('the chosen colour reaches the overlay', one.original === rgb('#ffd166'), one)
  check('the other rows keep their colours', ROWS.every(row => row === 'original' || one[row] === start[row]), one)
  check('only that row is saved', await saved() === JSON.stringify({ original: '#ffd166' }), await saved())
  check('restore is offered', await main.evaluate(`document.querySelector('.label-action')?.disabled === false`))

  // Every row a colour of its own.
  const palette = ['#ffd166', '#ffffff', '#ff9ecd', '#80c8ff', '#c8f08a', '#d0b3ff']
  for (let index = 1; index < palette.length; index += 1) { await choose(index, palette[index]); await wait(250) }
  await wait(500)
  const all = await painted()
  check('each row shown is in its own colour', rowsAre(all, Object.fromEntries(ROWS.map((row, index) => [row, rgb(palette[index])]))), all)
  check('the sung words can be white', JSON.parse(await saved()).sung === '#ffffff', await saved())
  check('the swatches show the choices', JSON.stringify((await swatches()).map(item => item[0])) === JSON.stringify(palette), await swatches())
  await main.shot('2-chosen'); await overlay.shot('2-overlay-chosen')

  // A row put back on its default colour is forgotten.
  await choose(0, '#ffffff'); await wait(500)
  check('a row back on its default is no longer saved', !JSON.parse(await saved()).original, await saved())

  // A colour dragged in the picker reports every pointer move: the settings are
  // written a few times, not every time, and the last colour is the one kept.
  const dragged = await main.evaluate(`(async () => {
    const input = document.querySelectorAll('.color-row input')[0]
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const write = Storage.prototype.setItem
    const step = at => '#ff' + (16 + at * 9).toString(16).padStart(2, '0') + '66'
    let writes = 0
    Storage.prototype.setItem = function (...values) { writes += 1; return write.apply(this, values) }
    try {
      for (let at = 0; at < 24; at += 1) {
        set.call(input, step(at))
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise(resolve => setTimeout(resolve, 8))
      }
      const shownWhileDragging = document.querySelectorAll('.color-row input')[0].value
      await new Promise(resolve => setTimeout(resolve, 300))
      return { writes, shownWhileDragging, last: step(23) }
    } finally { Storage.prototype.setItem = write }
  })()`)
  check('a dragged colour: the swatch follows every move', dragged.shownWhileDragging === dragged.last, dragged)
  check('a dragged colour: few writes of the settings', dragged.writes >= 1 && dragged.writes <= 8, dragged)
  check('a dragged colour: the last one is kept', JSON.parse(await saved()).original === dragged.last, await saved())
  await wait(300)
  check('a dragged colour: the last one reaches the overlay', (await painted()).original === rgb(dragged.last), await painted())
} finally {
  // Always back to the defaults, whatever failed above.
  await main.evaluate(`document.querySelector('.label-action')?.click()`)
  await wait(700)
  const end = await painted()
  check('restore defaults: the overlay is back to its colours', rowsAre(end, DEFAULTS), end)
  check('restore defaults: nothing is saved', await saved() === 'null', await saved())
  check('restore defaults: nothing left to restore', await main.evaluate(`document.querySelector('.label-action')?.disabled === true`))
  await overlay.shot('3-overlay-restored')
  // The colours the test profile had before the run.
  if (coloursBefore) {
    for (const [index, row] of ROWS.entries()) if (coloursBefore[row]) { await choose(index, coloursBefore[row]); await wait(250) }
    check('the colours found at the start are back', await saved() === JSON.stringify(coloursBefore), await saved())
  }
  if (tabBefore) await clickPanel(tabBefore)
  main.close(); overlay.close()
}
const missing = [...unchecked]
if (strict) check('every row was on screen', missing.every(row => row === 'sung'), missing)
if (missing.length) console.log(`not on screen, not checked: ${missing.join(', ')}`)
console.log(failures.length ? `overlay colour checks FAILED: ${failures.join(', ')}` : 'overlay colour checks passed')
process.exit(failures.length ? 1 : 0)
