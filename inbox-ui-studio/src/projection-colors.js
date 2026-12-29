import { Cell } from '../preview/cell.js'
import { canonical, sharedStyle } from './canonical.js'
import { projectColors } from './controls.js'
import { DATA, named, original } from './workspace.js'

const C = 'core/view/tones.ts#'
const transparent = 'rgba(0, 0, 0, 0)'
function rgb(hex) {
  return [1, 3, 5].map(n => parseInt(hex.slice(n, n + 2), 16))
}
const convert = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
const converted = new Map()
export function channels(value) {
  if (value.startsWith('#')) return rgb(value)
  if (!value.startsWith('rgb')) {
    if (!CSS.supports('color', value)) return null
    if (converted.has(value)) return converted.get(value)
    convert.clearRect(0, 0, 1, 1)
    convert.fillStyle = value
    convert.fillRect(0, 0, 1, 1)
    const result = [...convert.getImageData(0, 0, 1, 1).data.slice(0, 3)]
    if (converted.size > 256) converted.clear()
    converted.set(value, result)
    return result
  }
  return value
    .match(/[\d.]+/g)
    ?.slice(0, 3)
    .map(Number)
}

// Paint with distinct colors in a detached copy. Two roles can have identical colors in the real theme.
function hostTags(mode, values) {
  const palette = mode.toUpperCase() + '_TONES.'
  const orange = C + mode.toUpperCase() + '_ORANGE'
  const byColor = new Map()
  const edits = { ...values }
  function tag(key, fixed = false) {
    const hex = '#' + (0x115283 + byColor.size * 0x039a65).toString(16).padStart(6, '0')
    byColor.set('rgb(' + rgb(hex).join(', ') + ')', { key, fixed })
    return hex
  }
  const fixed = role => tag(role === 'needsYou' ? orange : C + palette + role, true)
  const text = tag(C + 'THEME_TEXT.' + mode, true)
  const muted = tag(C + 'MUTED_TEXT.' + mode, true)
  const ground = tag(C + 'THEME_BACKGROUND.' + mode, true)
  const paintRoles = {
    herdr: {
      foreground: text,
      solid: text,
      solid_foreground: ground,
      muted,
      done: fixed('done'),
      ansi1: fixed('issue'),
      ansi2: fixed('success'),
      ansi5: fixed('findings'),
      ansi6: fixed('prs'),
    },
    pane: {
      text,
      inverseText: ground,
      inactive: muted,
      warning: fixed('needsYou'),
      suggestion: fixed('done'),
      autoAccept: fixed('findings'),
      planMode: fixed('prs'),
      error: fixed('error'),
      success: fixed('success'),
      remember: fixed('key'),
    },
  }
  edits['hooks/pane/palettes.ts#DESKTOP_NEEDS_YOU'] = fixed('needsYou')
  const images = new Map(
    [...byColor].map(([value, role]) => [
      '#' +
        channels(value)
          .map(v => v.toString(16).padStart(2, '0'))
          .join(''),
      role,
    ]),
  )
  return {
    edits,
    paintRoles,
    role(value) {
      if (value.startsWith('data:')) {
        const svg = decodeURIComponent(value)
        for (const [hex, role] of images) if (svg.includes(hex)) return role
      }
      return byColor.get(value)
    },
  }
}

