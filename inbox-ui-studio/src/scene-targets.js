import { projectionKeys } from './canonical.js'
import { GROUPS, projectColors } from './controls.js'
import { WIDTH } from './scene-paint.js'
import { named, now, original, page, show } from './workspace.js'
import { UNIT } from './source.js'

const main = GROUPS.find(g => g.id === 'space')
const primary = new Set(main.values.map(v => v.key))
const groups = [
  main,
  { id: 'moreSpace', name: 'More spacing', values: projectionKeys.filter(key => !primary.has(key)).map(named) },
]

function colorAt(regions, x, y) {
  let hit
  let best = Infinity
  for (const [key, areas] of regions) {
    for (const a of areas) {
      const surface = a.dir === 'surface'
      if (!surface && a.dir !== 'ink') continue
      const pad = surface ? 0 : 2
      if (x < a.x - pad || x > a.x + a.w + pad || y < a.y - pad || y > a.y + a.h + pad) continue
      const parentTone = key.includes('THEME_') || key.includes('MUTED_TEXT')
      const rank = (surface ? 1000000 : 0) + a.w * a.h + (parentTone ? 0.5 : 0)
      if (rank < best) {
        best = rank
        hit = { key, area: a }
      }
    }
  }
  return hit
}

function match(regions, x, y, current) {
  let result
  for (const [key, strips] of regions) {
    if (key === UNIT) continue
    for (const s of strips) {
      if (s.dir !== 'x' && s.dir !== 'y') continue
      const dx = Math.max(s.x - x, x - s.x - s.w, 0)
      const dy = Math.max(s.y - y, y - s.y - s.h, 0)
      if (dx > 2 || dy > 2) continue
      const distance = dx + dy
      const area = Math.max(1, s.w) * Math.max(1, s.h)
      const rank = (key === current ? 4 : 0) + (primary.has(key) ? 2 : 0) + (Math.abs(s.per) === 1 ? 1 : 0)
      if (result && distance > result.distance) continue
      if (
        result &&
        distance === result.distance &&
        (rank < result.rank || (rank === result.rank && area >= result.area))
      )
        continue
      result = { key, s, rank, distance, area }
    }
  }
  return result
}

function panelState(strips, scroll, height) {
  if (!strips?.length) return 'none'
  const visible = strips.filter(s => s.y + s.h >= scroll && s.y <= scroll + height)
  if (visible.length) return visible.every(s => s.fixed) ? 'fixed' : 'linked'
  return strips.some(s => s.y >= scroll + height) ? 'below' : 'above'
}

export function sceneTargets(scene, labels, actions, highlight) {
  let current = null
  let maps = []
  let layout
  let pressed = null
  const colors = projectColors(page.mode)
  const basic = GROUPS.find(g => g.id === 'color')
  const extra = colors.filter(c => !basic.modes[page.mode].some(item => item.key === c.key))
  const available = key =>
    projectionKeys.includes(key) || colors.some(c => c.key === key) || maps.some(map => map.has(key))
  const inspection = {
    groups: [
      ...groups,
      basic,
      { id: 'moreColor', name: 'More colors', values: extra },
      GROUPS.find(g => g.id === 'motion'),
    ],
    has: available,
    highlight(key) {
      current = available(key) ? key : null
      highlight(current)
    },
  }
  function readout() {
    for (const [i, label] of labels.entries()) {
      if (!current) {
        if (label.dataset.gap) delete label.dataset.gap
      } else {
        const state = panelState(maps[i]?.get(current), scene.scroll, scene.visible)
        if (label.dataset.gap !== state) label.dataset.gap = state
      }
    }
    if (!current || !layout) return ''
    const { name, constant } = named(current)
    const space = projectionKeys.includes(current)
    const value = page.isBefore ? (space ? layout[constant] : original(current)) : now(current)
    const label = typeof value === 'string' ? value.toUpperCase() : show(value) + (space ? ' pt' : '')
    const title = (page.isBefore ? 'Original · ' : '') + name + ' ' + label
    if (pressed?.s.fixed) return title + ' · Fixed in ' + labels[pressed.index].textContent
    if (!maps.some(map => map.has(current))) return title + ' · No measurement on this page'
    return title
  }

  function target(hit) {
    if (!hit || !layout) return null
    const { x, y, index, amount, project, height } = hit
    const v = y + scene.scroll
    const raw = scene.diff === 2 || scene.diff === 4
    const edge = scene.diff ? 0.5 : ((0.72 * x) / WIDTH + (0.28 * y) / height + 0.1375) / 1.28
    const panel = raw || amount >= edge ? index : 0
    const result = match(maps[panel], x, v, current)
    const color = colorAt(maps[panel], x, v)
    if (!result) return { color }
    const { s, key } = result
    const start = layout[named(key).constant]
    const { min, max, step } = named(key)
    const interval = step ?? (Number.isInteger(start) ? 1 : 0.5)
    function move(point) {
      const local = project(point.clientX, point.clientY)
      const delta = s.dir === 'x' ? local.x - x : local.y - y
      const value = start + Math.round(delta / (s.per * interval)) * interval
      const next = Math.max(min, Math.min(max, value))
      if (next !== now(key)) actions.setValue(key, next)
    }
    return { grab: { index, s, key, move }, color }
  }
  return {
    inspection,
    get current() {
      return current
    },
    readout,
    target,
    update(images) {
      maps = images.map(image => image.regions)
      layout = images[0].layout
    },
    begin(grab) {
      pressed = grab
      actions.selectSetting(grab.key)
    },
    end() {
      if (pressed) actions.finishEdit()
      pressed = null
    },
  }
}
