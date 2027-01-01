import { IDLE_MARK, SUBJECT_MARKS, RUNNING_FRAMES } from '../../../core/view/help'
import { applySpacing, projectionKeys, sharedLayout } from './canonical.js'
import { bindings, measure, probeBindings, stripsOf } from './measure-spacing.js'
import { DATA, named } from './workspace.js'
import { UNIT } from './source.js'

const ROW = 'core/view/layout.ts#ITEM_GAP_PT'
const MARK = 'core/view/layout.ts#MARK_PT'
const milestones = new Set([IDLE_MARK.mark, ...Object.values(SUBJECT_MARKS).map(s => s.mark), ...RUNNING_FRAMES])
const SECTION = 'core/view/layout.ts#SECTION_GAP_PT'

function add(map, key, strip) {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(strip)
}

function textBounds(line, start, end) {
  const range = document.createRange()
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
  let n = 0
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (start >= n && start < n + text.length) range.setStart(text, start - n)
    if (end <= n + text.length) {
      range.setEnd(text, end - n)
      return range.getBoundingClientRect()
    }
    n += text.length
  }
}

// Fixed rows have no point value to probe. Their actual cell boundaries can still edit the shared design.
function fixedCells(cell, map) {
  const root = cell.root.getBoundingClientRect()
  const height = cell.height - cell.top
  function marker(r, width) {
    add(map, MARK, {
      x: r.left - root.left,
      y: r.top - root.top - cell.top,
      w: width,
      h: r.height,
      dir: 'x',
      fixed: true,
      per: 1,
    })
  }
  function row(r, h) {
    const y = r.top - root.top - cell.top
    if (y >= 0 && y < height) add(map, ROW, { x: r.left - root.left, y, w: r.width, h, dir: 'y', fixed: true, per: 1 })
  }
  if (cell.look === 'omp') {
    const lines = cell.root.querySelectorAll('.line')
    for (const line of lines) {
      if (cell.state.tab === 'overview') {
        const text = line.textContent
        if (text[0] !== ' ' || !milestones.has(text[1]) || text[2] !== ' ') continue
        const bounds = textBounds(line, 1, 3)
        if (bounds) marker(bounds, bounds.width)
        const before = line.previousElementSibling
        if (before && /^[\s│┆]*$/u.test(before.textContent)) {
          const gap = before.getBoundingClientRect()
          row(gap, gap.height)
        }
        continue
      }
      const match = /^[❯ ]*[├└]─ (\S)  (?=\S)/u.exec(line.textContent)
      if (!match) continue
      const end = match[0].length
      const r = textBounds(line, end - 3, end)
      if (r) marker(r, r.width)
      row(line.getBoundingClientRect(), 0)
    }
  } else if (cell.look === 'terminal') {
    for (const node of cell.root.querySelectorAll('*')) {
      if (node.childElementCount) continue
      const r = node.getBoundingClientRect()
      if (!r.width) continue
      if (/^[?□!]$/.test(node.textContent) && r.left - root.left < root.width / 2) marker(r, 3 * r.width)
      if (/^─{6,}$/.test(node.textContent) && r.left > root.left + 20) row(r, r.height)
    }
  }
}

function bump(key, value, look) {
  const { min, max } = named(key)
  const step = look === 'terminal' && key === SECTION ? 20 : key === UNIT ? 1 : 2
  return value + step <= max ? step : Math.max(min - value, -step)
}

export function canonicalSpacing(root, layout, values) {
  const cell = { look: 'canonical', root, el: root, top: 0, width: root.offsetWidth, height: root.offsetHeight }
  const measured = measure(cell)
  const result = new Map()
  for (const key of projectionKeys) {
    const value = layout[named(key).constant]
    const by = bump(key, value)
    applySpacing(root, sharedLayout({ ...values, [key]: value + by }))
    const strips = stripsOf(measured, bindings(measured, measure(cell), by), cell)
    if (strips.length) result.set(key, strips)
  }
  applySpacing(root, layout)
  return result
}

export async function clientSpacing(cell, bank, layout, cache, stale) {
  const result = new Map()
  const { look, values } = cell
  fixedCells(cell, result)
  if (look === 'omp') return result
  const sample = measure(cell)
  const structure = sample.map(d => d.kids.length).join(',')
  const previous = cache.get(look)
  const saved = previous?.structure === structure ? previous.keys : new Map()
  const next = new Map()
  const overrides = Object.keys(values).filter(k => !k.startsWith('core/view/tones.ts#'))
  const sharedGaps = [layout.ITEM_GAP_PT, layout.ROW_PAD_PT, layout.LIST_GAP_PT, layout.SECTION_GAP_PT].join(',')
  for (const key of projectionKeys) {
    if (!DATA.reach[key]?.includes(look)) continue
    const value = layout[named(key).constant]
    const by = bump(key, value, look)
    const inherited = overrides
      .filter(k => !projectionKeys.includes(k) || key === UNIT || (key === ROW && k.endsWith('#ROW_PAD_PT')))
      .join()
    // Herdr subtracts row padding from gaps and clamps the remaining space at zero.
    const clamped =
      look === 'herdr' &&
      (key === ROW || key === SECTION || key === UNIT || key.endsWith('#ROW_PAD_PT') || key.endsWith('#LIST_GAP_PT'))
    const context = clamped ? inherited + sharedGaps : inherited
    let entry = saved.get(key)
    if (entry?.context !== context) {
      const changes = await probeBindings(cell, bank, sample, { ...values, [key]: value + by }, by, stale)
      if (stale()) return result
      if (!changes) continue
      entry = { context, changes }
    }
    next.set(key, entry)
    for (const s of stripsOf(sample, entry.changes, cell)) add(result, key, { ...s, y: s.y - cell.top })
  }
  cache.set(look, { structure, keys: next })
  return result
}
