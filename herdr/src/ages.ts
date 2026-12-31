import { AWAY_CALL_EVERY_MS, AWAY_CALL_LIMIT_MS } from '../../core/domain/away-note'
import { AWAY_MS, leftAtOf } from '../../core/domain/presence'
import { ago } from '../../core/domain/text'
import { rowAgeAt } from '../../core/view/feedback'
import { startOfDay } from '../../core/view/moment-text'
import { allRows } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { PR_FRESH_MS } from '../../core/view/sync-state'
import type { Session } from '../../types'

type Times = readonly (number | null | undefined)[]

/** The longest a view or step list counts as current without a build, for a clock limit that `limitsOf` misses. */
const CURRENT_MS = 60_000

const DAY_MS = 24 * 60 * 60_000
const wholeDays = (ms: number): number => Math.floor(ms / DAY_MS)
const isPrReadOld = (ms: number): boolean => ms >= PR_FRESH_MS

/** Each way the look reads a time against the clock, with the times it reads so. */
function agesOf({ ledger, stop }: Session, view: SessionView): [(ms: number) => unknown, Times][] {
  const prs = view.prs.drawn.map(d => d.pr)
  const closedIds = new Set([...ledger.closed, ...ledger.closedFindings].map(c => c.id))
  const presses = Object.entries(view.lastActions).filter(([id]) => !closedIds.has(id))
  const sync = view.sync.status
  const childEnds = (ledger.overview?.children ?? []).map(c => c.endedAt)
  const agos = [
    ...allRows(view).map(r => rowAgeAt(r.feedback, r.at)),
    ...presses.map(([, last]) => last.at),
    ...prs.flatMap(pr => [...(pr.threads ?? []).map(t => t.at), ...(pr.checks ?? []).map(c => c.finishedAt)]),
    ...childEnds,
    sync.is === 'stale' ? sync.since : null,
    ledger.prOrder?.at,
    stop?.at,
  ]

  return [
    [ago, agos],
    [wholeDays, (ledger.overview?.subjects ?? []).map(s => s.changedAt)],
    [isPrReadOld, prs.map(pr => pr.fetchedAt)],
  ]
}

/** Whether an age in the view reads differently at `now` than at `since`. */
export const hasAgeTurned = (s: Session, view: SessionView, since: number, now: number): boolean =>
  agesOf(s, view).some(([read, times]) => times.some(at => at != null && read(now - at) !== read(since - at)))

/** Whether one of the times `times` reads differently as an age at `now` than at `since`. */
export const hasRowAgeTurned = (times: readonly number[], since: number, now: number): boolean =>
  times.some(at => ago(now - at) !== ago(since - at))

/** When a text of the Status page changes on the clock alone, beside its ages and the times `readWakeAt` gives. */
function limitsOf(s: Session, now: number): number[] {
  const { back, awayNote } = s.presence
  const { children = [], look = null } = s.ledger.overview ?? {}
  const leftAt = leftAtOf(s)?.at
  const calls = [back?.note?.call, awayNote?.call].flatMap(call => call?.askedAt ?? [])
  const cameBackAts = [back?.endedAt, look?.startedAt].flatMap(at => at ?? [])

  return [
    startOfDay(now),
    ...children.flatMap(c => [c.startedAt, c.endedAt ?? []].flat()),
    ...(leftAt === undefined ? [] : [leftAt + AWAY_MS]),
    ...[...calls, ...cameBackAts].map(at => at + AWAY_CALL_LIMIT_MS),
    ...calls.map(at => at + AWAY_CALL_EVERY_MS),
  ]
}

/** Whether what was built for `view` of `s` at `builtAt` still says what a build at `now` would, until `readWakeAt`. */
export const isStillCurrent = (s: Session, view: SessionView, builtAt: number, now: number): boolean =>
  now - builtAt < CURRENT_MS &&
  !limitsOf(s, now).some(at => builtAt < at && at <= now) &&
  !hasAgeTurned(s, view, builtAt, now)
