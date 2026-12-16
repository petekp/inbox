// The Herdr look's part of scripts/check-fill-shape.mjs. It finds each `.hover(...)` or `.active(...)` call whose style
// sets `.bg(...)`, and follows the element chain it belongs to until a `.rounded(...)` call gives the element its
// shape. The chain is followed:
//
//   - back out of a callback, as from `h` in `.when(isLive, h => h.hover(...))` to the chain `.when` is called on
//   - to the value of a const or let the chain starts from, every branch of a ? : value
//   - into a function of the same file the chain starts by calling, as `layer()`, to what it returns
//   - from a parameter of a function of the same file to the argument each of its calls passes
//
// A chain counts the `.rounded(...)` calls it makes itself and those in the callbacks it passes to `.when(...)`, not
// those of a child element. One in a `.when` callback may or may not apply, so the element can also keep the radius it
// had before. It does not follow a function from another file, a value passed through an object, or a chain cut by
// anything other than `.name(...)` calls.

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { lineAt, scan, splitTop, squash } from './source.mjs'

const HERDR_SRC = 'herdr/src'
const MAX_STEPS = 12
const IDENT = /[\w$]/
const ROOT_CALL = /^([\w$]+)\s*\(/

function* sourceFiles(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) yield* sourceFiles(path)
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) yield path
  }
}

const skipBack = (code, i) => {
  while (i >= 0 && /\s/.test(code[i])) i--
  return i
}
const skipOn = (code, i) => {
  while (i < code.length && /\s/.test(code[i])) i++
  return i
}

/** The start of the chain that the `.` at `dot` continues, as `div().id(x)` before `.hover(`. */
function chainStart(src, dot) {
  const { code, match } = src
  let i = dot
  for (;;) {
    let j = skipBack(code, i - 1)
    if (code[j] === ')' && match[j] >= 0) j = match[j] - 1
    let k = j
    while (k >= 0 && IDENT.test(code[k])) k--
    if (k === j && code[j + 1] !== '(') return j + 1
    const before = skipBack(code, k)
    if (code[before] === '.' && code[before - 1] !== '.') i = before
    else return k + 1
  }
}

/** The calls of the chain that starts at `start`: its root text and each `.name(args)` after it. */
function chainAt(src, start) {
  const { code, match } = src
  let i = start
  while (i < code.length && IDENT.test(code[i])) i++
  if (code[i] === '(' && match[i] > 0) i = match[i] + 1
  const root = code.slice(start, i).trim()
  const calls = []
  for (;;) {
    const dot = skipOn(code, i)
    if (code[dot] !== '.' || code[dot + 1] === '.') break
    let k = dot + 1
    while (k < code.length && IDENT.test(code[k])) k++
    const name = code.slice(dot + 1, k)
    const open = skipOn(code, k)
    if (code[open] === '(' && match[open] > 0) {
      calls.push({ name, args: code.slice(open + 1, match[open]) })
      i = match[open] + 1
    } else {
      calls.push({ name, args: null })
      i = k
    }
  }
  return { root, calls, end: i }
}

/** Stands for the radius the chain's root already has, before the chain's own calls. */
const FROM_ROOT = Symbol('from root')

/**
 * The radii a chain's element can end with: the argument of its last `.rounded(...)`, `full` for `.rounded_full()`,
 * or `FROM_ROOT`. A `.rounded` in a `.when` callback may or may not apply, so it adds a radius and keeps the others.
 */
function radiiOf(calls) {
  let radii = new Set([FROM_ROOT])
  for (const call of calls) {
    if (call.name === 'rounded') radii = new Set([squash(call.args ?? '')])
    else if (call.name === 'rounded_full') radii = new Set(['full'])
    else if (/^when/.test(call.name) && call.args) {
      const body = /^\(?\s*([\w$]+)(?:\s*:[^)=]*)?\)?\s*=>\s*([\s\S]*)$/.exec(splitTop(call.args, ',').at(-1) ?? '')
      if (body && body[2].startsWith(body[1]))
        for (const r of radiiOf(chainAt(scan(body[2]), 0).calls)) if (r !== FROM_ROOT) radii.add(r)
    }
  }
  return [...radii]
}

