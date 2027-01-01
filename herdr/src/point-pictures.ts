import type { Run } from '../../core/domain/gh'
import { joinPath } from '../../core/domain/local-paths'
import { svgSize } from '../../core/domain/point-pictures'
import { EDGE_SIDE, edgeColor } from './picture-edge'

type PictureSize = { width: number; height: number }

/**
 * A picture's copy, by its path under the app home, and a small one. `size` is null when the file does not say it, and
 * `edge` is the color around it, or null when its border is see-through or unknown.
 */
export type Picture = { path: string; small: string; size: PictureSize | null; edge: string | null }

/** What the look has of a picture: its copy, why there is none, or null before either is known. */
export type PictureShown = Picture | { problem: string } | null

/** How the look copies a picture into its app home, `home`. `runOn` runs a command on the machine that holds the picture. */
type PictureIo = {
  home: () => string
  run: Run
  runOn: (machine: string) => Run
  write: (path: string, text: string) => Promise<unknown>
}

/** The copies' folder. Herdr resolves a drawn picture's path against its app home, and draws nothing for a full path. */
const FOLDER = 'inbox/pictures'

/** The exit code of the scripts here when the picture's file is not there. */
const MISSING_CODE = 3
const COPY_MS = 10_000
const FETCH_MS = 60_000
/** How long a copy that failed stands before it is due again. */
const RETRY_MS = 30_000

/** Makes the folder `$1` for this user alone, and drops the copies in it that no page used for two days. */
const TIDY = 'umask 077; mkdir -p "$1" && chmod 700 "$1" && find "$1" -type f -mtime +1 -delete'

/** Copies the picture `$1` to `$2`. A copy that is there already is kept, and marked as used. */
const COPY = `umask 077; if [ -s "$2" ]; then touch "$2"; else [ -f "$1" ] || exit ${MISSING_CODE}; cp "$1" "$2.$$" && mv "$2.$$" "$2"; fi`

/** Turns the text `$1` back into the picture it holds, at `$2`. */
const DECODE = 'umask 077; base64 -d < "$1" > "$2.$$" && mv "$2.$$" "$2"; code=$?; rm -f "$1"; exit $code'

/** Says what the picture `$1` is, how an SVG starts, and a WebP's size, which `file` leaves out of an animated one. */
const DESCRIBE = `file -b "$1"; case "$1" in *.svg) head -c 2048 "$1" ;; *.webp) sips -g pixelWidth -g pixelHeight "$1" | awk '/pixel/ { print $2 }' | paste -s -d x - ;; esac`

/** The longest side of a picture's small copy, in pixels. */
const SMALL_SIDE = 360

/** Makes the small copy `$2` of the picture `$1`, then prints a smaller one as the hex of a BMP. */
const SHRINK = `umask 077; sips -Z ${SMALL_SIDE} -s format png "$1" --out "$2" >/dev/null 2>&1; sips -z ${EDGE_SIDE} ${EDGE_SIDE} -s format bmp "$1" --out "$2.bmp" >/dev/null 2>&1 && xxd -p "$2.bmp"; rm -f "$2.bmp"; [ -s "$2" ]`

const script = (text: string, ...args: string[]) => ['sh', '-c', text, 'sh', ...args]

/** The size in what `DESCRIBE` printed, or null when it names none. */
export function describedSize(text: string): PictureSize | null {
  const pixels = /(?:^|, )(\d+)(\+1)? ?x ?(\d+)(\+1)?(?:,|\s|$)/m.exec(text)
  if (!pixels) return svgSize(text)
  const size = { width: Number(pixels[1]) + (pixels[2] ? 1 : 0), height: Number(pixels[3]) + (pixels[4] ? 1 : 0) }

  return size.width > 0 && size.height > 0 ? size : null
}

/** A short name for `text`, so pictures of one name in two folders, or on two machines, get two copies. */
function hashOf(text: string): string {
  let hash = 5381
  for (const char of text) hash = (Math.imul(hash, 33) + (char.codePointAt(0) ?? 0)) >>> 0

  return hash.toString(36)
}

const nameOf = (path: string): string => path.split('/').at(-1) ?? ''

