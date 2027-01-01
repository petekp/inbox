import { $, btn, DATA, el, shownValues, stateOf } from './workspace.js'
import { Box } from './box.js'
import { toFile } from './source.js'

let pending, timer, active, original, edited
const keyOf = values => JSON.stringify(toFile(values, DATA.sources, DATA.base))
const source = keyOf({})

function show(frame) {
  const { preview, image, status, retry, difference, layer } = active
  const { info } = frame
  const pixelSize = frame.image.naturalWidth + ' × ' + frame.image.naturalHeight
  const sameSize =
    original &&
    original.image.naturalWidth === frame.image.naturalWidth &&
    original.image.naturalHeight === frame.image.naturalHeight
  const comparable =
    frame !== original &&
    sameSize &&
    original.info.app === info.app &&
    original.info.scale === info.scale &&
    original.info.os === info.os &&
    original.info.font === info.font
  difference.hidden = !comparable
  difference.setAttribute('aria-pressed', String(comparable && active.diff))
  const width = frame.image.naturalWidth / devicePixelRatio + 'px'
  frame.image.style.width = width
  image.replaceChildren(frame.image)
  if (comparable && active.diff) {
    original.image.style.width = width
    image.append(original.image)
  }
  image.hidden = false
  preview.hidden = true
  retry.textContent = 'Refresh'
  retry.hidden = false
  const view = comparable && active.diff ? 'Difference' : frame === original ? 'Original' : 'Edited'
  status.textContent = 'Native · ' + view + ' · ' + pixelSize
  layer.title = [
    'Claude ' + info.app,
    info.os,
    info.font,
    info.scale + '× · Dark',
    DATA.base.replace(':', ' · '),
    'Captured ' + frame.time.toLocaleTimeString(),
  ].join('\n')
}

async function capture(key) {
  const response = await fetch(location.pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: key,
  })
  const result = await response.json()
  if (result.stale) {
    original = null
    edited = null
  }
  if (!response.ok) throw Error(result.error)
  if (result.base !== DATA.base || key !== keyOf(result.values))
    throw Error('This capture belongs to a different design.')
  const image = new Image()
  image.src = 'data:image/png;base64,' + result.png
  image.alt = 'Asks in Claude desktop'
  await image.decode()
  return { image, key, info: result.info, time: new Date() }
}

async function run() {
  if (!active || pending || !active.ready) return
  const key = active.key
  pending = key
  active.ready = false
  try {
    const frame = await capture(key)
    if (active?.key !== key) return
    if (key === source) original = frame
    else edited = frame
    active.ready = false
    show(frame)
  } catch (error) {
    if (active?.key !== key) return
    active.status.textContent = 'Simulation · ' + error.message
    active.retry.textContent = 'Retry'
    active.retry.hidden = false
    active.ready = false
  } finally {
    pending = null
    if (active?.ready) run()
  }
}

export function updateDesktop() {
  if (!active) return
  clearTimeout(timer)
  const key = keyOf(shownValues())
  active.key = key
  active.ready = false
  const frame = key === source ? original : edited
  if (frame?.key === key) return show(frame)
  active.image.hidden = true
  active.preview.hidden = false
  active.retry.hidden = true
  active.difference.hidden = true
  active.layer.title = ''
  active.status.textContent = 'Simulation · Capturing Asks…'
  timer = setTimeout(() => {
    active.ready = true
    run()
  }, 500)
}

export function leaveDesktop() {
  clearTimeout(timer)
  active = null
}

export function drawDesktop() {
  const status = el('span', { role: 'status' })
  const retry = btn('Refresh', () => {
    if (active.key === source) original = null
    else edited = null
    updateDesktop()
  })
  const difference = btn('Difference', () => {
    active.diff = !active.diff
    updateDesktop()
  })
  const preview = new Box('desktop', stateOf('asks'), { zoom: 1 }).el
  preview.inert = true
  const image = el('div', { className: 'desktopPixels' })
  const layer = el('div', { className: 'desktopPane' }, preview, image)
  active = { preview, image, status, retry, difference, layer }
  $('#stage').append(layer)
  $('#bar').append(status, difference, retry)
  updateDesktop()
}
