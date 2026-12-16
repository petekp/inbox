// The Codex tab's part of scripts/check-fill-shape.mjs. It finds each rule that fills an element while the element, or
// one it sits in (`:has()` included), is hovered or held, and finds the radius the cascade gives that element:
//
//   - in that state only: a radius set on `:active` does not shape a `:hover` fill
//   - on the element itself: a pseudo-element such as `::before` needs its own radius
//   - for each variant: a rule that adds a class, as `.key.ghost` does to `.key`, and sets a radius is a variant the
//     fill also reaches, so its radius is checked too
//
// A fill also counts when a held rule sets a custom property that a background reads, as `--row-bg` is read. An element
// whose own radius fails passes when an element it sits in, named in the selector, clips it (`overflow: clip` or
// `hidden`) and has an allowed radius. Specificity counts only the element's own compound, since ancestors vary by page.

import { rulesOf } from './codex-rules.mjs'
import { splitTop } from './source.mjs'

const HELD = /:(?:hover|active)\b|\.(?:held|pressed)(?![\w-])/
const FILL_PROPS = new Set(['background', 'background-color'])
const NO_FILL = /^(?:none|transparent|inherit|initial|unset|revert)$/
const PSEUDO_ELEMENT = /::[\w-]+|:(?:before|after|first-line|first-letter)\b/

/** `selector` with each `name(...)` pseudo-class named in `names` removed. */
function without(selector, names) {
  let out = selector
  const pattern = new RegExp(`:(?:${names})\\(`)
  for (let m = pattern.exec(out); m; m = pattern.exec(out)) {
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
  for (const ch of without(selector, 'not|has').replace(/\s*([>+~])\s*/g, ' ')) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ' ' && depth === 0) compounds.push('')
    else compounds[compounds.length - 1] += ch
  }
  return compounds.filter(c => c !== '')
}

/** The tag, classes, pseudo-classes and pseudo-element of `compound`, one result per entry of an `:is()` list. */
function partsOf(compound) {
  const list = /:(?:is|where)\(([^()]*)\)/.exec(compound)
  if (list)
    return splitTop(list[1], ',').flatMap(entry => partsOf(compound.replace(list[0], entry.replace(/\s.*$/, ''))))
  const element = PSEUDO_ELEMENT.exec(compound)?.[0].replace(/^:(?!:)/, '::') ?? null
  const rest = compound.replace(PSEUDO_ELEMENT, '')
  return [
    {
      tag: /^[a-z][\w-]*/i.exec(rest)?.[0] ?? null,
      classes: new Set([...rest.matchAll(/\.([\w-]+)/g)].map(m => m[1])),
      states: new Set([...rest.matchAll(/:[\w-]+/g)].map(m => m[0])),
      element,
    },
  ]
}

/** True when a rule whose subject is `c` styles `el`: same pseudo-element, and nothing `el` lacks. */
function covers(c, el) {
  if (c.tag === null && c.classes.size === 0) return false
  if (c.element !== el.element || (c.tag !== null && c.tag !== el.tag)) return false
  return [...c.classes].every(n => el.classes.has(n)) && [...c.states].every(s => el.states.has(s))
}

const weightOf = c => c.classes.size + c.states.size + (c.tag ? 1 : 0)
const lastParts = rule => partsOf(compoundsOf(rule.selector).at(-1) ?? '')

/** The value the cascade gives `el` for `prop`, or null. */
function valueOf(rules, el, prop) {
  let best = null
  for (const rule of rules) {
    const decl = rule.decls.findLast(d => d.prop === prop)
    if (!decl) continue
    for (const c of lastParts(rule)) {
      if (!covers(c, el)) continue
      const weight = weightOf(c)
      if (!best || weight > best.weight || (weight === best.weight && rule.order > best.order))
        best = { weight, order: rule.order, value: decl.value }
    }
  }
  return best?.value ?? null
}

