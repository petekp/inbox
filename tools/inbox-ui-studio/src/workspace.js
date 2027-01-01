import { LIVE } from '../preview/cell.js'
import { STATES } from '../preview/states.js'
import { defaults, known } from '../preview/host.js'
import { describeSetting } from './controls.js'
const DATA = JSON.parse(document.getElementById('data').textContent)
const $ = s => document.querySelector(s)
const el = (tag, props = {}, ...kids) => {
  const d = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) k in d ? (d[k] = v) : d.setAttribute(k, v)
  d.append(...kids)
  return d
}

const page = {
  version: 'apps',
  compare: 'scene',
  values: {},
  conflicts: {},
  isBefore: false,
  mode: 'dark',
  scale: 'fit',
  state: 'asks',
  isWholePart: false,
  apps: [...LIVE],
  includeStill: true,
  app: 'herdr',
  focused: false,
  compareScale: 'fit',
  move: 'answer',
  t: 160,
  speed: 1,
  picked: null,
}
const stateOf = id => STATES.find(s => s.id === id)
const say = text => {
  const output = $('#share').open ? $('#dialogResult') : $('#say')
  output.textContent = text
  clearTimeout(say.t)
  if (text)
    say.t = setTimeout(() => {
      output.textContent = ''
    }, 6000)
}
const shownValues = () => (page.isBefore ? {} : page.values)

const literal = key => {
  const t = DATA.sources[key]?.text
  return t === undefined ? undefined : /^['"]#/.test(t) ? t.slice(1, -1) : Number(t)
}
const now = key => page.values[key] ?? defaults.get(key) ?? known.get(key) ?? literal(key)
const original = key => known.get(key) ?? literal(key)
const show = v => (typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v))

const settings = new Map(Object.entries(DATA.sources).map(([key, source]) => [key, describeSetting(key, source)]))
const named = key => settings.get(key)
const plainName = key => named(key)?.name ?? key

export { DATA, settings, $, el, page, stateOf, say, shownValues, now, original, show, named, plainName }
export function btn(text, onclick, props = {}) {
  return el('button', { type: 'button', onclick, ...props }, text)
}
export function picker(label, options, value, onchange, title = label) {
  const select = el(
    'select',
    { 'aria-label': label, title, onchange: e => onchange(e.target.value) },
    ...options.map(([id, name]) => el('option', { value: id, selected: String(id) === String(value) }, name)),
  )
  return el('span', { className: 'picker' }, select, actionIcon('down'))
}
export function canvasWidth() {
  const stage = $('#stage')
  const style = getComputedStyle(stage)
  return stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
}

const paths = {
  previous: 'M9.75 3.75 5.5 8l4.25 4.25',
  next: 'M6.25 3.75 10.5 8l-4.25 4.25',
  focus: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  down: 'm4 6 4 4 4-4',
  back: 'M7.5 3.5 3 8l4.5 4.5M3.5 8H14',
  inspector: 'M3 2.5h10q1.5 0 1.5 1.5v8q0 1.5-1.5 1.5H3q-1.5 0-1.5-1.5V4q0-1.5 1.5-1.5ZM10 3v10',
  more: 'M3 8h.01M8 8h.01M13 8h.01',
  reset: 'M2.5 2.5V7H7M2.8 6.8a5.4 5.4 0 1 1 .9 4.6',
  search: 'M11 6.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Zm-1.3 3.2 4.05 4.05',
  clear: 'm4.5 4.5 7 7m0-7-7 7',
}
export function actionIcon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'action-icon')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}

export function trackDrag(start, target, { move, end }) {
  const { pointerId } = start
  const held = start.button === 1 ? 4 : 1
  const listening = new AbortController()
  const { signal } = listening
  const finish = release => {
    if (signal.aborted) return
    listening.abort()
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
    end(release)
  }
  const cancel = () => finish(null)
  const onPointer = (type, handler) => {
    window.addEventListener(
      type,
      event => {
        if (event.pointerId === pointerId) handler(event)
      },
      { capture: true, signal },
    )
  }
  target.setPointerCapture(pointerId)
  onPointer('pointermove', event => (event.buttons & held ? move(event) : cancel()))
  onPointer('pointerup', finish)
  onPointer('pointercancel', cancel)
  target.addEventListener(
    'lostpointercapture',
    event => {
      if (event.pointerId === pointerId) cancel()
    },
    { signal },
  )
  window.addEventListener('blur', cancel, { signal })
  window.addEventListener('contextmenu', cancel, { signal })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) cancel()
    },
    { signal },
  )
  return { cancel }
}
