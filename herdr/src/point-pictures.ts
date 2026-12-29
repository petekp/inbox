import type { Run } from '../../core/domain/gh'
import { joinPath } from '../../core/domain/local-paths'
import type { PictureShown } from './draw-points'
import type { PictureSize } from './points-block'
import { ReadGate } from './reads'

/** How the look copies a picture into its app home, `home`. `runOn` runs a command on the machine that holds the picture. */
type PictureIo = {
  home: () => string
  run: Run
  runOn: (machine: string) => Run
  write: (path: string, text: string) => Promise<unknown>
}

export type PictureContext = {
  spawn(body: (cx: PictureContext) => Promise<void>): unknown
  notify(): void
}

/** The copies' folder. Herdr resolves a drawn picture's path against its app home, and draws nothing for a full path. */
const FOLDER = 'inbox/pictures'

/** The exit code of the scripts here when the picture's file is not there. */
const MISSING_CODE = 3
const COPY_MS = 10_000
const FETCH_MS = 60_000
/** How long a copy that failed stands before a draw asks for it again. */
const RETRY_MS = 30_000

/** Makes the folder `$1` for this user alone, and drops the copies in it that no page used for two days. */
const TIDY = 'umask 077; mkdir -p "$1" && chmod 700 "$1" && find "$1" -type f -mtime +1 -delete'

/** Copies the picture `$1` to `$2`. A copy that is there already is kept, and marked as used. */
const COPY = `umask 077; if [ -s "$2" ]; then touch "$2"; else [ -f "$1" ] || exit ${MISSING_CODE}; cp "$1" "$2.$$" && mv "$2.$$" "$2"; fi`

/** Turns the text `$1` back into the picture it holds, at `$2`. */
const DECODE = 'umask 077; base64 -d < "$1" > "$2.$$" && mv "$2.$$" "$2"; code=$?; rm -f "$1"; exit $code'

/** Says what the picture `$1` is, and how an SVG starts. */
const DESCRIBE = 'file -b "$1"; case "$1" in *.svg) head -c 2048 "$1" ;; esac'

const script = (text: string, ...args: string[]) => ['sh', '-c', text, 'sh', ...args]

/** The size in what `DESCRIBE` printed, or null when it names none. */
export function describedSize(text: string): PictureSize | null {
  const pixels = /(?:^|, )(\d+)(\+1)? ?x ?(\d+)(\+1)?(?:,|\s|$)/.exec(text)
  const box = /viewBox=["'][\d.\s,-]*?([\d.]+)[\s,]+([\d.]+)["']/i.exec(text)
  const sides = /<svg[^>]*?\swidth=["']([\d.]+)(?:px)?["'][^>]*?\sheight=["']([\d.]+)(?:px)?["']/i.exec(text)
  const size = pixels
    ? { width: Number(pixels[1]) + (pixels[2] ? 1 : 0), height: Number(pixels[3]) + (pixels[4] ? 1 : 0) }
    : { width: Number((sides ?? box)?.[1]), height: Number((sides ?? box)?.[2]) }

  return size.width > 0 && size.height > 0 ? size : null
}

/** A short name for `text`, so pictures of one name in two folders, or on two machines, get two copies. */
function hashOf(text: string): string {
  let hash = 5381
  for (const char of text) hash = (Math.imul(hash, 33) + (char.codePointAt(0) ?? 0)) >>> 0

  return hash.toString(36)
}

const nameOf = (path: string): string => path.split('/').at(-1) ?? ''

const NOT_MADE: PictureShown = { path: null, size: null }

type Kept = { shown: PictureShown; at: number }

/**
 * The pictures of the points on screen, copied into the app home, since Herdr draws a file only from there. One on
 * another machine is fetched as text, since Herdr's calls carry no bytes. The first draw to ask for a picture starts
 * its copy, and the look draws again once it is there.
 */
export class PointPictures {
  private readonly kept = new Map<string, Kept>()
  private readonly copying = new ReadGate()
  private isTidy = false

  constructor(private readonly io: PictureIo) {}

  /** The picture at `path` on `machine`, null for this computer: its copy, why there is none, or neither yet. */
  shownOf(path: string, machine: string | null, now: number, cx: PictureContext): PictureShown {
    const key = `${machine ?? ''} ${path}`
    const kept = this.kept.get(key)
    const isFailed = kept !== undefined && 'problem' in kept.shown
    const isDue = kept === undefined || (isFailed && now - kept.at >= RETRY_MS)
    if (isDue)
      this.copying.run(key, true, cx, async cx => {
        const last = this.kept.get(key)
        if (last && !('problem' in last.shown)) return
        const shown = await this.copied(path, machine, `${FOLDER}/${hashOf(key)}-${nameOf(path)}`)
        this.kept.set(key, { shown, at: Date.now() })
        cx.notify()
      })

    return kept?.shown ?? NOT_MADE
  }

  private async copied(path: string, machine: string | null, drawn: string): Promise<PictureShown> {
    const { io } = this
    const copy = joinPath(io.home(), drawn)
    const opts = { cwd: '/', timeoutMs: COPY_MS }
    if (!this.isTidy) await io.run(script(TIDY, joinPath(io.home(), FOLDER)), opts)
    this.isTidy = true
    const code =
      machine === null ? (await io.run(script(COPY, path, copy), opts)).code : await this.fetched(path, machine, copy)
    if (code === MISSING_CODE) return { problem: 'the file is missing' }
    if (code !== 0)
      return { problem: machine === null ? 'it could not be copied' : `it could not be fetched from ${machine}` }
    const { stdout } = await io.run(script(DESCRIBE, copy), opts)

    return { path: drawn, size: describedSize(stdout) }
  }

  private async fetched(path: string, machine: string, copy: string): Promise<number> {
    const { io } = this
    const opts = { cwd: '/', timeoutMs: COPY_MS }
    if ((await io.run(script(COPY, '', copy), opts)).code === 0) return 0
    const read = `[ -f "$1" ] || exit ${MISSING_CODE}; base64 < "$1"`
    const { code, stdout } = await io.runOn(machine)(script(read, path), { ...opts, timeoutMs: FETCH_MS })
    if (code !== 0) return code
    const text = `${copy}.txt`
    await io.write(text, stdout)

    return (await io.run(script(DECODE, text, copy), opts)).code
  }
}
