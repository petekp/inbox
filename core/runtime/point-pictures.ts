import type { Ledger, Point } from '../../types'
import {
  NO_POINT_PICTURES,
  PICTURE_MAX_BYTES,
  PICTURE_MAX_SIDE,
  pictureHead,
  pointPicturePaths,
} from '../domain/point-pictures'
import type { PictureCopy, PointPictures } from '../domain/point-pictures'
import { inOrder, PREVIEW_PAGE_KEEP_MS, PREVIEW_PAGE_NEW_MS } from './preview-pages'
import type { PreviewFiles, PreviewPlace } from './preview-pages'

type ListedFile = { name: string; mtimeMs: number; size: number }

/** The file calls that copy, name and remove pictures. */
export type PictureFiles = Omit<PreviewFiles, 'list'> & {
  /** A folder's files, and none for a missing folder. */
  list(folder: string): Promise<readonly ListedFile[]>
  /** A file's size in bytes, or null when no file has that path. */
  size(path: string): Promise<number | null>
  /** Copies a file as one changed now, first making the folder when it is missing. */
  copy(from: string, to: string): Promise<void>
  /** Marks a file as changed now. */
  touch(path: string): Promise<void>
  /** Renames a file, over any file of that name. */
  move(from: string, to: string): Promise<void>
  /** The file's first `count` bytes. */
  head(path: string, count: number): Promise<Uint8Array>
  /** A few hex digits that differ for files whose bytes differ. */
  contentId(path: string): Promise<string>
}

/** The most the folder holds. One question can bring `MAX_POINTS` pictures of `PICTURE_MAX_BYTES`. */
export const PICTURES_MAX_BYTES = 250 * 1024 * 1024

/** How long a copy under a passing name stays, and how long one process waits before it looks for old copies again. */
const STAGED_KEEP_MS = 60 * 60 * 1000
const SWEEP_MS = 24 * 60 * 60 * 1000

const SHORT_HEAD = 4096
/** A JPEG gives its size after a thumbnail and a color profile, and an SVG can start with a long comment. */
const LONG_HEAD = 256 * 1024

const COPY_NAME = /-[0-9a-f]+-\d+\.(?:png|jpg|webp|gif|svg)$/
const STAGED = 'new-'
/**
 * Ends the name of an empty file beside a copy, which says that no open question of its session names the copy, and by
 * when it changed, since when. A copy without one is held, so a write that comes late or never can only keep a copy.
 */
const CLOSED = '.closed'

let stagedCount = 0
const stagedPath = (folder: string, now: number) =>
  `${folder}/${STAGED}${now}-${Math.random().toString(36).slice(2, 10)}-${stagedCount++}`

type Staged = { path: string; name: string; size: number }

/** Copies `from` into `folder` under a passing name and checks the copy, which the agent cannot change meanwhile. */
async function stage(
  files: PictureFiles,
  place: PreviewPlace,
  from: string,
  now: number,
): Promise<Staged | { problem: string }> {
  const size = await files.size(from)
  if (size === null) return { problem: 'the file is missing' }
  if (size > PICTURE_MAX_BYTES) return { problem: 'it is over 5 MB' }
  const path = stagedPath(place.pictures, now)
  const refused = async (problem: string) => {
    await files.remove(path)
    return { problem }
  }
  await files.copy(from, path)
  const short = pictureHead(await files.head(path, SHORT_HEAD))
  const isCutShort = short === null ? /\.svg$/i.test(from) : short.kind === 'jpg' && short.height === null
  const head = isCutShort ? pictureHead(await files.head(path, LONG_HEAD)) : short
  if (head === null) return refused('it is not a PNG, JPEG, WebP, GIF or SVG')
  if (Math.max(head.width ?? 0, head.height ?? 0) > PICTURE_MAX_SIDE) return refused('a side is over 8,000 pixels')

  return { path, name: `${place.prefix}${await files.contentId(path)}-${size}.${head.kind}`, size }
}

/** The copies in `listed`, and when the ones no open question names were marked so. */
function copiesOf(listed: readonly ListedFile[]) {
  const closedAt = new Map(
    listed.flatMap(f => (f.name.endsWith(CLOSED) ? [[f.name.slice(0, -CLOSED.length), f.mtimeMs] as const] : [])),
  )

  return { copies: new Map(listed.filter(f => COPY_NAME.test(f.name)).map(f => [f.name, f])), closedAt }
}

const sizeOf = (listed: readonly ListedFile[]) => listed.reduce((sum, f) => sum + f.size, 0)

/**
 * Gives each staged picture its own name, first removing the oldest copies no open question names when they do not
 * fit. A session that has not run for `PREVIEW_PAGE_KEEP_MS` no longer holds its copies, or questions nobody comes back
 * to would fill the folder for good.
 */
