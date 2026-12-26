import type { Item, Session } from '../../types'
import { mapFiles } from './file-batches'
import { rememberRecent } from './recent'
import { answersInFlight } from '../domain/last-actions'
import type { ClientId } from '../domain/client-features'
import { answerIndex, bestEarlier, earlierOf, rankedEarlier } from '../domain/earlier-answers'
import type { AnswerDoc, AnswerIndex } from '../domain/earlier-answers'
import {
  answerKey,
  historyDocs,
  historyFileName,
  historyStart,
  HISTORY_KEEP_MS,
  isEarlierShown,
  isHistoryChanged,
  mayReuseEarlier,
  questionHistory,
  ROW_MEASUREMENT_MS,
  upgradeHistoryFile,
} from '../domain/question-history'
import type { HistoryFile } from '../domain/question-history'

/**
 * The file calls the question history makes, which each host supplies: the mod through `$.fs`, Codex and omp through
 * `node:fs`. `list` answers [] for a missing folder, `read` rejects for a missing file, and `write` makes the folders
 * it needs and replaces the whole file.
 */
export type HistoryFs = {
  list: (folder: string) => Promise<{ name: string; mtimeMs: number }[]>
  read: (path: string) => Promise<string>
  write: (path: string, text: string) => Promise<void>
}

/** A host's way into the history. `keptSessions` gives the sessions the host keeps, which seed its first files. */
export type HistoryPlace = {
  fs: HistoryFs
  folder: string
  host: ClientId
  keptSessions: () => Promise<{ id: string; session: Session }[]>
}

type SearchFile = { mtimeMs: number; created: number; docs: AnswerDoc[] }
type History = {
  files: Map<string, SearchFile>
  start: number
  readAt: number
  validThrough: number
  index?: AnswerIndex
}
type Cache = {
  history?: History
  reading?: Promise<History>
  seed?: Promise<void>
  repos: Map<string, Promise<string | null>>
}
const caches = new WeakMap<HistoryPlace, Cache>()

function cacheOf(place: HistoryPlace): Cache {
  const known = caches.get(place)
  if (known) return known
  const made: Cache = { repos: new Map() }
  caches.set(place, made)
  return made
}

const parsed = (text: string): HistoryFile | null => {
  try {
    return upgradeHistoryFile(JSON.parse(text))
  } catch {
    return null
  }
}

async function scan(place: HistoryPlace, previous: History | undefined, now: number): Promise<History> {
  const listed = (await place.fs.list(place.folder)).filter(e => e.name.endsWith('.json'))
  const current = previous && now >= previous.readAt ? previous : undefined
  const unchanged =
    current &&
    now <= current.validThrough &&
    current.files.size === listed.length &&
    listed.every(e => current.files.get(e.name)?.mtimeMs === e.mtimeMs)
  if (unchanged) return current
  const entries = await mapFiles(listed, async ({ name, mtimeMs }) => {
    const cached = current?.files.get(name)
    if (current && cached?.mtimeMs === mtimeMs) {
      if (now <= current.validThrough) return [name, cached] as const
      const docs = cached.docs.filter(d => now - d.at <= HISTORY_KEEP_MS)
      return [name, { ...cached, docs }] as const
    }
    const text = await place.fs.read(`${place.folder}/${name}`).catch(() => null)
    const file = text === null ? null : parsed(text)
    if (!file) return null
    return [name, { mtimeMs, created: file.created, docs: historyDocs([file], now) }] as const
  })
  const files = new Map(entries.filter(x => x !== null))
  let validThrough = Infinity
  for (const file of files.values())
    for (const doc of file.docs) validThrough = Math.min(validThrough, doc.at + HISTORY_KEEP_MS)
  return { files, start: historyStart([...files.values()], now), readAt: now, validThrough }
}

async function readHistory(place: HistoryPlace, now: number): Promise<History> {
  const cache = cacheOf(place)
  if (cache.reading) {
    const shared = await cache.reading
    if (now >= shared.readAt && now <= shared.validThrough) return shared
  }
  const reading = scan(place, cache.history, now)
  cache.reading = reading
  try {
    const history = await reading
    if (cache.reading === reading) cache.history = history
    return history
  } finally {
    if (cache.reading === reading) cache.reading = undefined
  }
}

