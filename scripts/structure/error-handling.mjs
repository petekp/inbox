import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'

import { filesUnder } from './imports.mjs'
import { API, SignatureKind, ts } from './ts.mjs'

const PROD_DIRS = ['core', 'hooks', 'node-host', 'codex/src', 'omp/src', 'herdr/src', 'antigravity/src', 'exact/bridge']
const TYPECHECK_PROJECTS = [
  { config: 'tsconfig.core.json', dirs: ['core/', 'node-host/'] },
  { config: 'codex/tsconfig.json', dirs: ['codex/src/'] },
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

function isCallableArg(checker, arg) {
  if (!arg) return false
  const type = checker.getTypeAtLocation(arg)
  if (!type) return false
  const members = typeof type.isUnionType === 'function' && type.isUnionType() ? type.getTypes() : [type]
  return members.length > 0 && members.every(m => checker.getSignaturesOfType(m, SignatureKind.Call).length > 0)
}

function isHandledPromiseExpression(checker, expr) {
  while (ts.isParenthesizedExpression(expr)) expr = expr.expression
  if (ts.isVoidExpression(expr) || ts.isAwaitExpression(expr)) return true
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind
    if (
      op === ts.SyntaxKind.EqualsToken ||
      op === ts.SyntaxKind.QuestionQuestionEqualsToken ||
      op === ts.SyntaxKind.BarBarEqualsToken ||
      op === ts.SyntaxKind.AmpersandAmpersandEqualsToken
    )
      return true
  }
  if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)) {
    const name = expr.expression.name.text
    if (name === 'catch') return expr.arguments.length >= 1 && isCallableArg(checker, expr.arguments[0])
    if (name === 'then') return expr.arguments.length >= 2 && isCallableArg(checker, expr.arguments[1])
  }
  return false
}

function isPromiseLike(checker, type) {
  if (!type) return false
  const union = typeof type.isUnionType === 'function' && type.isUnionType() ? type.getTypes() : [type]
  return union.some(t => {
    const text = checker.typeToString(t)
    if (text === 'Promise' || text.startsWith('Promise<')) return true
    const thenProp = checker.getPropertyOfType(t, 'then')
    if (!thenProp) return false
    const thenType = checker.getTypeOfSymbol(thenProp)
    const sigs = checker.getSignaturesOfType(thenType, SignatureKind.Call)
    return sigs.some(sig => {
      const params = sig.getParameters()
      if (params.length === 0) return false
      const paramType = checker.getTypeOfSymbol(params[0])
      const paramUnion =
        paramType && typeof paramType.isUnionType === 'function' && paramType.isUnionType()
          ? paramType.getTypes()
          : paramType
            ? [paramType]
            : []
      return paramUnion.some(
        pt => checker.getSignaturesOfType(pt, SignatureKind.Call).length > 0 || checker.typeToString(pt) === 'any',
      )
    })
  })
}

function checkEmptyCatches(path, source, text, errors) {
  const lineOf = pos => text.slice(0, pos).split('\n').length
  const visit = node => {
    if (ts.isCatchClause(node) && node.block.statements.length === 0) {
      const inner = text.slice(node.block.pos, node.block.end)
      if (!/\/\/|\/\*/.test(inner)) {
        errors.push(
          `${path}:${lineOf(node.pos)} has an empty catch block with no explanation. Handle the error, or add a comment explaining why ignoring it is safe.`,
        )
      }
    }
    node.forEachChild(visit)
  }
  visit(source)
}

function checkFloatingPromises(rootDir, errors) {
  const api = new API({ cwd: rootDir })
  try {
    for (const { config, dirs } of TYPECHECK_PROJECTS) {
      const configPath = join(rootDir, config)
      if (!existsSync(configPath)) continue
      const targetFiles = dirs
        .filter(d => existsSync(join(rootDir, d)))
        .flatMap(d => filesUnder(rootDir, d.slice(0, -1)))
        .filter(p => /\.tsx?$/.test(p) && !p.endsWith('.d.ts'))
      if (targetFiles.length === 0) continue
      const snapshot = api.updateSnapshot({ openProjects: [configPath] })
      const project = snapshot.getProject(configPath)
      if (!project?.program || !project?.checker) {
        errors.push(`Failed to load TypeScript project ${config}.`)
        continue
      }
      for (const rel of targetFiles) {
        const abs = join(rootDir, rel)
        const source = project.program.getSourceFile(abs)
        if (!source) {
          errors.push(`${config} does not include ${rel}.`)
          continue
        }
        const text = readFileSync(abs, 'utf8')
        const lineOf = pos => text.slice(0, pos).split('\n').length
        const seenDiscarded = new Set()
        const checkDiscarded = expr => {
          while (ts.isParenthesizedExpression(expr)) expr = expr.expression
          if (seenDiscarded.has(expr)) return
          seenDiscarded.add(expr)
          if (isHandledPromiseExpression(project.checker, expr)) return
          if (ts.isBinaryExpression(expr)) {
            const op = expr.operatorToken.kind
            if (
              op === ts.SyntaxKind.CommaToken ||
              op === ts.SyntaxKind.AmpersandAmpersandToken ||
              op === ts.SyntaxKind.BarBarToken ||
              op === ts.SyntaxKind.QuestionQuestionToken
            ) {
              checkDiscarded(expr.left)
              checkDiscarded(expr.right)
              return
            }
          }
          if (ts.isConditionalExpression(expr)) {
            checkDiscarded(expr.whenTrue)
            checkDiscarded(expr.whenFalse)
            return
          }
          const type = project.checker.getTypeAtLocation(expr)
          if (isPromiseLike(project.checker, type)) {
            errors.push(
              `${relative(rootDir, abs)}:${lineOf(expr.getStart(source))} drops a Promise without await, .catch(), or explicit \`void\`.`,
            )
          }
        }
        const visit = node => {
          if (ts.isExpressionStatement(node)) {
            checkDiscarded(node.expression)
          } else if (
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.CommaToken &&
            !ts.isExpressionStatement(node.parent)
          ) {
            checkDiscarded(node.left)
          } else if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
            const ctx = project.checker.getContextualType(node)
            const sigs = ctx ? project.checker.getSignaturesOfType(ctx, SignatureKind.Call) : []
            const expectsVoid =
              sigs.length > 0 &&
              sigs.every(s => project.checker.typeToString(project.checker.getReturnTypeOfSignature(s)) === 'void')
            if (expectsVoid) {
              if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) {
                checkDiscarded(node.body)
              } else if (node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) && ts.isBlock(node.body)) {
                errors.push(
                  `${relative(rootDir, abs)}:${lineOf(node.getStart(source))} passes an async callback where a void function is expected, dropping its Promise.`,
                )
              }
            }
          }
          node.forEachChild(visit)
        }
        visit(source)
      }
    }
  } finally {
    api.close()
  }
}

export function checkErrorHandling(root, errors) {
  const rootDir = realpathSync(root)
  const files = prodFiles(rootDir)
  if (files.length > 0) {
    const api = new API({ cwd: rootDir })
    try {
      const snapshot = api.updateSnapshot({ openFiles: files.map(p => join(rootDir, p)) })
      for (const path of files) {
        const abs = join(rootDir, path)
        const source = snapshot.getDefaultProjectForFile(abs)?.program.getSourceFile(abs)
        if (!source) continue
        checkEmptyCatches(path, source, readFileSync(abs, 'utf8'), errors)
      }
    } finally {
      api.close()
    }
  }
  checkFloatingPromises(rootDir, errors)
}
