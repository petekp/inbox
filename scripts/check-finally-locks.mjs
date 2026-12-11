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
//   - a flag that is cleared after an await with no finally, as in `busy = true; await x; busy = false`
//   - a callback passed by name, as in .finally(release)
//
// Usage: node scripts/check-finally-locks.mjs [folder]

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_FOLDER = join(ROOT, 'herdr', 'src')
const FOLDER = process.argv[2] ?? DEFAULT_FOLDER

/** Resets that stay safe after Herdr stops a task. Each names its file, the text of the statement, and why. */
const ALLOWED = [
  {
    file: 'press-queue.ts',
    text: 'this.claimingSince.delete(out)',
    why: 'claiming() ignores an entry older than READ_LEASE_MS, so an entry a stopped task left stops counting',
  },
]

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
for (const path of sourceFiles(FOLDER)) {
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