/** The lambda whose parameter list ends just before `at`, if the code before `at` is `params =>`. */
function lambdaBefore(src, at) {
  const { code, match } = src
  let j = skipBack(code, at - 1)
  if (code.slice(j - 1, j + 1) !== '=>') return null
  j = skipBack(code, j - 2)
  let paramsStart
  let params
  if (code[j] === ')' && match[j] >= 0) {
    paramsStart = match[j]
    params = splitTop(code.slice(match[j] + 1, j), ',').map(p => p.replace(/[:=?][\s\S]*$/, '').trim())
  } else {
    let k = j
    while (k >= 0 && IDENT.test(code[k])) k--
    paramsStart = k + 1
    params = [code.slice(k + 1, j + 1)]
  }
  return { paramsStart, params }
}

/** The bracket that holds index `at`, or -1. */
function holderOf(src, at) {
  for (let i = at - 1; i >= 0; i--) if (src.match[i] > at && '([{'.includes(src.code[i])) return i
  return -1
}

/** The declaration of `pattern` nearest before `use`, or else the first after it. */
function nearest(code, pattern, use) {
  const all = [...code.matchAll(pattern)]
  return all.findLast(m => m.index < use) ?? all[0] ?? null
}

const STATEMENT_END = /\n\s*(?:const|let|if|return|export|function)\b|;/y

/** Where `name` is declared as a const, let or function in the file, nearest `use`: its value or body text. */
function declarationOf(src, name, use) {
  const { code, match } = src
  const decl = nearest(code, new RegExp(`\\b(?:const|let)\\s+${name}\\s*(?::[^=]+)?=\\s*`, 'g'), use)
  if (decl) {
    const from = decl.index + decl[0].length
    let to = from
    for (let depth = 0; to < code.length; to++) {
      const ch = code[to]
      if ('([{'.includes(ch)) depth++
      else if (')]}'.includes(ch)) depth--
      STATEMENT_END.lastIndex = to
      if (depth < 0 || (depth === 0 && (ch === '\n' || ch === ';') && STATEMENT_END.test(code))) break
    }
    return { at: from, text: code.slice(from, to) }
  }
  const fn = nearest(code, new RegExp(`\\bfunction\\s+${name}\\s*\\(`, 'g'), use)
  if (!fn) return null
  const open = code.indexOf('{', match[fn.index + fn[0].length - 1])
  return { at: open, text: code.slice(open, match[open] + 1), isBody: true }
}

/** `[test, then, otherwise]` of a top-level `test ? then : otherwise` in `code`, or null. */
function ternaryOf(code) {
  let depth = 0
  let question = -1
  let nested = 0
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if ('([{'.includes(ch)) depth++
    else if (')]}'.includes(ch)) depth--
    else if (depth > 0) continue
    else if (ch === '?' && code[i + 1] !== '.' && code[i + 1] !== '?' && code[i - 1] !== '?') {
      if (question < 0) question = i
      else nested++
    } else if (ch === ':' && question >= 0) {
      if (nested > 0) nested--
      else return [code.slice(0, question), code.slice(question + 1, i), code.slice(i + 1)]
    }
  }
  return null
}

/**
 * Each radius the element of the chain that starts at `start` in `src` can get, or `null` for a path that ends with
 * none. `src` is `file` or a piece of it that starts at `base` in `file`, whose declarations it reads.
 */
function radiiAt(file, src, start, steps, base) {
  if (steps > MAX_STEPS) return [null]
  const chain = chainAt(src, start)
  const own = radiiOf(chain.calls)
  if (!own.includes(FROM_ROOT)) return own
  return [...own.filter(r => r !== FROM_ROOT), ...rootRadii(file, src, start, steps, base, chain.root)]
}

