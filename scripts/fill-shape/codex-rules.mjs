// Reads the Codex tab's CSS for scripts/fill-shape/codex.mjs, in the order codex/src/tab.html includes it. A nested
// rule takes its parent's selector, with `&` replaced by it, or with the parent as its ancestor when it has no `&`. The
// declarations of a nested at-rule, such as `@starting-style` or `@media`, belong to the rule around them.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lineAt, scan, splitTop, squash } from './source.mjs'

const CSS_DIR = 'codex/src/tab-css'
const PAGE = 'codex/src/tab.html'
const GROUPING = /^@(?:media|container|supports|layer|starting-style)\b/

/**
 * One rule per selector: its file, line, place in the cascade, selector text and declarations. `unread` lists the
 * places the reader could not follow, such as a `{` that is never closed.
 */
export function rulesOf(root) {
  const page = readFileSync(join(root, PAGE), 'utf8')
  const files = [...page.matchAll(/\/\*TAB_CSS:([\w-]+)\*\//g)].map(m => `${CSS_DIR}/${m[1]}.css`)
  const rules = []
  const unread = []
  for (const file of files) {
    const src = scan(readFileSync(join(root, file), 'utf8'), { css: true })
    const where = at => `${file}:${lineAt(src.text, at)}`
    const add = (selectors, decls, at) => {
      for (const selector of selectors)
        rules.push({ file, line: lineAt(src.text, at), order: rules.length, selector: squash(selector), decls })
    }
    /** Reads the blocks from `from` to `to`. `parents` is the selector list they sit in, or null at the top. */
    const walk = (from, to, parents) => {
      const decls = []
      let at = from
      for (;;) {
        const open = src.code.indexOf('{', at)
        const isLast = open < 0 || open >= to
        const text = src.code.slice(at, isLast ? to : open)
        const split = isLast ? text.length : Math.max(text.lastIndexOf(';'), text.lastIndexOf('}')) + 1
        decls.push(...declarationsOf(text.slice(0, split)))
        if (isLast) break
        const close = src.match[open]
        if (close < 0) {
          unread.push({ where: where(open), file, element: '{', why: 'opens a block that is never closed' })
          return { decls, stop: true }
        }
        const prelude = squash(text.slice(split))
        const preludeAt = open - text.slice(split).trimStart().length
        if (GROUPING.test(prelude)) {
          const inner = walk(open + 1, close, parents)
          if (inner.stop) return inner
          if (parents) decls.push(...inner.decls)
          else if (inner.decls.length > 0)
            unread.push({ where: where(preludeAt), file, element: prelude, why: 'has declarations outside a rule' })
        } else if (!prelude.startsWith('@')) {
          const own = splitTop(prelude, ',')
          const selectors = parents
            ? parents.flatMap(p => own.map(s => (s.includes('&') ? s.replaceAll('&', p) : `${p} ${s}`)))
            : own
          const inner = walk(open + 1, close, selectors)
          if (inner.stop) return inner
          add(selectors, inner.decls, preludeAt)
        }
        at = close + 1
      }
      return { decls, stop: false }
    }
    walk(0, src.code.length, null)
  }
  return { rules, unread }
}

/** The `prop: value` declarations in `text`. */
const declarationsOf = text =>
  splitTop(text, ';')
    .filter(d => d.includes(':'))
    .map(d => {
      const colon = d.indexOf(':')
      return { prop: d.slice(0, colon).trim(), value: squash(d.slice(colon + 1)) }
    })
