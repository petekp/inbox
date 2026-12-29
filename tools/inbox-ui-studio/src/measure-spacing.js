import { DATA, now, original, page, shownValues } from './workspace.js'
import { Cell } from '../preview/cell.js'

const SPACES = Object.keys(DATA.reach).filter(
  k =>
    DATA.sources[k] &&
    !/^['"]/.test(DATA.sources[k].text) &&
    !/#(LINE_PT|DESKTOP_LINE_PT)$|_MS$|OPACITY|SHARE|CONTRAST|WIDEST_CHAR|CHARS_PER_CELL/.test(k) &&
    /layout\.ts#|row-parts\.ts#|paint-|pane-sizes|desktop-|panel-/.test(k),
)
const SIDES = ['Top', 'Right', 'Bottom', 'Left']
export function measure(cell) {
  const isFrame = cell.look === 'codex',
    W = cell.root.ownerDocument.defaultView,
    R = isFrame ? { left: 0, top: 0 } : cell.el.getBoundingClientRect(),
    z = isFrame ? 1 : R.width / cell.width || 1
  const all = [...cell.root.querySelectorAll('*')].filter(d => d.tagName !== 'STYLE' && d.tagName !== 'SCRIPT'),
    at = new Map(all.map((d, i) => [d, i]))
  if (cell.look === 'canonical') {
    at.set(cell.root, all.length)
    all.push(cell.root)
  }
  return all.map(d => {
    const s = W.getComputedStyle(d),
      r = d.getBoundingClientRect(),
      o = {
        x: (r.left - R.left) / z,
        y: (r.top - R.top) / z,
        w: r.width / z,
        h: r.height / z,
        seen: s.visibility !== 'hidden' && r.width > 0 && r.height > 0 && Number(s.opacity) > 0.05,
        kids: [...d.children].map(k => at.get(k)).filter(i => i !== undefined),
      }
    for (const k of SIDES) {
      o['p' + k] = parseFloat(s['padding' + k]) || 0
      const margin = parseFloat(s['margin' + k]) || 0
      const automatic =
        margin &&
        isFrame &&
        (d
          .computedStyleMap?.()
          .get('margin-' + k.toLowerCase())
          ?.toString() === 'auto' ||
          (d.tagName === 'FOOTER' && k === 'Top'))
      o['m' + k] = automatic ? 0 : margin
    }
    return Object.assign(o, {
      gx: parseFloat(s.columnGap) || 0,
      gy: parseFloat(s.rowGap) || 0,
      radius: parseFloat(s.borderTopLeftRadius) || 0,
      border: parseFloat(s.borderTopWidth) || 0,
      sw: d.matches('.canon-mark, .row > .mark') ? o.w : parseFloat(d.style?.width) || 0,
      sh: parseFloat(d.style?.height) || 0,
      isRow: s.display.includes('flex') && s.flexDirection.startsWith('row'),
    })
  })
}

const properties = [...SIDES.flatMap(k => ['p' + k, 'm' + k]), 'radius', 'border', 'gx', 'gy', 'sw', 'sh']

export function bindings(a, b, by) {
  if (a.length !== b.length) return []
  const changes = []
  for (const [i, o] of a.entries()) {
    const n = b[i]
    const effect = {}
    for (const prop of properties) {
      const delta = n[prop] - o[prop]
      if (Math.abs(delta) > 0.2) effect[prop] = delta / by
    }
    if (Object.keys(effect).length) changes.push({ i, effect })
  }
  return changes
}

export function stripsOf(a, changes, cell) {
  const out = []
  for (const { i, effect } of changes) {
    const o = a[i]
    if (!o.seen) continue
    const add = (x, y, w, h, dir, size, grew) => {
      if (size < 0 || (dir === 'x' ? h : w) < 0.5) return
      out.push({ x, y, w, h, dir, size, per: grew })
    }
    const grew = k => effect[k],
      kids = o.kids.map(k => a[k]).filter(k => k.seen)
    let g
    if ((g = grew('border'))) add(o.x, o.y, o.w, o.h, 'border', o.border, g)
    if ((g = grew('radius'))) add(o.x, o.y, o.w, o.h, 'radius', o.radius, g)
    if ((g = grew('pTop'))) add(o.x, o.y, o.w, o.pTop, 'y', o.pTop, g)
    if ((g = grew('pBottom'))) add(o.x, o.y + o.h - o.pBottom, o.w, o.pBottom, 'y', o.pBottom, g)
    if ((g = grew('pLeft'))) add(o.x, o.y, o.pLeft, o.h, 'x', o.pLeft, g)
    if ((g = grew('pRight'))) add(o.x + o.w - o.pRight, o.y, o.pRight, o.h, 'x', o.pRight, -g)
    if ((g = grew('mTop'))) add(o.x, o.y - o.mTop, o.w, o.mTop, 'y', o.mTop, g)
    if ((g = grew('mBottom'))) add(o.x, o.y + o.h, o.w, o.mBottom, 'y', o.mBottom, g)
    if ((g = grew('mLeft'))) add(o.x - o.mLeft, o.y, o.mLeft, o.h, 'x', o.mLeft, g)
    if ((g = grew('mRight'))) add(o.x + o.w, o.y, o.mRight, o.h, 'x', o.mRight, g)
    if ((g = grew('gx')) && o.isRow)
      for (let j = 1; j < kids.length; j++)
        if (kids[j].y < kids[j - 1].y + kids[j - 1].h) add(kids[j].x - o.gx, o.y, o.gx, o.h, 'x', o.gx, g)
    if ((g = grew('gy')) && !o.isRow)
      for (let j = 1; j < kids.length; j++) add(o.x, kids[j].y - o.gy, o.w, o.gy, 'y', o.gy, g)
    if (grew('sw') && !kids.some(k => k.sw === o.sw)) add(o.x, o.y, o.w, Math.max(o.h, 6), 'x', o.sw, effect.sw)
    else if (grew('sh') && o.sh < 60 && !kids.length) add(o.x, o.y, o.w, o.h, 'y', o.sh, effect.sh)
  }
  return visibleStrips(out, cell)
}

export function displayedValue(key) {
  return page.isBefore ? original(key) : now(key)
}

function visibleStrips(strips, cell) {
  const unique = new Map()
  for (const s of strips) {
    const visible = s.y + s.h > cell.top && s.y < cell.height && s.x + s.w > 0 && s.x < cell.width
    if (!visible) continue
    const id = [s.dir, ...[s.x, s.y, s.w, s.h].map(v => Math.round(v * 10))].join()
    unique.set(id, s)
  }
  const regions = [...unique.values()]
  return regions.filter(
    s =>
      !regions.some(
        other =>
          other !== s &&
          other.dir === s.dir &&
          other.x <= s.x &&
          other.y <= s.y &&
          other.x + other.w >= s.x + s.w &&
          other.y + other.h >= s.y + s.h,
      ),
  )
}

export async function measureSpacing(box, spare, active, stale, onActive) {
  const { cell } = box
  const base = { ...shownValues() }
  const a = measure(cell)
  const keys = SPACES.filter(k => DATA.reach[k].includes(cell.look))
  const found = new Map()
  keys.sort((a, b) => Number(b === active) - Number(a === active))
  for (const key of keys) {
    if (stale()) return
    const v = displayedValue(key)
    if (!Number.isFinite(v)) continue
    const { max, min } = DATA.sources[key]
    const step = Number.isInteger(v) || v > 1 ? 2 : 0.5
    const by = v + step <= max ? step : Math.max(min - v, -step)
    const changes = await probeBindings(cell, spare, a, { ...base, [key]: v + by }, by, stale)
    if (!changes) continue
    const strips = stripsOf(a, changes, cell)
    if (strips.length) found.set(key, strips)
    if (key === active) onActive(strips)
  }
  return new Map(SPACES.filter(key => found.has(key)).map(key => [key, found.get(key)]))
}

export async function probeBindings(cell, spare, measured, values, by, stale) {
  const probe = new Cell({ probe: true, look: cell.look, state: cell.state, mode: cell.mode, values })
  spare.append(probe.el)
  try {
    await probe.open()
    if (stale() || probe.errors.length || probe.missed.length) return null
    return bindings(measured, measure(probe), by)
  } finally {
    probe.close()
  }
}
