import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

import { filesUnder } from './imports.mjs'
import { API, nameOf, ts } from './ts.mjs'

const PROD_DIRS = ['core', 'hooks', 'node-host', 'codex/src', 'omp/src', 'herdr/src', 'antigravity/src', 'exact/bridge']
const CHILD_PROCESS_MODULES = new Set(['node:child_process', 'child_process'])
const FS_MODULES = new Set(['node:fs', 'fs', 'node:fs/promises', 'fs/promises'])
const BANNED_SHELL_CALLS = new Set(['exec', 'execSync'])
const SHELL_OPTION_CALLS = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync'])
const WRITE_CALLS = new Set(['writeFile', 'writeFileSync'])

/**
 * Direct `writeFile` / `writeFileSync` calls that are intentionally non-atomic (e.g. log rotation or unique new files).
 * Fails if an entry stops matching.
 */
const ALLOWED_WRITES = [
  {
    file: 'node-host/atomic-write.ts',
    why: 'Owns writePrivateFile and atomicWritePrivateFile.',
  },
  {
    file: 'node-host/herdr-log.ts',
    why: 'Truncates the rotating diagnostic log when it exceeds HERDR_LOG_BYTES.',
  },
  {
    file: 'node-host/press-files.ts',
    why: 'startFiles.write is the low-level ModFiles adapter paired with startFiles.move.',
  },
]

function exactTopFiles(root) {
  if (!existsSync(join(root, 'exact'))) return []
  return readdirSync(join(root, 'exact'), { withFileTypes: true }).flatMap(entry =>
    entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [`exact/${entry.name}`] : [],
  )
}

function prodFiles(root) {
  return [
    ...PROD_DIRS.filter(dir => existsSync(join(root, dir))).flatMap(dir =>
      filesUnder(root, dir).filter(path => /\.tsx?$/.test(path) && !path.endsWith('.d.ts')),
    ),
    ...exactTopFiles(root),
  ]
}

const unwrapParens = node => (ts.isParenthesizedExpression(node) ? unwrapParens(node.expression) : node)

function importedBindings(source, moduleSet) {
  const locals = new Map()
  const namespaces = new Map()
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const mod = stmt.moduleSpecifier.text
    if (!moduleSet.has(mod)) continue
    const clause = stmt.importClause
    if (!clause || clause.isTypeOnly) continue
    if (clause.name) namespaces.set(clause.name.text, mod)
    const bindings = clause.namedBindings
    if (!bindings) continue
    if (ts.isNamespaceImport(bindings)) namespaces.set(bindings.name.text, mod)
    else if (ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) {
        if (el.isTypeOnly) continue
        const original = (el.propertyName ?? el.name).text
        locals.set(el.name.text, { mod, path: [original] })
      }
    }
  }
  return { locals, namespaces }
}

function isNameDeclaredLocally(node, name) {
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (
      ts.isFunctionDeclaration(cur) ||
      ts.isFunctionExpression(cur) ||
      ts.isArrowFunction(cur) ||
      ts.isMethodDeclaration(cur) ||
      ts.isConstructorDeclaration(cur) ||
      ts.isGetAccessorDeclaration(cur) ||
      ts.isSetAccessorDeclaration(cur)
    ) {
      for (const param of cur.parameters ?? []) {
        if (patternContainsName(param.name, name)) return true
      }
    }
    if (ts.isCatchClause(cur) && cur.variableDeclaration && patternContainsName(cur.variableDeclaration.name, name)) {
      return true
    }
    if (ts.isBlock(cur)) {
      for (const stmt of cur.statements) {
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (patternContainsName(decl.name, name)) return true
          }
        } else if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name) {
          return true
        }
      }
    }
  }
  return false
}

function patternContainsName(pattern, target) {
  if (!pattern) return false
  if (ts.isIdentifier(pattern)) return pattern.text === target
  if (ts.isObjectBindingPattern(pattern) || ts.isArrayBindingPattern(pattern)) {
    return pattern.elements.some(el => !ts.isOmittedExpression(el) && patternContainsName(el.name, target))
  }
  return false
}

function findConstDeclaration(node, name) {
  for (let cur = node.parent; cur; cur = cur.parent) {
    const stmts = ts.isBlock(cur) || ts.isSourceFile(cur) ? cur.statements : null
    if (!stmts) continue
    for (const stmt of stmts) {
      if (!ts.isVariableStatement(stmt)) continue
      if (!(stmt.declarationList.flags & ts.NodeFlags.Const)) continue
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name && decl.initializer) return decl.initializer
        if (ts.isObjectBindingPattern(decl.name) && decl.initializer) {
          const el = decl.name.elements.find(e => ts.isIdentifier(e.name) && e.name.text === name)
          if (el) {
            const prop = nameOf(el.propertyName ?? el.name)
            return prop ? { destructuredFrom: decl.initializer, prop } : null
          }
        }
      }
    }
  }
  return null
}

