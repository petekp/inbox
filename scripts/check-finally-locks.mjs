// Fails when code in herdr/src resets a lock or busy flag only inside a finally block.
//
// Herdr stops a mod task when one step of it runs past 500 ms, and a stopped task skips its finally and catch
// blocks. A flag that only a finally block clears then stays set, and the work it guards never runs again. State
// that guards work takes a lease from ReadGate in herdr/src/reads.ts, which lapses after its lease time, and the
// finally block releases the lease.
//
// A finally block fails when it does any of these:
//
//   name = false     name = null     name.delete(...)     name.clear()
//
// A finally block that calls release(...) on a lease passes. A reset that stays safe after a stopped task goes in
// ALLOWED with its reason.
//
// The check reads each .ts file under the folder, subfolders too, and finds the finally keyword followed by a block,
// or by a call. For a call it reads the body of the callback: the block of an arrow function or function expression,
// or the expression after =>, as in .finally(() => (busy = false)). A statement may span lines. It does not read:
//
//   - a reset under an if, as in `if (this.settlingNow === own) this.settlingNow = null`, because the test is how a
//     holder of newer state is left alone
//   - a reset made in a function that the block calls
//   - a callback passed by name, as in .finally(release)
//
// It also fails when an async function sets a flag or set (`busy = true`, `seen.add(x)`) before an `await` and resets
// it (`busy = false`, `busy = null`, `seen.delete(x)`, `seen.clear()`) after that `await` outside a `try ... finally`
// block or `.finally(...)` callback, because Herdr can stop the task during the await and skip the reset too.
//
// Usage: node scripts/check-finally-locks.mjs [folder]

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { API, ts } from './structure/ts.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_FOLDER = join(ROOT, 'herdr', 'src')
const FOLDER = process.argv[2] ?? DEFAULT_FOLDER

/** Resets that stay safe after Herdr stops a task. Each names its file, the text of the statement, and why. */
const ALLOWED = []

const RESET = /^(?:this\.)?[\w.]+\s*=\s*(?:false|null)$|^[\w.]+\.(?:delete|clear)\(/

/** The index after the bracket that closes the one at `open`, or -1. Strings and comments are not read. */
function closeOf(text, open) {
  const pairs = { '{': '}', '(': ')' }
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const ch = text[i]
    if (ch === '/' && text[i + 1] === '/') i = text.indexOf('\n', i)
    else if (ch === '/' && text[i + 1] === '*') i = text.indexOf('*/', i) + 1
    else if (ch === "'" || ch === '"' || ch === '`') {
      for (i++; i < text.length && text[i] !== ch; i++) if (text[i] === '\\') i++
    } else if (ch === '{' || ch === '(') depth++
    else if (ch === '}' || ch === ')') depth--
    if (i < 0) return -1
    if (depth === 0 && ch === pairs[text[open]]) return i + 1
  }
  return -1
}

/** The statements of a finally callback's text `args`, which is what sits between the parentheses of .finally(...). */
function callbackBody(args) {
  const arrow = args.indexOf('=>')
  const fn = /^\s*(?:async\s+)?function\b/.exec(args)
  if (arrow < 0 && !fn) return ''
  const rest = fn ? args.slice(args.indexOf('{')) : args.slice(arrow + 2).trim()
  if (rest.startsWith('{')) return rest.slice(1, closeOf(rest, 0) - 1)
  return rest.replace(/^\(+/, '').replace(/\)+$/, '')
}

/** The text of each finally block or callback in `text`, with the line it starts on. */
function finallyBodies(text) {
  const bodies = []
  for (const m of text.matchAll(/\bfinally\s*(?=[{(])/g)) {
    const start = m.index + m[0].length
    const end = closeOf(text, start)
    if (end < 0) continue
    const line = text.slice(0, m.index).split('\n').length
    const inside = text.slice(start + 1, end - 1)
    bodies.push({ line, body: text[start] === '{' ? inside : callbackBody(inside) })
  }
  return bodies
}

const statementsOf = body =>
  body
    .replace(/=\s*\n\s*/g, '= ')
    .replace(/\.\s*\n\s*/g, '.')
    .split(/[\n;]/)
    .map(s => s.trim())
    .filter(s => s !== '')

function* sourceFiles(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) yield* sourceFiles(path)
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) yield path
  }
}

const failures = []
const matchedAllowed = new Set()
const files = [...sourceFiles(FOLDER)]
for (const path of files) {
  const name = relative(FOLDER, path)
  const text = readFileSync(path, 'utf8')
  for (const { line, body } of finallyBodies(text)) {
    for (const statement of statementsOf(body)) {
      if (!RESET.test(statement)) continue
      const allowedIndex = ALLOWED.findIndex(a => a.file === name && statement === a.text)
      if (allowedIndex >= 0) {
        matchedAllowed.add(allowedIndex)
        continue
      }
      failures.push(
        `${relative(ROOT, path)}:${line} resets \`${statement}\` only in a finally block. Herdr skips finally when it stops a task, so the flag stays set. Take a lease from ReadGate (herdr/src/reads.ts) and release it in the finally block.`,
      )
    }
  }
}

