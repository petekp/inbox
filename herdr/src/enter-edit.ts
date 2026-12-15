/**
 * Whether `after` is `before` with one stretch, which may be empty, replaced by a line break. Herdr's text area types
 * that break for Enter, over the selection if there is one, before it fires `submit`.
 */
export function isEnterEdit(before: string, after: string): boolean {
  let start = 0
  while (start < before.length && before[start] === after[start]) start++
  const room = Math.min(before.length, after.length) - start
  let end = 0
  while (end < room && before[before.length - 1 - end] === after[after.length - 1 - end]) end++

  return after.slice(start, after.length - end) === '\n'
}