function resolveImportRef(expr, bindings, seen = new Set()) {
  const node = unwrapParens(expr)
  if (ts.isIdentifier(node)) {
    const name = node.text
    const key = `${node.pos}:${name}`
    if (seen.has(key)) return null
    seen.add(key)
    const decl = findConstDeclaration(node, name)
    if (decl) {
      if (decl.destructuredFrom) {
        const base = resolveImportRef(decl.destructuredFrom, bindings, seen)
        return base ? { mod: base.mod, path: [...base.path, decl.prop] } : null
      }
      return resolveImportRef(decl, bindings, seen)
    }
    if (isNameDeclaredLocally(node, name)) return null
    if (bindings.locals.has(name)) return bindings.locals.get(name)
    if (bindings.namespaces.has(name)) return { mod: bindings.namespaces.get(name), path: [] }
    return null
  }
  if (ts.isPropertyAccessExpression(node)) {
    const base = resolveImportRef(node.expression, bindings, seen)
    const prop = nameOf(node.name)
    return base && prop ? { mod: base.mod, path: [...base.path, prop] } : null
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)) {
    const base = resolveImportRef(node.expression, bindings, seen)
    return base ? { mod: base.mod, path: [...base.path, node.argumentExpression.text] } : null
  }
  return null
}

function isFsWriteRef(ref) {
  if (!ref) return false
  if (ref.path.length === 1 && WRITE_CALLS.has(ref.path[0])) return true
  if (ref.path.length === 2 && ref.path[0] === 'promises' && WRITE_CALLS.has(ref.path[1])) return true
  return false
}

function resolveObjectLiteral(expr, seen = new Set()) {
  const node = unwrapParens(expr)
  if (!node) return null
  if (ts.isObjectLiteralExpression(node)) return node
  if (ts.isIdentifier(node)) {
    const key = `${node.pos}:${node.text}`
    if (seen.has(key)) return null
    seen.add(key)
    const init = findConstDeclaration(node, node.text)
    if (init && !init.destructuredFrom) return resolveObjectLiteral(init, seen)
  }
  return null
}

function isLiteralWx(expr, seen = new Set()) {
  const node = unwrapParens(expr)
  if (!node) return false
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text === 'wx'
  if (ts.isIdentifier(node)) {
    const key = `${node.pos}:${node.text}`
    if (seen.has(key)) return false
    seen.add(key)
    const init = findConstDeclaration(node, node.text)
    if (init && !init.destructuredFrom) return isLiteralWx(init, seen)
  }
  return false
}

function isExclusiveCreate(call) {
  const arg = call.arguments[2]
  if (!arg) return false
  const opts = resolveObjectLiteral(arg)
  if (!opts) return false
  let isWx = false
  for (const prop of opts.properties) {
    if (ts.isSpreadAssignment(prop)) {
      isWx = false
    } else if (ts.isPropertyAssignment(prop) && nameOf(prop.name) === 'flag') {
      isWx = isLiteralWx(prop.initializer)
    } else if (ts.isShorthandPropertyAssignment(prop) && nameOf(prop.name) === 'flag') {
      isWx = isLiteralWx(prop.name)
    }
  }
  return isWx
}

function shellValueSafety(expr, seen = new Set()) {
  const node = unwrapParens(expr)
  if (!node) return 'safe'
  if (node.kind === ts.SyntaxKind.FalseKeyword) return 'safe'
  if (ts.isIdentifier(node) && node.text === 'undefined') return 'safe'
  if (node.kind === ts.SyntaxKind.TrueKeyword) return 'true'
  if (ts.isIdentifier(node)) {
    const key = `${node.pos}:${node.text}`
    if (!seen.has(key)) {
      seen.add(key)
      const init = findConstDeclaration(node, node.text)
      if (init && !init.destructuredFrom) return shellValueSafety(init, seen)
    }
  }
  return 'unsafe'
}

function objectShellSafety(obj, seen = new Set()) {
  let state = 'safe'
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      const spreadObj = resolveObjectLiteral(prop.expression, new Set(seen))
      if (spreadObj) {
        const inner = objectShellSafety(spreadObj, new Set(seen))
        if (inner !== 'safe') state = inner
      }
    } else if (ts.isPropertyAssignment(prop) && nameOf(prop.name) === 'shell') {
      state = shellValueSafety(prop.initializer, new Set(seen))
    } else if (ts.isShorthandPropertyAssignment(prop) && nameOf(prop.name) === 'shell') {
      state = shellValueSafety(prop.name, new Set(seen))
    }
  }
  return state
}