async function keepStaged(files: PictureFiles, folder: string, staged: readonly Staged[], now: number) {
  const { copies, closedAt } = copiesOf(await files.list(folder))
  const isNeeded = new Set(staged.map(s => s.name))
  const freeSince = (f: ListedFile) => closedAt.get(f.name) ?? f.mtimeMs
  const removable = [...copies.values()]
    .filter(f => !isNeeded.has(f.name) && (closedAt.has(f.name) || now - f.mtimeMs >= PREVIEW_PAGE_KEEP_MS))
    .toSorted((a, b) => freeSince(a) - freeSince(b))
  const unmark = async (name: string) => {
    if (closedAt.has(name)) await files.remove(`${folder}/${name}${CLOSED}`)
  }
  let total = sizeOf([...copies.values()])
  const kept = new Map<Staged, PictureCopy>()
  for (const s of staged) {
    const added = copies.has(s.name) ? 0 : s.size
    if (total + added - sizeOf(removable) > PICTURES_MAX_BYTES) {
      await files.remove(s.path)
      kept.set(s, { problem: 'the pictures folder is full' })
      continue
    }
    while (total + added > PICTURES_MAX_BYTES) {
      const oldest = removable.shift()
      if (!oldest) break
      await files.remove(`${folder}/${oldest.name}`)
      await unmark(oldest.name)
      total -= oldest.size
    }
    await files.move(s.path, `${folder}/${s.name}`)
    await unmark(s.name)
    copies.set(s.name, { name: s.name, size: s.size, mtimeMs: now })
    total += added
    kept.set(s, { path: `${folder}/${s.name}` })
  }

  return kept
}

/**
 * Copies the pictures a `record` call gives its points into the pictures folder of `place`, since an agent often deletes or overwrites its
 * own files, and an OK stays tied to the picture the person saw. A copy is named by its content, so a file
 * the agent overwrote reads as a changed picture. A picture that cannot be kept says why.
 */
export async function copyPointPictures(
  files: PictureFiles,
  place: PreviewPlace,
  raw: Readonly<Record<string, unknown>>,
  fields: readonly string[],
  now: number,
  log: (text: string) => void,
): Promise<PointPictures> {
  const paths = pointPicturePaths(raw, fields)
  if (paths.length === 0) return NO_POINT_PICTURES
  const failed = (error: unknown): { problem: string } => {
    log(pictureFailure(error))
    return { problem: 'it could not be copied' }
  }
  const read = await Promise.all(
    paths.map(async from => ({ from, staged: await stage(files, place, from, now).catch(failed) })),
  )
  const staged = read.flatMap(r => ('path' in r.staged ? [r.staged] : []))
  const kept = await inOrder(place.pictures, () => keepStaged(files, place.pictures, staged, now)).catch(failed)

  return new Map(
    read.map(({ from, staged: s }) => {
      if ('problem' in s) return [from, s]
      return [from, 'problem' in kept ? kept : (kept.get(s) ?? { problem: 'it could not be copied' })]
    }),
  )
}

/** The log line for pictures that could not be copied or cleared. */
export function pictureFailure(error: unknown): string {
  return `inbox: the pictures of a question's points: ${error instanceof Error ? error.message : error}`
}

/** The copies in `folder` that points show or that their sent answers were given to. */
function copiesIn(folder: string, points: readonly Point[] = []): string[] {
  const shown = points.flatMap(p => [p.preview, p.answer?.on.preview, p.answer?.before?.on.preview])

  return shown.flatMap(path => (path?.startsWith(`${folder}/`) ? [path.slice(folder.length + 1)] : []))
}

const sweptAt = new Map<string, number>()

/** Removes the copies that no open question has named for `PREVIEW_PAGE_KEEP_MS`, and what a stopped copy left. */
async function sweep(files: PictureFiles, folder: string, now: number): Promise<void> {
  const listed = await files.list(folder)
  const { closedAt } = copiesOf(listed)
  const expired = [...closedAt].flatMap(([name, at]) =>
    now - at >= PREVIEW_PAGE_KEEP_MS ? [name, `${name}${CLOSED}`] : [],
  )
  const staged = listed.filter(f => f.name.startsWith(STAGED) && now - f.mtimeMs >= STAGED_KEEP_MS).map(f => f.name)
  await Promise.all([...expired, ...staged].map(name => files.remove(`${folder}/${name}`)))
}

/**
 * Marks the session's copies that no open question in `ledger` names, and unmarks the ones an open question names, as
 * after Undo. An open question's copy is marked as changed once a day, which says its session still runs. Once a day it
 * also removes every session's copies marked `PREVIEW_PAGE_KEEP_MS` ago. A copy newer than `PREVIEW_PAGE_NEW_MS` gets no
 * mark, since its record may not be saved yet, or `ledger` may be older than it.
 */
export async function syncPointPictures(
  files: PictureFiles,
  place: PreviewPlace,
  ledger: Ledger,
  now: number,
): Promise<void> {
  const folder = place.pictures
  const open = new Set(ledger.items.flatMap(i => copiesIn(folder, i.points)))
  const closed = new Set(ledger.closed.flatMap(c => copiesIn(folder, c.item?.points)))
  await inOrder(folder, async () => {
    const isSweepDue = now - (sweptAt.get(folder) ?? 0) >= SWEEP_MS
    if (open.size === 0 && closed.size === 0 && !isSweepDue) return
    const { copies, closedAt } = copiesOf(await files.list(folder))
    for (const { name, mtimeMs } of copies.values()) {
      const isMarked = closedAt.has(name)
      const mark = `${folder}/${name}${CLOSED}`
      if (open.has(name)) {
        if (isMarked) await files.remove(mark)
        if (now - mtimeMs >= SWEEP_MS) await files.touch(`${folder}/${name}`)
        continue
      }
      const isOurs = closed.has(name) || name.startsWith(place.prefix)
      if (isOurs && !isMarked && now - mtimeMs >= PREVIEW_PAGE_NEW_MS) await files.write(mark, '')
    }
    if (!isSweepDue) return
    sweptAt.set(folder, now)
    await sweep(files, folder, now)
  })
}
