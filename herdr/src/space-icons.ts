import type { Run } from '../../core/domain/gh'
import { joinPath } from '../../core/domain/local-paths'
import {
  ICON_END_BYTES,
  ICON_MAX_BYTES,
  ICON_READ_AGAIN_MS,
  ICON_START_BYTES,
  iconFilesOf,
  ICONS_FOLDER,
  isIcon,
} from '../../core/remote/space-icons'
import type { ProjectIcon } from './project-block'
import type { SharedValues } from './put-away'
import { ReadGate, type ReadContext } from './reads'

/** The shared values Herdr's sidebar keeps of its Spaces, by a Space's id: its picture, and its color. */
const ICONS_KEY = 'space.icons'
const COLORS_KEY = 'space.colors'

/** The color of a Space that has none of its own in the sidebar. */
const UNSET_COLOR = 'ansi6'

const READ_MS = 5_000

/**
 * Prints the place among the files `$2` on of each plain file in folder `$1` of at most `ICON_MAX_BYTES`, with its first
 * and last bytes in hex.
 */
const FILE_ENDS = `cd "$1" || exit 0; shift; n=0; for f; do f="./$f"; [ -f "$f" ] && [ ! -L "$f" ] && [ "$(wc -c < "$f")" -le ${ICON_MAX_BYTES} ] && echo "$n $({ head -c ${ICON_START_BYTES} "$f"; tail -c ${ICON_END_BYTES} "$f"; } | xxd -p -c ${ICON_START_BYTES + ICON_END_BYTES})"; n=$((n + 1)); done; exit 0`

const bytesOf = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], byte => parseInt(byte, 16))

/** The files among `files` that `printed`, the output of `FILE_ENDS`, shows to be pictures. */
const picturesIn = (printed: string, files: readonly string[]): Set<string> =>
  new Set(
    printed.split('\n').flatMap(line => {
      const [place = '', hex = ''] = line.split(' ')
      const bytes = bytesOf(hex)
      const file = files[Number(place)]
      return file !== undefined && isIcon(bytes.subarray(0, ICON_START_BYTES), bytes.subarray(ICON_START_BYTES))
        ? [file]
        : []
    }),
  )

/** What the look has of the sidebar's icons: each Space's picture, null while it is read, and each letter's color. */
export type SpaceIconsDraw = {
  /** Whether the sidebar keeps icons, without which a letter's tile is quiet. */
  hasSidebar: boolean
  pictures: Readonly<Record<string, string | null>>
  colors: Readonly<Record<string, string>>
}

export type IconIo = { home: () => string; run: Run }

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** The icons Herdr's sidebar shows for the projects. */
export class SpaceIcons {
  private readonly files = new Map<string, { isPicture: boolean; at: number }>()
  private readonly reads = new ReadGate()

  constructor(
    private readonly app: SharedValues,
    private readonly io: IconIo | null,
  ) {}

  /** Each Space's picture file. */
  private get named(): [space: string, file: string][] {
    return iconFilesOf(this.app.shared?.(ICONS_KEY))
  }

  /** Reads each file that is new or was read a while ago, so a missing, broken or huge one gives the letter. */
  check<C extends { notify(): void }>(cx: ReadContext<C>, now: number): void {
    const { io } = this
    if (io === null) return
    const isDue = (file: string) => {
      const read = this.files.get(file)
      return read === undefined || now - read.at >= ICON_READ_AGAIN_MS
    }
    const due = [...new Set(this.named.map(([, file]) => file).filter(isDue))]
    if (due.length === 0) return
    this.reads.run(ICONS_FOLDER, true, cx, async readCx => {
      const folder = joinPath(io.home(), ICONS_FOLDER)
      const pictures = await io
        .run(['sh', '-c', FILE_ENDS, 'sh', folder, ...due], { cwd: '/', timeoutMs: READ_MS })
        .then(({ code, stdout }) => (code === 0 ? picturesIn(stdout, due) : null))
        .catch(() => null)
      const changed = due.filter(file => {
        const was = this.files.get(file)?.isPicture
        const isPicture = pictures?.has(file) ?? was ?? false
        this.files.set(file, { isPicture, at: Date.now() })
        return isPicture !== was
      })
      if (changed.length > 0) readCx.notify()
    })
  }

  drawInput(): SpaceIconsDraw {
    const pictures: Record<string, string | null> = {}
    for (const [space, file] of this.named) {
      const read = this.files.get(file)
      if (read === undefined) pictures[space] = null
      else if (read.isPicture) pictures[space] = `${ICONS_FOLDER}/${file}`
    }
    const colors = this.app.shared?.(COLORS_KEY)
    const named = Object.entries(recordOf(colors)).filter((e): e is [string, string] => typeof e[1] === 'string')

    return {
      hasSidebar: this.app.shared?.(ICONS_KEY) != null || colors != null,
      pictures,
      colors: Object.fromEntries(named),
    }
  }
}

/** The icon of a project in `space`, which is null where no terminal of it names one. */
export function iconOf(
  { space, letter, name, label }: { space: string | null } & Pick<ProjectIcon, 'letter' | 'name' | 'label'>,
  { hasSidebar, pictures, colors }: SpaceIconsDraw,
): ProjectIcon {
  const picture = space === null ? undefined : pictures[space]
  const color = space === null || !hasSidebar ? null : (colors[space] ?? UNSET_COLOR)

  return { picture: picture ?? null, isReading: picture === null, letter, color, name, label }
}
