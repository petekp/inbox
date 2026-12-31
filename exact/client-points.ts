import type { NativeModule, Result, Storage } from './app.contract'
import { record } from './client-view'
import { PICTURE_SIZE_HEADER } from './wire-schema'

const BOOK = 'app:/data/points.json'
const PICTURES = 'app:/cache/point-pictures'
const PICTURE_TIMEOUT_MS = 20_000
/** Another tab of the browser can still show a picture that this long has passed since it was loaded. */
const KEPT_MS = 24 * 60 * 60 * 1000

type Picture = Result<'loadPointPicture'>

/** Each picture on this device by its key, with the tag that asks the helper whether its file has changed. */
const here = new Map<string, { tag: string; picture: Picture }>()
let loads = 0
let folder: Promise<void> | null = null

/** What the person typed and answered on the points pages, as this device last saved it. */
export async function loadPoints(storage: Storage): Promise<Result<'loadPoints'>> {
  const bytes = await storage.fs.readFile(BOOK).catch(error => {
    if ((error as { code?: string }).code === 'ENOENT') return null
    throw error
  })

  return { book: bytes === null ? '' : new TextDecoder().decode(bytes) }
}

export async function savePoints(storage: Storage, book: string): Promise<void> {
  await storage.fs.atomicWriteFile(BOOK, new TextEncoder().encode(book))
}

const savedAt = (name: string) => Number(name.split('-')[0])

/** Makes the folder of the pictures, and empties it of the ones that earlier launches loaded. */
async function readyFolder(storage: Storage, now: number): Promise<void> {
  await storage.fs.mkdir(PICTURES).catch(error => {
    if ((error as { code?: string }).code !== 'EEXIST') throw error
  })
  const names: string[] = await storage.fs.readdir(PICTURES).catch(() => [])
  const old = names.filter(name => now - savedAt(name) > KEPT_MS)
  await Promise.all(old.map(name => storage.fs.rm(`${PICTURES}/${name}`).catch(() => undefined)))
}

/** The height of a picture for each point of its width, or 0 when its file does not say its size. */
function tallOf(size: string | null): number {
  const [width, height] = (size ?? '').split('x').map(Number)

  return width && height ? height / width : 0
}

/** The color of the edge of the picture at `src`, which the page draws around it. "" on the web, which reads it as it draws. */
async function edgeOf(native: NativeModule | null | undefined, src: string): Promise<string> {
  if (!native?.available) return ''
  const answer = await native.later({ edgeOf: src.slice(PICTURES.length + 1) }).catch(() => null)

  return typeof answer?.edge === 'string' ? answer.edge : ''
}

type Asked = { name: string; origin: string; headers: Record<string, string>; now: number }

/** A place on this device for the picture `name`, a key and its file's extension. */
async function placeFor(storage: Storage, name: string, now: number): Promise<string> {
  const [key = '', extension = ''] = name.split('.')
  folder ??= readyFolder(storage, now).catch(error => {
    folder = null
    throw error
  })
  await folder
  loads += 1

  return `${PICTURES}/${Math.round(now)}-${loads}-${key.slice(0, 16)}.${extension}`
}

/**
 * The picture `name`, a key and its file's extension, as a file on this device. Asked again, it loads the file again
 * only when it changed on the agent's computer, and the page keeps the old one until then.
 */
export async function loadPointPicture(
  storage: Storage,
  native: NativeModule | null | undefined,
  { name, origin, headers, now }: Asked,
): Promise<Picture> {
  const [key = ''] = name.split('.')
  const held = here.get(name)
  const src = await placeFor(storage, name, now)
  const response = await fetch(`${origin}/api/point-picture/${key}`, {
    exactBodyTo: src,
    exactTimeout: PICTURE_TIMEOUT_MS,
    redirect: 'error',
    headers: held ? { ...headers, 'if-none-match': held.tag } : headers,
  })
  if (held && response.status === 304) return held.picture
  const value: unknown = response.ok ? null : await response.json().catch(() => null)
  const isProblem = response.status === 422 && record(value) && typeof value.error === 'string'
  if (!response.ok && !isProblem) {
    if (held) return held.picture
    throw new Error('The picture could not be loaded.')
  }
  const picture: Picture = isProblem
    ? { key: name, src: '', tall: 0, edge: '', error: `No picture: ${value.error}` }
    : {
        ...{ key: name, src, tall: tallOf(response.headers.get(PICTURE_SIZE_HEADER)) },
        ...{ edge: await edgeOf(native, src), error: '' },
      }
  here.set(name, { tag: response.headers.get('etag') ?? '', picture })
  if (held && held.picture.src !== '') void storage.fs.rm(held.picture.src).catch(() => undefined)

  return picture
}

/** Each project's icon on this device by its name, which is the hash of its file, so it never changes. */
const icons = new Map<string, Picture>()

/** The project icon `name` as a file on this device, or an error while it can't be had, so the letter shows. */
export async function loadProjectIcon(storage: Storage, { name, origin, headers, now }: Asked): Promise<Picture> {
  const held = icons.get(name)
  if (held) return held
  const [key = ''] = name.split('.')
  try {
    const src = await placeFor(storage, name, now)
    const response = await fetch(`${origin}/api/project-icon/${key}`, {
      exactBodyTo: src,
      exactTimeout: PICTURE_TIMEOUT_MS,
      redirect: 'error',
      headers,
    })
    if (!response.ok) throw new Error('The icon could not be loaded.')
    const picture: Picture = { key: name, src, tall: 1, edge: '', error: '' }
    icons.set(name, picture)
    return picture
  } catch {
    return { key: name, src: '', tall: 0, edge: '', error: 'No icon.' }
  }
}
