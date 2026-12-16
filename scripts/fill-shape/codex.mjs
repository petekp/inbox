// The Codex tab's part of scripts/check-fill-shape.mjs. It reads the tab's CSS in the order codex/src/tab.html
// includes it, finds each rule that sets a background while a control is hovered or held, and finds the radius the
// cascade gives that element.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lineAt, scan, splitTop, squash } from './source.mjs'

const CSS_DIR = 'codex/src/tab-css'
const PAGE = 'codex/src/tab.html'

/** States and classes that mean the pointer is on or holding the element. */
const HELD_STATES = new Set([':hover', ':active', '.held', '.pressed'])
/** States a radius rule may carry and still give the element its shape while hovered or held. */
const SHAPE_STATES = new Set([':hover', ':active'])
const FILL_PROPS = new Set(['background', 'background-color'])
const NO_FILL = /^(?:none|transparent|inherit|initial|unset|revert)$/

/** One rule per selector: its file, line, place in the cascade, selector text and declarations. */
function rulesOf(root) {
  const page = readFileSync(join(root, PAGE), 'utf8')
  const files = [...page.matchAll(/\/\*TAB_CSS:([\w-]+)\*\//g)].map(m => `${CSS_DIR}/${m[1]}.css`)
  const rules = []
  for (const file of files) {
    const src = scan(readFileSync(join(root, file), 'utf8'), { css: true })
    const walk = (from, to) => {
      let at = from
      while (at < to) {
        const open = src.code.indexOf('{', at)
        if (open < 0 || open >= to) return
        const close = src.match[open]
        const prelude = src.code.slice(at, open).replace(/^[\s;}]+/, '')
        const preludeAt = open - prelude.length
        if (prelude.startsWith('@')) {
          if (/^@(?:media|container|supports|layer)\b/.test(prelude)) walk(open + 1, close)
        } else {
          const decls = splitTop(src.code.slice(open + 1, close), ';').map(d => {
            const colon = d.indexOf(':')
            return { prop: d.slice(0, colon).trim(), value: squash(d.slice(colon + 1)) }
          })
          for (const selector of splitTop(prelude, ','))
            rules.push({
              file,
              line: lineAt(src.text, preludeAt),
              order: rules.length,
              selector: squash(selector),
              decls,
            })
        }
        at = close + 1
      }
    }
    walk(0, src.code.length)
  }
  return rules
}

/** `selector` with each `:not(...)` and `:has(...)` removed. */
function withoutNegations(selector) {
  let out = selector
  for (let m = /:(?:not|has)\(/.exec(out); m; m = /:(?:not|has)\(/.exec(out)) {
    let depth = 0
    let end = m.index + m[0].length - 1
    for (; end < out.length; end++) {
      if (out[end] === '(') depth++
      else if (out[end] === ')' && --depth === 0) break
    }
    out = out.slice(0, m.index) + out.slice(end + 1)
  }
  return out
}

/** The compounds of `selector`, split at its combinators outside parentheses. */
function compoundsOf(selector) {
  const compounds = ['']
  let depth = 0
  for (const ch of withoutNegations(selector).replace(/\s*([>+~])\s*/g, ' ')) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ' ' && depth === 0) compounds.push('')
    else compounds[compounds.length - 1] += ch
  }
  return compounds.filter(c => c !== '')
}

/**
 * The tag, classes and states of `compound`. An `:is(...)` or `:where(...)` list gives one result per entry, so
 * `.row:is(.collapsed, .selected)` reads as `.row.collapsed` and `.row.selected`.
 */
function partsOf(compound) {
  const list = /:(?:is|where)\(([^()]*)\)/.exec(compound)
  if (list)
    return splitTop(list[1], ',').flatMap(entry => partsOf(compound.replace(list[0], entry.replace(/\s.*$/, ''))))
  const tag = /^[a-z][\w-]*/i.exec(compound)?.[0] ?? null
  const classes = new Set([...compound.matchAll(/\.([\w-]+)/g)].map(m => m[1]))
  const states = new Set([...compound.matchAll(/::?[\w-]+/g)].map(m => m[0]))
  return [{ tag, classes, states }]
}

const isHeldIn = c => [...c.states].some(s => HELD_STATES.has(s)) || [...c.classes].some(n => HELD_STATES.has(`.${n}`))

/** True when a rule whose subject is `c` styles the element `subject` while it is hovered or held. */
function covers(c, subject) {
  if (c.tag === null && c.classes.size === 0) return false
  if (c.tag !== null && c.tag !== subject.tag) return false
  if (![...c.classes].every(n => subject.classes.has(n))) return false
  return [...c.states].every(s => SHAPE_STATES.has(s) || subject.states.has(s))
}

/**
 * Each place where the tab fills an element while the pointer is on or holding it, with the radius the cascade gives
 * that element, or null. Specificity counts only the element's own compound, since ancestors vary by page.
 */
export function codexFills(root) {
  const rules = rulesOf(root)
  const fills = []
  for (const rule of rules) {
    const fill = rule.decls.find(d => FILL_PROPS.has(d.prop) && !NO_FILL.test(d.value))
    if (!fill) continue
    const compounds = compoundsOf(rule.selector).map(partsOf)
    if (!compounds.some(alts => alts.some(isHeldIn))) continue
    for (const subject of compounds.at(-1)) {
      let best = null
      for (const other of rules) {
        const radius = other.decls.findLast(d => d.prop === 'border-radius')
        if (!radius) continue
        for (const c of partsOf(compoundsOf(other.selector).at(-1) ?? '')) {
          if (!covers(c, subject)) continue
          const weight = c.classes.size + c.states.size + (c.tag ? 1 : 0)
          if (!best || weight > best.weight || (weight === best.weight && other.order > best.order))
            best = { weight, order: other.order, radius: radius.value }
        }
      }
      fills.push({
        where: `${rule.file}:${rule.line}`,
        file: rule.file,
        element: rule.selector,
        radius: best?.radius ?? null,
      })
    }
  }
  return fills
}
