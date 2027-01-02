import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'

import { filesUnder } from './imports.mjs'
import { API, commentsOf, ts } from './ts.mjs'

const PROD_DIRS = ['core', 'hooks', 'node-host', 'codex/src', 'omp/src', 'herdr/src', 'antigravity/src', 'exact/bridge']
const TYPECHECK_PROJECTS = [
  { config: 'tsconfig.core.json', dirs: ['core/', 'node-host/'] },
  { config: 'codex/tsconfig.json', dirs: ['codex/src/'] },
]

/**
 * Audited `as unknown as T` casts that bridge an untyped host or engine boundary. Fails if an entry stops matching.
 */
const ALLOWED_DOUBLE_CASTS = [
  {
    file: 'herdr/src/paint-row-views.ts',
    match: 'cx as unknown as MakesViews',
    why: 'gpui-kit Context lacks the view-constructor signature for dynamic RowView creation.',
  },
  {
    file: 'omp/src/host.ts',
    match: 'pi.on as unknown as',
    why: 'omp event overloads omit later extension events such as session_clear.',
  },
]

const TS_LINE_SUPPRESSION = /^\s*\/\/+\s*(@ts-(?:ignore|nocheck|expect-error))\b/
const TS_BLOCK_SUPPRESSION = /^\s*\**\s*(@ts-(?:ignore|nocheck|expect-error))\b/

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
const unwrapTypeParens = node => (ts.isParenthesizedTypeNode(node) ? unwrapTypeParens(node.type) : node)
const isAssertion = node => ts.isAsExpression(node) || ts.isTypeAssertion(node)

function literalValueOf(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)
  )
    return -Number(node.operand.text)
  return null
}

function checkSuppressions(path, source, text, errors) {
  for (const comment of commentsOf(source, text)) {
    if (comment.raw.startsWith('//')) {
      const match = TS_LINE_SUPPRESSION.exec(comment.raw)
      if (match) {
        errors.push(`${path}:${comment.line} uses ${match[1]}. Fix the type error instead of suppressing it.`)
      }
      continue
    }
    const inner = comment.raw.replace(/^\/\*+/, '').replace(/\*\/$/, '')
    const commentLines = inner.split('\n')
    for (let i = 0; i < commentLines.length; i++) {
      const match = TS_BLOCK_SUPPRESSION.exec(commentLines[i])
      if (match) {
        errors.push(`${path}:${comment.line + i} uses ${match[1]}. Fix the type error instead of suppressing it.`)
      }
    }
  }
}

function checkAstEscapes(path, source, text, matchedAllowed, errors) {
  const lineOf = pos => text.slice(0, pos).split('\n').length
  const visit = node => {
    if (isAssertion(node)) {
      const isAs = ts.isAsExpression(node)
      if (unwrapTypeParens(node.type).kind === ts.SyntaxKind.AnyKeyword) {
        const label = isAs ? '`as any`' : '`<any>`'
        errors.push(`${path}:${lineOf(node.pos)} casts ${label}. Use a real type or narrow from \`unknown\`.`)
      } else {
        const inner = unwrapParens(node.expression)
        if (isAssertion(inner) && unwrapTypeParens(inner.type).kind === ts.SyntaxKind.UnknownKeyword) {
          const snippet = text.slice(node.pos, node.end).replace(/\s+/g, ' ').trim()
          const idx = ALLOWED_DOUBLE_CASTS.findIndex(a => a.file === path && snippet.includes(a.match))
          if (idx >= 0) matchedAllowed.add(idx)
          else {
            const label = isAs ? '`as unknown as`' : '`<T><unknown>`'
            errors.push(
              `${path}:${lineOf(node.pos)} uses an unapproved ${label} cast. Fix the type or add a justified entry in scripts/structure/type-safety.mjs.`,
            )
          }
        }
      }
    }
    node.forEachChild(visit)
  }
  visit(source)
}

function closedUnionLiterals(type) {
  if (!type || typeof type.isUnionType !== 'function' || !type.isUnionType()) return null
  const members = typeof type.getTypes === 'function' ? type.getTypes() : null
  if (!members || members.length < 2) return null
  const values = []
  for (const member of members) {
    if (
      (typeof member.isStringLiteralType === 'function' && member.isStringLiteralType()) ||
      (typeof member.isNumberLiteralType === 'function' && member.isNumberLiteralType())
    ) {
      values.push(member.value)
    } else return null
  }
  return values
}

function checkExhaustiveSwitches(rootDir, errors) {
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
        const visit = node => {
          if (ts.isSwitchStatement(node)) {
            const hasDefault = node.caseBlock.clauses.some(c => ts.isDefaultClause(c))
            if (!hasDefault) {
              const type = project.checker.getTypeAtLocation(node.expression)
              const literals = closedUnionLiterals(type)
              if (literals) {
                const covered = new Set()
                let hasDynamicCase = false
                for (const clause of node.caseBlock.clauses) {
                  if (!ts.isCaseClause(clause)) continue
                  const caseExpr = unwrapParens(clause.expression)
                  const direct = literalValueOf(caseExpr)
                  if (direct !== null) {
                    covered.add(direct)
                    continue
                  }
                  const caseType = project.checker.getTypeAtLocation(caseExpr)
                  if (
                    caseType &&
                    ((typeof caseType.isStringLiteralType === 'function' && caseType.isStringLiteralType()) ||
                      (typeof caseType.isNumberLiteralType === 'function' && caseType.isNumberLiteralType()))
                  ) {
                    covered.add(caseType.value)
                    continue
                  }
                  const unionVals = closedUnionLiterals(caseType)
                  if (unionVals) {
                    for (const v of unionVals) covered.add(v)
                    continue
                  }
                  hasDynamicCase = true
                }
                if (!hasDynamicCase) {
                  const missing = literals.filter(v => !covered.has(v))
                  if (missing.length > 0) {
                    errors.push(
                      `${relative(rootDir, abs)}:${lineOf(node.pos)} has a non-exhaustive switch missing: ${missing.map(v => JSON.stringify(v)).join(', ')}.`,
                    )
                  }
                }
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

export function checkTypeSafety(root, errors) {
  const rootDir = realpathSync(root)
  const files = prodFiles(rootDir)
  const matchedAllowed = new Set()
  const isFullRepo =
    existsSync(join(rootDir, 'omp/src/host.ts')) && existsSync(join(rootDir, 'herdr/src/paint-row-views.ts'))
  const texts = new Map()
  for (const path of files) {
    texts.set(path, readFileSync(join(rootDir, path), 'utf8'))
  }
  if (files.length > 0) {
    const api = new API({ cwd: rootDir })
    try {
      const snapshot = api.updateSnapshot({ openFiles: files.map(p => join(rootDir, p)) })
      for (const path of files) {
        const abs = join(rootDir, path)
        const source = snapshot.getDefaultProjectForFile(abs)?.program.getSourceFile(abs)
        if (!source) continue
        const text = texts.get(path)
        checkSuppressions(path, source, text, errors)
        checkAstEscapes(path, source, text, matchedAllowed, errors)
      }
    } finally {
      api.close()
    }
  }
  if (isFullRepo) {
    for (const [i, entry] of ALLOWED_DOUBLE_CASTS.entries()) {
      if (!matchedAllowed.has(i))
        errors.push(`ALLOWED_DOUBLE_CASTS[${i}] (${entry.file}: "${entry.match}") matched nothing; remove stale entry.`)
    }
  }
  checkExhaustiveSwitches(rootDir, errors)
}
