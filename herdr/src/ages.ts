import { AWAY_CALL_EVERY_MS, AWAY_CALL_LIMIT_MS } from '../../core/domain/away-note'
import { pressesOf } from '../../core/domain/kept-presses'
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

/** When a text of the Status page changes on the clock alone by `end`, beside its ages and the times `readWakeAt` gives. */
function limitsOf(s: Session, end: number): number[] {
  const { back, awayNote } = s.presence
  const { children = [], subjects = [], milestones = [], look = null } = s.ledger.overview ?? {}
  const leftAt = leftAtOf(s)?.at
  const calls = [back?.note?.call, awayNote?.call].flatMap(call => call?.askedAt ?? [])
  const cameBackAts = [back?.endedAt, look?.startedAt].flatMap(at => at ?? [])
  const presses = Object.values(s.lastActions).flatMap(pressesOf)
  // The clock of the machine that saved the session can be ahead of this one, so a saved time can be still to come.
  const savedAts = [...presses.map(p => p.at), ...[...subjects, ...milestones].map(x => x.changedAt)]
  const cancelEndsAts = presses.flatMap(({ delivery }) => (delivery?.state === 'held' ? delivery.until : []))

  return [
    startOfDay(end),
    ...cancelEndsAts,
    ...savedAts,
    ...cameBackAts,
    ...children.flatMap(c => [c.startedAt, c.endedAt ?? []].flat()),
    ...(leftAt === undefined ? [] : [leftAt, leftAt + AWAY_MS]),
    ...[...calls, ...cameBackAts].map(at => at + AWAY_CALL_LIMIT_MS),
    ...calls.map(at => at + AWAY_CALL_EVERY_MS),
  ]
}

/** When `read` first gives the age of `at` differently than at `since`, or `end` when it does not before then. */
function turnsAt(read: (ms: number) => unknown, at: number, since: number, end: number): number {
  const isTurned = (now: number) => read(now - at) !== read(since - at)
  if (!isTurned(end)) return end
  let held = since
  let turned = end
  while (turned - held > 1) {
    const middle = Math.floor((held + turned) / 2)
    if (isTurned(middle)) turned = middle
    else held = middle
  }

  return turned
}

/** Until when what was built for `view` of `s` at `builtAt` says what a new build would, if `readWakeAt` is not sooner. */
export function currentUntil(s: Session, view: SessionView, builtAt: number): number {
  const latest = builtAt + CURRENT_MS
  let until = Math.min(latest, ...limitsOf(s, latest).filter(at => at > builtAt))
  for (const [read, times] of agesOf(s, view))
    for (const at of times) if (at != null) until = turnsAt(read, at, builtAt, until)

  return until
}
