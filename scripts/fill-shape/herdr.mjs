// The Herdr look's part of scripts/check-fill-shape.mjs. It finds each `.hover(...)` or `.active(...)` call whose style
// sets `.bg(...)`, and follows the element chain it belongs to until a `.rounded(...)` call gives the element its
// shape. The chain is followed:
//
//   - back out of a callback, as from `h` in `.when(isLive, h => h.hover(...))` to the chain `.when` is called on
//   - to the value of a const or let the chain starts from, every branch of a ? : value
//   - into a function of the same file the chain starts by calling, as `layer()`, to what it returns
//   - from a parameter of a function of the same file, a lambda or a declaration, to the argument each call passes
//
// A chain counts the radius calls it makes itself and those in the callbacks it passes to `.when(...)`, `.hover(...)`
// and `.active(...)`, not those of a child element. One in a callback may or may not apply, so the element can also
// keep the radius it had before. A `.rounded_*` call other than `.rounded_full()`, such as `.rounded_none()`, counts as
// its own radius. What the check cannot follow, such as a style passed by name, a callback that does not return a
// chain from its parameter, or a function from another file, is reported as unread, never passed.

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { constValue, holderOf, lineAt, scan, splitTop, squash, ternaryOf } from './source.mjs'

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
/** Stands for a radius the check cannot read, with why. */
const unread = why => ({ unread: why })
export const isUnread = r => typeof r === 'object' && r !== null

const LAMBDA = /^(?:async\s*)?(?:\(\s*([\w$]+)[^)]*\)|([\w$]+))\s*(?::[^=]+?)?=>\s*/
const NOT_FUNCTION_BODY = /\b(?:if|for|while|switch|catch|else|try|do|finally)\s*$/

/** Each `return` of the function body `text`, which starts with its `{`, skipping those of nested functions. */
function returnsOf(text) {
  const src = scan(text)
  const { code, match } = src
  const inBody = at => {
    for (let h = holderOf(src, at); h > 0; h = holderOf(src, h)) {
      if (code[h] !== '{') return false
      const before = skipBack(code, h - 1)
      if (code.slice(before - 1, before + 1) === '=>') return false
      const head = code[before] === ')' ? code.slice(0, match[before]) : code.slice(0, before + 1)
      if (code[before] === ')' && !NOT_FUNCTION_BODY.test(head)) return false
    }
    return true
  }
  const out = []
  for (const m of code.matchAll(/\breturn\b\s*/g)) {
    if (!inBody(m.index)) continue
    const from = m.index + m[0].length
    let to = from
    for (; to < code.length; to++) {
      const ch = code[to]
      if ('([{'.includes(ch) && match[to] > to) to = match[to]
      else if (')]};'.includes(ch)) break
      else if (ch === '\n' && !/^\s*(?:[.?:]|&&|\|\|)/.test(code.slice(to + 1, to + 40))) break
    }
    out.push({ from, text: text.slice(from, to) })
  }
  return out
}

/** Each branch of the value `text`, through `? :` and parentheses. */
function branchesOf(text) {
  const value = scan(text.trim())
  if (value.code.startsWith('(') && value.match[0] === value.code.length - 1) return branchesOf(value.text.slice(1, -1))
  const ternary = ternaryOf(value.code)
  return ternary ? [...branchesOf(ternary[1]), ...branchesOf(ternary[2])] : [value.text]
}

/**
 * The chain each branch of the callback `arg` returns, null for a branch that is not a chain from its first
 * parameter, or null in place of the list when `arg` is not a function written in place.
 */
function callbackChains(arg) {
  const text = arg.trim()
  const lambda = LAMBDA.exec(text)
  if (!lambda) return null
  const param = lambda[1] ?? lambda[2]
  const body = text.slice(lambda[0].length)
  const values = body.startsWith('{') ? returnsOf(body).map(r => r.text) : [body]
  return values.flatMap(branchesOf).map(b => {
    const chain = chainAt(scan(b), 0)
    return chain.root === param ? chain : null
  })
}
const isReadable = chains => chains !== null && chains.length > 0 && !chains.includes(null)

/**
 * The radii a chain's element can end with: the argument of its last `.rounded(...)`, `full` for `.rounded_full()`,
 * the call itself for another `.rounded_*` call, or `FROM_ROOT`. A radius set in a `.when` callback may or may not
 * apply, and one set in a `.hover` or `.active` style applies only then, so each adds a radius and keeps the others.
 */