function slots(root, geometry, top = 0) {
  const result = new Map()
  const doc = root.ownerDocument
  const origin = root.getBoundingClientRect()
  const range = doc.createRange()
  const nodes = [root, ...root.querySelectorAll('*')]
  for (const [i, node] of nodes.entries()) {
    if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') continue
    const style = doc.defaultView.getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue
    const add = (name, color, rects) => {
      if (!color || color === 'none' || color === transparent) return
      const id = i + '-' + name
      if (!geometry) {
        result.set(id, color)
        return
      }
      const boxes = []
      for (const rect of rects()) {
        if (!rect.width || !rect.height) continue
        const x = rect.left - origin.left,
          y = rect.top - origin.top - top
        if (x >= 400 || x + rect.width < 0 || y >= 1500 || y + rect.height < 0) continue
        boxes.push({ x, y, w: rect.width, h: rect.height })
      }
      if (boxes.length) result.set(id, { color, boxes, background: name === 'bg', node })
    }
    const rects = () => node.getClientRects()
    add('bg', style.backgroundColor, rects)
    if (parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none')
      add('border', style.borderTopColor, rects)
    if (node.namespaceURI === 'http://www.w3.org/2000/svg') {
      if (node.tagName !== 'svg') {
        const bounds = () => [node.closest('svg').getBoundingClientRect()]
        add('fill', style.fill, bounds)
        add('stroke', style.stroke, bounds)
      }
    }
    if (node.tagName === 'IMG' && node.src.startsWith('data:image/svg')) add('img', node.src, rects)
    for (const [j, text] of [...node.childNodes].entries()) {
      if (text.nodeType !== 3 || !text.data.trim()) continue
      add('text' + j, style.color, () => {
        range.setStart(text, text.data.length - text.data.trimStart().length)
        range.setEnd(text, text.data.trimEnd().length)
        return range.getClientRects()
      })
    }
  }
  return result
}

async function sample({ look, state, mode }, bank, values, paintRoles) {
  if (look === 'canonical') {
    const root = canonical(state.tab, mode, sharedStyle(values))
    bank.append(root)
    try {
      return slots(root, false)
    } finally {
      root.remove()
    }
  }
  const probe = new Cell({ look, state, mode, values, probe: true, paintRoles })
  bank.append(probe.el)
  try {
    await probe.open()
    return slots(probe.root, false)
  } finally {
    probe.close()
  }
}

async function learn(panel, bank, actual, stale) {
  const { mode, values, look } = panel
  const roles = new Map()
  const keys = projectColors(mode).map(c => c.key)
  const alias = C + mode.toUpperCase() + '_TONES.needsYou'
  if (Object.hasOwn(values, alias)) keys.unshift(alias)
  for (const key of keys) {
    if (stale()) return
    if (look !== 'canonical' && !DATA.reach[key]?.includes(look)) continue
    const setting = named(key)
    const v = values[key] ?? original(key)
    const opposite =
      setting.kind === 'color'
        ? v === '#03fe54'
          ? '#eb1134'
          : '#03fe54'
        : v === setting.max
          ? setting.min
          : setting.max
    const changed = await sample(panel, bank, { ...values, [key]: opposite })
    for (const [id, { color }] of actual) {
      if (!changed.has(id) || changed.get(id) === color) continue
      if (!roles.has(id)) roles.set(id, [])
      roles.get(id).push({ key, fixed: false })
    }
  }
  if (look === 'canonical' || stale()) return roles
  const labels = hostTags(mode, values)
  const tagged = await sample(panel, bank, labels.edits, labels.paintRoles)
  for (const [id, { color, background, node }] of actual) {
    if (roles.has(id)) continue
    const value = tagged.get(id)
    const role = value && value !== color && labels.role(value)
    if (role) roles.set(id, [role])
    else if (node === panel.root && background) roles.set(id, [{ key: C + 'THEME_BACKGROUND.' + mode, fixed: true }])
    else if (!background && id.includes('text')) {
      const dim = Number(node.ownerDocument.defaultView.getComputedStyle(node).opacity) < 1 || color.startsWith('rgba')
      roles.set(id, [{ key: C + (dim ? 'MUTED_TEXT.' : 'THEME_TEXT.') + mode, fixed: true }])
    }
  }
  return roles
}

export async function colorRegions(panel, bank, cache, stale) {
  const { look, mode, values, root, top } = panel
  const actual = slots(root, true, top)
  const alias = C + mode.toUpperCase() + '_TONES.needsYou'
  const signature = [Object.hasOwn(values, alias), ...actual.keys()].join()
  const previous = cache.get(look)
  let roles = previous?.signature === signature ? previous.roles : null
  if (!roles) {
    roles = await learn(panel, bank, actual, stale)
    if (!roles || stale()) return new Map()
    cache.set(look, { signature, roles })
  }
  const result = new Map()
  for (const [id, bindings] of roles)
    for (const { key, fixed } of bindings) {
      const slot = actual.get(id)
      if (!slot) continue
      const { color, boxes, background, node } = slot
      const unique = result.get(key) ?? new Map()
      let parent = node
      let under
      while (parent && !background) {
        const bg = node.ownerDocument.defaultView.getComputedStyle(parent).backgroundColor
        if (bg !== transparent) {
          under = bg.startsWith('rgba') ? null : channels(bg)
          break
        }
        parent = parent.parentElement
      }
      for (const box of boxes) {
        const { x, y, w, h } = box
        const rect = [x, y, w, h].map(Math.round).join()
        const painting = { ...box, dir: background ? 'surface' : 'ink', fixed, under, ink: channels(color) }
        if (!unique.has(rect) || !fixed) unique.set(rect, painting)
      }
      result.set(key, unique)
    }
  return new Map([...result].map(([key, rects]) => [key, [...rects.values()]]))
}
