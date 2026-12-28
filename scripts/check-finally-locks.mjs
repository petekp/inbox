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
          const cloneState = s => {
            const out = new Map()
            for (const [k, v] of s) out.set(k, { awaited: v.awaited, base: v.base })
            return out
          }
          const mergeStates = (a, b) => {
            const out = cloneState(a)
            for (const [k, v] of b) {
              const cur = out.get(k)
              out.set(k, { awaited: cur ? cur.awaited || v.awaited : v.awaited, base: v.base })
            }
            return out
          }
          const markAllAwaited = s => {
            for (const v of s.values()) v.awaited = true
          }
          const reported = new Set()
          const reportReset = (base, rhs, pos) => {
            const key = `${pos}:${base}`
            if (reported.has(key)) return
            reported.add(key)
            const line = source.getLineAndCharacterOfPosition(pos).line + 1
            const statement = `${base} -> ${rhs}`
            const name = relative(FOLDER, path)
            const allowedIndex = ALLOWED.findIndex(a => a.file === name && statement === a.text)
            if (allowedIndex >= 0) {
              matchedAllowed.add(allowedIndex)
              return
            }
            failures.push(
              `${relative(ROOT, path)}:${line} resets \`${base}\` after an await without a finally block or lease. Herdr can stop the task or an error can skip the reset, leaving the flag set. Take a lease from ReadGate (herdr/src/reads.ts) and release it in a finally block.`,
            )
          }
          const analyzeExpr = (n, state) => {
            if (!n || (n !== node && isFn(n))) return
            if (ts.isAwaitExpression(n)) {
              analyzeExpr(n.expression, state)
              markAllAwaited(state)
              return
            }
            if (ts.isConditionalExpression(n)) {
              analyzeExpr(n.condition, state)
              const tState = cloneState(state)
              const fState = cloneState(state)
              analyzeExpr(n.whenTrue, tState)
              analyzeExpr(n.whenFalse, fState)
              const merged = mergeStates(tState, fState)
              state.clear()
              for (const [k, v] of merged) state.set(k, v)
              return
            }
            if (
              ts.isBinaryExpression(n) &&
              (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
                n.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
                n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
            ) {
              analyzeExpr(n.left, state)
              const rState = cloneState(state)
              analyzeExpr(n.right, rState)
              const merged = mergeStates(state, rState)
              state.clear()
              for (const [k, v] of merged) state.set(k, v)
              return
            }
            if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
              analyzeExpr(n.right, state)
              const lhs = n.left.getText(source)
              const rhs = n.right.getText(source)
              if (rhs === 'true' && !/^(?:let|const)/.test(lhs) && !localOnly.has(lhs)) {
                state.set(lhs, { awaited: false, base: lhs })
              } else if ((rhs === 'false' || rhs === 'null') && !inFinally(n) && !localOnly.has(lhs)) {
                if (state.get(lhs)?.awaited) reportReset(lhs, rhs, n.pos)
                state.delete(lhs)
              }
              return
            }
            if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
              analyzeExpr(n.expression.expression, state)
              for (const arg of n.arguments) analyzeExpr(arg, state)
              const obj = n.expression.expression.getText(source)
              const method = n.expression.name.text
              if (method === 'add' && !localOnly.has(obj)) {
                const argKey = n.arguments[0]?.getText(source) ?? ''
                state.set(`${obj}#${argKey}`, { awaited: false, base: obj })
              } else if (method === 'delete' && !inFinally(n) && !localOnly.has(obj)) {
                const argKey = n.arguments[0]?.getText(source) ?? ''
                const key = `${obj}#${argKey}`
                if (state.get(key)?.awaited) reportReset(obj, 'delete()', n.pos)
                state.delete(key)
              } else if (method === 'clear' && !inFinally(n) && !localOnly.has(obj)) {
                let hadAwaited = false
                for (const [k, v] of [...state.entries()]) {
                  if (v.base === obj) {
                    if (v.awaited) hadAwaited = true
                    state.delete(k)
                  }
                }
                if (hadAwaited) reportReset(obj, 'clear()', n.pos)
              }
              return
            }
            n.forEachChild(child => analyzeExpr(child, state))
          }
          const analyzeBlock = (stmts, state) => {
            let live = cloneState(state)
            for (const stmt of stmts) {
              const next = analyzeStmt(stmt, live)
              if (next === null) return null
              live = next
            }
            return live
          }
          const analyzeStmt = (stmt, state) => {
            if (ts.isReturnStatement(stmt)) {
              if (stmt.expression) analyzeExpr(stmt.expression, state)
              return null
            }
            if (ts.isThrowStatement(stmt)) {
              if (stmt.expression) analyzeExpr(stmt.expression, state)
              return null
            }
            if (ts.isBlock(stmt)) return analyzeBlock(stmt.statements, state)
            if (ts.isExpressionStatement(stmt)) {
              analyzeExpr(stmt.expression, state)
              return state
            }
            if (ts.isVariableStatement(stmt)) {
              for (const d of stmt.declarationList.declarations) if (d.initializer) analyzeExpr(d.initializer, state)
              return state
            }
            if (ts.isIfStatement(stmt)) {
              analyzeExpr(stmt.expression, state)
              const thenOut = analyzeStmt(stmt.thenStatement, cloneState(state))
              const elseOut = stmt.elseStatement
                ? analyzeStmt(stmt.elseStatement, cloneState(state))
                : cloneState(state)
              if (thenOut && elseOut) return mergeStates(thenOut, elseOut)
              return thenOut ?? elseOut
            }
            if (ts.isTryStatement(stmt)) {
              const tryOut = analyzeBlock(stmt.tryBlock.statements, state)
              let merged = tryOut
              if (stmt.catchClause) {
                const catchIn = tryOut ? mergeStates(state, tryOut) : cloneState(state)
                const catchOut = analyzeBlock(stmt.catchClause.block.statements, catchIn)
                if (catchOut) merged = merged ? mergeStates(merged, catchOut) : catchOut
              }
              if (stmt.finallyBlock) {
                const finIn = merged ? mergeStates(state, merged) : cloneState(state)
                analyzeBlock(stmt.finallyBlock.statements, finIn)
              }
              return merged
            }
            if (
              ts.isForStatement(stmt) ||
              ts.isForOfStatement(stmt) ||
              ts.isForInStatement(stmt) ||
              ts.isWhileStatement(stmt)
            ) {
              if (ts.isForStatement(stmt)) {
                if (stmt.initializer) {
                  if (ts.isVariableDeclarationList(stmt.initializer)) {
                    for (const d of stmt.initializer.declarations) if (d.initializer) analyzeExpr(d.initializer, state)
                  } else analyzeExpr(stmt.initializer, state)
                }
                if (stmt.condition) analyzeExpr(stmt.condition, state)
              } else analyzeExpr(stmt.expression, state)
              const pass1 = analyzeStmt(stmt.statement, cloneState(state))
              const loopIn = pass1 ? mergeStates(state, pass1) : cloneState(state)
              const pass2 = analyzeStmt(stmt.statement, cloneState(loopIn))
              return pass2 ? mergeStates(state, pass2) : cloneState(state)
            }
            if (ts.isDoStatement(stmt)) {
              const pass1 = analyzeStmt(stmt.statement, cloneState(state))
              if (pass1) analyzeExpr(stmt.expression, pass1)
              const loopIn = pass1 ? mergeStates(state, pass1) : cloneState(state)
              return analyzeStmt(stmt.statement, loopIn)
            }
            if (ts.isSwitchStatement(stmt)) {
              analyzeExpr(stmt.expression, state)
              let merged = null
              let hasDefault = false
              for (const clause of stmt.caseBlock.clauses) {
                if (ts.isDefaultClause(clause)) hasDefault = true
                else analyzeExpr(clause.expression, state)
                const out = analyzeBlock(clause.statements, state)
                if (out) merged = merged ? mergeStates(merged, out) : out
              }
              if (!hasDefault) merged = merged ? mergeStates(merged, state) : cloneState(state)
              return merged
            }
            stmt.forEachChild(child => analyzeExpr(child, state))
            return state
          }
          analyzeBlock(node.body.statements, new Map())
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
