import { isSameSubject, subjectOf, type Subject } from '../domain/ask-match'
import type { SessionKey, SessionSummary, SessionTree, SummaryFinding } from '../domain/session-tree'

/** One finding of one session. */
type FindingRef = { readonly sessionKey: SessionKey; readonly id: string }

/**
 * Two findings of the same fault: one of a session, and one of a session above it. They stay a pair when either one's
 * words or file change.
 */
export type SameFinding = {
  readonly upper: FindingRef
  readonly lower: FindingRef
  /** Whether the upper finding was pressed or closed when its session was last read. */
  readonly isHandled: boolean
  /** When the lower finding was last seen open, to within a day. */
  readonly seenAt: number
}

export type SameFindings = readonly SameFinding[]

const DAY_MS = 24 * 60 * 60_000
/** How long a pair is kept once its lower finding was last seen open. */
export const SAME_KEEP_MS = 30 * DAY_MS

/** The sessions a look knows of, and those whose rows it can't take as they are now. */
type ReadSessions = {
  readonly tree: SessionTree
  readonly unread: readonly SessionKey[]
  /** The sessions whose rows may differ from what their agent holds. */
  readonly uncertain: readonly SessionKey[]
}

const refKey = ({ sessionKey, id }: FindingRef): string => `${sessionKey}/${id}`
const pairKey = ({ upper, lower }: Pick<SameFinding, 'upper' | 'lower'>): string => `${refKey(upper)}\0${refKey(lower)}`

const inFolder = (path: string, folder: string | null): string => {
  const root = folder?.replace(/[\\/]+$/, '')
  const isInside = Boolean(root) && (path.startsWith(`${root}/`) || path.startsWith(`${root}\\`))
  return isInside ? path.slice((root?.length ?? 0) + 1) : path
}

