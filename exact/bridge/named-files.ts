import { posix } from 'node:path'
import { BESIDE_ENDINGS, besideType } from './preview-files'

const LONGEST_NAME = 300
/** How many names are read from one file, so that a long one cannot hold up the helper. */
export const MOST_NAMES = 5000
const FILE_END = new RegExp(`\\.(?:${BESIDE_ENDINGS.join('|')})(?=[\\s"'\`()<>,;?#\\\\]|$)`, 'gi')
/** What may stand before a file's name: a quote or bracket for one with spaces, any of these for one without. */
const QUOTED_START = /["'`()<>\n]/
const BARE_START = /[\s"'`()<>=,;\\]/

function nameEndingAt(text: string, end: number, start: RegExp): string {
  let from = end
  while (from > 0 && end - from < LONGEST_NAME && !start.test(text.charAt(from - 1))) from -= 1
  return text.slice(from, end).trim()
}

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * `path` as a file at or below a page's folder, or null when it leaves that folder, names a hidden file or folder, or is
 * of a kind a page may not load.
 */
export function besidePath(path: string): string | null {
  const hasUnsafeText = path === '' || /[\0\\]/.test(path) || path.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(path)
  if (hasUnsafeText) return null
  const clean = posix.normalize(path)
  const isHidden = clean.split('/').some(part => part === '' || part.startsWith('.'))
  return isHidden || besideType(clean) === null ? null : clean
}

/**
 * The files beside a page that `text` names, as paths from the page's folder, and whether it names more than are read.
 * `from` is the naming file's own path.
 */
export function namedFiles(text: string, from = ''): { names: Set<string>; hasMore: boolean } {
  const plain = text.replaceAll('&amp;', '&')
  const written: string[] = []
  let found = 0
  for (const match of plain.matchAll(FILE_END)) {
    if (++found > MOST_NAMES) break
    const end = match.index + match[0].length
    written.push(nameEndingAt(plain, end, QUOTED_START), nameEndingAt(plain, end, BARE_START))
  }
  const folder = posix.dirname(from)
  const names = new Set(
    written.flatMap(name => {
      const isElsewhere = /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(name)
      const path = isElsewhere ? null : besidePath(posix.join(folder, decoded(name)))
      return path === null ? [] : [path]
    }),
  )
  return { names, hasMore: found > MOST_NAMES }
}