function unsafeShellLabel(call, checker) {
  for (let i = 1; i < call.arguments.length; i++) {
    const arg = unwrapParens(call.arguments[i])
    const obj = resolveObjectLiteral(arg)
    if (obj) {
      const safety = objectShellSafety(obj)
      if (safety === 'true') return '`shell: true`'
      if (safety === 'unsafe') return '`shell` option'
      continue
    }
    if (checker) {
      const argType = checker.getTypeAtLocation(arg)
      const shellProp = argType && checker.getPropertyOfType(argType, 'shell')
      if (shellProp) {
        const propType = checker.getTypeOfSymbol(shellProp)
        const str = propType ? checker.typeToString(propType) : ''
        if (str && !/^(?:false|undefined|never|false \| undefined|undefined \| false)$/.test(str)) {
          return '`shell` option'
        }
      }
    }
  }
  return null
}

function formatRef(ref) {
  const name = ref.path.at(-1) ?? ref.mod
  return `${name}()`
}

export function checkIoAndShell(root, errors) {
  const rootDir = realpathSync(root)
  const files = prodFiles(rootDir)
  if (files.length === 0) return
  const matchedAllowed = new Set()
  const isFullRepo = existsSync(join(rootDir, 'node-host/atomic-write.ts'))
  const api = new API({ cwd: rootDir })
  try {
    const snapshot = api.updateSnapshot({ openFiles: files.map(p => join(rootDir, p)) })
    for (const path of files) {
      const abs = join(rootDir, path)
      const project = snapshot.getDefaultProjectForFile(abs)
      const source = project?.program.getSourceFile(abs)
      if (!source) continue
      const checker = project?.checker ?? null
      const text = readFileSync(abs, 'utf8')
      const lineOf = pos => text.slice(0, pos).split('\n').length
      const child = importedBindings(source, CHILD_PROCESS_MODULES)
      const fs = importedBindings(source, FS_MODULES)

      const visit = node => {
        if (ts.isCallExpression(node)) {
          const expr = unwrapParens(node.expression)
          if (ts.isIdentifier(expr) && expr.text === 'eval' && !isNameDeclaredLocally(expr, 'eval')) {
            errors.push(`${path}:${lineOf(node.pos)} calls \`eval()\`. Avoid dynamic code evaluation.`)
          }
          const childRef = resolveImportRef(expr, child)
          if (childRef && childRef.path.length === 1) {
            const method = childRef.path[0]
            if (BANNED_SHELL_CALLS.has(method)) {
              errors.push(
                `${path}:${lineOf(node.pos)} calls \`${method}()\` from child_process. Use execFile/spawn with an argument array.`,
              )
            } else if (SHELL_OPTION_CALLS.has(method)) {
              const badShell = unsafeShellLabel(node, checker)
              if (badShell) {
                errors.push(
                  `${path}:${lineOf(node.pos)} passes ${badShell} to \`${method}()\`. Pass arguments directly without a shell.`,
                )
              }
            }
          }
          const fsRef = resolveImportRef(expr, fs)
          if (isFsWriteRef(fsRef) && !isExclusiveCreate(node)) {
            const snippet = text.slice(node.pos, node.end)
            const idx = ALLOWED_WRITES.findIndex(a => a.file === path && (!a.match || snippet.includes(a.match)))
            if (idx >= 0) matchedAllowed.add(idx)
            else {
              errors.push(
                `${path}:${lineOf(node.pos)} calls \`${formatRef(fsRef)}\` directly. Use atomicWritePrivateFile from node-host/atomic-write.ts, pass { flag: 'wx' }, or add a justified entry in scripts/structure/io-and-shell.mjs.`,
              )
            }
          }
        } else if (
          ts.isNewExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'Function' &&
          !isNameDeclaredLocally(node.expression, 'Function')
        ) {
          errors.push(`${path}:${lineOf(node.pos)} calls \`new Function()\`. Avoid dynamic code evaluation.`)
        }
        node.forEachChild(visit)
      }
      visit(source)
    }
  } finally {
    api.close()
  }
  if (isFullRepo) {
    for (const [i, entry] of ALLOWED_WRITES.entries()) {
      if (!matchedAllowed.has(i))
        errors.push(`ALLOWED_WRITES[${i}] (${entry.file}) matched no writeFile call; remove stale entry.`)
    }
  }
}