function radiiOf(calls) {
  let radii = new Set([FROM_ROOT])
  for (const call of calls) {
    if (call.name === 'rounded') radii = new Set([squash(call.args ?? '')])
    else if (call.name === 'rounded_full') radii = new Set(['full'])
    else if (call.name.startsWith('rounded_')) radii = new Set([`.${call.name}(${squash(call.args ?? '')})`])
    else if (/^when|^(?:hover|active)$/.test(call.name) && call.args !== null) {
      const chains = callbackChains(splitTop(call.args, ',').at(-1) ?? '')
      if (!isReadable(chains)) radii.add(unread(`passes .${call.name}(...) a callback it cannot follow`))
      else for (const c of chains) for (const r of radiiOf(c.calls)) if (r !== FROM_ROOT) radii.add(r)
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
  if (code[j] === ')' && match[j] >= 0)
    return {
      paramsStart: match[j],
      params: splitTop(code.slice(match[j] + 1, j), ',').map(p => p.replace(/[:=?][\s\S]*$/, '').trim()),
    }
  let k = j
  while (k >= 0 && IDENT.test(code[k])) k--
  return { paramsStart: k + 1, params: [code.slice(k + 1, j + 1)] }
}

/** The parameters of a `function name(...) {` or method whose body opens at `open`, or null. */
function functionBefore(src, open) {
  const { code, match } = src
  const head = /\)\s*(?::[^{}()=]+)?$/.exec(code.slice(Math.max(0, open - 200), open))
  if (!head) return null
  const close = open - head[0].length
  const start = match[close]
  if (start < 0 || NOT_FUNCTION_BODY.test(code.slice(0, start))) return null
  const fn = /\bfunction\s+([\w$]+)\s*(?:<[^>]*>)?\s*$/.exec(code.slice(0, start))
  const params = splitTop(code.slice(start + 1, close), ',').map(p => p.replace(/[:=?][\s\S]*$/, '').trim())
  return { paramsStart: start, params, fn: fn?.[1] ?? null }
}

const STATEMENT_START = /^\s*(?:const|let|var|return|if|for|while|export|function|throw)\b/

/** The function, written as a lambda or a declaration, whose parameter `name` is in scope at `at`, or null. */
function paramScope(src, at, name) {
  const { code, match } = src
  let i = at
  while (i > 0) {
    let crossed = false
    let j = i - 1
    for (; j >= 0; j--) {
      const ch = code[j]
      if (')]}'.includes(ch) && match[j] >= 0) j = match[j]
      else if ('([{'.includes(ch)) break
      else if (ch === ',' || ch === ';' || (ch === '\n' && STATEMENT_START.test(code.slice(j + 1, j + 40))))
        crossed = true
      else if (!crossed && ch === '>' && code[j - 1] === '=') {
        const lambda = lambdaBefore(src, j + 1)
        if (lambda?.params.includes(name)) return lambda
      }
    }
    if (j < 0) return null
    if (code[j] === '{') {
      const fn = lambdaBefore(src, j) ?? functionBefore(src, j)
      if (fn?.params.includes(name)) return fn
    }
    i = j
  }
  return null
}

/** Where `name` is declared as a const, let or function in the file, nearest `use`: its value or body text. */
function declarationOf(src, name, use) {
  const value = constValue(src, name, use)
  if (value) return value
  const fns = [...src.code.matchAll(new RegExp(`\\bfunction\\s+${name}\\s*\\(`, 'g'))]
  const fn = fns.findLast(m => m.index < use) ?? fns[0]
  if (!fn) return null
  const open = src.code.indexOf('{', src.match[fn.index + fn[0].length - 1])
  return { at: open, text: src.code.slice(open, src.match[open] + 1), isBody: true }
}

/** The module `name` is imported from, or null. */
const importOf = (src, name) =>
  new RegExp(`import\\s*(?:type\\s*)?\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'([^']+)'`).exec(src.code)?.[1] ?? null

/**
 * Each radius the element of the chain that starts at `start` in `src` can get, `null` for a path that ends with
 * none, or an unread radius. `src` is `file` or a piece of it that starts at `base` in `file`.
 */
function radiiAt(file, src, start, steps, base) {
  if (steps > MAX_STEPS) return [unread(`takes more than ${MAX_STEPS} steps to follow`)]
  const chain = chainAt(src, start)
  const own = radiiOf(chain.calls)
  if (!own.includes(FROM_ROOT)) return own
  return [...own.filter(r => r !== FROM_ROOT), ...rootRadii(file, start, steps, base, chain.root)]
}

/** The radii the root of a chain, the variable, parameter or call it starts from, can give its element. */
function rootRadii(file, start, steps, base, root) {
  const use = base + start
  const cannot = [unread(`starts from \`${squash(root)}\`, which it cannot follow`)]
  if (/^[\w$]+$/.test(root)) {
    const scope = paramScope(file, use, root)
    if (scope) return fromParameter(file, scope, root, steps)
    const decl = declarationOf(file, root, use)
    return decl && !decl.isBody ? radiiOfValue(file, decl.text, steps, decl.at) : cannot
  }
  const call = ROOT_CALL.exec(root)
  if (call) {
    const decl = declarationOf(file, call[1], use)
    if (!decl) return importOf(file, call[1])?.startsWith('.') ? cannot : [null]
    if (decl.isBody) return radiiOfReturns(file, decl, steps)
    const arrow = /^(?:async\s*)?\([^)]*\)\s*(?::[^=]+)?=>\s*/.exec(decl.text)
    if (!arrow) return cannot
    const body = { at: decl.at + arrow[0].length, text: decl.text.slice(arrow[0].length) }
    return body.text.startsWith('{') ? radiiOfReturns(file, body, steps) : radiiOfValue(file, body.text, steps, body.at)
  }
  if (root.startsWith('(')) return radiiOfValue(file, root.slice(1, -1), steps, use + 1)
  return cannot
}

