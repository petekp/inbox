import { isSameSubject, subjectOf, type Subject } from '../domain/ask-match'
import type { SessionKey, SessionSummary, SessionTree, SummaryFinding } from '../domain/session-tree'

/** One finding of one session. A new inbox counts its ids from 1 again, so `at`, when it was recorded, tells it apart. */
type FindingRef = { readonly sessionKey: SessionKey; readonly id: string; readonly at: number }

/**
 * Two findings whose words and files once allowed one fault: one of a session, and one of a session above it. What
 * `isCertain` says stays when either one's words or file change, and a finding is in one certain pair at most.
 */
export type SameFinding = {
  readonly upper: FindingRef
  readonly lower: FindingRef
  /** Whether neither finding could mean a third one. Only then does the upper one stand for the lower one. */
  readonly isCertain: boolean
  readonly foundAt: number
  /** Whether the upper finding was pressed or closed when its session was last read. */
  readonly isHandled: boolean
  /** When `isHandled` last changed, or when the pair was found. */
  readonly changedAt: number
  /** When either finding was last seen open, to within a day. */
  readonly seenAt: number
}

export type SameFindings = readonly SameFinding[]

const DAY_MS = 24 * 60 * 60_000
/** How long a pair is kept once either finding was last seen open. */
export const SAME_KEEP_MS = 30 * DAY_MS

/** The sessions a look knows of, and those whose rows it can't take as they are now. */
type ReadSessions = {
  readonly tree: SessionTree
  readonly unread: readonly SessionKey[]
  /** The sessions whose rows may differ from what their agent holds. */
  readonly uncertain: readonly SessionKey[]
  /** The ones of `uncertain` that have no saved inbox. No match waits for one, unless a known pair names it. */
  readonly withoutInbox?: readonly SessionKey[]
}

const refKey = ({ sessionKey, id, at }: FindingRef): string => `${sessionKey}/${id}@${at}`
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

