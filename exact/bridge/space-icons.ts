import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pictureHead } from '../../core/domain/point-pictures'
import { ICON_MAX_BYTES, ICON_RETRY_MS, iconFilesOf, ICONS_FILE, ICONS_FOLDER } from '../../core/remote/space-icons'
import { json } from './access-routes'
import { activeBinding } from './binding'
import { answer } from './file-answer'

type Kept = { stamp: string; key: string; bytes: Uint8Array<ArrayBuffer> }

const ROUTE = /^\/api\/project-icon\/([a-f0-9]{64})$/
const LIST_MAX_BYTES = 1024 * 1024
/** The last bytes of a whole PNG: its end chunk with that chunk's check. */
const PNG_END = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]

/** The pictures the sidebar lists, by file name. A device can ask for no other, and only by the hash of its bytes. */
let kept = new Map<string, Kept>()
/** Each Space's picture by its hash, or null before the first read ended. */
let keyBySpace: ReadonlyMap<string, string> | null = null
let readAt = 0
let reading: Promise<void> | null = null

const isWholePng = (bytes: Uint8Array): boolean =>
  pictureHead(bytes)?.kind === 'png' && PNG_END.every((byte, i) => bytes[bytes.length - PNG_END.length + i] === byte)

/** The file at `path` while it is a plain file of at most `maxBytes`, unless it is still as `was` has it. */
async function plainFile(path: string, maxBytes: number, was?: Kept): Promise<Kept | { stamp: string; bytes: Buffer }> {
  const info = await lstat(path)
  if (!info.isFile() || info.size > maxBytes) throw new Error('Not a file to read.')
  const stamp = `${path} ${info.mtimeMs} ${info.size}`
  if (was?.stamp === stamp) return was
  const bytes = await readFile(path)
  if (bytes.length > maxBytes) throw new Error('Not a file to read.')

  return { stamp, bytes }
}

async function readIcon(folder: string, file: string): Promise<[string, Kept][]> {
  try {
    const read = await plainFile(resolve(folder, file), ICON_MAX_BYTES, kept.get(file))
    if ('key' in read) return [[file, read]]
    const bytes = new Uint8Array(read.bytes)
    if (!isWholePng(bytes)) return []
    return [[file, { stamp: read.stamp, bytes, key: createHash('sha256').update(bytes).digest('hex') }]]
  } catch {
    return []
  }
}

async function readIcons(appHome: string): Promise<void> {
  const folder = resolve(appHome, ICONS_FOLDER)
  const listed = await plainFile(resolve(folder, ICONS_FILE), LIST_MAX_BYTES)
    .then(({ bytes }) => iconFilesOf(JSON.parse(new TextDecoder().decode(bytes))))
    .catch(() => [])
  const files = [...new Set(listed.map(([, file]) => file))]
  kept = new Map((await Promise.all(files.map(file => readIcon(folder, file)))).flat())
  keyBySpace = new Map(
    listed.flatMap(([space, file]): [string, string][] => {
      const icon = kept.get(file)
      return icon ? [[space, icon.key]] : []
    }),
  )
}

/** Reads the sidebar's icons from `home` when a read is due. No page waits for it. */
export function refreshIcons(home: () => Promise<string | null>, now = Date.now()): Promise<void> {
  const isFresh = keyBySpace !== null && now - readAt < ICON_RETRY_MS
  if (isFresh) return Promise.resolve()
  reading ??= home()
    .then(appHome => (appHome === null ? undefined : readIcons(appHome)))
    .catch(() => undefined)
    .finally(() => {
      keyBySpace ??= new Map()
      readAt = Date.now()
      reading = null
    })

  return reading
}

/** The app home of the Herdr on this computer, whose sidebar the helper shows the icons of. */
export async function sidebarHome(): Promise<string | null> {
  const binding = await activeBinding()

  return binding && (binding.localAppHome ?? binding.appHome)
}

/** What a device asks for the picture of `space` by, "" when it has none, or null while the icons are not read. */
export function iconNameOf(space: string | null): string | null {
  if (space === null) return ''
  if (keyBySpace === null) return null
  const key = keyBySpace.get(space)

  return key ? `${key}.png` : ''
}

/** The route of a project's icon, for a device that has passed its check. */
export function projectIconRoute(request: Request): Response | null {
  const [, key = ''] = ROUTE.exec(new URL(request.url).pathname) ?? []
  if (key === '') return null
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405)
  const icon = [...kept.values()].find(i => i.key === key)
  if (!icon) return json({ error: 'No project has this icon.' }, 404)

  return answer(new Blob([icon.bytes]), { type: 'image/png', headers: { etag: `"${key}"` } })
}
