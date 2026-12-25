// Fails when a look draws a hover or press fill in a shape other than the inset, rounded box every look shares.
//
// Every fill under the pointer is a box with corners of FILL_RADIUS_PT (core/view/layout.ts), or the full pill of a
// bordered button. "The shape of a hover or press fill" in docs/looks/differences-pressed.md gives the shape in each
// look. The check reads three looks:
//
//   - Codex tab: each rule in codex/src/tab-css that sets a background, or a custom property a background reads, while
//     the element, or an element it sits in, is :hover, :active, .held or .pressed. The element, and each variant of it
//     that sets its own radius, must get `border-radius: var(--fill-radius)` or a pill radius in that state, or sit in
//     an element with one that clips it, as scripts/fill-shape/codex.mjs works it out.
//   - Herdr look: each .hover(...) or .active(...) in herdr/src whose style calls .bg(...). Its element chain must call
//     .rounded(FILL_RADIUS) or a pill radius, as scripts/fill-shape/herdr.mjs follows it.
//   - Desktop pane: each backgroundColor a Client draws in hooks/pane/*-client.tsx. Its Box must carry the `single`
//     border the Claude app rounds a fill inside whenever the fill is drawn, as scripts/fill-shape/desktop.mjs reads it.
//
// A fill or radius the readers cannot follow fails as unread, never passes. The terminal and omp's panel draw no fill.
// It does not check the inset, only the corners, and does not read codex/src/tab.html's own markup, inline styles set
// from script, or the Exact looks. EXCEPTIONS lists the fills that keep another shape or cannot be read, each with its
// reason, and the check fails on an entry that matches no fill.
//
// Usage: node scripts/check-fill-shape.mjs

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { codexFills } from './fill-shape/codex.mjs'
import { desktopFills } from './fill-shape/desktop.mjs'
import { herdrFills, isUnread } from './fill-shape/herdr.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The radii a Codex fill may have: the shared fill radius, and a bordered button's pill, half its 7-unit height. */
const CODEX_RADII = new Set(['var(--fill-radius)', 'calc(3.5 * var(--unit))'])
/**
 * The radii a Herdr fill may have: the shared fill radius, a bordered button's pill, half its height, and the radius
 * `fillOf` in herdr/src/paint-frame.ts gives a row, whose fill in a card reaches the card's frame.
 */
const HERDR_RADII = new Set(['FILL_RADIUS', 'fill.radius', 'BUTTON_H / 2', 'TIMED_H / 2', 'full'])

/**
 * Fills that keep another shape, or that the check cannot read, each `{ file, element, why }`. `element` is the Codex
 * selector, or the text of the Herdr or desktop line, as the failure message names it.
 */
const EXCEPTIONS = []

const failures = []
const matched = new Set()
const excepted = fill => {
  const i = EXCEPTIONS.findIndex(e => e.file === fill.file && e.element === fill.element)
  if (i >= 0) matched.add(i)
  return i >= 0
}

const unread = []
const codex = codexFills(ROOT)
unread.push(...codex.unread)
for (const fill of codex.fills) {
  if (CODEX_RADII.has(fill.radius) || CODEX_RADII.has(fill.clip) || excepted(fill)) continue
  const shape = fill.radius === null ? 'no border-radius' : `border-radius ${fill.radius}`
  failures.push(
    `${fill.where} \`${fill.element}\` fills an element that has ${shape}. Give it \`border-radius: var(--fill-radius)\`.`,
  )
}

const herdr = herdrFills(ROOT)
unread.push(...herdr.unread)
for (const fill of herdr.fills) {
  const radii = [...new Set(fill.radii)]
  const cannot = radii.find(isUnread)
  if (cannot) unread.push({ ...fill, why: cannot.unread })
  const odd = radii.filter(r => !isUnread(r) && !HERDR_RADII.has(r))
  if (odd.length === 0 || excepted(fill)) continue
  const shape = odd.map(r => (r === null ? 'no .rounded(...)' : r.startsWith('.') ? r : `.rounded(${r})`)).join(' or ')
  failures.push(
    `${fill.where} \`${fill.element}\` fills an element that can have ${shape}. Give its chain .rounded(FILL_RADIUS).`,
  )
}

for (const fill of desktopFills(ROOT)) {
  if (fill.shape === 'unread') unread.push(fill)
  else if (fill.shape === 'none' && !excepted(fill))
    failures.push(
      `${fill.where} \`${fill.element}\` ${fill.why ?? 'fills a Box with no single border'}, so its corners are square. Draw it in a Box with roundedFill(pad).`,
    )
}

for (const u of unread)
  if (!excepted(u))
    failures.push(
      `${u.where} \`${u.element}\` ${u.why}, so the check cannot read the shape of its fill. Write it in a form scripts/fill-shape reads, or add it to EXCEPTIONS with its reason.`,
    )

for (const [i, entry] of EXCEPTIONS.entries())
  if (!matched.has(i)) failures.push(`EXCEPTIONS[${i}] (${entry.file}: ${entry.element}) matched no fill; remove it.`)

if (failures.length > 0) {
  for (const f of new Set(failures)) console.error(f)
  console.error('See scripts/check-fill-shape.mjs.')
  process.exit(1)
}
