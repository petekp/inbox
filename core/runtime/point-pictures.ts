import type { LastAction, Point, SentPointAnswer } from '../../types'
import { NO_POINT_PICTURES, PICTURE_MAX_BYTES, PICTURE_MAX_SIDE, pictureHead, svgSize } from '../domain/point-pictures'
import type { PictureCopy, PictureSize, PointPictures } from '../domain/point-pictures'
import { picturesUnder } from '../domain/point-answers'
import { keptResults } from '../domain/goal-result'
import { inOrder, PREVIEW_PAGE_KEEP_MS, PREVIEW_PAGE_NEW_MS } from './preview-pages'
import type { PreviewFiles, PreviewPlace, PreviewSource } from './preview-pages'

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

/** How long a copy under a passing name stays, and how long one process waits before it looks for old copies again. */
const STAGED_KEEP_MS = 60 * 60 * 1000
/** How long a closed question holds its copies, since Undo or a refused message can open it again. */
const CLOSED_HOLD_MS = 60 * 60 * 1000
const SWEEP_MS = 24 * 60 * 60 * 1000

const SHORT_HEAD = 4096
/** A JPEG gives its size after a thumbnail and a color profile, and an SVG can start with a long comment. */
const LONG_HEAD = 256 * 1024

const COPY = '[0-9a-f]+-\\d+\\.(?:png|jpg|webp|gif|svg)'
const COPY_NAME = new RegExp(`^${COPY}$`)
/**
 * An empty file beside a copy says that a question of one session names it, and whether that question is open. The
 * session writes an open one again once a day, so its date says when that session last ran. A closed one's date says
 * when the question closed.
 */
type Hold = 'open' | 'closed'
const HOLD_NAME = new RegExp(`^(${COPY})\\.(open|closed)-.+$`)
const holdName = (place: PreviewPlace, copy: string, hold: Hold) => `${copy}.${hold}-${place.prefix}`
const STAGED = 'new-'

let stagedCount = 0
const stagedPath = (folder: string, now: number) =>
  `${folder}/${STAGED}${now}-${Math.random().toString(36).slice(2, 10)}-${stagedCount++}`

type Staged = { path: string; name: string; bytes: number; size: PictureSize | null }

/** Copies `from` into `folder` under a passing name and checks the copy, which the agent cannot change meanwhile. */
async function stage(
  files: PictureFiles,
  place: PreviewPlace,
  from: string,
  now: number,
): Promise<Staged | { problem: string }> {
  const bytes = await files.size(from)
  if (bytes === null) return { problem: 'the file is missing' }
  if (bytes > PICTURE_MAX_BYTES) return { problem: 'it is over 5 MB' }
  const path = stagedPath(place.pictures, now)
  const refused = async (problem: string) => {
    await files.remove(path)
    return { problem }
  }
  await files.copy(from, path)
  const start = await files.head(path, SHORT_HEAD)
  const short = pictureHead(start)
  const isCutShort = short === null ? /\.svg$/i.test(from) : short.kind === 'jpg' && short.height === null
  const read = isCutShort ? await files.head(path, LONG_HEAD) : start
  const head = isCutShort ? pictureHead(read) : short
  if (head === null) return refused('it is not a PNG, JPEG, WebP, GIF or SVG')
  if (head.kind !== 'svg' && !(head.width && head.height)) return refused('its size could not be read')
  if (Math.max(head.width ?? 0, head.height ?? 0) > PICTURE_MAX_SIDE) return refused('a side is over 8,000 pixels')

  const { width, height } = head
  const size = width && height ? { width, height } : svgSize(String.fromCharCode(...read.subarray(0, SHORT_HEAD)))

  return { path, name: `${await files.contentId(path)}-${bytes}.${head.kind}`, bytes, size }
}

/** When a session last held a copy for an open question and for a closed one, or null when none does. */
type Holds = Record<Hold, number | null>
type Copy = ListedFile & Holds

const NO_COPY_HOLDS: Holds = { open: null, closed: null }

/** The holds on each copy in `listed`, by its name. */
function holdsIn(listed: readonly ListedFile[]): Map<string, Holds> {
  const holds = new Map<string, Holds>()
  for (const { name, mtimeMs } of listed) {
    const [, copy, hold] = HOLD_NAME.exec(name) ?? []
    if (copy === undefined || (hold !== 'open' && hold !== 'closed')) continue
    const known = holds.get(copy) ?? NO_COPY_HOLDS
    holds.set(copy, { ...known, [hold]: Math.max(mtimeMs, known[hold] ?? 0) })
  }

  return holds
}

