import type { Ledger, Point } from '../../types'
import { closedAt } from '../domain/ledger-close'
import {
  NO_POINT_PICTURES,
  PICTURE_MAX_BYTES,
  PICTURE_MAX_SIDE,
  pictureHead,
  pointPicturePaths,
} from '../domain/point-pictures'
import type { PictureCopy, PointPictures } from '../domain/point-pictures'
import { inOrder, PREVIEW_PAGE_KEEP_MS } from './preview-pages'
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
  /** Renames a file, over any file of that name. */
  move(from: string, to: string): Promise<void>
  /** The file's first `count` bytes. */
  head(path: string, count: number): Promise<Uint8Array>
  /** A few hex digits that differ for files whose bytes differ. */
  contentId(path: string): Promise<string>
}

/** The most the folder holds. One question can bring `MAX_POINTS` pictures of `PICTURE_MAX_BYTES`. */
export const PICTURES_MAX_BYTES = 250 * 1024 * 1024

/**
 * How long a copy that no session names stays, since the record that names it may not be saved yet, and how long
 * one process waits before it looks for old copies again.
 */
const UNNAMED_KEEP_MS = 60 * 60 * 1000
const SWEEP_MS = 24 * 60 * 60 * 1000

const SHORT_HEAD = 4096
/** A JPEG gives its size after its metadata, which can hold a thumbnail and a color profile. */
const JPEG_HEAD = 256 * 1024

const COPY_NAME = /^[0-9a-f]+-\d+\.(?:png|jpg|webp|gif|svg)$/
const STAGED = 'new-'
const NAMES = 'names.json'

/** The copies one session's questions name: the open ones, and the closed ones with when each closed. */
type Names = { open: string[]; closed: Record<string, number> }

let stagedCount = 0
const stagedPath = (folder: string, now: number) =>
  `${folder}/${STAGED}${now}-${Math.random().toString(36).slice(2, 10)}-${stagedCount++}`

type Staged = { path: string; name: string; size: number }

/** Copies `from` into `folder` under a passing name and checks the copy, which the agent cannot change meanwhile. */
async function stage(
  files: PictureFiles,
  folder: string,
  from: string,
  now: number,
): Promise<Staged | { problem: string }> {
  const size = await files.size(from)
  if (size === null) return { problem: 'the file is missing' }
  if (size > PICTURE_MAX_BYTES) return { problem: 'it is over 5 MB' }
  const path = stagedPath(folder, now)
  const refused = async (problem: string) => {
    await files.remove(path)
    return { problem }
  }
  await files.copy(from, path)
  const short = pictureHead(await files.head(path, SHORT_HEAD))
  const isCutShort = short?.kind === 'jpg' && (short.width === null || short.height === null)
  const head = isCutShort ? pictureHead(await files.head(path, JPEG_HEAD)) : short
  if (head === null) return refused('it is not a PNG, JPEG, WebP, GIF or SVG')
  if (Math.max(head.width ?? 0, head.height ?? 0) > PICTURE_MAX_SIDE) return refused('a side is over 8,000 pixels')

  return { path, name: `${await files.contentId(path)}-${size}.${head.kind}`, size }
}

function readNames(text: string | null): Names {
  try {
    const saved = JSON.parse(text ?? '') as Partial<Names> | null
    return { open: saved?.open ?? [], closed: saved?.closed ?? {} }
  } catch {
    return { open: [], closed: {} }
  }
}

/** Who needs a copy: whether a question that names it is open, and when a session last said so or the question closed. */
type Use = { isOpen: boolean; at: number }

async function usesOf(files: PictureFiles, folder: string, listed: readonly ListedFile[]): Promise<Map<string, Use>> {
  const uses = new Map<string, Use>()
  const add = (name: string, isOpen: boolean, at: number) => {
    const use = uses.get(name)
    uses.set(name, { isOpen: isOpen || use?.isOpen === true, at: Math.max(at, use?.at ?? 0) })
  }
  const saved = await Promise.all(
    listed
      .filter(f => f.name.endsWith(NAMES))
      .map(async f => ({ names: readNames(await files.read(`${folder}/${f.name}`)), at: f.mtimeMs })),
  )
  for (const { names, at } of saved) {
    for (const name of names.open) add(name, true, at)
    for (const [name, closed] of Object.entries(names.closed)) add(name, false, closed)
  }

  return uses
}

/**
 * Whether room for a new picture must not cost copy `f`: an open question names it, or its record is not saved yet. A
 * session that has not run for `PREVIEW_PAGE_KEEP_MS` no longer holds its copies, or questions nobody comes back to
 * would fill the folder for good.
 */
const isHeld = (f: ListedFile, use: Use | undefined, now: number) =>
  use === undefined ? now - f.mtimeMs < UNNAMED_KEEP_MS : use.isOpen && now - use.at < PREVIEW_PAGE_KEEP_MS

const isExpired = (f: ListedFile, use: Use | undefined, now: number) =>
  use === undefined ? now - f.mtimeMs >= UNNAMED_KEEP_MS : !use.isOpen && now - use.at >= PREVIEW_PAGE_KEEP_MS