function indexOf(history: History): AnswerIndex {
  return (history.index ??= answerIndex([...history.files.values()].flatMap(file => file.docs)))
}

const parentOf = (path: string) => path.replace(/\/+[^/]*\/*$/, '') || '/'
const baseName = (path: string) => path.replace(/\/+$/, '').split('/').pop() ?? ''

/** `to` resolved against the folder `from`, for the relative paths Git writes in `.git` and `commondir`. */
function resolved(from: string, to: string): string {
  if (to.startsWith('/')) return to
  const parts = from.split('/')
  for (const part of to.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/') || '/'
}

/**
 * The name of the repository holding `folder`, from its Git common directory, so a worktree reads as its repository.
 * Null outside a repository.
 */
function repoName(place: HistoryPlace, folder: string): Promise<string | null> {
  const { repos } = cacheOf(place)
  const known = repos.get(folder)
  if (known) return known
  const found = findRepo(place.fs, folder).catch(() => null)
  rememberRecent(repos, folder, found)
  return found
}

async function findRepo(fs: Pick<HistoryFs, 'read'>, folder: string): Promise<string | null> {
  let dir = folder.replace(/\/+$/, '')
  for (let depth = 0; depth < 40 && dir; depth++) {
    const link = await fs.read(`${dir}/.git`).catch(() => null)
    const gitdir = link?.match(/^gitdir:\s*(.+)$/m)?.[1]?.trim()
    if (gitdir) {
      const linked = resolved(dir, gitdir)
      const common = await fs.read(`${linked}/commondir`).catch(() => null)
      const root = common ? resolved(linked, common.trim()) : linked

      return baseName(root) === '.git' ? baseName(parentOf(root)) : baseName(root).replace(/\.git$/, '')
    }
    if ((await fs.read(`${dir}/.git/HEAD`).catch(() => null)) !== null) return baseName(dir)
    const up = parentOf(dir)
    if (up === dir) break
    dir = up
  }

  return null
}

async function writeHistory(place: HistoryPlace, id: string, s: Session, now: number, isSeed = false): Promise<void> {
  const name = historyFileName(place.host, id)
  const path = `${place.folder}/${name}`
  const text = await place.fs.read(path).catch((error: unknown) => {
    if (
      (error as { code?: string } | null)?.code === 'ENOENT' ||
      (error instanceof Error && /^ENOENT\b/.test(error.message))
    )
      return null
    throw error
  })
  const previous = text === null ? null : parsed(text)
  if (text !== null && (isSeed || !previous || previous.session !== id || previous.host !== place.host)) return
  const isNothingToWrite = !previous && !s.ledger.closed.some(c => c.item?.kind === 'question')
  if (isNothingToWrite) return
  const repo = s.place?.folder ? await repoName(place, s.place.folder) : null
  const isReuse = s.ledger.closed.some(c => mayReuseEarlier(c, s))
  const index = isReuse ? indexOf(await readHistory(place, now)) : null
  const listedFor = (item: Item) =>
    index ? rankedEarlier(index, item, answerKey(place.host, id, item.id), RECORD_MATCHES).map(m => m.doc) : []
  const next = questionHistory(previous, s, { host: place.host, session: id, repo }, now, listedFor)
  if (!isHistoryChanged(previous, next)) return
  await place.fs.write(path, JSON.stringify(next))
  const cache = cacheOf(place)
  cache.reading = undefined
  if (cache.history?.files.has(name)) {
    const files = new Map(cache.history.files)
    files.delete(name)
    cache.history = { ...cache.history, files, index: undefined, start: historyStart([...files.values()], now) }
  }
}

/** On the host's first history step in this process, writes the files of its kept sessions if it has none yet. */
function seeded(place: HistoryPlace, now: number): Promise<void> {
  const cache = cacheOf(place)
  return (cache.seed ??= seed(place, now).catch((error: unknown) => {
    cache.seed = undefined
    throw error
  }))
}

async function seed(place: HistoryPlace, now: number) {
  const listed = await place.fs.list(place.folder)
  if (listed.some(e => e.name.startsWith(`${place.host}-`))) return
  for (const { id, session } of await place.keptSessions()) await writeHistory(place, id, session, now, true)
}

function addedQuestions(before: Session, after: Session): Session['ledger']['items'] {
  if (before.ledger.items === after.ledger.items) return []
  const known = new Set([...before.ledger.items, ...before.ledger.closed].map(x => x.id))

  return after.ledger.items.filter(i => i.kind === 'question' && !i.earlier && !known.has(i.id))
}

/** The ids of the session's answers whose message is unsent or still sending, which its history file leaves out. */
const inFlightOf = (s: Session) => [...answersInFlight(s.ledger.closed, s)].join(' ')

/**
 * Whether a change closes or reopens a question, or lets an answer's message reach the agent, so the session's
 * history file may need writing.
 */
function isAnswersChanged(before: Session, after: Session): boolean {
  if (before.ledger.closed !== after.ledger.closed) return true
  if (before.sent === after.sent && before.lastActions === after.lastActions) return false
  return inFlightOf(before) !== inFlightOf(after)
}

/**
 * Whether a change gives `historyStep` anything to do: it added a question, changed the closed list, or let an
 * answer's message reach the agent.
 */
export function isHistoryStepNeeded(before: Session, after: Session): boolean {
  return isAnswersChanged(before, after) || addedQuestions(before, after).length > 0
}

/**
 * The step each host runs on a session it is about to save, from `before`, the session as it was saved. It searches
 * the history once for each question the change added and stores the top match on the item as `earlier`. When the
 * change closed or reopened a question, or an answer's message reached the agent, it writes the session's history
 * file. A failed search leaves the session as it was changed, and a failed write keeps the matches: the history never
 * stops a save.
 */
export async function historyStep<S extends Session>(
  place: HistoryPlace | null,
  id: string,
  before: Session,
  after: S,
  now: number,
): Promise<S> {
  if (!place || !isHistoryStepNeeded(before, after)) return after
  const added = addedQuestions(before, after)
  await seeded(place, now).catch(() => undefined)
  const tagged = added.length > 0 ? await withEarlier(place, id, after, added, now).catch(() => after) : after
  if (isAnswersChanged(before, after)) await writeHistory(place, id, tagged, now).catch(() => undefined)

  return tagged
}

async function withEarlier<S extends Session>(
  place: HistoryPlace,
  id: string,
  s: S,
  added: Session['ledger']['items'],
  now: number,
): Promise<S> {
  const history = await readHistory(place, now)
  const index = indexOf(history)
  const isShown = isEarlierShown(history.start, now)
  const matches = new Map(
    added.flatMap(item => {
      const match = bestEarlier(index, item, answerKey(place.host, id, item.id))
      return match ? [[item.id, earlierOf(match, isShown)] as const] : []
    }),
  )
  if (matches.size === 0) return s
  const items = s.ledger.items.map(i => {
    const earlier = matches.get(i.id)
    return earlier ? { ...i, earlier } : i
  })

  return { ...s, ledger: { ...s.ledger, items } }
}

/** The most earlier answers the `record` answer lists. */
export const RECORD_MATCHES = 3

/**
 * The earlier answers most like the question a `record` call asks, best first, for the `record` answer to list. None
 * for a call that records no question, and none until `ROW_MEASUREMENT_MS` after the history began. A history that
 * cannot be read gives none.
 */
export async function recordMatches(
  place: HistoryPlace | null,
  input: Record<string, unknown>,
  now: number,
): Promise<AnswerDoc[]> {
  const ask = typeof input.ask === 'string' ? input.ask.trim() : ''
  if (!place || input.kind !== 'question' || ask === '') return []
  const options = Array.isArray(input.options) ? input.options.filter(o => typeof o === 'string') : []
  try {
    const history = await readHistory(place, now)
    if (now - history.start < ROW_MEASUREMENT_MS) return []

    return rankedEarlier(indexOf(history), { ask, options }, '', RECORD_MATCHES).map(m => m.doc)
  } catch {
    return []
  }
}
