import { agoText } from '../../core/domain/earlier-answers'
import { ago } from '../../core/domain/text'
import { closedLineView } from '../../core/view/closed-line'
import { rowAgeAt } from '../../core/view/feedback'
import { allRows } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { PR_FRESH_MS } from '../../core/view/sync-state'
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

/** Whether one of the times `times` reads differently as an age at `now` than at `since`. */
export const hasRowAgeTurned = (times: readonly number[], since: number, now: number): boolean =>
  times.some(at => ago(now - at) !== ago(since - at))