function copiesOf(listed: readonly ListedFile[]): Map<string, Copy> {
  const holds = holdsIn(listed)
  const copies = listed.filter(f => COPY_NAME.test(f.name))

  return new Map(copies.map(f => [f.name, { ...f, ...(holds.get(f.name) ?? NO_COPY_HOLDS) }]))
}

/** When a question last named copy `f`, as far as its files say. */
const namedAt = (f: Copy) => Math.max(f.mtimeMs, f.open ?? 0, f.closed ?? 0)

const sizeOf = (copies: Iterable<Copy>) => [...copies].reduce((sum, f) => sum + f.size, 0)

/**
 * Whether a copy may go to make room. A session that has not run for `PREVIEW_PAGE_KEEP_MS` no longer holds its copies,
 * or questions nobody comes back to would fill the folder for good.
 */
const isFree = ({ open, closed }: Holds, now: number) =>
  now - (open ?? -Infinity) >= PREVIEW_PAGE_KEEP_MS && now - (closed ?? -Infinity) >= CLOSED_HOLD_MS

/**
 * Removes copy `name`, and gives whether it went. It moves the copy aside and only then reads who holds it, since
 * another process may have just held it, and moves it back then. `keepStaged` holds a copy before it puts it in place,
 * so a copy that arrives meanwhile stays.
 */
async function removeFree(files: PictureFiles, folder: string, name: string, now: number): Promise<boolean> {
  const aside = stagedPath(folder, now)
  const path = `${folder}/${name}`
  const isAside = await files.move(path, aside).then(
    () => true,
    () => false,
  )
  if (!isAside) return (await files.size(path)) === null
  const holds = (await files.list(folder)).filter(f => HOLD_NAME.exec(f.name)?.[1] === name)
  if (!isFree(holdsIn(holds).get(name) ?? NO_COPY_HOLDS, now)) {
    await files.move(aside, path)
    return false
  }
  await Promise.all([aside, ...holds.map(f => `${folder}/${f.name}`)].map(path => files.remove(path)))

  return true
}

/** Gives each staged picture its own name, first removing the oldest free copies when they do not fit. */
async function keepStaged(files: PictureFiles, place: PreviewPlace, staged: readonly Staged[], now: number) {
  const folder = place.pictures
  const copies = copiesOf(await files.list(folder))
  const isNeeded = new Set(staged.map(s => s.name))
  const removable = [...copies.values()]
    .filter(f => !isNeeded.has(f.name) && isFree(f, now))
    .toSorted((a, b) => namedAt(a) - namedAt(b))
  let total = sizeOf(copies.values())
  const kept = new Map<Staged, PictureCopy>()
  for (const s of staged) {
    const added = copies.has(s.name) ? 0 : s.bytes
    const canFit = total + added - sizeOf(removable) <= PICTURES_MAX_BYTES
    while (canFit && total + added > PICTURES_MAX_BYTES) {
      const oldest = removable.shift()
      if (!oldest) break
      if (await removeFree(files, folder, oldest.name, now)) total -= oldest.size
    }
    if (total + added > PICTURES_MAX_BYTES) {
      await files.remove(s.path)
      kept.set(s, { problem: 'the pictures folder is full' })
      continue
    }
    await files.write(`${folder}/${holdName(place, s.name, 'open')}`, '')
    await files.move(s.path, `${folder}/${s.name}`)
    copies.set(s.name, { name: s.name, size: s.bytes, mtimeMs: now, open: now, closed: null })
    total += added
    kept.set(s, { path: `${folder}/${s.name}`, size: s.size })
  }

  return kept
}

/**
 * Copies the pictures at `paths`, which a tool call names, into the pictures folder of `place`, since an agent often
 * deletes or overwrites its own files, and an OK stays tied to the picture the person saw. A copy is named by its
 * content, so a file the agent overwrote reads as a changed picture. A picture that cannot be kept says why.
 */
