import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

import { filesUnder } from './imports.mjs'
import { API, opaqueSpansOf } from './ts.mjs'

const DIRS = [
  'core',
  'hooks',
  'node-host',
  'codex/src',
  'omp/src',
  'herdr/src',
  'antigravity/src',
  'exact/bridge',
  'fuzz',
  'evals',
]

function exactTopFiles(root) {
  if (!existsSync(join(root, 'exact'))) return []
  return readdirSync(join(root, 'exact'), { withFileTypes: true }).flatMap(entry =>
    entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [`exact/${entry.name}`] : [],
  )
}

function sourceFiles(root) {
  return [
    ...DIRS.filter(dir => existsSync(join(root, dir))).flatMap(dir =>
      filesUnder(root, dir).filter(path => /\.tsx?$/.test(path) && !path.endsWith('.d.ts')),
    ),
    ...exactTopFiles(root),
  ].filter(path => !path.startsWith('evals/results/'))
}

/**
 * Flags stacked JSDoc blocks (two `/** ... *\/` comments back-to-back before one declaration) and detached/orphaned
 * JSDoc blocks (a `/** ... *\/` comment separated by a blank line from what follows, unless it sits at the very top of
 * the file before any code or import token). Uses TypeScript's parsed AST opaque spans so regexes, strings, template
 * literals, and JSX text never trigger or corrupt scanning.
 */
export function checkDocComments(root, errors) {
  const rootDir = realpathSync(root)
  const files = sourceFiles(rootDir)
  if (files.length === 0) return
  const api = new API({ cwd: rootDir })
  try {
    const snapshot = api.updateSnapshot({ openFiles: files.map(p => join(rootDir, p)) })
    for (const path of files) {
      const abs = join(rootDir, path)
      const source = snapshot.getDefaultProjectForFile(abs)?.program.getSourceFile(abs)
      if (!source) continue
      const text = readFileSync(abs, 'utf8')
      const opaque = opaqueSpansOf(source)
      const len = text.length
      let i = 0
      let oi = 0
      let line = 1
      let seenCode = false
      let prevJsDocEnd = null
      let prevJsDocLine = 0
      let gapHasBlankLine = false
      let onlyLineCommentsBetween = true

      const advanceTo = next => {
        for (let k = i; k < next; k++) if (text[k] === '\n') line++
        i = next
      }

      const markCode = () => {
        if (prevJsDocEnd !== null && gapHasBlankLine && seenCode) {
          errors.push(
            `${path}:${prevJsDocLine} has a detached JSDoc comment (blank line before next code on line ${line}). Attach it to its declaration or turn it into a // comment.`,
          )
        }
        prevJsDocEnd = null
        gapHasBlankLine = false
        onlyLineCommentsBetween = true
        seenCode = true
      }

      while (i < len) {
        while (oi < opaque.length && opaque[oi][1] <= i) oi++
        if (oi < opaque.length && i >= opaque[oi][0] && i < opaque[oi][1]) {
          markCode()
          advanceTo(opaque[oi][1])
          continue
        }
        const ch = text[i]
        if (ch === ' ' || ch === '\t' || ch === '\r') {
          i++
          continue
        }
        if (ch === '\n') {
          line++
          i++
          if (prevJsDocEnd !== null && /\r?\n[ \t]*\r?\n/.test(text.slice(prevJsDocEnd, i))) gapHasBlankLine = true
          continue
        }
        if (ch === '/' && text[i + 1] === '/') {
          const nl = text.indexOf('\n', i + 2)
          advanceTo(nl < 0 ? len : nl)
          continue
        }
        if (ch === '/' && text[i + 1] === '*') {
          const close = text.indexOf('*/', i + 2)
          const end = close < 0 ? len : close + 2
          const raw = text.slice(i, end)
          const isJsDoc = raw.startsWith('/**') && !raw.startsWith('/***') && raw !== '/**/'
          const startLine = line
          if (isJsDoc) {
            if (prevJsDocEnd !== null && onlyLineCommentsBetween && !gapHasBlankLine) {
              errors.push(
                `${path}:${prevJsDocLine} has a stacked JSDoc comment before line ${startLine}. Merge them or remove the stale comment.`,
              )
            } else if (prevJsDocEnd !== null && gapHasBlankLine && seenCode) {
              errors.push(
                `${path}:${prevJsDocLine} has a detached JSDoc comment (blank line before next comment on line ${startLine}). Attach it to its declaration or turn it into a // comment.`,
              )
            }
            prevJsDocEnd = end
            prevJsDocLine = startLine
            gapHasBlankLine = false
            onlyLineCommentsBetween = true
          } else {
            onlyLineCommentsBetween = false
          }
          advanceTo(end)
          continue
        }

        markCode()
        i++
      }

      if (prevJsDocEnd !== null && seenCode) {
        errors.push(`${path}:${prevJsDocLine} has an orphaned JSDoc comment at the end of the file.`)
      }
    }
  } finally {
    api.close()
  }
}