const NEGATION = /\b(?:no|not|never|cannot|without|none|nothing|nobody|neither|nor)\b|n['’]t\b/i

/** A finding with its title's subject worked out, which takes far longer than comparing two subjects. */
type Titled = { readonly finding: SummaryFinding; readonly subject: Subject; readonly isNegated: boolean }

const titled = new WeakMap<SessionSummary, Titled[]>()
const titledOf = (summary: SessionSummary): Titled[] => {
  const known = titled.get(summary)
  if (known) return known
  const found = summary.findings.map(finding => ({
    finding,
    subject: subjectOf(finding.title),
    isNegated: NEGATION.test(finding.title),
  }))
  titled.set(summary, found)
  return found
}

/** Two findings whose words and files allow one fault. */
type Match = Pick<SameFinding, 'upper' | 'lower'>

/** The matches of each two summaries, since most stay as they were from one read to the next. */
const matchesOf = new WeakMap<SessionSummary, WeakMap<SessionSummary, Match[]>>()

const areOtherRepos = (a: SessionSummary, b: SessionSummary): boolean =>
  Boolean(a.repo && b.repo) && a.repo?.toLowerCase() !== b.repo?.toLowerCase()

/** One finding in the session that holds it. */
type Held = Titled & { readonly summary: SessionSummary }

/**
 * Whether two findings can name the same fault. "Login token is logged" and "Login token is not logged" can't. The same
 * short path in two repositories names two files.
 */
function canBeSameFault(a: Held, b: Held): boolean {
  if (a.isNegated !== b.isNegated || !isSameSubject(a.subject, b.subject)) return false
  const [inA, inB] = [a, b].map(({ finding, summary }) => ({ path: finding.path, project: summary.project }))
  if (inA === undefined || inB === undefined) return false
  if (!areOtherRepos(a.summary, b.summary)) return !hasOtherFile(inA, inB)
  const file = fullPathOf(inA)

  return file !== null && file === fullPathOf(inB)
}

const heldBy = (summary: SessionSummary): Held[] => titledOf(summary).map(t => ({ ...t, summary }))
const refOfHeld = ({ finding, summary }: Held): FindingRef => ({
  sessionKey: summary.sessionKey,
  id: finding.id,
  at: finding.at,
})

function matchesIn(upper: SessionSummary, lower: SessionSummary): Match[] {
  const ofLower = matchesOf.get(lower) ?? new WeakMap<SessionSummary, Match[]>()
  matchesOf.set(lower, ofLower)
  const known = ofLower.get(upper)
  if (known) return known
  const uppers = heldBy(upper)
  const found = heldBy(lower).flatMap(b =>
    uppers.filter(a => canBeSameFault(a, b)).map(a => ({ upper: refOfHeld(a), lower: refOfHeld(b) })),
  )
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

const hasOpen = (summary: SessionSummary | undefined, { id, at }: FindingRef): boolean =>
  summary?.findings.some(f => f.id === id && f.at === at) === true

/** The sessions above session `key`, the nearest first. */
function sessionsAbove(tree: SessionTree, key: SessionKey): SessionSummary[] {
  const above: SessionSummary[] = []
  const seen = new Set([key])
  for (let at = tree.byKey.get(key)?.parentKey; at && !seen.has(at); at = tree.byKey.get(at)?.parentKey) {
    seen.add(at)
    const summary = tree.byKey.get(at)?.summary
    if (summary) above.push(summary)
  }
  return above
}

/**
 * The matches between a session and those above it. One is certain when neither finding matches a third one, of any
 * session above or below. An ended session's findings count as a third one too. A match that looks certain is left out
 * until every session that could hold a third one was read.
 */
function matchesAcross(tree: SessionTree, notRead: ReadonlySet<SessionKey>): (Match & { isCertain: boolean })[] {
  const placed = [...tree.byKey.values()].map(({ summary }) => ({
    summary,
    above: sessionsAbove(tree, summary.sessionKey),
  }))
  const isUnsure = (summary: SessionSummary) => isListed(summary) && !isCurrent(summary, notRead)
  const unsureKeys = new Set(
    placed
      .filter(({ summary }) => isUnsure(summary))
      .flatMap(({ summary, above }) => [summary, ...above].map(s => s.sessionKey)),
  )
  const matches = placed.flatMap(({ summary: lower, above }) =>
    above.flatMap(upper =>
      matchesIn(upper, lower).map(match => ({
        match,
        areBothListed: isListed(upper) && isListed(lower),
        isAllRead: !above.some(s => unsureKeys.has(s.sessionKey)),
      })),
    ),
  )
  const timesMatched = new Map<string, number>()
  for (const { match } of matches)
    for (const key of [refKey(match.upper), refKey(match.lower)])
      timesMatched.set(key, (timesMatched.get(key) ?? 0) + 1)
  const isOnlyMatch = (ref: FindingRef) => timesMatched.get(refKey(ref)) === 1

  return matches.flatMap(({ match, areBothListed, isAllRead }) => {
    const isCertain = isOnlyMatch(match.upper) && isOnlyMatch(match.lower)
    const isTooEarly = isCertain && !(areBothListed && isAllRead)
    return isTooEarly ? [] : [{ ...match, isCertain }]
  })
}

/** How many pairs hold each finding, in a certain pair or in doubt. */
class Holds {
  readonly #times = new Map<string, number>()

  constructor(pairs: SameFindings) {
    for (const pair of pairs) this.add(pair)
  }

  of(ref: FindingRef): number {
    return this.#times.get(refKey(ref)) ?? 0
  }

  add(pair: Match, change: 1 | -1 = 1): void {
    for (const ref of [pair.upper, pair.lower]) this.#times.set(refKey(ref), this.of(ref) + change)
  }
}

/**
 * The pair of `pairs` that gives way to `match`: a session above recorded the fault again after the row that stood for
 * the lower finding was handled. Null when either finding could mean another one.
 */
function replacedBy(match: Match, pairs: Iterable<SameFinding>, holds: Holds): SameFinding | null {
  if (holds.of(match.upper) !== 0 || holds.of(match.lower) !== 1) return null
  const lower = refKey(match.lower)
  const earlier = [...pairs].find(pair => refKey(pair.lower) === lower)
  const isRecordedAgain = earlier?.isCertain && earlier.isHandled && earlier.upper.at < match.upper.at

  return isRecordedAgain ? earlier : null
}

/**
 * `known` after a read of the sessions: with the open findings that can name the same fault as one of a session above,
 * and with whether each upper finding is handled. A finding that once matched another is never in a new certain pair,
 * even once the other one closed, unless `replacedBy` says the new pair takes the old one's place. It is `known` itself
 * when nothing changed.
 */
export function sameFindingsAfter(known: SameFindings, sessions: ReadSessions, now: number): SameFindings {
  const { tree } = sessions
  const notRead = new Set([...sessions.unread, ...sessions.uncertain])
  const summaryAt = (key: SessionKey) => tree.byKey.get(key)?.summary
  const kept = known.flatMap((pair): SameFinding[] => {
    const upper = summaryAt(pair.upper.sessionKey)
    const lower = summaryAt(pair.lower.sessionKey)
    const isHandled = isCurrent(upper, notRead) ? !hasOpen(upper, pair.upper) : pair.isHandled
    const isEitherOpen = hasOpen(upper, pair.upper) || hasOpen(lower, pair.lower)
    const seenAt = isEitherOpen && now - pair.seenAt >= DAY_MS ? now : pair.seenAt
    if (now - seenAt >= SAME_KEEP_MS) return []
    if (isHandled !== pair.isHandled) return [{ ...pair, isHandled, changedAt: now, seenAt }]
    return [seenAt === pair.seenAt ? pair : { ...pair, seenAt }]
  })
  const knownPairs = new Set(kept.map(pairKey))
  const holds = new Holds(kept)
  const replaced = new Set<SameFinding>()
  const named = new Set(kept.flatMap(({ upper, lower }) => [upper.sessionKey, lower.sessionKey]))
  const neverSaved = new Set(sessions.withoutInbox?.filter(key => !named.has(key)))
  const waitedFor = new Set([...notRead].filter(key => !neverSaved.has(key)))
  const found = matchesAcross(tree, waitedFor)
    .filter(match => !knownPairs.has(pairKey(match)))
    .map((match): SameFinding => {
      const earlier = match.isCertain ? replacedBy(match, kept, holds) : null
      if (earlier) replaced.add(earlier)
      const isFree = holds.of(match.upper) === 0 && holds.of(match.lower) === 0
      const isCertain = match.isCertain && (isFree || earlier !== null)
      return { ...match, isCertain, foundAt: now, isHandled: false, changedAt: now, seenAt: now }
    })
  const isUnchanged = found.length === 0 && kept.length === known.length && kept.every((pair, i) => pair === known[i])

  return isUnchanged ? known : [...kept.filter(pair => !replaced.has(pair)), ...found]
}

/**
 * The pairs of `mine` and of `others`, which another app found. A pair both hold is handled as the app that saw it
 * change last says, and certain as the app that found it first says. One of `others` is never taken as certain when
 * `mine` holds either of its findings with a third, unless it takes that pair's place as `replacedBy` says.
 */
export function mergedSameFindings(mine: SameFindings, others: SameFindings): SameFindings {
  const pairs = new Map(mine.map(pair => [pairKey(pair), pair]))
  const holds = new Holds(mine)
  let isChanged = false
  for (const other of others) {
    const own = pairs.get(pairKey(other))
    const timesInOwn = own === undefined ? 0 : 1
    const earlier = own === undefined && other.isCertain ? replacedBy(other, pairs.values(), holds) : null
    if (earlier) {
      pairs.delete(pairKey(earlier))
      holds.add(earlier, -1)
    }
    const isHeldWithThird = [other.upper, other.lower].some(ref => holds.of(ref) > timesInOwn)
    if (own === undefined && other.isCertain && isHeldWithThird) continue
    const { isHandled, changedAt } = own !== undefined && own.changedAt >= other.changedAt ? own : other
    const first = own !== undefined && own.foundAt <= other.foundAt ? own : other
    const { foundAt } = first
    const isCertain = first.isCertain && (first === own || !isHeldWithThird)
    const seenAt = Math.max(other.seenAt, own?.seenAt ?? 0)
    const isSame = own?.changedAt === changedAt && own.foundAt === foundAt && own.seenAt === seenAt
    if (isSame) continue
    pairs.set(pairKey(other), { ...other, isCertain, foundAt, isHandled, changedAt, seenAt })
    if (own === undefined) holds.add(other)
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
    if (isListed(summary) && hasOpen(summary, upper)) return isOnPage
    const isReadSoon = isOnPage && unread.has(upper.sessionKey)
    return isHandled || isReadSoon || isCurrent(summary, notRead)
  }
  const leftOut = new Set(same.filter(pair => pair.isCertain && isLeftOut(pair)).map(pair => refKey(pair.lower)))

  return ref => leftOut.has(refKey(ref))
}

const refOf = (value: unknown): FindingRef | null => {
  if (typeof value !== 'object' || value === null) return null
  const { sessionKey, id, at } = value as Record<string, unknown>
  const isWhole = typeof sessionKey === 'string' && typeof id === 'string' && typeof at === 'number'
  return isWhole ? { sessionKey: sessionKey as SessionKey, id, at } : null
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
    const pairs = file.pairs.flatMap((value: Record<string, unknown> | null): SameFinding[] => {
      const [upper, lower] = [refOf(value?.upper), refOf(value?.lower)]
      if (upper === null || lower === null) return []
      const [isCertain, isHandled] = [value?.isCertain === true, value?.isHandled === true]
      const timeOf = (field: 'foundAt' | 'changedAt' | 'seenAt') => Number(value?.[field]) || 0
      const [foundAt, changedAt, seenAt] = [timeOf('foundAt'), timeOf('changedAt'), timeOf('seenAt')]
      return [{ upper, lower, isCertain, foundAt, isHandled, changedAt, seenAt }]
    })
    return mergedSameFindings([], pairs)
  } catch {
    return []
  }
}
