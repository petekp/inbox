import { snapdom } from '@zumer/snapdom'
import { Cell } from '../preview/cell.js'
import { canonicalSpacing, clientSpacing } from './projection-spacing.js'
import { canonical, sharedStyle, projectionKeys } from './canonical.js'
import { colorRegions } from './projection-colors.js'
import { DATA, el } from './workspace.js'
export const WIDTH = 400
export const HEIGHT = 510
export const CONTENT = 1500

async function pixels(node, offset, background, dpr) {
  const canvas = await snapdom.toCanvas(node, {
    dpr,
    scale: 1,
    backgroundColor: background,
    embedFonts: true,
    cache: 'auto',
  })
  if (!offset && canvas.width === WIDTH * dpr && canvas.height === CONTENT * dpr) {
    const { width, height } = canvas
    const data = canvas.getContext('2d').getImageData(0, 0, width, height)
    return { width, height, bytes: new Uint8Array(data.data.buffer) }
  }
  const out = document.createElement('canvas')
  out.width = WIDTH * dpr
  out.height = CONTENT * dpr
  const ctx = out.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = background
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.drawImage(canvas, 0, -Math.round(offset * dpr))
  const data = ctx.getImageData(0, 0, out.width, out.height)
  return { width: data.width, height: data.height, bytes: new Uint8Array(data.data.buffer) }
}

export function differences(current, next) {
  return [...new Set([...Object.keys(current), ...Object.keys(next)])].filter(k => current[k] !== next[k])
}

function reuse(previous, values, look) {
  if (!previous) return false
  return differences(previous.values, values).every(key => {
    if (!look) return !key.startsWith('core/view/')
    if (DATA.reach[key]?.includes(look)) return false
    return !previous.regions.get(key)?.some(s => !s.fixed)
  })
}

async function capture(look, job, previous) {
  const { state, mode, values, source, bank, style, cache, stale } = job
  if (reuse(previous, values, look)) return previous
  const slot = el('div', { className: 'paintSlot' })
  bank.append(slot)
  const cell = look ? new Cell({ look, state, mode, values, probe: source }) : null
  try {
    const neutral = cell ? null : canonical(state.tab, mode, style)
    slot.append(cell?.el ?? neutral)
    if (cell) {
      await cell.open()
      if (cell.errors.length || cell.missed.length)
        throw new Error(look + ' failed to render ' + (cell.errors[0] ?? cell.missed[0]))
    }
    const node = cell?.root ?? neutral
    await node.ownerDocument.fonts.ready
    if (stale()) return
    const panel = cell ?? { root: node, mode, values, look: 'canonical', state, top: 0 }
    const background = mode === 'light' ? '#ffffff' : look === 'codex' ? '#181818' : '#1c1e21'
    const onlyColor =
      previous && differences(previous.values, values).every(key => key.startsWith('core/view/tones.ts#'))
    let regions
    if (onlyColor) regions = new Map([...previous.regions].filter(([k]) => projectionKeys.includes(k)))
    else if (cell) regions = await clientSpacing(cell, slot, style.layout, cache, stale)
    else regions = canonicalSpacing(node, style.layout, values)
    if (stale()) return
    const colors = await colorRegions(panel, slot, cache.colors, stale)
    if (stale()) return
    for (const [key, areas] of colors) regions.set(key, areas)
    const image = await pixels(node, panel.top, background, 2)
    return { ...image, regions, values, layout: style.layout }
  } finally {
    cell?.close()
    slot.remove()
  }
}

export async function paintSet(looks, state, mode, values, source, stale, cache, previous) {
  const bank = el('div', { className: 'paintBank', inert: true })
  document.body.append(bank)
  cache.colors ??= new Map()
  const job = { state, mode, values, source, bank, style: sharedStyle(values), cache, stale }
  try {
    const images = await Promise.all([null, ...looks].map((look, i) => capture(look, job, previous?.[i])))
    return stale() ? null : images
  } finally {
    bank.remove()
  }
}