const sizeOf = (listed: readonly ListedFile[]) => listed.reduce((sum, f) => sum + f.size, 0)

/** Gives each staged picture its own name, first removing the oldest copies no open question names when they do not fit. */
async function keepStaged(files: PictureFiles, folder: string, staged: readonly Staged[], now: number) {
  const listed = await files.list(folder)
  const copies = new Map(listed.filter(f => COPY_NAME.test(f.name)).map(f => [f.name, f]))
  const uses = await usesOf(files, folder, listed)
  const isNeeded = new Set(staged.map(s => s.name))
  const removable = [...copies.values()]
    .filter(f => !isNeeded.has(f.name) && !isHeld(f, uses.get(f.name), now))
    .toSorted((a, b) => (uses.get(a.name)?.at ?? a.mtimeMs) - (uses.get(b.name)?.at ?? b.mtimeMs))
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
      total -= oldest.size
    }
    await files.move(s.path, `${folder}/${s.name}`)
    copies.set(s.name, { name: s.name, size: s.size, mtimeMs: now })
    total += added
    kept.set(s, { path: `${folder}/${s.name}` })
  }

  return kept
}

/**
 * Copies the pictures a `record` call gives its points into `folder`, since an agent often deletes or overwrites its
 * own files, and an OK stays tied to the picture the person saw. A copy is named by its content, so a file
 * the agent overwrote reads as a changed picture. A picture that cannot be kept says why.
 */
export async function copyPointPictures(
  files: PictureFiles,
  folder: string,
  raw: Readonly<Record<string, unknown>>,
  now: number,
  log: (text: string) => void,
): Promise<PointPictures> {
  const paths = pointPicturePaths(raw)
  if (paths.length === 0) return NO_POINT_PICTURES
  const failed = (error: unknown): { problem: string } => {
    log(pictureFailure(error))
    return { problem: 'it could not be copied' }
  }
  const read = await Promise.all(
    paths.map(async from => ({ from, staged: await stage(files, folder, from, now).catch(failed) })),
  )
  const staged = read.flatMap(r => ('path' in r.staged ? [r.staged] : []))
  const kept = await inOrder(folder, () => keepStaged(files, folder, staged, now)).catch(failed)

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

function namesOf(folder: string, ledger: Ledger, now: number): Names {
  const closed = ledger.closed
    .filter(c => now - closedAt(c) < PREVIEW_PAGE_KEEP_MS)
    .flatMap(c => copiesIn(folder, c.item?.points).map(name => [name, closedAt(c)] as const))

  return { open: ledger.items.flatMap(i => copiesIn(folder, i.points)), closed: Object.fromEntries(closed) }
}

const sweptAt = new Map<string, number>()

/** Removes the copies no question needs, and the names of sessions that name none. */
async function sweep(files: PictureFiles, folder: string, now: number): Promise<void> {
  const listed = await files.list(folder)
  const uses = await usesOf(files, folder, listed)
  const old = listed.filter(f => {
    if (COPY_NAME.test(f.name)) return isExpired(f, uses.get(f.name), now)
    return f.name.startsWith(STAGED) && now - f.mtimeMs >= UNNAMED_KEEP_MS
  })
  const emptied = await Promise.all(
    listed
      .filter(f => f.name.endsWith(NAMES))
      .map(async f => {
        const names = readNames(await files.read(`${folder}/${f.name}`))
        const isKept = names.open.length > 0 || Object.values(names.closed).some(at => now - at < PREVIEW_PAGE_KEEP_MS)
        return isKept ? [] : [f]
      }),
  )
  await Promise.all([...old, ...emptied.flat()].map(f => files.remove(`${folder}/${f.name}`)))
}

/**
 * Saves which copies the session's questions name, so that no other session removes them, and removes the copies
 * whose questions all closed `PREVIEW_PAGE_KEEP_MS` ago. A session that still names some says so again once a day.
 */
export async function syncPointPictures(
  files: PictureFiles,
  place: PreviewPlace,
  ledger: Ledger,
  now: number,
): Promise<void> {
  const folder = place.pictures
  const names = namesOf(folder, ledger, now)
  const hasNames = names.open.length > 0 || Object.keys(names.closed).length > 0
  await inOrder(folder, async () => {
    const isSweepDue = now - (sweptAt.get(folder) ?? 0) >= SWEEP_MS
    const path = `${folder}/${place.prefix}${NAMES}`
    const before = await files.read(path)
    if (!hasNames && before === null && !isSweepDue) return
    const listed = await files.list(folder)
    const savedAt = listed.find(f => path.endsWith(`/${f.name}`))?.mtimeMs ?? 0
    const text = JSON.stringify(names)
    const isChanged = hasNames && text !== before
    if (isChanged || (hasNames && now - savedAt >= SWEEP_MS)) {
      const staged = stagedPath(folder, now)
      await files.write(staged, text)
      await files.move(staged, path)
    }
    if (!hasNames && before !== null) await files.remove(path)
    if (isSweepDue) sweptAt.set(folder, now)
    if (listed.length > 0 && (isSweepDue || isChanged || !hasNames)) await sweep(files, folder, now)
  })
}
