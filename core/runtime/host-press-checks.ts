import { appliedCommands, confirmRemoteDelivery, hasCommandRows, saveDeliveryOutcome } from './remote-command-state'
import type { CarriedCommands } from './remote-command-state'
import { PR_READ_FIRST_LABELS, readFirstEffect } from '../view/pr-press'
import type { PrReadFirstPress, PrStaleReadPress } from '../view/pr-press'
import { doneWake, markSentToAgent, refuseDoneNotification, withFailure, withUnconfirmed } from '../view/press-reducer'
import { finishedResult, withResult } from './press-effects'
import { localLast, pendingResult, recordPress } from '../view/pressed'
import { attemptCommands, completedAttempt, pressOn, withHolds } from './session-presses'
import type { SendOutcome } from './session-presses'
import type { Holds } from '../view/timing'
import type { LastAction, Session } from '../../types'
import type { SessionHost } from './session-host'

export type WakeHost<S extends Session> = Pick<
  SessionHost<S>,
  | 'now'
  | 'read'
  | 'readDurable'
  | 'commands'
  | 'update'
  | 'deliver'
  | 'prepare'
  | 'settleWindowMs'
  | 'newId'
  | 'isDeliveryHeldUntilRun'
>

/**
 * Tells the agent about rows closed with Done once their settle window has passed and no main-agent turn runs. A
 * refused message marks those rows with why, so they read "Not sent" and offer Undo.
 */
export async function wakeForDone<S extends Session>(host: WakeHost<S>, current?: S): Promise<void> {
  const first = current ?? (await host.read())
  const applied = hasCommandRows(first) ? await appliedCommands(host.commands, first) : new Set<string>()
  const check = async (s: S) =>
    doneWake(
      { ...s.ledger, closed: s.ledger.closed.filter(c => !c.commandId || applied.has(c.commandId)) },
      {
        now: await host.now(),
        windowMs: host.settleWindowMs,
        isTurnRunning: s.presence.isTurnRunning,
      },
    )
  if (!(await check(first))) return
  let attempt: { deliveryId: string; text: string } | null = null
  const attemptId = host.newId()
  const startedState = await host.update(async s => {
    // A host may run the change again on a newer session, which can have nothing left to send.
    attempt = null
    const wake = await check(s)
    if (!wake) return s
    await host.prepare?.(s)
    const deliveryId = attemptId
    attempt = { deliveryId, text: wake.text }
    const lastActions = { ...s.lastActions }
    const sentAt = await host.now()
    for (const closed of s.ledger.closed) {
      if (!wake.ids.includes(closed.id)) continue
      const previous = lastActions[closed.id]
      const last =
        previous?.kind === 'mark' && previous.action === 'done' && previous.at === closed.at
          ? previous
          : recordPress('mark', 'done', 'Done', { now: closed.at, turnsStarted: s.presence.turnsStarted })
      lastActions[closed.id] = {
        ...last,
        ...(closed.commandId && { commandId: closed.commandId }),
        delivery: {
          state: host.isDeliveryHeldUntilRun ? 'queued' : 'unconfirmed',
          message: wake.text,
          id: deliveryId,
          sentAt,
        },
      }
    }
    const next: S = {
      ...s,
      ledger: markSentToAgent(s.ledger, wake.ids, deliveryId),
      lastActions,
      sent: [
        ...s.sent,
        {
          text: wake.text,
          press: { id: wake.ids[0]!, action: 'done' },
          at: sentAt,
          row: wake.ids[0]!,
          queuedId: null,
          pressedAt: null,
          deliveryId,
          phase: 'attempting',
          commandIds: wake.ids.flatMap(id => (lastActions[id]?.commandId ? [lastActions[id]!.commandId!] : [])),
        },
      ],
    }

    return next
  })
  const sending = attempt as { deliveryId: string; text: string } | null
  if (!sending) return
  await confirmRemoteDelivery(host, startedState, sending.deliveryId)
  const outcome: SendOutcome = await host
    .deliver(await host.read(), sending.text, sending.deliveryId)
    .catch((err: unknown) => ({ state: 'unconfirmed', reason: err instanceof Error ? err.message : String(err) }))
  let carried: CarriedCommands = { ids: [], arrived: false }
  await host.update(s => {
    carried = attemptCommands(s, sending.deliveryId, outcome)
    const after = completedAttempt(s, sending.deliveryId, outcome)
    if (outcome.state === 'unconfirmed')
      return { ...after, lastActions: withUnconfirmed(after.lastActions, sending.text, undefined, sending.deliveryId) }
    if (outcome.state !== 'rejected') return after
    const woken = after.ledger.closed.filter(c => c.doneNotification?.id === sending.deliveryId)
    const lastActions = woken.reduce(
      (actions, c) => withFailure(actions, [c.id], c.at, outcome.reason, sending.deliveryId),
      after.lastActions,
    )

    return { ...after, lastActions, ledger: refuseDoneNotification(after.ledger, sending.deliveryId, outcome.reason) }
  })
  await saveDeliveryOutcome(host.commands, carried, sending.deliveryId, outcome)
}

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

/**
 * Reads the PR from GitHub before a read-first press applies, while the row reads "Refreshing PR #12…". `stale` when the saved
 * view already shows no problem. `unread` when the refresh did not read the PR, which the row's result then says.
 * Otherwise the check, for the press to apply on the refreshed view.
 */
export async function checkPrFirst<S extends Session>(
  host: PrCheckHost<S>,
  p: PrReadFirstPress | PrStaleReadPress,
  rowId: string,
  pressId: string,
  holds: Holds,
): Promise<'stale' | 'unread' | PrFixCheck> {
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
  let isRead = false
  await host.update(async s => {
    const pr = s.prViews.views[p.ref]
    isRead = pr?.fetchedAt !== undefined && pr.fetchedAt >= check.pendingAt
    const pending = s.lastActions[rowId]?.result
    if (isRead || !pending) return s
    const failed = finishedResult(pending, [pr?.error ?? 'gh could not read it'], await host.now())

    return { ...s, lastActions: withResult(s.lastActions, rowId, check.pendingAt, failed) }
  })

  return isRead ? check : 'unread'
}
