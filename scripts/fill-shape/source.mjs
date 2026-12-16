// Reads TypeScript and CSS source for scripts/check-fill-shape.mjs: blanks comments and finds bracket pairs, so the
// checks can walk an expression or a rule without tripping on a bracket inside a string or a comment.

/**
 * `code` is `text` with each comment replaced by spaces, newlines kept, so an index means the same place in both.
 * `match[i]` is the index of the bracket that pairs with the one at `i`, or -1. Brackets inside strings, template
 * literals and regular expression literals are not paired. `css` reads only block comments and strings.
 */
export function scan(text, { css = false } = {}) {
  const code = text.split('')
  const match = new Int32Array(text.length).fill(-1)
  const open = []
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (code[k] !== '\n') code[k] = ' '
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      const stop = end < 0 ? text.length : end + 2
      blank(i, stop)
      i = stop - 1
    } else if (!css && ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i)
      const stop = end < 0 ? text.length : end
      blank(i, stop)
      i = stop - 1
    } else if (ch === "'" || ch === '"' || (!css && ch === '`')) {
      for (i++; i < text.length && text[i] !== ch; i++) if (text[i] === '\\') i++
    } else if (!css && ch === '/' && startsRegex(code, i)) {
      let inClass = false
      for (i++; i < text.length && (inClass || text[i] !== '/') && text[i] !== '\n'; i++) {
        if (text[i] === '\\') i++
        else if (text[i] === '[') inClass = true
        else if (text[i] === ']') inClass = false
      }
    } else if (ch === '(' || ch === '[' || ch === '{') open.push(i)
    else if (ch === ')' || ch === ']' || ch === '}') {
      const at = open.pop()
      if (at !== undefined) {
        match[at] = i
        match[i] = at
      }
    }
  }
  return { text, code: code.join(''), match }
}

/** A `/` starts a regular expression literal when what comes before it cannot end a value. */
function startsRegex(code, i) {
  let j = i - 1
  while (j >= 0 && /\s/.test(code[j])) j--
  if (j < 0) return true
  if ('(,=:[!&|?{};+-*%<>~^'.includes(code[j])) return true
  return /\b(?:return|typeof|case|in|of)$/.test(code.slice(Math.max(0, j - 6), j + 1))
}

/** The 1-based line of index `at`. */
export const lineAt = (text, at) => text.slice(0, at).split('\n').length

/** `text` split at each top-level `sep`, the parts trimmed. Brackets and quotes nest. */
export function splitTop(text, sep) {
  const parts = []
  let depth = 0
  let quote = null
  let from = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
    } else if (ch === "'" || ch === '"' || ch === '`') quote = ch
    else if ('([{'.includes(ch)) depth++
    else if (')]}'.includes(ch)) depth--
    else if (depth === 0 && ch === sep) {
      parts.push(text.slice(from, i).trim())
      from = i + 1
    }
  }
  parts.push(text.slice(from).trim())
  return parts.filter(p => p !== '')
}

/** The bracket that holds index `at` in a scanned `src`, or -1. */
export function holderOf(src, at) {
  for (let i = at - 1; i >= 0; i--) if (src.match[i] > at && '([{'.includes(src.code[i])) return i
  return -1
}

/** The value of the const or let `name` nearest before `use` in a scanned `src`, or else the first after it. */
export function constValue(src, name, use) {
  const { code } = src
  const all = [...code.matchAll(new RegExp(`\\b(?:const|let)\\s+${name}\\s*(?::[^=]+)?=\\s*`, 'g'))]
  const decl = all.findLast(m => m.index < use) ?? all[0]
  if (!decl) return null
  const from = decl.index + decl[0].length
  let to = from
  for (let depth = 0; to < code.length; to++) {
    const ch = code[to]
    if ('([{'.includes(ch)) depth++
    else if (')]}'.includes(ch)) depth--
    STATEMENT_END.lastIndex = to
    if (depth < 0 || (depth === 0 && (ch === '\n' || ch === ';') && STATEMENT_END.test(code))) break
  }
  return { at: from, text: code.slice(from, to) }
}

const STATEMENT_END = /\n\s*(?:const|let|if|return|export|function)\b|;/y

/** `[test, then, otherwise]` of a top-level `test ? then : otherwise` in `code`, or null. */
export function ternaryOf(code) {
  let depth = 0
  let question = -1
  let nested = 0
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]
    if ('([{'.includes(ch)) depth++
    else if (')]}'.includes(ch)) depth--
    else if (depth > 0) continue
    else if (ch === '?' && code[i + 1] !== '.' && code[i + 1] !== '?' && code[i - 1] !== '?') {
      if (question < 0) question = i
      else nested++
    } else if (ch === ':' && question >= 0) {
      if (nested > 0) nested--
      else return [code.slice(0, question), code.slice(question + 1, i), code.slice(i + 1)]
    }
  }
  return null
}

export const squash = s => s.replace(/\s+/g, ' ').trim()
