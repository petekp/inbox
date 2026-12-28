import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

import { filesUnder } from './imports.mjs'
import {
  buildDeclIndex,
  collectMutations,
  declOf,
  isConstVarDecl,
  isExclusiveCreate,
  propKeyName,
  unsafeShellLabel,
  unwrapExpr,
} from './io-and-shell-options.mjs'
import { API, nameOf, ts } from './ts.mjs'

const PROD_DIRS = ['core', 'hooks', 'node-host', 'codex/src', 'omp/src', 'herdr/src', 'antigravity/src', 'exact/bridge']
const TYPECHECK_PROJECTS = [
  { config: 'tsconfig.core.json', dirs: ['core/', 'node-host/'] },
  { config: 'codex/tsconfig.json', dirs: ['codex/src/'] },
]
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

function importDeclOf(node) {
  let cur = node
  while (cur && !ts.isImportDeclaration(cur)) cur = cur.parent
  return cur ?? null
}

function resolveImportRef(expr, ctx, moduleSet, active = new Set()) {
  const { checker, declBySymId } = ctx
  let node = unwrapExpr(expr)
  while (node && ts.isAwaitExpression(node)) node = unwrapExpr(node.expression)
  if (!node) return null

  if (ts.isCallExpression(node)) {
    const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword
    const isRequire =
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      !declOf(node.expression, checker, declBySymId)
    if ((isDynamicImport || isRequire) && node.arguments[0]) {
      const spec = unwrapExpr(node.arguments[0])
      if ((ts.isStringLiteral(spec) || ts.isNoSubstitutionTemplateLiteral(spec)) && moduleSet.has(spec.text)) {
        return { mod: spec.text, path: [] }
      }
    }
    return null
  }

  if (ts.isIdentifier(node)) {
    const decl = declOf(node, checker, declBySymId)
    if (!decl || active.has(decl)) return null
    if (ts.isImportSpecifier(decl)) {
      if (decl.isTypeOnly) return null
      const imp = importDeclOf(decl)
      if (!imp || imp.importClause?.isTypeOnly || !ts.isStringLiteral(imp.moduleSpecifier)) return null
      const mod = imp.moduleSpecifier.text
      if (!moduleSet.has(mod)) return null
      return { mod, path: [(decl.propertyName ?? decl.name).text] }
    }
    if (ts.isImportClause(decl) || ts.isNamespaceImport(decl)) {
      const imp = importDeclOf(decl)
      if (!imp || imp.importClause?.isTypeOnly || !ts.isStringLiteral(imp.moduleSpecifier)) return null
      const mod = imp.moduleSpecifier.text
      return moduleSet.has(mod) ? { mod, path: [] } : null
    }
    if (isConstVarDecl(decl) && decl.initializer) {
      active.add(decl)
      const base = resolveImportRef(decl.initializer, ctx, moduleSet, active)
      active.delete(decl)
      return base
    }
    if (ts.isBindingElement(decl)) {
      const pattern = decl.parent
      const varDecl = pattern && ts.isObjectBindingPattern(pattern) ? pattern.parent : null
      if (!varDecl || !isConstVarDecl(varDecl) || !varDecl.initializer) return null
      const prop = propKeyName(decl.propertyName ?? decl.name)
      if (typeof prop !== 'string') return null
      active.add(decl)
      const base = resolveImportRef(varDecl.initializer, ctx, moduleSet, active)
      active.delete(decl)
      return base ? { mod: base.mod, path: [...base.path, prop] } : null
    }
    return null
  }

  if (ts.isPropertyAccessExpression(node)) {
    const base = resolveImportRef(node.expression, ctx, moduleSet, active)
    const prop = nameOf(node.name)
    return base && prop ? { mod: base.mod, path: [...base.path, prop] } : null
  }

  if (ts.isElementAccessExpression(node)) {
    const arg = unwrapExpr(node.argumentExpression)
    if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
      const base = resolveImportRef(node.expression, ctx, moduleSet, active)
      return base ? { mod: base.mod, path: [...base.path, arg.text] } : null
    }
  }
  return null
}

function isFsWriteRef(ref) {
  if (!ref) return false
  if (ref.path.length === 1 && WRITE_CALLS.has(ref.path[0])) return true
  if (ref.path.length === 2 && ref.path[0] === 'promises' && WRITE_CALLS.has(ref.path[1])) return true
  return false
}

