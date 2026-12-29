import { $, el, page, now, named, show, canvasWidth } from './workspace.js'
import { APPS } from '../preview/cell.js'
import { GROUPS, unitLabel } from './controls.js'
import { Box } from './box.js'
import { displayedValue, measureSpacing } from './measure-spacing.js'
import { UNIT } from './source.js'

const layout = key => key.startsWith('core/view/layout.ts#')
const parts = key => key.startsWith('core/view/row-parts.ts#')
const primary = GROUPS.find(g => g.id === 'space').values

function spacingGroups(measured, app, available) {
  const keys = [...measured.keys()]
  const shared = keys.filter(layout)
  const local = keys.filter(k => !layout(k) && !parts(k))
  return [
    { id: 'space', name: 'Spacing in view', values: shared.map(named) },
    { id: 'partSpace', name: 'Row overrides', values: keys.filter(parts).map(named) },
    { id: 'appSpace', name: APPS[app].name + ' spacing', values: local.map(named) },
    { id: 'otherSpace', name: 'Other spacing', values: [...available].filter(key => !measured.has(key)).map(named) },
  ].filter(g => g.values.length)
}

function pretty(key) {
  const value = displayedValue(key)
  return [named(key).name, show(value), unitLabel(named(key).unit, value)].join(' ').trim()
}

function region(strip, top, zoom) {
  const { x, y, w, h, dir, size } = strip
  const d = el('div', { className: 'strip ' + dir })
  Object.assign(d.style, {
    left: x * zoom + 'px',
    top: (y - top) * zoom + 'px',
    width: Math.max(2, w * zoom) + 'px',
    height: Math.max(2, h * zoom) + 'px',
  })
  if (dir === 'radius') d.style.borderRadius = size * zoom + 'px'
  return d
}

function description(key, state) {
  const { constant } = named(key)
  switch (constant) {
    case 'SPACE_UNIT':
      return 'Spacing that follows the base value'
    case 'ITEM_GAP_PT':
      return 'Between rows and stacked answers'
    case 'ROW_PAD_PT':
      return 'Above and below row content'
    case 'INSIDE_GAP_PT':
      return 'Title to supporting text'
    case 'LIST_GAP_PT':
    case 'GROUP_STEPS.list':
      if (state.part === 'Finding') return 'Title, details and file'
      if (state.part === 'Question' || state.part === 'Task') return 'Answer to note'
      return 'Between list items'
    case 'CHILD_GAP_PT':
      return 'Between parts of an open row'
    case 'LIST_MARGIN_PT':
      return 'Heading to first row'
    case 'SECTION_GAP_PT':
      return 'Between sections'
    case 'BUTTON_PAD_X_PT':
      return 'Button edge to label'
    case 'CONTROL_GAP_PT':
      return 'Around buttons and reply fields'
    case 'TEXT_PILL_PAD_X_PT':
      return 'On both sides of text buttons'
    case 'FILL_INSET_PT':
      return 'Panel edge to row background'
    case 'FILL_RADIUS_PT':
      return 'Corners of rows and controls'
    case 'EDGE_PT':
      return 'Panel edge to content'
    case 'MARK_PT':
      return 'Column before the row title'
    case 'STATUS_INDENT_PT.mark':
      return 'Indent for nested content'
    default:
      return ''
  }
}

function priority(key, s) {
  const direct = Math.abs(s.size - displayedValue(key)) < 0.1 && Math.abs(s.per) === 1
  return (direct ? 4 : 0) + (layout(key) ? 2 : parts(key) ? 1 : 0)
}

