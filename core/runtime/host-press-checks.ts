import { PR_READ_FIRST_LABELS, readFirstEffect } from '../view/pr-press'
import type { PrPress, PrReadFirstPress, PrStaleReadPress } from '../view/pr-press'
import type { RowPress } from '../domain/presses'
import { partsText } from '../view/local-result-words'
import { finishedResult, isRunByLook, withResult } from './press-effects'
import { localLast, pendingResult } from '../view/pressed'
import { pressOn, withHolds } from './session-presses'
import type { Holds } from '../view/timing'
import { withoutResults } from '../domain/kept-presses'
import type { LocalResult, Session } from '../../types'
import type { SessionHost } from './session-host'

/** A read-first press's check of the PR: its row, and its "Refreshing" result. */
type PrFixCheck = { rowId: string; pending: LocalResult }

/** `s` without the check's result. The row's other presses stay as they are. */
export function withoutCheck<S extends Session>(s: S, check: PrFixCheck | null): S {
  const last = check ? s.lastActions[check.rowId] : undefined
  if (!check || !last) return s
  const { rowId, pending } = check
  const left = withoutResults(last, ({ at, pressId }) => at === pending.at && pressId === pending.pressId)
  if (left === last) return s
  const { [rowId]: _check, ...rest } = s.lastActions
  const isEmpty = left.kind === 'local' && !left.result && !left.earlierPresses && left.reviewAskedAt === undefined

  return { ...s, lastActions: isEmpty ? rest : { ...rest, [rowId]: left } }
}

type PrCheckHost<S extends Session> = Pick<
  SessionHost<S>,
  'now' | 'update' | 'refreshPrs' | 'settleWindowMs' | 'supportsResume' | 'comparePage' | 'compareInBackground'
>

/** Whether a look could have run all that press `p` would do on the saved session. A stale press does nothing. */
export async function isPlanRunByLook<S extends Session>(
  host: Pick<SessionHost<S>, 'now' | 'read'> & PrCheckHost<S>,
  p: RowPress | PrPress,
  holds: Holds,
): Promise<boolean> {
  const s = withHolds(await host.read(), holds)
  const planned = pressOn(s, p, await host.now(), { settleWindowMs: host.settleWindowMs, holds }, host)

  return 'stale' in planned || isRunByLook(planned, s)
}

/**
 * Reads the PR from GitHub before a read-first press applies, while the row reads "Refreshing PR #12…". `stale` when the saved
 * view already shows no problem. `unread` when the refresh did not read the PR, with why, which the row's result then
 * says. Otherwise the check, for the press to apply on the refreshed view.
 */
export async function checkPrFirst<S extends Session>(
  host: PrCheckHost<S>,
  p: PrReadFirstPress | PrStaleReadPress,
  rowId: string,
  pressId: string,
  holds: Holds,
): Promise<'stale' | { unread: string } | PrFixCheck> {
  const checking: { check?: PrFixCheck } = {}
  await host.update(async saved => {
    delete checking.check
    const s = withHolds(saved, holds)
    const at = await host.now()
    const pr = s.prViews.views[p.ref]
    if (!pr || 'stale' in pressOn(s, p, at, { settleWindowMs: host.settleWindowMs, holds }, host)) return s
    const before = s.lastActions[rowId]
    const pending = pendingResult([readFirstEffect(pr)], at, pressId)
    checking.check = { rowId, pending }

    return {
      ...s,
      lastActions: {
        ...s.lastActions,
        [rowId]: localLast(before, { action: p.action, text: PR_READ_FIRST_LABELS[p.action] }, pending),
      },
    }
  })
  const check = checking.check
  if (!check) return 'stale'
  await host.refreshPrs()
  const read: { failure?: string } = {}
  await host.update(async s => {
    const pr = s.prViews.views[p.ref]
    const isRead = pr?.fetchedAt !== undefined && pr.fetchedAt >= check.pending.at
    const why = pr?.error ?? 'gh could not read it'
    read.failure = isRead ? undefined : `Nothing was sent. ${why}`
    if (isRead) return s
    const failed = finishedResult({ ...check.pending, action: p.action }, [why], await host.now())
    read.failure = `Nothing was sent. ${partsText(failed.parts)}`

    return { ...s, lastActions: withResult(s.lastActions, rowId, check.pending.at, failed) }
  })

  return read.failure === undefined ? check : { unread: read.failure }
}
