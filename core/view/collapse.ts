import type { RowCollapse, Session } from '../../types'
import { listedChecks } from '../domain/pr-checks'
import { prCheckId, prThreadId } from './pr-rows'
import { waitingThreads } from '../domain/prs'

type CollapseSource = Pick<Session, 'ledger' | 'prViews' | 'lastActions'> & Partial<Pick<Session, 'collapsed'>>

/** The newest thing on a row: when it arrived, and the address of its newest entry GitHub gave no time, if any. */
type News = { at: number; untimedUrl: string | null }

const latest = (...times: (number | null | undefined)[]): number =>
  Math.max(-Infinity, ...times.filter((t): t is number => typeof t === 'number'))

/**
 * The newest thing on each row a tab can list, by row id. A press on the row counts, since only the person makes one.
 * So does a question or task the agent recorded again, a new need of a pull request on its row in Asks, a finding a question gave back, a review thread's new comment,
 * and a check's new failed run.
 */
function newsByRow({ ledger, prViews, lastActions }: CollapseSource): Map<string, News> {
  const pressed = (id: string) => lastActions[id]?.at
  const prs = Object.values(prViews.views)

  const timed = (at: number, untimedUrl: string | null = null): News => ({ at, untimedUrl })

  return new Map([
    ...ledger.items.map(i => [i.id, timed(latest(i.reportedAt, pressed(i.id)))] as const),
    ...ledger.findings.map(f => [f.id, timed(latest(f.reopenedAt, pressed(f.id)))] as const),
    ...prs.flatMap(pr =>
      waitingThreads(pr).map(t => {
        const id = prThreadId(pr, t)
        const untimedUrl = t.reply && t.reply.at === null ? t.reply.url : null
        return [id, timed(latest(t.reply?.at, pressed(id)), untimedUrl)] as const
      }),
    ),
    ...prs.flatMap(pr =>
      listedChecks(pr).map(c => {
        const id = prCheckId(pr, c)
        const untimedUrl = c.finishedAt === undefined ? (c.url ?? '') : null
        return [id, timed(latest(c.finishedAt, pressed(id)), untimedUrl)] as const
      }),
    ),
  ])
}

const isUnchanged = (news: News | undefined, c: RowCollapse) =>
  news !== undefined && news.at <= c.at && news.untimedUrl === (c.untimedUrl ?? null)

/** The rows that draw collapsed: those the person collapsed, still listed, with nothing new on them since. */
export function collapsedRows(s: CollapseSource): string[] {
  if (!s.collapsed) return []
  const entries = Object.entries(s.collapsed)
  if (entries.length === 0) return []
  const news = newsByRow(s)

  return entries.flatMap(([id, c]) => (isUnchanged(news.get(id), c) ? [id] : []))
}

/**
 * `s`'s collapses as a write saves them. A row that opened because something new arrived on it, or that no tab lists,
 * loses its entry, so it stays open.
 */
export function settledCollapses<S extends CollapseSource>(s: S): S {
  if (!s.collapsed) return s
  const entries = Object.entries(s.collapsed)
  if (entries.length === 0) return s
  const news = newsByRow(s)
  const kept = entries.filter(([id, c]) => isUnchanged(news.get(id), c))

  return kept.length === entries.length ? s : { ...s, collapsed: Object.fromEntries(kept) }
}

/** `s` with `row` collapsed at `at`, or expanded. It keeps only the entries of rows a tab can still list. */
export function withCollapse<S extends CollapseSource>(
  s: S,
  row: string,
  isCollapsed: boolean,
  at: number,
): S & Pick<Session, 'collapsed'> {
  const news = newsByRow(s)
  const kept = Object.fromEntries(Object.entries(s.collapsed ?? {}).filter(([id]) => id !== row && news.has(id)))
  const untimedUrl = news.get(row)?.untimedUrl ?? null
  const collapse: RowCollapse = { at, ...(untimedUrl !== null && { untimedUrl }) }

  return { ...s, collapsed: isCollapsed && news.has(row) ? { ...kept, [row]: collapse } : kept }
}