export async function copyPictures(
  files: PictureFiles,
  place: PreviewPlace,
  paths: readonly string[],
  now: number,
  log: (text: string) => void,
): Promise<PointPictures> {
  if (paths.length === 0) return NO_POINT_PICTURES
  const failed = (error: unknown): { problem: string } => {
    log(pictureFailure(error))
    return { problem: 'it could not be copied' }
  }
  const read = await Promise.all(
    paths.map(async from => ({ from, staged: await stage(files, place, from, now).catch(failed) })),
  )
  const staged = read.flatMap(r => ('path' in r.staged ? [r.staged] : []))
  const kept = await inOrder(place.pictures, () => keepStaged(files, place, staged, now)).catch(failed)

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

/** The pictures that `answer` and each answer it took the place of are about. */
const answeredOn = (answer?: SentPointAnswer): (string | undefined)[] =>
  answer ? [...picturesUnder(answer), ...answeredOn(answer.before)] : []

/** The pictures that the answers a question's last action keeps are about. The page shows one that did not arrive. */
const sentOn = (last?: LastAction): (string | undefined)[] =>
  [last?.points, ...(last?.earlierSends ?? []).map(s => s.points)].flatMap(points =>
    Object.values(points ?? {}).flatMap(picturesUnder),
  )

/** The names of the copies in `folder` among `paths`. */
const copyNames = (folder: string, paths: readonly (string | undefined)[]): string[] =>
  paths.flatMap(path => (path?.startsWith(`${folder}/`) ? [path.slice(folder.length + 1)] : []))

/** The copies in `folder` that points show or that the answers sent on them are about. */
const copiesIn = (folder: string, points: readonly Point[] = [], last?: LastAction): string[] =>
  copyNames(folder, [...points.flatMap(p => [p.preview, ...answeredOn(p.answer)]), ...sentOn(last)])

const sweptAt = new Map<string, number>()

/** When the file under passing name `name` got it, which its own date does not say of a copy moved aside. */
const stagedAt = (name: string) => Number(name.slice(STAGED.length).split('-')[0])

/** Removes the copies no question has named for `PREVIEW_PAGE_KEEP_MS`, and what a stopped copy left. */
async function sweep(files: PictureFiles, folder: string, now: number): Promise<void> {
  const listed = await files.list(folder)
  const copies = copiesOf(listed)
  for (const f of copies.values())
    if (f.open === null && now - namedAt(f) >= PREVIEW_PAGE_KEEP_MS) await removeFree(files, folder, f.name, now)
  const isLeftOver = ({ name, mtimeMs }: ListedFile) => {
    if (name.startsWith(STAGED)) return now - stagedAt(name) >= STAGED_KEEP_MS
    const held = HOLD_NAME.exec(name)?.[1]
    return held !== undefined && !copies.has(held) && now - mtimeMs >= STAGED_KEEP_MS
  }
  await Promise.all(listed.filter(isLeftOver).map(f => files.remove(`${folder}/${f.name}`)))
}

/**
 * Holds the copies that the session's open questions name, or the answers sent on them, and those of what its goal made, and marks its others as those of closed ones, which starts
 * their `PREVIEW_PAGE_KEEP_MS`. Once a day it also removes every session's old copies. An open hold newer than
 * `PREVIEW_PAGE_NEW_MS` stays, since its record may not be saved yet, or the session given may be older than it.
 */
export async function syncPointPictures(
  files: PictureFiles,
  place: PreviewPlace,
  { ledger, lastActions }: PreviewSource,
  now: number,
): Promise<void> {
  const folder = place.pictures
  const ofResults = copyNames(
    folder,
    keptResults(ledger.overview).map(r => r.picture?.path),
  )
  const open = new Set([...ofResults, ...ledger.items.flatMap(i => copiesIn(folder, i.points, lastActions[i.id]))])
  const hasClosed = ledger.closed.some(c => copiesIn(folder, c.item?.points).length > 0)
  await inOrder(folder, async () => {
    const isSweepDue = now - (sweptAt.get(folder) ?? 0) >= SWEEP_MS
    if (open.size === 0 && !hasClosed && !isSweepDue) return
    const listed = await files.list(folder)
    const changedAt = new Map(listed.map(f => [f.name, f.mtimeMs]))
    for (const name of copiesOf(listed).keys()) {
      const openHold = holdName(place, name, 'open')
      const closedHold = holdName(place, name, 'closed')
      const heldFor = now - (changedAt.get(openHold) ?? -Infinity)
      if (open.has(name)) {
        if (heldFor >= SWEEP_MS) await files.write(`${folder}/${openHold}`, '')
        if (changedAt.has(closedHold)) await files.remove(`${folder}/${closedHold}`)
      } else if (changedAt.has(openHold) && heldFor >= PREVIEW_PAGE_NEW_MS) {
        await files.write(`${folder}/${closedHold}`, '')
        await files.remove(`${folder}/${openHold}`)
      }
    }
    if (!isSweepDue) return
    sweptAt.set(folder, now)
    await sweep(files, folder, now)
  })
}
