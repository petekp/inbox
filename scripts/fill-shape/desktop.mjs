// The desktop pane's part of scripts/check-fill-shape.mjs. Only a Client sees the pointer, so every hover and held
// fill on desktop is a `backgroundColor` in a Client's `Box({...})`, in a `hooks/pane/*-client.tsx` file. The Claude
// app rounds a Box's fill only inside a `single` border. A Box passes when its props set `borderStyle: 'single'`,
// directly or in a spread object such as `...(isFramed ? { borderStyle: 'single' } : {})`, or spread `fill` or
// `props.fill`, the Box props `roundedFill` in hooks/pane/client-copy.tsx builds. It does not check that a border set
// under a condition is there whenever the fill is.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lineAt, scan, splitTop, squash } from './source.mjs'

const PANE = 'hooks/pane'
const SINGLE_BORDER = /^borderStyle\s*:\s*'single'/
const SPREAD_BORDER = /^\.\.\.[\s\S]*\bborderStyle\s*:\s*'single'/
const FILL_SPREAD = /^\.\.\.\s*(?:[\w$]+\.)*fill$/

/** The `Box({` literal that holds index `at`, as the index of its `{`, or -1. */
function boxOf(src, at) {
  for (let i = at - 1; i >= 0; i--) {
    if (src.code[i] !== '{' || src.match[i] < at) continue
    if (/\bBox\s*\(\s*$/.test(src.code.slice(Math.max(0, i - 12), i))) return i
  }
  return -1
}

/**
 * Each fill a desktop Client draws: `shape` is `single` when its Box has the rounding border, `none` when it lacks it,
 * and `unread` when the fill is not in a `Box({...})` the check can read.
 */
export function desktopFills(root) {
  const fills = []
  for (const name of readdirSync(join(root, PANE)).filter(n => n.endsWith('-client.tsx'))) {
    const file = `${PANE}/${name}`
    const src = scan(readFileSync(join(root, file), 'utf8'))
    for (const m of src.code.matchAll(/\bbackgroundColor\b/g)) {
      const open = boxOf(src, m.index)
      const line = lineAt(src.text, m.index)
      const where = `${file}:${line}`
      const element = squash(src.text.split('\n')[line - 1])
      if (open < 0) {
        fills.push({ where, file, element, shape: 'unread' })
        continue
      }
      const props = splitTop(src.code.slice(open + 1, src.match[open]), ',')
      const isRounded = props.some(p => SINGLE_BORDER.test(p) || SPREAD_BORDER.test(p) || FILL_SPREAD.test(p))
      fills.push({ where, file, element, shape: isRounded ? 'single' : 'none' })
    }
  }
  return fills
}
