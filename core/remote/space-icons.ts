/** The folder in the app home where Herdr's sidebar keeps its projects' pictures, and the file that lists them by Space. */
export const ICONS_FOLDER = 'project-icons'
export const ICONS_FILE = 'icons.json'

/** A picture over this size gives way to the project's first letter. */
export const ICON_MAX_BYTES = 256 * 1024
/** How long a file that is no picture stands before it is read again. */
export const ICON_RETRY_MS = 30_000

const isFileName = (name: unknown): name is string => typeof name === 'string' && /^[^./\\][^/\\]*$/.test(name)

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** Each Space's id with the name of its picture's file, from what the sidebar keeps. Never a path. */
export const iconFilesOf = (icons: unknown): [space: string, file: string][] =>
  Object.entries(recordOf(icons)).flatMap(([space, icon]) => {
    const { picture } = recordOf(icon)
    return isFileName(picture) ? [[space, picture] as [string, string]] : []
  })
