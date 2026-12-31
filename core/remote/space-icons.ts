import { PICTURE_MAX_SIDE, pictureHead } from '../domain/point-pictures'

/** The folder in the app home where Herdr's sidebar keeps its projects' pictures, and the file that lists them by Space. */
export const ICONS_FOLDER = 'project-icons'
export const ICONS_FILE = 'icons.json'

/** A picture over this size gives way to the project's first letter. */
export const ICON_MAX_BYTES = 256 * 1024
/** How long one read of a picture's file counts before the file is read again. */
export const ICON_READ_AGAIN_MS = 30_000

/** The last bytes of a whole PNG: its end chunk with that chunk's check. */
const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]
/** How many bytes `isIcon` needs from a file's start and from its end. */
export const ICON_START_BYTES = 24
export const ICON_END_BYTES = PNG_END.length

/** Whether a file with these first and last bytes is a whole PNG that is not too large to draw. */
export function isIcon(start: Uint8Array, end: Uint8Array): boolean {
  const head = pictureHead(start)
  if (head?.kind !== 'png' || head.width === null || head.height === null) return false
  const isWhole = PNG_END.every((byte, i) => end[i] === byte)

  return isWhole && Math.max(head.width, head.height) <= PICTURE_MAX_SIDE
}

const isFileName = (name: unknown): name is string => typeof name === 'string' && /^[^./\\][^/\\]*$/.test(name)

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** Each Space's id with the name of its picture's file, from what the sidebar keeps. Never a path. */
export const iconFilesOf = (icons: unknown): [space: string, file: string][] =>
  Object.entries(recordOf(icons)).flatMap(([space, icon]) => {
    const { picture } = recordOf(icon)
    return isFileName(picture) ? [[space, picture] as [string, string]] : []
  })
