import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const require = createRequire(new URL('../../codex/package.json', import.meta.url))
export const { API, SignatureKind } = await import(pathToFileURL(require.resolve('typescript/unstable/sync')).href)
export const ts = await import(pathToFileURL(require.resolve('typescript/unstable/ast')).href)

export const isFunction = node =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isConstructorDeclaration(node) ||
  ts.isGetAccessorDeclaration(node) ||
  ts.isSetAccessorDeclaration(node)

export const nameOf = node => (ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : null)
export const propertiesOf = node =>
  ts.isObjectLiteralExpression(node)
    ? node.properties.filter(p => ts.isPropertyAssignment(p) && nameOf(p.name) !== null)
    : []
export const propertyOf = (node, name) => propertiesOf(node).find(p => nameOf(p.name) === name)?.initializer

/** Non-code spans (strings, template text, regexes, JSX text) sorted by start offset. */
export function opaqueSpansOf(source) {
  const spans = []
  const collect = node => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isRegularExpressionLiteral(node)
    ) {
      spans.push([node.getStart(source), node.end])
      return
    }
    if (ts.isJsxText(node)) {
      spans.push([node.pos, node.end])
      return
    }
    node.forEachChild(collect)
  }
  collect(source)
  spans.sort((a, b) => a[0] - b[0])
  return spans
}

/** Genuine `//...` and `/*...*\/` comments in `text`, skipping AST-parsed strings, regexes, templates, and JSX text. */
export function commentsOf(source, text) {
  const opaque = opaqueSpansOf(source)
  const comments = []
  const len = text.length
  let i = 0
  let line = 1
  let oi = 0
  const advanceTo = next => {
    for (let k = i; k < next; k++) if (text[k] === '\n') line++
    i = next
  }
  while (i < len) {
    while (oi < opaque.length && opaque[oi][1] <= i) oi++
    if (oi < opaque.length && i >= opaque[oi][0] && i < opaque[oi][1]) {
      advanceTo(opaque[oi][1])
      continue
    }
    if (text[i] === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2)
      const end = nl < 0 ? len : nl
      comments.push({ pos: i, end, line, raw: text.slice(i, end) })
      advanceTo(end)
    } else if (text[i] === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2)
      const end = close < 0 ? len : close + 2
      comments.push({ pos: i, end, line, raw: text.slice(i, end) })
      advanceTo(end)
    } else {
      if (text[i] === '\n') line++
      i++
    }
  }
  return comments
}

export function unwrap(node) {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isAwaitExpression(node)
  )
    node = node.expression
  return node
}
