import { agoText } from '../../core/domain/earlier-answers'
import { statusSyncText } from '../../core/domain/status-freshness'
import { ago } from '../../core/domain/text'
import { closedLineView } from '../../core/view/closed-line'
import { rowAgeAt } from '../../core/view/feedback'
import { allRows } from '../../core/view/rows'
import type { ScopedView } from '../../core/view/scoped-view'
import type { SessionView } from '../../core/view/session-view'
import { PR_FRESH_MS, type StatusSync } from '../../core/view/sync-state'
import type { FoldKind, Session } from '../../types'

type Times = readonly (number | null | undefined)[]

const DAY_MS = 24 * 60 * 60_000
const wholeDays = (ms: number): number => Math.floor(ms / DAY_MS)
const isPrReadOld = (ms: number): boolean => ms >= PR_FRESH_MS

/** Each way the look reads a time against the clock, with the times it reads so. A shut Closed fold draws no line's age. */
function agesOf(
  { ledger, stop }: Session,
  view: SessionView,
  unfolded: readonly FoldKind[],
): [(ms: number) => unknown, Times][] {
  const prs = view.prs.drawn.map(d => d.pr)
  const { questions, tasks } = view.needsYou.closed
  const closed = [
    ...(unfolded.includes('question') ? questions : []),
    ...(unfolded.includes('task') ? tasks : []),
    ...view.findings.closed.filter(d => unfolded.includes(d.kind)),
    ...(unfolded.includes('pr') ? view.prs.closed : []),
  ]
  const closedIds = new Set([...ledger.closed, ...ledger.closedFindings].map(c => c.id))
  const presses = Object.entries(view.lastActions).filter(([id]) => !closedIds.has(id))
  const sync = view.sync.status
  const childEnds = (ledger.overview?.children ?? []).map(c => c.endedAt)
  const agos = [
    ...allRows(view).map(r => rowAgeAt(r.feedback, r.at)),
    ...closed.map(d => closedLineView(d).at),
    ...presses.map(([, last]) => last.at),
    ...prs.flatMap(pr => [...(pr.threads ?? []).map(t => t.at), ...(pr.checks ?? []).map(c => c.finishedAt)]),
    ...childEnds,
    sync.is === 'stale' ? sync.since : null,
    ledger.prOrder?.at,
    stop?.at,
  ]

  return [
    [ago, agos],
    [agoText, ledger.items.map(i => i.earlier?.at)],
    [wholeDays, (ledger.overview?.subjects ?? []).map(s => s.changedAt)],
    [isPrReadOld, prs.map(pr => pr.fetchedAt)],
  ]
}

/** Whether an age in the view, with the Closed folds `unfolded` open, reads differently at `now` than at `since`. */
export const hasAgeTurned = (
  s: Session,
  view: SessionView,
  unfolded: readonly FoldKind[],
  since: number,
  now: number,
): boolean =>
  agesOf(s, view, unfolded).some(([read, times]) => times.some(at => at != null && read(now - at) !== read(since - at)))

/** What a page of several sessions draws an age from. `rootSync` is its root session's, or null for a page with none. */
export type AgedPage = {
  view: Pick<ScopedView, 'asks' | 'findings'>
  areFindingsOpen: boolean
  rootSync: StatusSync | null
}

/** Whether an age on the page reads differently at `now` than at `since`. */
export function hasPageAgeTurned({ view, areFindingsOpen, rootSync }: AgedPage, since: number, now: number): boolean {
  const times = [
    ...view.asks.map(row => row.ask.at),
    ...(areFindingsOpen ? view.findings.map(row => row.finding.at) : []),
  ]
  const hasRowTurned = times.some(at => ago(now - at) !== ago(since - at))

  return hasRowTurned || (rootSync !== null && statusSyncText(rootSync, now) !== statusSyncText(rootSync, since))
}
