// What a machine says of the files a press fetches from it, and the parts they come in.

const LONGEST_PLACE = 1000
/** How much one call brings. Herdr cuts what a command prints at 8 MB, and a call must end in time on a slow network. */
const PART_BYTES = 4 * 1024 * 1024
const MOST_IN_PART = 50

export type FoundFile = { name: string; size: number; state: string }
/** The folder a file was found in, by its path and its number on disk. */
export type Folder = { path: string; number: string }
export type Found = FoundFile & { folder: Folder }

export const isText = (value: unknown): value is string => typeof value === 'string'

export function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export const recordOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

export function foundFile(value: unknown): FoundFile | null {
  const { name, size, state } = recordOf(value)
  const isSize = typeof size === 'number' && Number.isSafeInteger(size) && size >= 0

  return isText(name) && isText(state) && isSize ? { name, size, state } : null
}

export const isPlainName = (name: string) => name !== '' && name !== '.' && name !== '..' && !/[/\0]/.test(name)

/** A path the machine gave, as one line of a row. */
export const placeText = (path: string) => path.replace(/\p{Cc}+/gu, ' ').slice(0, LONGEST_PLACE)

/** Cuts `files` into parts of one call each: a file's name, its state, where the part starts and its length. */
export function partsOf(files: readonly FoundFile[]): { pieces: [string, string, number, number][]; bytes: number }[] {
  const parts: ReturnType<typeof partsOf> = []
  for (const { name, size, state } of files) {
    for (let start = 0; start < size;) {
      const last = parts.at(-1)
      const hasRoom = last !== undefined && last.bytes < PART_BYTES && last.pieces.length < MOST_IN_PART
      const part = hasRoom ? last : { pieces: [], bytes: 0 }
      if (!hasRoom) parts.push(part)
      const length = Math.min(size - start, PART_BYTES - part.bytes)
      part.pieces.push([name, state, start, length])
      part.bytes += length
      start += length
    }
  }

  return parts
}
