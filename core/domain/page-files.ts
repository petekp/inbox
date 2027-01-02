// Which files a page an agent wrote may bring with it, for each look that copies or serves one from another place.

const PICTURES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
}

const BESIDE_TYPES: Record<string, string> = {
  ...PICTURES,
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
}

/** The name endings of the files a page may load from beside itself. */
export const BESIDE_ENDINGS = Object.keys(BESIDE_TYPES)

export const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''

const hasType = (types: Record<string, string>, name: string) => Object.hasOwn(types, extensionOf(name))

/** The type of a file a page may load from beside itself, or null for one it may not. */
export const besideType = (name: string): string | null =>
  hasType(BESIDE_TYPES, name) ? (BESIDE_TYPES[extensionOf(name)] ?? null) : null

export const isPicture = (name: string) => hasType(PICTURES, name)

export const isPage = (name: string) => /^html?$/.test(extensionOf(name))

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

/** A relative path with its "." and ".." parts worked out. One that leaves its folder still starts with "..". */
function cleanPath(path: string): string {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    const isStepBack = part === '..' && parts.length > 0 && parts.at(-1) !== '..'
    if (isStepBack) parts.pop()
    else parts.push(part)
  }

  return parts.join('/') + (path.endsWith('/') ? '/' : '')
}

/**
 * `path` as a file at or below a page's folder, or null when it leaves that folder, names a hidden file or folder, or is
 * of a kind a page may not load.
 */
export function besidePath(path: string): string | null {
  const hasUnsafeText = path === '' || /[\0\\]/.test(path) || path.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(path)
  if (hasUnsafeText) return null
  const clean = cleanPath(path)
  const isHidden = clean.split('/').some(part => part === '' || part.startsWith('.'))
  return isHidden || besideType(clean) === null ? null : clean
}

/**
 * The files beside a page among the names in `written`, as paths from the page's folder. `from` is the path of the file
 * they are written in.
 */
export function besideNames(written: readonly string[], from = ''): Set<string> {
  const folder = from.split('/').slice(0, -1).join('/') || '.'

  return new Set(
    written.flatMap(name => {
      const isElsewhere = /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(name)
      const path = isElsewhere ? null : besidePath(cleanPath(`${folder}/${decoded(name)}`))
      return path === null ? [] : [path]
    }),
  )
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

  return { names: besideNames(written, from), hasMore: found > MOST_NAMES }
}
