// Fails when a look draws a hover or press fill in a shape other than the inset, rounded box every look shares.
//
// Every fill under the pointer is a box with corners of FILL_RADIUS_PT (core/view/layout.ts), or the full pill of a
// bordered button. "The shape of a hover or press fill" in docs/looks/differences-pressed.md gives the shape in each
// look. The check reads three looks:
//
//   - Codex tab: each rule in codex/src/tab-css that sets a background while the element, or an element it sits in, is
//     :hover, :active, .held or .pressed. The element must get `border-radius: var(--fill-radius)` or a pill radius
//     from the cascade, as scripts/fill-shape/codex.mjs works it out.
//   - Herdr look: each .hover(...) or .active(...) in herdr/src whose style calls .bg(...). Its element chain must call
//     .rounded(FILL_RADIUS) or a pill radius, as scripts/fill-shape/herdr.mjs follows it.
//   - Desktop pane: each backgroundColor a Client draws in hooks/pane/*-client.tsx. Its Box must carry the `single`
//     border the Claude app rounds a fill inside, as scripts/fill-shape/desktop.mjs reads it.
//
// The terminal and omp's panel draw no fill. It does not check the inset, only the corners, and does not read
// codex/src/tab.html's own markup, inline styles set from script, or the Exact looks. EXCEPTIONS lists the fills that
// keep another shape, each with its reason, and the check fails on an entry that matches no fill.
//
// Usage: node scripts/check-fill-shape.mjs

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { codexFills } from './fill-shape/codex.mjs'
import { desktopFills } from './fill-shape/desktop.mjs'
import { herdrFills } from './fill-shape/herdr.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The radii a Codex fill may have: the shared fill radius, and a bordered button's pill, half its 7-unit height. */
const CODEX_RADII = new Set(['var(--fill-radius)', 'calc(3.5 * var(--unit))'])
/** The radii a Herdr fill may have: the shared fill radius, and a bordered button's pill, half its height. */
const HERDR_RADII = new Set(['FILL_RADIUS', 'BUTTON_H / 2', 'full'])

/**
 * Fills that keep another shape. `element` is the Codex selector, or the text of the Herdr or desktop line, as the
 * failure message names it.
 */
const EXCEPTIONS = [
  {
    file: 'codex/src/tab-css/closed-rows.css',
    element: '.key.undo:not(:disabled):hover .time-left',
    why: "Undo's time-left bar fills its button, which clips it to the button's pill (`.key.undo` sets `overflow: clip`)",
  },
]

const failures = []
const matched = new Set()
const excepted = fill => {
  const i = EXCEPTIONS.findIndex(e => e.file === fill.file && e.element === fill.element)
  if (i >= 0) matched.add(i)
  return i >= 0
}

for (const fill of codexFills(ROOT)) {
  if (fill.radius !== null && CODEX_RADII.has(fill.radius)) continue
  if (excepted(fill)) continue
  const shape = fill.radius === null ? 'no border-radius' : `border-radius ${fill.radius}`
  failures.push(
    `${fill.where} \`${fill.element}\` fills an element that has ${shape}. Give it \`border-radius: var(--fill-radius)\`.`,
  )
}

for (const fill of herdrFills(ROOT)) {
  const odd = [...new Set(fill.radii)].filter(r => !HERDR_RADII.has(r))
  if (odd.length === 0) continue
  if (excepted(fill)) continue
  const shape = odd.map(r => (r === null ? 'no .rounded(...)' : `.rounded(${r})`)).join(' or ')
  failures.push(
    `${fill.where} \`${fill.element}\` fills an element that can have ${shape}. Give its chain .rounded(FILL_RADIUS).`,
  )
}

for (const fill of desktopFills(ROOT)) {
  if (fill.shape === 'single' || excepted(fill)) continue
  failures.push(
    fill.shape === 'unread'
      ? `${fill.where} \`${fill.element}\` sets backgroundColor outside a Box({...}) the check reads. Draw it in Box({...}).`
      : `${fill.where} \`${fill.element}\` fills a Box with no single border, so its corners are square. Spread roundedFill(pad) into it.`,
  )
}

for (const [i, entry] of EXCEPTIONS.entries())
  if (!matched.has(i)) failures.push(`EXCEPTIONS[${i}] (${entry.file}: ${entry.element}) matched no fill; remove it.`)

if (failures.length > 0) {
  for (const f of new Set(failures)) console.error(f)
  console.error('See scripts/check-fill-shape.mjs.')
  process.exit(1)
}