const withoutLine = (path: string): string => path.trim().replace(/(?:#L\d+(?:-L?\d+)?|(?::\d+){1,2}(?:-\d+)?)$/, '')
const withSlashes = (path: string): string => path.replaceAll('\\', '/').replace(/^\.\//, '')

/** `path` as a finding gives it, without its line and without the project folder it is in. */
const fileOf = (path: string, folders: readonly (string | null)[]): string =>
  withSlashes(folders.reduce(inFolder, withoutLine(path)))

type InProject = { path: string | null; project: string | null }

/** The full path of the file a finding names, or null when it names none or its folder is not known. */
function fullPathOf({ path, project }: InProject): string | null {
  if (!path?.trim()) return null
  const file = withSlashes(withoutLine(path))
  if (/^(?:\/|~|[a-z]:)/i.test(file)) return file
  return project && `${withSlashes(project).replace(/\/+$/, '')}/${file}`
}

/** Whether two findings name different files. One that names none differs from no other. */
export function hasOtherFile(a: InProject, b: InProject): boolean {
  if (!a.path?.trim() || !b.path?.trim()) return false
  const folders = [a.project, b.project]
  const [x, y] = [fileOf(a.path, folders), fileOf(b.path, folders)]
  return x !== y && !x.endsWith(`/${y}`) && !y.endsWith(`/${x}`)
}

/** A finding with its title's subject worked out, which takes far longer than comparing two subjects. */
type Titled = { readonly finding: SummaryFinding; readonly subject: Subject }

const titled = new WeakMap<SessionSummary, Titled[]>()
const titledOf = (summary: SessionSummary): Titled[] => {
  const known = titled.get(summary)
  if (known) return known
  const found = summary.findings.map(finding => ({ finding, subject: subjectOf(finding.title) }))
  titled.set(summary, found)
  return found
}

/** The ids of an upper and a lower finding of the same fault, in two summaries. */
type SameIds = { readonly upper: string; readonly lower: string }

/** What each two summaries hold in common, since most stay as they were from one read to the next. */
const inCommon = new WeakMap<SessionSummary, WeakMap<SessionSummary, SameIds[]>>()

const areOtherRepos = (a: SessionSummary, b: SessionSummary): boolean =>
  Boolean(a.repo && b.repo) && a.repo?.toLowerCase() !== b.repo?.toLowerCase()

/** One finding in the session that holds it. */
type Held = Titled & { readonly summary: SessionSummary }

/** Whether two findings name the same fault. The same short path in two repositories names two files. */
function isSameFault(a: Held, b: Held): boolean {
  if (!isSameSubject(a.subject, b.subject)) return false
  const [inA, inB] = [a, b].map(({ finding, summary }) => ({ path: finding.path, project: summary.project }))
  if (inA === undefined || inB === undefined) return false
  if (!areOtherRepos(a.summary, b.summary)) return !hasOtherFile(inA, inB)
  const file = fullPathOf(inA)

  return file !== null && file === fullPathOf(inB)
}

const heldBy = (summary: SessionSummary): Held[] => titledOf(summary).map(t => ({ ...t, summary }))

/**
 * The findings `upper` and `lower` have in common. One that matches two different faults of the other session pairs
 * with neither, since it can't be told which one it names.
 */
function sameIn(upper: SessionSummary, lower: SessionSummary): SameIds[] {
  const ofLower = inCommon.get(lower) ?? new WeakMap<SessionSummary, SameIds[]>()
  inCommon.set(lower, ofLower)
  const known = ofLower.get(upper)
  if (known) return known
  const uppers = heldBy(upper)
  const matches = heldBy(lower).flatMap(b => uppers.filter(a => isSameFault(a, b)).map(a => ({ a, b })))
  const isClear = ({ a, b }: { a: Held; b: Held }) =>
    matches.every(m => (m.a !== a || isSameFault(m.b, b)) && (m.b !== b || isSameFault(m.a, a)))
  const found = matches.filter(isClear).map(({ a, b }) => ({ upper: a.finding.id, lower: b.finding.id }))
  ofLower.set(upper, found)
  return found
}

const isListed = (summary: SessionSummary | undefined): summary is SessionSummary =>
  summary !== undefined && summary.state !== 'ended'

/** Whether `summary` lists every finding it counts. One made from a session's registry entry has only the count. */
const listsItsFindings = (summary: SessionSummary): boolean => summary.findings.length === summary.counts.findings

/** Whether `summary` says what its session holds now, so a finding it lacks was pressed or closed. */
const isCurrent = (summary: SessionSummary | undefined, notRead: ReadonlySet<SessionKey>): summary is SessionSummary =>
  isListed(summary) && summary.state !== 'unreachable' && !notRead.has(summary.sessionKey) && listsItsFindings(summary)

const hasOpen = (summary: SessionSummary, id: string): boolean => summary.findings.some(f => f.id === id)

/** The listed sessions above session `key`, the nearest first. */
function listedAbove(tree: SessionTree, key: SessionKey): SessionSummary[] {
  const above: SessionSummary[] = []
  const seen = new Set([key])
  for (let at = tree.byKey.get(key)?.parentKey; at && !seen.has(at); at = tree.byKey.get(at)?.parentKey) {
    seen.add(at)
    const summary = tree.byKey.get(at)?.summary
    if (isListed(summary)) above.push(summary)
  }
  return above
}

/**
 * `known` after a read of the sessions: with the open findings that name the same fault as one of a session above, and
 * with whether each upper finding is handled. It is `known` itself when nothing changed.
 */
export function sameFindingsAfter(known: SameFindings, sessions: ReadSessions, now: number): SameFindings {
  const { tree } = sessions
  const notRead = new Set([...sessions.unread, ...sessions.uncertain])
  const summaryAt = (key: SessionKey) => tree.byKey.get(key)?.summary
  const kept = known.flatMap((pair): SameFinding[] => {
    const upper = summaryAt(pair.upper.sessionKey)
    const lower = summaryAt(pair.lower.sessionKey)
    const isHandled = isCurrent(upper, notRead) ? !hasOpen(upper, pair.upper.id) : pair.isHandled
    const isSeenAgain = lower !== undefined && hasOpen(lower, pair.lower.id) && now - pair.seenAt >= DAY_MS
    const seenAt = isSeenAgain ? now : pair.seenAt
    if (now - seenAt >= SAME_KEEP_MS) return []
    return [isHandled === pair.isHandled && seenAt === pair.seenAt ? pair : { ...pair, isHandled, seenAt }]
  })
  const knownKeys = new Set(kept.map(pairKey))
  const found: SameFinding[] = []
  for (const { summary: lower } of tree.byKey.values()) {
    if (!isListed(lower) || lower.findings.length === 0) continue
    for (const upper of listedAbove(tree, lower.sessionKey))
      for (const ids of sameIn(upper, lower)) {
        const pair = {
          upper: { sessionKey: upper.sessionKey, id: ids.upper },
          lower: { sessionKey: lower.sessionKey, id: ids.lower },
        }
        if (!knownKeys.has(pairKey(pair))) found.push({ ...pair, isHandled: false, seenAt: now })
      }
  }
  const isUnchanged = found.length === 0 && kept.length === known.length && kept.every((pair, i) => pair === known[i])

  return isUnchanged ? known : [...kept, ...found]
}

/** The pairs of `mine` and of `others`, which another app found. A pair handled in either is handled. */
export function mergedSameFindings(mine: SameFindings, others: SameFindings): SameFindings {
  const pairs = new Map(mine.map(pair => [pairKey(pair), pair]))
  let isChanged = false
  for (const other of others) {
    const own = pairs.get(pairKey(other))
    const isHandled = other.isHandled || own?.isHandled === true
    const seenAt = Math.max(other.seenAt, own?.seenAt ?? 0)
    if (own?.isHandled === isHandled && own.seenAt === seenAt) continue
    pairs.set(pairKey(other), { ...other, isHandled, seenAt })
    isChanged = true
  }

  return isChanged ? [...pairs.values()] : mine
}

/**
 * Which findings a page of the sessions `inScope` leaves out, since the finding of a session above names the same
 * fault and shows on the page or was handled. One whose upper finding is open elsewhere stays, so the page never
 * hides a fault it does not list.
 */
export function repeatedFindings(
  same: SameFindings,
  inScope: readonly SessionSummary[],
  sessions: ReadSessions,
): (ref: FindingRef) => boolean {
  if (same.length === 0) return () => false
  const shownKeys = new Set(inScope.filter(isListed).map(s => s.sessionKey))
  const unread = new Set(sessions.unread)
  const notRead = new Set([...sessions.unread, ...sessions.uncertain])
  const isLeftOut = ({ upper, isHandled }: SameFinding): boolean => {
    const summary = sessions.tree.byKey.get(upper.sessionKey)?.summary
    const isOnPage = shownKeys.has(upper.sessionKey)
    if (isListed(summary) && hasOpen(summary, upper.id)) return isOnPage
    const isReadSoon = isOnPage && unread.has(upper.sessionKey)
    return isHandled || isReadSoon || isCurrent(summary, notRead)
  }
  const leftOut = new Set(same.filter(isLeftOut).map(pair => refKey(pair.lower)))

  return ref => leftOut.has(refKey(ref))
}

const refOf = (value: unknown): FindingRef | null => {
  if (typeof value !== 'object' || value === null) return null
  const { sessionKey, id } = value as Record<string, unknown>
  return typeof sessionKey === 'string' && typeof id === 'string' ? { sessionKey: sessionKey as SessionKey, id } : null
}

const SAME_FORMAT = 1

/** The text of a file that holds `same`. It names findings by their ids and holds none of their words. */
export const sameFindingsText = (same: SameFindings): string => JSON.stringify({ format: SAME_FORMAT, pairs: same })

/** The pairs a file holds, or null for a file of another format, which stays as it is. A damaged file holds none. */
export function sameFindingsFrom(text: string | null): SameFindings | null {
  try {
    const file = JSON.parse(text || 'null') as { format?: unknown; pairs?: unknown } | null
    if (file === null) return []
    if (file.format !== SAME_FORMAT) return null
    if (!Array.isArray(file.pairs)) return []
    return file.pairs.flatMap((value: Record<string, unknown> | null): SameFinding[] => {
      const [upper, lower] = [refOf(value?.upper), refOf(value?.lower)]
      if (upper === null || lower === null) return []
      return [{ upper, lower, isHandled: value?.isHandled === true, seenAt: Number(value?.seenAt) || 0 }]
    })
  } catch {
    return []
  }
}