/** The radii the root of a chain, the variable, parameter or call it starts from, can give its element. */
function rootRadii(file, src, start, steps, base, root) {
  const use = base + start
  if (/^[\w$]+$/.test(root)) {
    const lambda = src === file ? lambdaBefore(src, start) : null
    if (lambda?.params.includes(root)) return fromParameter(file, lambda, root, steps)
    const decl = declarationOf(file, root, use)
    return decl && !decl.isBody ? radiiOfValue(file, decl.text, steps, decl.at) : [null]
  }
  const call = ROOT_CALL.exec(root)
  if (call) {
    const decl = declarationOf(file, call[1], use)
    if (!decl) return [null]
    if (decl.isBody) return radiiOfReturns(file, decl, steps)
    const arrow = /^(?:async\s*)?\([^)]*\)\s*(?::[^=]+)?=>\s*/.exec(decl.text)
    if (!arrow) return [null]
    const body = { at: decl.at + arrow[0].length, text: decl.text.slice(arrow[0].length) }
    return body.text.startsWith('{') ? radiiOfReturns(file, body, steps) : radiiOfValue(file, body.text, steps, body.at)
  }
  if (root.startsWith('(')) return radiiOfValue(file, root.slice(1, -1), steps, use + 1)
  return [null]
}

/** The radii each `return` of a function body gives. */
function radiiOfReturns(file, body, steps) {
  const returns = [...body.text.matchAll(/\breturn\s+/g)]
  if (returns.length === 0) return [null]
  return returns.flatMap(m => {
    const from = m.index + m[0].length
    return radiiOfValue(file, body.text.slice(from).split(/\n\s*\n/)[0], steps, body.at + from)
  })
}

/** The radii a value that starts at `at` in `file` can give, from every branch of a ? : value. */
function radiiOfValue(file, text, steps, at) {
  const lead = text.length - text.trimStart().length
  const value = scan(text.trim())
  const ternary = ternaryOf(value.code)
  if (ternary) {
    const [test, then, otherwise] = ternary
    const thenAt = at + lead + test.length + 1
    return [
      ...radiiOfValue(file, then, steps + 1, thenAt),
      ...radiiOfValue(file, otherwise, steps + 1, thenAt + then.length + 1),
    ]
  }
  return radiiAt(file, value, 0, steps + 1, at + lead)
}

/** The radii a lambda's parameter `name` can hold: from the chain it is called on, or from each call's argument. */
function fromParameter(file, lambda, name, steps) {
  const { code } = file
  const holder = holderOf(file, lambda.paramsStart)
  const before = skipBack(code, holder - 1)
  if (holder >= 0 && code[holder] === '(' && IDENT.test(code[before])) {
    let k = before
    while (k >= 0 && IDENT.test(code[k])) k--
    const dot = skipBack(code, k)
    if (code[dot] === '.') return radiiAt(file, file, chainStart(file, dot), steps + 1, 0)
  }
  const named = /\b(?:const|let)\s+([\w$]+)\s*(?::[^=]+)?=\s*$/.exec(code.slice(0, lambda.paramsStart))
  if (!named) return [null]
  const index = lambda.params.indexOf(name)
  const calls = [...code.matchAll(new RegExp(`\\b${named[1]}\\(`, 'g'))]
  if (calls.length === 0) return [null]
  return calls.flatMap(m => {
    const open = m.index + m[0].length - 1
    const arg = splitTop(code.slice(open + 1, file.match[open]), ',')[index]
    return arg === undefined ? [null] : radiiOfValue(file, arg, steps + 1, open + 1)
  })
}

/** Each element the Herdr look fills while the pointer is on or holding it, with the radii it can have. */
export function herdrFills(root) {
  const fills = []
  for (const path of sourceFiles(join(root, HERDR_SRC))) {
    const file = scan(readFileSync(path, 'utf8'))
    for (const m of file.code.matchAll(/\.(hover|active)\s*\(/g)) {
      const open = m.index + m[0].length - 1
      if (!/\.bg\s*\(/.test(file.code.slice(open, file.match[open]))) continue
      const radii = radiiAt(file, file, chainStart(file, m.index), 0, 0)
      const name = relative(root, path)
      const line = lineAt(file.text, m.index)
      fills.push({ where: `${name}:${line}`, file: name, element: squash(file.text.split('\n')[line - 1]), radii })
    }
  }
  return fills
}
