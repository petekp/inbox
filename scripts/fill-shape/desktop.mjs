// The desktop pane's part of scripts/check-fill-shape.mjs. Only a Client sees the pointer, so every hover and held
// fill on desktop is a `backgroundColor` in a Client's `Box({...})`, in a `hooks/pane/*-client.tsx` file. The Claude
// app rounds a Box's fill only inside a `single` border.
//
// A fill must be a prop of the Box, or sit in an object spread straight into its props under a condition, as
// `...(background ? { backgroundColor: background } : {})`. The Box passes when its props set `borderStyle: 'single'`,
// spread `fill` or `props.fill` (the props `roundedFill` in hooks/pane/client-copy.tsx builds), or set the border in
// the fill's own object. When the border is set only under a condition `C`, as `...(isFramed ? { borderStyle: 'single' }
// : {})`, the fill's condition must imply `C`: every way the condition can hold must include `C`, or one of the terms
// `C` is declared as an `||` of. Conditions are read through `&&`, `? :` and the local consts they name.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { constValue, holderOf, lineAt, scan, splitTop, squash, ternaryOf } from './source.mjs'

const PANE = 'hooks/pane'
const SINGLE_BORDER = /^borderStyle\s*:\s*'single'/
const FILL_SPREAD = /^\.\.\.\s*(?:[\w$]+\.)*fill$/
const SPREAD = /^\.\.\.\s*\(([\s\S]*)\)$/
const NOTHING = /^(?:null|undefined|false|''|\{\})$/
const MAX_DEPTH = 8

/** `text` without the parentheses around all of it. */
function unwrap(text) {
  const t = squash(text)
  const src = scan(t)
  return t.startsWith('(') && src.match[0] === t.length - 1 ? unwrap(t.slice(1, -1)) : t
}

/** The ways both of two conditions hold, from the ways each holds. */
const both = (a, b) => a.flatMap(x => b.map(y => [...x, ...y]))

/**
 * The ways `expr` can be truthy, each as the list of terms that then hold. A local const is read through its value,
 * and the const itself stays a term.
 */
function waysOf(src, expr, use, depth = 0) {
  const e = unwrap(expr)
  if (depth > MAX_DEPTH) return [[e]]
  const ternary = ternaryOf(scan(e).code)
  if (ternary) {
    const [test, then, otherwise] = ternary.map(unwrap)
    const branch = (value, ways) => (NOTHING.test(value) ? [] : both(ways, waysOf(src, value, use, depth + 1)))
    return [...branch(then, waysOf(src, test, use, depth + 1)), ...branch(otherwise, [[`!(${test})`]])]
  }
  const terms = splitTop(e, '&').map(unwrap)
  if (terms.length > 1) return terms.map(t => waysOf(src, t, use, depth + 1)).reduce(both, [[]])
  const value = /^[\w$]+$/.test(e) ? constValue(src, e, use) : null
  return value ? waysOf(src, value.text, use, depth + 1).map(way => [e, ...way]) : [[e]]
}

/** True when the fill condition `test` implies the border condition `border`. */
function implies(src, test, border, use) {
  const value = /^[\w$]+$/.test(border) ? constValue(src, border, use) : null
  const enough = new Set([border, ...(value ? splitTop(unwrap(value.text), '|').map(unwrap) : [])])
  return waysOf(src, test, use).every(way => way.some(term => enough.has(term)))
}

/** The `Box({` literal and condition of the fill whose `backgroundColor` is at `at`, or why it has none. */
function placeOf(src, at) {
  const { code, match } = src
  const own = holderOf(src, at)
  const callee = code[own] === '{' ? /([\w$]+)\s*\(\s*$/.exec(code.slice(Math.max(0, own - 40), own))?.[1] : undefined
  if (callee === 'Box') return { box: own, own, test: null }
  if (callee) return { shape: 'none', why: `sets backgroundColor on a ${callee}, which the app never rounds` }
  const paren = own >= 0 ? holderOf(src, own) : -1
  const box = paren >= 0 ? holderOf(src, paren) : -1
  const isSpread = paren >= 0 && code[paren] === '(' && /\.\.\.\s*$/.test(code.slice(0, paren))
  if (!isSpread || box < 0 || !/\bBox\s*\(\s*$/.test(code.slice(Math.max(0, box - 12), box)))
    return { why: 'sets backgroundColor outside a Box({...}) the check reads' }
  const inner = code.slice(paren + 1, match[paren])
  const ternary = ternaryOf(inner)
  const and = splitTop(inner, '&')
  const test =
    ternary && NOTHING.test(unwrap(ternary[2])) ? ternary[0] : and.length > 1 ? and.slice(0, -1).join(' && ') : null
  return test === null ? { why: 'sets backgroundColor under a spread the check cannot read' } : { box, own, test }
}

/**
 * Each fill a desktop Client draws: `shape` is `single` when its Box has the rounding border whenever the fill is
 * drawn, `none` when it lacks it or is not on a Box, and `unread` when the check cannot tell. `why` says what it found.
 */
export function desktopFills(root) {
  const fills = []
  for (const name of readdirSync(join(root, PANE)).filter(n => n.endsWith('-client.tsx'))) {
    const file = `${PANE}/${name}`
    const src = scan(readFileSync(join(root, file), 'utf8'))
    for (const m of src.code.matchAll(/\bbackgroundColor\b/g)) {
      const line = lineAt(src.text, m.index)
      const at = { where: `${file}:${line}`, file, element: squash(src.text.split('\n')[line - 1]) }
      const place = placeOf(src, m.index)
      if (place.why) {
        fills.push({ ...at, shape: place.shape ?? 'unread', why: place.why })
        continue
      }
      const props = splitTop(src.code.slice(place.box + 1, src.match[place.box]), ',')
      const ownProps = splitTop(src.code.slice(place.own + 1, src.match[place.own]), ',')
      const isAlwaysBordered = props.some(p => SINGLE_BORDER.test(p) || FILL_SPREAD.test(p))
      if (isAlwaysBordered || ownProps.some(p => SINGLE_BORDER.test(p))) {
        fills.push({ ...at, shape: 'single' })
        continue
      }
      const borders = props
        .map(p => SPREAD.exec(p)?.[1])
        .filter(inner => inner !== undefined && /\bborderStyle\s*:\s*'single'/.test(inner))
        .map(inner => ternaryOf(inner)?.[0])
      const conditions = borders.map(b => (b === undefined ? '?' : unwrap(b))).join(', ')
      if (borders.length === 0) fills.push({ ...at, shape: 'none' })
      else if (place.test === null || borders.includes(undefined))
        fills.push({
          ...at,
          shape: 'unread',
          why: `has a border set under a condition it cannot match (${conditions})`,
        })
      else if (borders.some(border => implies(src, place.test, unwrap(border), m.index)))
        fills.push({ ...at, shape: 'single' })
      else
        fills.push({
          ...at,
          shape: 'unread',
          why: `is drawn under a condition it cannot show implies its border's (${conditions})`,
        })
    }
  }
  return fills
}