const keyOf = (path: string, machine: string | null, givenAt?: number): string =>
  [machine ?? '', path, ...(givenAt === undefined ? [] : [givenAt])].join(' ')

const notCopied = (machine: string | null): { problem: string } => ({
  problem: machine === null ? 'it could not be copied' : `it could not be fetched from ${machine}`,
})

type Kept = { shown: NonNullable<PictureShown>; at: number }

/**
 * The pictures on screen, copied into the app home, since Herdr draws a file only from there. One on another machine is
 * fetched as text, since Herdr's calls carry no bytes. `givenAt` tells a picture from one given before it under the same
 * path, so the later one gets a copy of its own.
 */
export class PointPictures {
  private readonly kept = new Map<string, Kept>()
  private readonly newest = new Map<string, string>()
  private isTidy = false
  private fetches = 0

  constructor(private readonly io: PictureIo) {}

  /** What the look has of the picture at `path` on `machine`, null for this computer. */
  shownOf(path: string, machine: string | null, givenAt?: number): PictureShown {
    return this.kept.get(keyOf(path, machine, givenAt))?.shown ?? null
  }

  /** The full path of the newest copy of the picture at `path` on `machine`, or null when the look has none. */
  copyOf(path: string, machine: string | null): string | null {
    return this.newest.get(keyOf(path, machine)) ?? null
  }

  /** Whether `copy` has something to do for the picture at `path` on `machine`. */
  isDue(path: string, machine: string | null, now: number, givenAt?: number): boolean {
    const kept = this.kept.get(keyOf(path, machine, givenAt))

    return kept === undefined || ('problem' in kept.shown && now - kept.at >= RETRY_MS)
  }

  /** Copies the picture at `path` on `machine`. `shownOf` then gives the copy, or why there is none. */
  async copy(path: string, machine: string | null, givenAt?: number): Promise<void> {
    const key = keyOf(path, machine, givenAt)
    const drawn = `${FOLDER}/${hashOf(key)}-${nameOf(path)}`
    const shown = await this.copied(path, machine, drawn).catch(() => notCopied(machine))
    this.kept.set(key, { shown, at: Date.now() })
    if ('path' in shown) this.newest.set(keyOf(path, machine), joinPath(this.io.home(), shown.path))
  }

  private async copied(path: string, machine: string | null, drawn: string): Promise<Kept['shown']> {
    const { io } = this
    const copy = joinPath(io.home(), drawn)
    const opts = { cwd: '/', timeoutMs: COPY_MS }
    if (!this.isTidy) await io.run(script(TIDY, joinPath(io.home(), FOLDER)), opts)
    this.isTidy = true
    const code =
      machine === null ? (await io.run(script(COPY, path, copy), opts)).code : await this.fetched(path, machine, copy)
    if (code === MISSING_CODE) return { problem: 'the file is missing' }
    if (code !== 0) return notCopied(machine)
    const small = `${drawn}.small.png`
    const [described, shrunk] = await Promise.all([
      io.run(script(DESCRIBE, copy), opts),
      io.run(script(SHRINK, copy, joinPath(io.home(), small)), opts),
    ])
    const size = describedSize(described.stdout)
    const isShrunk = shrunk.code === 0
    if (size === null && !isShrunk) return { problem: 'the file is not a picture' }

    return { path: drawn, small: isShrunk ? small : drawn, size, edge: edgeColor(shrunk.stdout) }
  }

  private async fetched(path: string, machine: string, copy: string): Promise<number> {
    const { io } = this
    const opts = { cwd: '/', timeoutMs: COPY_MS }
    if ((await io.run(script(COPY, '', copy), opts)).code === 0) return 0
    const read = `[ -f "$1" ] || exit ${MISSING_CODE}; base64 < "$1"`
    const { code, stdout } = await io.runOn(machine)(script(read, path), { ...opts, timeoutMs: FETCH_MS })
    if (code !== 0) return code
    this.fetches += 1
    // Herdr writes no file that is there already, and one can be left by a fetch that was cut short.
    const text = `${copy}.${Date.now()}-${this.fetches}.txt`
    await io.write(text, stdout)

    return (await io.run(script(DECODE, text, copy), opts)).code
  }
}