if (files.length > 0) {
  const api = new API({ cwd: FOLDER })
  try {
    const snapshot = api.updateSnapshot({ openFiles: files })
    for (const path of files) {
      const source = snapshot.getDefaultProjectForFile(path)?.program.getSourceFile(path)
      if (!source) continue
      const isFn = n =>
        ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)
      const visitFn = node => {
        const isAsync = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword)
        if (isAsync && isFn(node) && node.body && ts.isBlock(node.body)) {
          const localOnly = new Set()
          const events = []
          const isFreshLocal = init => {
            if (!init) return true
            if (
              init.kind === ts.SyntaxKind.TrueKeyword ||
              init.kind === ts.SyntaxKind.FalseKeyword ||
              init.kind === ts.SyntaxKind.NullKeyword ||
              init.kind === ts.SyntaxKind.UndefinedKeyword
            )
              return true
            if (ts.isNewExpression(init) && ts.isIdentifier(init.expression))
              return init.expression.text === 'Set' || init.expression.text === 'Map'
            return false
          }
          const collectLocals = n => {
            if (n !== node && isFn(n)) return
            if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && isFreshLocal(n.initializer)) {
              localOnly.add(n.name.text)
            }
            n.forEachChild(collectLocals)
          }
          collectLocals(node.body)
          const inFinally = n => {
            for (let p = n.parent; p && p !== node.body; p = p.parent) {
              if (ts.isTryStatement(p) && p.finallyBlock && n.pos >= p.finallyBlock.pos && n.end <= p.finallyBlock.end)
                return true
              if (
                ts.isCallExpression(p) &&
                ts.isPropertyAccessExpression(p.expression) &&
                p.expression.name.text === 'finally'
              )
                return true
            }
            return false
          }
          const walkBody = n => {
            if (n !== node && isFn(n)) return
            if (ts.isAwaitExpression(n)) events.push({ kind: 'await', pos: n.pos })
            if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
              const lhs = n.left.getText(source)
              const rhs = n.right.getText(source)
              if (rhs === 'true' && !/^(?:let|const)/.test(lhs)) events.push({ kind: 'set', lhs, pos: n.pos })
              else if ((rhs === 'false' || rhs === 'null') && !inFinally(n))
                events.push({ kind: 'reset', lhs, rhs, pos: n.pos })
            }
            if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
              const obj = n.expression.expression.getText(source)
              const method = n.expression.name.text
              if (method === 'add') events.push({ kind: 'set', lhs: obj, pos: n.pos })
              else if ((method === 'delete' || method === 'clear') && !inFinally(n))
                events.push({ kind: 'reset', lhs: obj, rhs: `${method}()`, pos: n.pos })
            }
            n.forEachChild(walkBody)
          }
          walkBody(node.body)
          events.sort((a, b) => a.pos - b.pos)
          for (let i = 0; i < events.length; i++) {
            const r = events[i]
            if (r.kind !== 'reset' || localOnly.has(r.lhs)) continue
            let setPos = null
            for (let j = i - 1; j >= 0; j--) {
              const prev = events[j]
              if (prev.lhs !== r.lhs) continue
              if (prev.kind === 'set') setPos = prev.pos
              break
            }
            if (setPos === null) continue
            if (!events.some(e => e.kind === 'await' && e.pos > setPos && e.pos < r.pos)) continue
            const line = source.getLineAndCharacterOfPosition(r.pos).line + 1
            const statement = `${r.lhs} -> ${r.rhs}`
            const name = relative(FOLDER, path)
            const allowedIndex = ALLOWED.findIndex(a => a.file === name && statement === a.text)
            if (allowedIndex >= 0) {
              matchedAllowed.add(allowedIndex)
              continue
            }
            failures.push(
              `${relative(ROOT, path)}:${line} resets \`${r.lhs}\` after an await without a finally block or lease. Herdr can stop the task or an error can skip the reset, leaving the flag set. Take a lease from ReadGate (herdr/src/reads.ts) and release it in a finally block.`,
            )
          }
        }
        node.forEachChild(visitFn)
      }
      visitFn(source)
    }
  } finally {
    api.close()
  }
}

if (FOLDER === DEFAULT_FOLDER) {
  for (const [i, entry] of ALLOWED.entries()) {
    if (!matchedAllowed.has(i))
      failures.push(`ALLOWED[${i}] (${entry.file}: "${entry.text}") matched no finally reset; remove stale entry.`)
  }
}

if (failures.length > 0) {
  for (const f of failures) console.error(f)
  console.error('See scripts/check-finally-locks.mjs.')
  process.exit(1)
}