/** The radii each `return` of a function body gives. */
function radiiOfReturns(file, body, steps) {
  const returns = returnsOf(body.text)
  if (returns.length === 0) return [unread('calls a function with no return it can read')]
  return returns.flatMap(r => radiiOfValue(file, r.text, steps, body.at + r.from))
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

/** The radii a parameter `name` can hold: from the chain its lambda is passed to, or from each call's argument. */
function fromParameter(file, scope, name, steps) {
  const { code } = file
  if (scope.fn === undefined) {
    const holder = holderOf(file, scope.paramsStart)
    const before = skipBack(code, holder - 1)
    if (holder >= 0 && code[holder] === '(' && IDENT.test(code[before])) {
      let k = before
      while (k >= 0 && IDENT.test(code[k])) k--
      const dot = skipBack(code, k)
      if (code[dot] === '.') return radiiAt(file, file, chainStart(file, dot), steps + 1, 0)
    }
  }
  const fn = scope.fn ?? /\b(?:const|let)\s+([\w$]+)\s*(?::[^=]+)?=\s*$/.exec(code.slice(0, scope.paramsStart))?.[1]
  const index = scope.params.indexOf(name)
  const calls = fn ? [...code.matchAll(new RegExp(`(?<!function\\s+)\\b${fn}\\(`, 'g'))] : []
  if (calls.length === 0) return [unread(`starts from the parameter \`${name}\`, and no call in the file passes it`)]
  return calls.flatMap(m => {
    const open = m.index + m[0].length - 1
    const arg = splitTop(code.slice(open + 1, file.match[open]), ',')[index]
    return arg === undefined ? [null] : radiiOfValue(file, arg, steps + 1, open + 1)
  })
}

/**
 * Each element the Herdr look fills while the pointer is on or holding it, with the radii it can have, and each
 * `.hover(...)` or `.active(...)` whose style the check cannot read.
 */
export function herdrFills(root) {
  const fills = []
  const unreadStyles = []
  for (const path of sourceFiles(join(root, HERDR_SRC))) {
    const file = scan(readFileSync(path, 'utf8'))
    for (const m of file.code.matchAll(/\.(hover|active)\s*\(/g)) {
      const open = m.index + m[0].length - 1
      const name = relative(root, path)
      const line = lineAt(file.text, m.index)
      const at = { where: `${name}:${line}`, file: name, element: squash(file.text.split('\n')[line - 1]) }
      const chains = callbackChains(file.code.slice(open + 1, file.match[open]))
      if (!isReadable(chains)) {
        unreadStyles.push({ ...at, why: `passes .${m[1]}(...) a style it cannot read` })
        continue
      }
      if (!chains.some(c => c.calls.some(call => call.name === 'bg'))) continue
      fills.push({ ...at, radii: radiiAt(file, file, chainStart(file, m.index), 0, 0) })
    }
  }
  return { fills, unread: unreadStyles }
}
