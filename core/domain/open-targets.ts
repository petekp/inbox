import type { Run } from './gh'
import { isAppLink } from './step-forms'
import { isAbsolutePathOn, joinPath } from './local-paths'

export function baseName(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() ?? path
}

function localPath(raw: string, root: string, home: string): string {
  if (raw.startsWith('~/')) return home + raw.slice(1)
  if (isAbsolutePathOn(root, raw)) return raw

  return joinPath(root, raw.replace(/^\.\//, ''))
}

const types = (names: string): ReadonlySet<string> => new Set(names.trim().split(/\s+/))

/** The types that open in the app macOS assigns them: prose, data, source code, web pages, images, PDF, video and sound. */
const SHOWN_TYPES = types(`
  txt text md markdown mdown mdx rst adoc org log csv tsv json jsonl ndjson json5 jsonc yaml yml toml ini cfg conf env
  properties lock diff patch tex bib srt vtt plist
  ts tsx mts cts js jsx mjs cjs css scss sass less vue svelte astro go rs swift c h cc cpp cxx hpp m mm java kt kts scala
  cs fs dart ex exs erl hs ml clj elm zig nim r jl sql graphql gql proto prisma tf hcl nix cmake gradle
  html htm svg png jpg jpeg gif webp avif heic heif tif tiff bmp ico icns pdf
  mp4 m4v mov webm mkv avi mp3 m4a wav aif aiff aac flac ogg
`)

/** Source code some apps run when they open it, as iTerm does a shell script, so it opens in the default text editor. */
const SCRIPT_TYPES = types('sh bash zsh fish csh ksh ps1 bat py pyw rb pl pm php lua tcl awk sed')

/** A file name's type, lower case, or null for a name with none, such as "Makefile" and ".gitignore". */
function typeOf(path: string): string | null {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')

  return dot <= 0 ? null : name.slice(dot + 1).toLowerCase()
}

/** What a path leads to: its real path with every link followed, and what is there. */
type Found = { path: string; kind: (typeof KINDS)[number] }

/** What opens for an "own-app" file is set in Finder, whatever its type: an app chosen for that file, or the file a Finder alias points to. */
const KINDS = ['file', 'program', 'own-app', 'folder'] as const

/**
 * Where what a path leads to opens. A file of a type in `SHOWN_TYPES` opens in the app macOS assigns it. A script and a
 * file with no type open in the default text editor. A folder, a program and any other file is shown in Finder.
 */
function openerOf({ path, kind }: Found): 'app' | 'editor' | 'finder' {
  if (kind !== 'file') return 'finder'
  const type = typeOf(path)
  if (type !== null && SHOWN_TYPES.has(type)) return 'app'
  const isHiddenFile = baseName(path).startsWith('.')

  return type === null || SCRIPT_TYPES.has(type) || isHiddenFile ? 'editor' : 'finder'
}

/** The command that opens what a path leads to, and `fallback` for a file whose type has no assigned app. */
function openCommands(found: Found): { argv: string[]; fallback: string[] | null } {
  const inEditor = ['open', '-t', found.path]
  const opener = openerOf(found)
  if (opener === 'app') return { argv: ['open', found.path], fallback: inEditor }

  return { argv: opener === 'editor' ? inEditor : ['open', '-R', found.path], fallback: null }
}

/** The types that install, start or set up something when they open. */
const PROGRAM_TYPES = types(`
  app action workflow command tool terminal dmg iso pkg mpkg scpt scptd applescript jar jnlp exe msi com scr deb rpm apk ipa
  appimage run mobileconfig provisionprofile shortcut kext prefpane saver plugin qlgenerator osax definition caction wflow
  webloc inetloc fileloc vncloc afploc ftploc mailloc newsloc atloc webbookmark url desktop
  img cdr toast udif sparseimage sparsebundle mcpb dxt safariextz class pyc dylib
`)

/** Whether a file of this name is a program, or starts one when it opens, whatever its mode says. */
export const isProgramType = (path: string): boolean => PROGRAM_TYPES.has(typeOf(path.replace(/[\s.]+$/, '')) ?? '')

/** Whether `openTarget` only shows a plain file of this name in Finder. */
export const isShownInFinderByType = (path: string): boolean => openerOf({ path, kind: 'file' }) === 'finder'

const GONE_CODE = 3

/**
 * Prints a `Found` for the path $1: its kind, its real path and "end", each on a line.
 * The shell drops line breaks at the end of what a command prints, so "end" keeps those of a name.
 * The top bit of the ninth byte of FinderInfo marks a Finder alias. A file whose settings cannot be read counts as "own-app".
 */
const FIND = `
is_set_in_finder() {
  [ -x /usr/bin/xattr ] || return 1
  names=$(/usr/bin/xattr "$1" 2>/dev/null) || return 0
  case $names in *com.apple.LaunchServices.OpenWith*) return 0 ;; esac
  case $names in *com.apple.FinderInfo*) ;; *) return 1 ;; esac
  set -- $(/usr/bin/xattr -px com.apple.FinderInfo "$1" 2>/dev/null)
  case $9 in [0-7][0-9A-Fa-f]) return 1 ;; esac
}
real=$(readlink -n -f "$1" && printf end) || exit ${GONE_CODE}
real=\${real%end}
[ -e "$real" ] || exit ${GONE_CODE}
if [ ! -f "$real" ]; then kind=folder
elif [ -x "$real" ]; then kind=program
elif is_set_in_finder "$real"; then kind=own-app
else kind=file
fi
printf '%s\\n%s\\nend' "$kind" "$real"
`

const OPEN_TIMEOUT_MS = 10_000
const ANSWER_SECONDS = 2
/** The code `curl` ends with when it could not connect. A page that only takes long has a server. */
const NO_CONNECTION_CODE = 7
/** What a proxy on this computer answers for a server behind it that stopped. */
const STOPPED_BEHIND_PROXY = new Set(['502', '503', '504'])

/**
 * What asks the page at `url` for its head and prints the HTTP status, for `isAnswered`. It uses no proxy set for the
 * shell, takes a certificate the server signed itself and, with `-q` first, reads no `~/.curlrc`.
 */
export const ANSWER_ARGV = (url: string): string[] => [
  'curl',
  ...['-q', '-s', '-k', '-g', '-I', '-o', '/dev/null', '-w', '%{http_code}', '--noproxy', '*'],
  ...['--connect-timeout', `${ANSWER_SECONDS}`, '--max-time', `${ANSWER_SECONDS}`, url],
]

/** Whether a server answers, from how `ANSWER_ARGV` ended and what it printed. One it cannot tell of counts as answering. */
export const isAnswered = (code: number, printed: string): boolean =>
  code !== NO_CONNECTION_CODE && !STOPPED_BEHIND_PROXY.has(printed.trim())

const look = (run: Run, path: string) => run(['sh', '-c', FIND, 'sh', path], { cwd: '/', timeoutMs: OPEN_TIMEOUT_MS })

/** Whether `openTarget` only shows the file or folder at the full `path` in Finder. False when it cannot tell. */
export async function isShownInFinder(run: Run, path: string): Promise<boolean> {
  const looked = await look(run, path)
  const found = looked.code === 0 ? readFound(looked.stdout) : null

  return found !== null && openerOf(found) === 'finder'
}

/**
 * Opens a web link or a link that opens an app, or a path as `openCommands` decides. A path is followed to the real file
 * once, and that file is both checked and opened. Returns why it could not, or null.
 */
export async function openTarget(run: Run, target: string, root: string, home: string): Promise<string | null> {
  const start = (argv: string[]) => run(argv, { cwd: '/', timeoutMs: OPEN_TIMEOUT_MS })
  const failure = (r: { code: number; stderr: string }) => r.stderr.trim() || `open exited ${r.code}`
  if (/^https?:\/\//.test(target) || isAppLink(target)) {
    const r = await start(['open', target])
    return r.code === 0 ? null : failure(r)
  }
  const path = localPath(target, root || '/', home)
  const looked = await look(run, path)
  if (looked.code === GONE_CODE) return 'it is not on this computer'
  const found = looked.code === 0 ? readFound(looked.stdout) : null
  if (!found) return looked.stderr.trim() || 'the inbox could not check it'
  const { argv, fallback } = openCommands(found)
  const r = await start(argv)
  const retry = r.code !== 0 && fallback ? await start(fallback) : r

  return retry.code === 0 ? null : failure(retry)
}

function readFound(printed: string): Found | null {
  const [, name, path = ''] = /^(.*)\n(\/[\s\S]*)\nend$/.exec(printed) ?? []
  const kind = KINDS.find(k => k === name)

  return kind ? { path, kind } : null
}