/** `el` and each variant of it that a rule with a radius adds classes or a tag to. */
function variantsOf(rules, el) {
  const variants = [el]
  for (const rule of rules) {
    if (!rule.decls.some(d => d.prop === 'border-radius')) continue
    for (const c of lastParts(rule)) {
      const isWider = (c.tag !== null && el.tag === null) || [...c.classes].some(n => !el.classes.has(n))
      if (!isWider || c.element !== el.element || (c.tag !== null && el.tag !== null && c.tag !== el.tag)) continue
      if (![...el.classes].every(n => c.classes.has(n)) || ![...c.states].every(s => el.states.has(s))) continue
      variants.push({ ...el, tag: c.tag ?? el.tag, classes: c.classes })
    }
  }
  return variants
}

const nameOf = el => `${el.tag ?? ''}${[...el.classes].map(n => `.${n}`).join('')}`

/** The custom properties each custom property's value reads, with what those read in turn. */
function readsOf(rules) {
  const direct = new Map()
  for (const rule of rules)
    for (const d of rule.decls)
      if (d.prop.startsWith('--'))
        for (const m of d.value.matchAll(/var\((--[\w-]+)/g))
          direct.set(d.prop, (direct.get(d.prop) ?? new Set()).add(m[1]))
  const all = name => {
    const seen = new Set()
    const visit = n => {
      for (const next of direct.get(n) ?? []) if (!seen.has(next)) seen.add(next) && visit(next)
    }
    visit(name)
    return seen
  }
  return value => {
    const names = new Set()
    for (const m of value.matchAll(/var\((--[\w-]+)/g)) for (const n of [m[1], ...all(m[1])]) names.add(n)
    return names
  }
}

/**
 * Each place where the tab fills an element while the pointer is on or holding it. `radius` is what the cascade gives
 * it, or null, and `clip` the radius of an element it sits in that clips it, or null. `unread` lists what the check
 * cannot follow.
 */
export function codexFills(root) {
  const { rules, unread } = rulesOf(root)
  const reads = readsOf(rules)
  const backgrounds = rules.flatMap(rule =>
    rule.decls.filter(d => FILL_PROPS.has(d.prop)).map(d => ({ rule, names: reads(d.value) })),
  )
  const fills = []
  for (const rule of rules) {
    if (!HELD.test(without(rule.selector, 'not'))) continue
    const where = `${rule.file}:${rule.line}`
    const compounds = compoundsOf(rule.selector).map(partsOf)
    const hasFill = rule.decls.some(d => FILL_PROPS.has(d.prop) && !NO_FILL.test(d.value))
    const fed = rule.decls.filter(d => d.prop.startsWith('--') && backgrounds.some(b => b.names.has(d.prop)))
    if (!hasFill && fed.length === 0) continue
    for (const subject of compounds.at(-1)) {
      if (!hasFill) {
        const isOwn = fed.some(d =>
          backgrounds.some(
            b => b.names.has(d.prop) && lastParts(b.rule).some(c => covers(c, { ...subject, states: new Set() })),
          ),
        )
        if (!isOwn) {
          const props = fed.map(d => d.prop).join(', ')
          unread.push({
            where,
            file: rule.file,
            element: rule.selector,
            why: `sets ${props}, which a background reads elsewhere`,
          })
          continue
        }
      }
      const clip = compounds
        .slice(0, -1)
        .flat()
        .reverse()
        .find(a => /^(?:clip|hidden)$/.test(valueOf(rules, a, 'overflow') ?? ''))
      for (const el of variantsOf(rules, subject)) {
        const variant = el === subject ? '' : ` (as ${nameOf(el)})`
        fills.push({
          where,
          file: rule.file,
          element: `${rule.selector}${variant}`,
          radius: valueOf(rules, el, 'border-radius'),
          clip: clip ? valueOf(rules, clip, 'border-radius') : null,
        })
      }
    }
  }
  return { fills, unread }
}