export function drawParts({ state, setValue, finishEdit, scope, inspect, selectSetting }) {
  const stage = $('#stage')
  const app = page.app
  const zoom = Math.min(1.5, canvasWidth() / 400)
  const box = new Box(app, state, { zoom, isStill: true })
  const caption = el('div', { className: 'measurement', role: 'status' })
  const hits = el('div', { className: 'gapHandles' })
  const marks = el('div', { className: 'gapMarks', ariaHidden: 'true' })
  const spare = el('div', { className: 'spacingProbe', ariaHidden: 'true', inert: true })
  stage.append(el('div', { className: 'parts' }, caption, box.el))
  box.el.append(spare, hits, marks)
  let measured = new Map()
  const available = new Set(primary.map(s => s.key))
  let active
  let dragging
  let run = 0
  let signature
  let message = 'Measuring spacing…'

  function highlight(key, strips = measured.get(key)) {
    active = key
    marks.replaceChildren()
    if (!strips?.length) {
      const other = available.has(key)
      const idle = other ? named(key).name + ' · No measurement in this preview' : 'Hover a value or drag a gap.'
      caption.textContent = message || idle
      return
    }
    const points = displayedValue(key)
    const location = description(key, state)
    caption.replaceChildren(
      el('strong', {}, (page.isBefore ? 'Original · ' : '') + pretty(key)),
      el('span', {}, location),
    )
    const labels = []
    const height = box.el.offsetHeight
    const layer = document.createDocumentFragment()
    for (const s of strips) {
      const mark = region(s, box.cell.top, zoom)
      const center = { x: (s.x + s.w / 2) * zoom, y: (s.y + s.h / 2 - box.cell.top) * zoom }
      const fits = center.x >= 17 && center.x <= 400 * zoom - 17 && center.y >= 9 && center.y < height - 9
      const clear = labels.every(l => Math.abs(l.x - center.x) > 44 || Math.abs(l.y - center.y) > 20)
      const isGap = s.dir === 'x' || s.dir === 'y'
      const labelSize = s.size === points || (s.dir === 'y' && s.w > 200)
      if (key !== UNIT && isGap && labelSize && labels.length < 4 && fits && clear) {
        mark.append(el('i', {}, show(s.size)))
        labels.push(center)
      }
      layer.append(mark)
    }
    marks.append(layer)
  }

  function grab(e, key, s) {
    if (e.button !== 0 || dragging || !e.isPrimary) return
    e.preventDefault()
    const { pointerId } = e
    const origin = s.dir === 'y' ? e.clientY : e.clientX
    const start = displayedValue(key)
    const { min, max, step } = named(key)
    const interval = step ?? (Number.isInteger(start) ? 1 : 0.5)
    dragging = key
    page.picked = key
    box.el.setPointerCapture(pointerId)
    selectSetting(key)
    box.el.onpointermove = event => {
      if (!event.isTrusted || event.pointerId !== pointerId) return
      const pos = s.dir === 'y' ? event.clientY : event.clientX
      const delta = (pos - origin) / zoom / s.per
      const next = Math.max(min, Math.min(max, start + Math.round(delta / interval) * interval))
      if (next !== now(key)) setValue(key, next)
    }
    box.el.onlostpointercapture = event => {
      if (event.pointerId !== pointerId) return
      box.el.onpointermove = null
      box.el.onlostpointercapture = null
      dragging = null
      finishEdit()
    }
  }

  function handles() {
    const targets = new Map()
    for (const [key, strips] of measured) {
      if (key === UNIT) continue
      for (const s of strips) {
        if (s.dir !== 'x' && s.dir !== 'y') continue
        const area = [s.dir, s.x, s.y, s.w, s.h].join()
        const rank = priority(key, s)
        const match = targets.get(area)
        if (!match || match.rank < rank) targets.set(area, { key, s, rank })
      }
    }
    const handles = [...targets.values()].sort((a, b) => a.rank - b.rank || b.s.w * b.s.h - a.s.w * a.s.h)
    hits.replaceChildren(
      ...handles.map(({ key, s }) => {
        const handle = region(s, box.cell.top, zoom)
        handle.dataset.key = key
        handle.onpointermove = e => {
          if (!dragging && !e.buttons && e.isTrusted && active !== key) scope(key)
        }
        handle.onpointerdown = e => grab(e, key, s)
        return handle
      }),
    )
  }

  function publish() {
    for (const key of measured.keys()) available.add(key)
    const groups = spacingGroups(measured, app, available)
    const next = JSON.stringify([message, ...measured.keys()])
    if (next !== signature) {
      signature = next
      const prior = active
      inspect({
        groups: [...groups, ...GROUPS.filter(g => g.id !== 'space')],
        message,
        highlight,
        has: key => measured.has(key),
      })
      if (!prior && measured.has(page.picked)) scope(page.picked)
    }
    highlight(active)
  }

  box.after = async () => {
    const revision = ++run
    const stale = () => box.isGone || revision !== run || box.isDue
    const key = active
    const update = strips => {
      if (key === active) highlight(key, strips)
    }
    try {
      const found = await measureSpacing(box, spare, key, stale, update)
      if (stale() || !found) return
      measured = found
      message = found.size
        ? ''
        : app === 'omp'
          ? 'omp uses character cells. No draggable gaps.'
          : 'No measurable spacing in this preview.'
      handles()
    } catch (error) {
      if (stale()) return
      message = error.message
      measured.clear()
      hits.replaceChildren()
    }
    publish()
  }
  publish()
}
