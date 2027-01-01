import { createHash } from 'node:crypto'
import { isPicture, PICTURE_MAX_BYTES, pictureHead, svgSize } from '../../core/domain/point-pictures'
import { PICTURE_SIZE_HEADER } from '../wire-schema'
import { json } from './access-routes'
import type { HostBinding } from './binding'
import { answer } from './file-answer'
import { besideType } from '../../core/domain/page-files'
import { readAgentFile, TooLargeError, UnreadFileError } from './preview-files'

type Kept = { binding: HostBinding; path: string; projectFolder: string | null }

const ROUTE = /^\/api\/point-picture\/([a-f0-9]{64})$/
const MAX_KEPT = 2_000
/** An SVG gives its size in its first element. */
const SVG_START_BYTES = 4_096

/** Each file of a point that a view has named, by its key. A device can ask for no other file. */
const kept = new Map<string, Kept>()

/** What a device calls the file `path`: its key, with the extension that says what it is. No device learns its path. */
export const pointFileName = (key: string, path: string): string =>
  `/${key}${/\.[a-z0-9]+$/.exec(path.toLowerCase())?.[0] ?? ''}`

export function keepPointFiles(
  files: ReadonlyMap<string, string>,
  { binding, projectFolder }: Omit<Kept, 'path'>,
): void {
  for (const [key, path] of files) {
    kept.delete(key)
    kept.set(key, { binding, projectFolder, path })
    if (kept.size <= MAX_KEPT) continue
    const [oldest] = kept.keys()
    if (oldest !== undefined) kept.delete(oldest)
  }
}

/** The path of the file a device calls `name`, or null when no view has named it. A device cannot name a path itself. */
export const pointFilePath = (name: string): string | null => kept.get(name.slice(1, 65))?.path ?? null

function sizeOf(bytes: Uint8Array): string | null {
  const head = pictureHead(bytes)
  if (head === null) return null
  const { width, height } =
    head.kind === 'svg' ? (svgSize(new TextDecoder().decode(bytes.subarray(0, SVG_START_BYTES))) ?? head) : head

  return width === null || height === null ? '' : `${width}x${height}`
}

/** Why a picture is not shown, as the page reads it after "No picture:". */
function problemOf(error: unknown): string {
  if (error instanceof TooLargeError) return 'it is over 5 MB'
  const isGone = error instanceof UnreadFileError && error.why === 'gone'

  return isGone ? 'the file is missing' : 'it could not be read'
}

/**
 * The route of a point's picture, with its size in a header, for a device that has passed its check. A device that names
 * the picture it has by its `etag` gets the bytes only when they changed.
 */
export async function pointPictureRoute(request: Request): Promise<Response | null> {
  const [, key = ''] = ROUTE.exec(new URL(request.url).pathname) ?? []
  if (key === '') return null
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405)
  const picture = kept.get(key)
  if (!picture || !isPicture(picture.path)) return json({ error: 'This picture is not on a page.' }, 404)
  try {
    const { bytes } = await readAgentFile(picture.binding, picture.path, picture.projectFolder, {
      isWanted: async () => !request.signal.aborted,
      maxBytes: PICTURE_MAX_BYTES,
    })
    const size = sizeOf(bytes)
    const type = besideType(picture.path)
    if (size === null || type === null) return json({ error: 'the file is not a picture' }, 422)

    const etag = `"${createHash('sha256').update(bytes).digest('hex')}"`
    const isUnchanged = request.headers.get('if-none-match') === etag
    if (isUnchanged) return new Response(null, { status: 304, headers: { etag, 'cache-control': 'no-store' } })

    return answer(new Blob([new Uint8Array(bytes)]), { type, headers: { [PICTURE_SIZE_HEADER]: size, etag } })
  } catch (error) {
    return json({ error: problemOf(error) }, 422)
  }
}
