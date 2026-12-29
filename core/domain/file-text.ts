import type { Run } from './gh'
import { isAbsolutePathOn, joinPath } from './local-paths'

/** The largest file a press copies, in bytes. */
export const COPIED_FILE_LIMIT = 1024 * 1024

const GONE_CODE = 3
const NO_FILE_CODE = 4
const TOO_LARGE_CODE = 5
const CHANGED_CODE = 6

/**
 * Prints the text of the file $1, then "end", which shows that all of it came. It follows links to the real file, as an
 * open does, and reads no more than $2 bytes.
 */
const READ = `
case $1 in "~/"*) path=$HOME/\${1#??} ;; *) path=$1 ;; esac
real=$(readlink -n -f "$path" && printf end) || exit ${GONE_CODE}
real=\${real%end}
[ -e "$real" ] || exit ${GONE_CODE}
[ -f "$real" ] || exit ${NO_FILE_CODE}
size=$(wc -c < "$real") || exit 1
[ "$size" -le "$2" ] || exit ${TOO_LARGE_CODE}
head -c "$2" "$real" || exit 1
[ "$(wc -c < "$real")" -eq "$size" ] || exit ${CHANGED_CODE}
printf end
`

const READ_TIMEOUT_MS = 10_000

const REFUSALS: ReadonlyMap<number, string> = new Map([
  [GONE_CODE, 'it no longer exists'],
  [NO_FILE_CODE, 'it is not a file'],
  [TOO_LARGE_CODE, 'it is over 1 MB'],
  [CHANGED_CODE, 'it changed while the inbox read it'],
])

/** A NUL, or the mark a decoder puts in place of bytes that are no UTF-8 text. */
const NOT_TEXT = /[\0\u{fffd}]/u

/** Why `text`, the whole of a file, is not copied, or null. */
export const copyProblem = (text: string): string | null =>
  text === '' ? 'it is empty' : NOT_TEXT.test(text) ? 'it is not a text file' : null

/**
 * Reads the text file at `path` on the machine `run` runs on, and hands its text to `copy`. A relative path starts from
 * `folder`, the session's folder. Returns why the text was not copied, or null.
 */
export async function copyFileText(
  run: Run,
  path: string,
  folder: string | null,
  copy: (text: string) => string | null | Promise<string | null>,
): Promise<string | null> {
  const isFromAnywhere = path.startsWith('~/') || isAbsolutePathOn(folder, path)
  if (!isFromAnywhere && !folder) return "the session's folder is not known"
  const target = isFromAnywhere || !folder ? path : joinPath(folder, path.replace(/^\.\//, ''))
  const argv = ['sh', '-c', READ, 'sh', target, String(COPIED_FILE_LIMIT)]
  const read = await run(argv, { cwd: '/', timeoutMs: READ_TIMEOUT_MS })
  const isWhole = read.code === 0 && read.stdout.endsWith('end')
  if (!isWhole) return REFUSALS.get(read.code) ?? 'the inbox could not read it'
  const text = read.stdout.slice(0, -'end'.length)

  return copyProblem(text) ?? copy(text)
}