function checkSource(path, source, checker, text, matchedAllowed, errors) {
  const lineOf = pos => text.slice(0, pos).split('\n').length
  const declBySymId = buildDeclIndex(source, checker)
  const { mutatedDecls, shellMutatedDecls } = collectMutations(source, checker, declBySymId)
  const ctx = { checker, declBySymId, mutatedDecls, shellMutatedDecls, shellMemo: new Map() }

  const visit = node => {
    if (ts.isCallExpression(node)) {
      const expr = unwrapExpr(node.expression)
      if (ts.isIdentifier(expr) && expr.text === 'eval' && !declOf(expr, checker, declBySymId)) {
        errors.push(`${path}:${lineOf(expr.getStart(source))} calls \`eval()\`. Avoid dynamic code evaluation.`)
      }
      const childRef = resolveImportRef(expr, ctx, CHILD_PROCESS_MODULES)
      if (childRef && childRef.path.length === 1) {
        const method = childRef.path[0]
        if (BANNED_SHELL_CALLS.has(method)) {
          errors.push(
            `${path}:${lineOf(expr.getStart(source))} calls \`${method}()\` from child_process. Use execFile/spawn with an argument array.`,
          )
        } else if (SHELL_OPTION_CALLS.has(method)) {
          const badShell = unsafeShellLabel(node, ctx)
          if (badShell) {
            errors.push(
              `${path}:${lineOf(expr.getStart(source))} passes ${badShell} to \`${method}()\`. Pass arguments directly without a shell.`,
            )
          }
        }
      }
      const fsRef = resolveImportRef(expr, ctx, FS_MODULES)
      if (isFsWriteRef(fsRef) && !isExclusiveCreate(node, ctx)) {
        const snippet = text.slice(node.pos, node.end)
        const idx = ALLOWED_WRITES.findIndex(a => a.file === path && (!a.match || snippet.includes(a.match)))
        if (idx >= 0) matchedAllowed.add(idx)
        else {
          const name = fsRef.path.at(-1) ?? fsRef.mod
          errors.push(
            `${path}:${lineOf(expr.getStart(source))} calls \`${name}()\` directly. Use atomicWritePrivateFile from node-host/atomic-write.ts, pass { flag: 'wx' }, or add a justified entry in scripts/structure/io-and-shell.mjs.`,
          )
        }
      }
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'Function' &&
      !declOf(node.expression, checker, declBySymId)
    ) {
      errors.push(`${path}:${lineOf(node.getStart(source))} calls \`new Function()\`. Avoid dynamic code evaluation.`)
    }
    node.forEachChild(visit)
  }
  visit(source)
}

export function checkIoAndShell(root, errors) {
  const rootDir = realpathSync(root)
  const files = prodFiles(rootDir)
  if (files.length === 0) return
  const matchedAllowed = new Set()
  const isFullRepo = existsSync(join(rootDir, 'node-host/atomic-write.ts'))
  const checked = new Set()
  const api = new API({ cwd: rootDir })
  try {
    for (const { config, dirs } of TYPECHECK_PROJECTS) {
      const configPath = join(rootDir, config)
      if (!existsSync(configPath)) continue
      const targetFiles = files.filter(rel => dirs.some(d => rel.startsWith(d)))
      if (targetFiles.length === 0) continue
      const snapshot = api.updateSnapshot({ openProjects: [configPath] })
      const project = snapshot.getProject(configPath)
      if (!project?.program || !project?.checker) continue
      for (const rel of targetFiles) {
        const abs = join(rootDir, rel)
        const source = project.program.getSourceFile(abs)
        if (!source) continue
        checked.add(rel)
        checkSource(rel, source, project.checker, readFileSync(abs, 'utf8'), matchedAllowed, errors)
      }
    }
    const rest = files.filter(rel => !checked.has(rel))
    if (rest.length > 0) {
      const snapshot = api.updateSnapshot({ openFiles: rest.map(p => join(rootDir, p)) })
      for (const rel of rest) {
        const abs = join(rootDir, rel)
        const project = snapshot.getDefaultProjectForFile(abs)
        const source = project?.program.getSourceFile(abs)
        if (!source) continue
        checkSource(rel, source, project?.checker ?? null, readFileSync(abs, 'utf8'), matchedAllowed, errors)
      }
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
