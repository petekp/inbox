import { PR_READ_FIRST_LABELS, readFirstEffect } from '../view/pr-press'
import type { PrPress, PrReadFirstPress, PrStaleReadPress } from '../view/pr-press'
import type { RowPress } from '../domain/presses'
import { partsText } from '../view/feedback'
import { finishedResult, isRunByLook, NOT_RUN_BY_LOOK, withResult } from './press-effects'
import { localLast, pendingResult } from '../view/pressed'
import { pressOn, withHolds } from './session-presses'
import type { Holds } from '../view/timing'
import type { LastAction, Session } from '../../types'
import type { SessionHost } from './session-host'

/** A read-first press's check of the PR: the row's last press before it, and when its "Refreshing" result began. */
type PrFixCheck = { rowId: string; before: LastAction | undefined; pendingAt: number; pressId: string }

/** The row's last press as it was before the check, while the row still holds the check's result. */
export function withoutCheck<S extends Session>(s: S, check: PrFixCheck | null): S {
  const result = check ? s.lastActions[check.rowId]?.result : undefined
  if (!check || result?.at !== check.pendingAt || result.pressId !== check.pressId) return s
  const { [check.rowId]: _check, ...rest } = s.lastActions

  return { ...s, lastActions: check.before ? { ...rest, [check.rowId]: check.before } : rest }
}

type PrCheckHost<S extends Session> = Pick<
  SessionHost<S>,
  'now' | 'update' | 'refreshPrs' | 'settleWindowMs' | 'supportsResume' | 'comparePage' | 'compareInBackground'
>

/** Why press `p`, which its look says it ran, must not run on the saved session, or null when it may. */
export async function ranByLookRefusal<S extends Session>(
  host: Pick<SessionHost<S>, 'now' | 'read'> & PrCheckHost<S>,
  p: RowPress | PrPress,
  holds: Holds,
): Promise<string | null> {
  const s = withHolds(await host.read(), holds)
  const planned = pressOn(s, p, await host.now(), { settleWindowMs: host.settleWindowMs, holds }, host)

  return 'stale' in planned || isRunByLook(planned, s) ? null : NOT_RUN_BY_LOOK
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
    checking.check = { rowId, before, pendingAt: at, pressId }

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
    const isRead = pr?.fetchedAt !== undefined && pr.fetchedAt >= check.pendingAt
    const why = pr?.error ?? 'gh could not read it'
    read.failure = isRead ? undefined : `Nothing was sent. ${why}`
    const pending = s.lastActions[rowId]?.result
    if (isRead || !pending) return s
    const failed = finishedResult(pending, [why], await host.now())
    read.failure = `Nothing was sent. ${partsText(failed.parts)}`

    return { ...s, lastActions: withResult(s.lastActions, rowId, check.pendingAt, failed) }
  })

  return read.failure === undefined ? check : { unread: read.failure }
}
