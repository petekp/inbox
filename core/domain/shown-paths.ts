// The words a button names a file with: its name alone when that says which file it is, else enough of its path.

import { isAbsolutePathOn, joinPath } from './local-paths'

/** The longest path a button shows whole. A longer one loses folders from its middle. */
const PATH_CHARS = 48

const HOME = /^(?:\/Users\/[^/]+|\/home\/[^/]+|\/root)(?=\/|$)/

/**
 * The folder Claude Code gives each session for its passing files: "s", then the session's id. Older versions put the
 * slug of the session's folder where the "s" is.
 */
const SCRATCH = /^(?:\/private)?\/tmp\/claude-\d+\/([^/]+)\/[^/]+\/scratchpad\/(.+)$/

const slugOf = (folder: string) => folder.replace(/[^A-Za-z0-9]/g, '-')

const partsOf = (path: string) => path.split('/').filter(part => part !== '' && part !== '.')

/**
 * A path from the root or the home folder, with the home folder of `folder`'s owner written "~". A relative one stays so
 * without `folder`, or when it leaves a folder with "..".
 */
function wholePath(path: string, folder: string | null): string {
  const isFromAnywhere = isAbsolutePathOn(folder, path) || path.startsWith('~/')
  const isKept = isFromAnywhere || !folder || partsOf(path).includes('..')
  const full = isKept ? path : joinPath(folder, path)
  const home = folder ? HOME.exec(folder)?.[0] : undefined
  const isInHome = home !== undefined && full.startsWith(`${home}/`)
  const fromHome = isInHome ? `~${full.slice(home.length)}` : full

  return `${fromHome.startsWith('/') ? '/' : ''}${partsOf(fromHome).join('/')}`
}

/** The path of a file under the session's folder or its scratch folder, from there, or null for a file elsewhere. */
function pathInside(path: string, folder: string | null): string | null {
  const whole = wholePath(path, folder)
  if (partsOf(whole).includes('..')) return null
  const isFromAnywhere = /^[~/]/.test(whole)
  if (!isFromAnywhere) return whole
  if (!folder) return null
  const top = `${wholePath(folder, folder)}/`
  if (whole.startsWith(top)) return whole.slice(top.length)
  const [, group, inScratch] = SCRATCH.exec(path) ?? []
  const isSessionScratch = group === 's' || group === slugOf(folder)

  return inScratch !== undefined && isSessionScratch ? partsOf(inScratch).join('/') : null
}

/** `path` with folders left out of its middle until it fits `PATH_CHARS`. Its first folder and its name always stay. */
function shortened(path: string): string {
  if (path.length <= PATH_CHARS) return path
  const [first = '', ...rest] = path.split('/')
  const start = first === '' ? `/${rest.shift() ?? ''}` : first
  const ends = rest.map((_, n) => `${start}/…/${rest.slice(n + 1).join('/')}`).slice(0, -1)

  return ends.find(end => end.length <= PATH_CHARS) ?? ends.at(-1) ?? path
}

/** What a button can name the file at `path`, shortest first, each cut to `PATH_CHARS`. */
function namesOf(path: string, folder: string | null): string[] {
  const inside = pathInside(path, folder)?.split('/') ?? []
  const names = inside.map((_, n) => inside.slice(-1 - n).join('/'))

  return [...names, wholePath(path, folder)].map(shortened)
}

/**
 * How a button names the file at `path`. A file inside the session's `folder` or its scratch folder goes by its name,
 * with as many of its folders as tell it from the other files of `onRow`, the paths the row's steps name. A file
 * anywhere else shows where it is, as in "~/.ssh/config".
 */
export function shownPath(path: string, onRow: readonly string[], folder: string | null): string {
  const whole = wholePath(path, folder)
  const others = onRow.filter(other => wholePath(other, folder) !== whole)
  const isTaken = (name: string) =>
    others.some(other => wholePath(other, folder).endsWith(`/${name}`) || namesOf(other, folder).includes(name))

  return namesOf(path, folder).find(name => !isTaken(name)) ?? whole
}
