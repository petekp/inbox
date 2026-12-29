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

/** Why a file's text is not copied, as the row says it after "Could not copy" and the file. */
export const FILE_REFUSALS = {
  'no-folder': "the session's folder is not known",
  gone: 'it no longer exists',
  'not-a-file': 'it is not a file',
  'too-large': 'it is over 1 MB',
  changed: 'it changed while the inbox read it',
  unread: 'the inbox could not read it',
} as const

const REFUSAL_OF_CODE: ReadonlyMap<number, keyof typeof FILE_REFUSALS> = new Map([
  [GONE_CODE, 'gone'],
  [NO_FILE_CODE, 'not-a-file'],
  [TOO_LARGE_CODE, 'too-large'],
  [CHANGED_CODE, 'changed'],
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
  if (!isFromAnywhere && !folder) return FILE_REFUSALS['no-folder']
  const target = isFromAnywhere || !folder ? path : joinPath(folder, path.replace(/^\.\//, ''))
  const argv = ['sh', '-c', READ, 'sh', target, String(COPIED_FILE_LIMIT)]
  const read = await run(argv, { cwd: '/', timeoutMs: READ_TIMEOUT_MS })
  const isWhole = read.code === 0 && read.stdout.endsWith('end')
  if (!isWhole) return FILE_REFUSALS[REFUSAL_OF_CODE.get(read.code) ?? 'unread']
  const text = read.stdout.slice(0, -'end'.length)

  return copyProblem(text) ?? copy(text)
}
