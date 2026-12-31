import type { Run } from '../../core/domain/gh'
import { joinPath } from '../../core/domain/local-paths'
import type { ProjectIcon } from './project-block'
import type { SharedValues } from './put-away'
import { ReadGate, type ReadContext } from './reads'

/** The shared values Herdr's sidebar keeps of its Spaces, by a Space's id: its picture, and its color. */
const ICONS_KEY = 'space.icons'
const COLORS_KEY = 'space.colors'

/** The folder of the pictures in the app home, which Herdr resolves a drawn picture's path against. */
const FOLDER = 'project-icons'

/** The color of a Space that has none of its own in the sidebar. */
const UNSET_COLOR = 'ansi6'

const MAX_BYTES = 256 * 1024
const READ_MS = 5_000
/** How long a file that is no picture stands before it is read again. */
const RETRY_MS = 30_000

/** Prints the names among the files `$2` on in folder `$1` that are whole PNGs of at most `MAX_BYTES`. */
const WHOLE_PNGS = `cd "$1" || exit 0; shift; for f; do [ -f "$f" ] && [ "$(wc -c < "$f")" -le ${MAX_BYTES} ] && [ "$(head -c 8 "$f" | xxd -p)" = 89504e470d0a1a0a ] && [ "$(tail -c 8 "$f" | xxd -p)" = 49454e44ae426082 ] && printf '%s\\n' "$f"; done; exit 0`

/** What the look has of the sidebar's icons: each Space's picture, null while it is read, and each letter's color. */
export type SpaceIconsDraw = {
  /** Whether the sidebar keeps icons, without which a letter's tile is quiet. */
  hasSidebar: boolean
  pictures: Readonly<Record<string, string | null>>
  colors: Readonly<Record<string, string>>
}

export type IconIo = { home: () => string; run: Run }

const isFileName = (name: unknown): name is string => typeof name === 'string' && /^[^./\\][^/\\]*$/.test(name)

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
    return Object.entries(recordOf(this.app.shared?.(ICONS_KEY))).flatMap(([space, icon]) => {
      const { picture } = recordOf(icon)
      return isFileName(picture) ? [[space, picture] as [string, string]] : []
    })
  }

  /** Reads the files it has not read yet, so a missing, broken or huge one gives the letter. */
  check<C extends { notify(): void }>(cx: ReadContext<C>, now: number): void {
    const { io } = this
    if (io === null) return
    const isDue = (file: string) => {
      const read = this.files.get(file)
      return read === undefined || (!read.isPicture && now - read.at >= RETRY_MS)
    }
    const due = [...new Set(this.named.map(([, file]) => file).filter(isDue))]
    if (due.length === 0) return
    this.reads.run(FOLDER, true, cx, async readCx => {
      const folder = joinPath(io.home(), FOLDER)
      const { stdout } = await io
        .run(['sh', '-c', WHOLE_PNGS, 'sh', folder, ...due], { cwd: '/', timeoutMs: READ_MS })
        .catch(() => ({ stdout: '' }))
      const whole = new Set(stdout.split('\n'))
      for (const file of due) this.files.set(file, { isPicture: whole.has(file), at: Date.now() })
      readCx.notify()
    })
  }

  drawInput(): SpaceIconsDraw {
    const pictures: Record<string, string | null> = {}
    for (const [space, file] of this.named) {
      const read = this.files.get(file)
      if (read === undefined) pictures[space] = null
      else if (read.isPicture) pictures[space] = `${FOLDER}/${file}`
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
