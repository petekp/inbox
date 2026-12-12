import { appliedCommands, confirmRemoteDelivery, hasCommandRows } from './remote-command-state'
import type { Delivery, Session } from '../../types'
import { recordPress } from '../view/pressed'
import {
  doneWake,
  markSentToAgent,
  refuseDoneNotification,
  reopenOnFailure,
  withFailure,
  withUnconfirmed,
} from '../view/press-reducer'
import { recordDelivery } from './session-presses'
import type { SendOutcome } from './session-presses'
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

/** The commands whose press ran, read when `s` names any command, which a held message of a command waits for. */
async function appliedIn<S extends Session>(host: Pick<WakeHost<S>, 'commands'>, s: S): Promise<ReadonlySet<string>> {
  return hasCommandRows(s) ? appliedCommands(host.commands, s) : new Set()
}

/** The rows whose held message is due: Undo can no longer take its press back. */
function dueRows(s: Session, now: number, applied: ReadonlySet<string>): string[] {
  return Object.entries(s.lastActions)
    .filter(
      ([, a]) => a.delivery?.state === 'held' && a.delivery.until <= now && (!a.commandId || applied.has(a.commandId)),
    )
    .map(([id]) => id)
}

/**
 * Sends each answer and Fix whose Undo window has passed, as its press would have sent it. Undo drops a held press
 * before this runs, so it sends nothing. A refused answer reopens its question, as a refused press does.
 */
export async function releaseHeldSends<S extends Session>(host: WakeHost<S>, current?: S): Promise<void> {
  const s = current ?? (await host.read())
  const due = dueRows(s, await host.now(), await appliedIn(host, s))
  for (const id of due) await releaseOne(host, id, false)
}

/**
 * Sends row `id`'s held message now, before Undo's window ends. A second press on the row replaces its last press, so
 * the held message goes first or it would never go.
 */
export async function releaseHeldSendEarly<S extends Session>(host: WakeHost<S>, id: string): Promise<void> {
  await releaseOne(host, id, true)
}

/** Marks a held row Not sent with `reason`, and reopens an answer it closed, as a refused send does. */
function refusedHeld<S extends Session>(s: S, id: string, reason: string): S {
  const last = s.lastActions[id]
  if (last?.delivery?.state !== 'held') return s

  return {
    ...s,
    lastActions: { ...s.lastActions, [id]: { ...last, delivery: { state: 'failed', reason } } },
    ledger: last.kind === 'mark' ? reopenOnFailure(s.ledger, id, last.at) : s.ledger,
  }
}

type DeferredSend = { deliveryId: string; text: string } & (
  { kind: 'held'; row: string; at: number } | { kind: 'done' }
)

async function releaseOne<S extends Session>(host: WakeHost<S>, id: string, isEarly: boolean): Promise<void> {
  let attempt: DeferredSend | null = null
  const attemptId = host.newId()
  const applied = await appliedIn(host, await host.read())
  const started = await host
    .update(async s => {
      // A host may run the change again on a newer session, where Undo or another release already took the row.
      attempt = null
      const last = s.lastActions[id]
      const held = last?.delivery
      const now = await host.now()
      if (!last || held?.state !== 'held' || (held.until > now && !isEarly)) return s
      if (last.commandId && !applied.has(last.commandId)) return s
      await host.prepare?.(s)
      const deliveryId = last.commandId ? `${last.commandId}:send` : attemptId
      attempt = { kind: 'held', row: id, deliveryId, text: held.message, at: last.at }
      const delivery: Delivery = {
        state: host.isDeliveryHeldUntilRun ? 'queued' : 'unconfirmed',
        message: held.message,
        id: deliveryId,
        sentAt: now,
      }

      return {
        ...s,
        lastActions: { ...s.lastActions, [id]: { ...last, delivery } },
        sent: [
          ...s.sent,
          {
            text: held.message,
            press: held.by,
            at: now,
            row: id,
            queuedId: null,
            pressedAt: last.at,
            deliveryId,
            phase: 'attempting' as const,
            commandIds: last.commandId ? [last.commandId] : [],
          },
        ],
      }
    })
    .catch(async (err: unknown) => {
      const reason = err instanceof Error ? err.message : String(err)
      await host.update(s => refusedHeld(s, id, reason))
      return null
    })
  if (started) await sendDeferred(host, started, attempt)
}

/**
 * Tells the agent about rows closed with Done once their settle window has passed and no main-agent turn runs. A
 * refused message marks those rows with why, so they read "Not sent" and offer Undo.
 */
export async function wakeForDone<S extends Session>(host: WakeHost<S>): Promise<void> {
  const first = await host.read()
  const applied = await appliedIn(host, first)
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
  let attempt: DeferredSend | null = null
  const deliveryId = host.newId()
  const startedState = await host.update(async s => {
    // A host may run the change again on a newer session, which can have nothing left to send.
    attempt = null
    const wake = await check(s)
    const firstRow = wake?.ids[0]
    if (!wake || firstRow === undefined) return s
    await host.prepare?.(s)
    attempt = { kind: 'done', deliveryId, text: wake.text }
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
    return {
      ...s,
      ledger: markSentToAgent(s.ledger, wake.ids, deliveryId),
      lastActions,
      sent: [
        ...s.sent,
        {
          text: wake.text,
          press: { id: firstRow, action: 'done' },
          at: sentAt,
          row: firstRow,
          queuedId: null,
          pressedAt: null,
          deliveryId,
          phase: 'attempting' as const,
          commandIds: wake.ids.flatMap(id => {
            const commandId = lastActions[id]?.commandId
            return commandId ? [commandId] : []
          }),
        },
      ],
    }
  })
  await sendDeferred(host, startedState, attempt)
}

async function sendDeferred<S extends Session>(
  host: WakeHost<S>,
  started: S,
  send: DeferredSend | null,
): Promise<void> {
  if (!send) return
  const { deliveryId, text } = send
  await confirmRemoteDelivery(host, started, deliveryId)
  const outcome: SendOutcome = await host
    .deliver(await host.read(), text, deliveryId)
    .catch((err: unknown) => ({ state: 'unconfirmed', reason: err instanceof Error ? err.message : String(err) }))
  await recordDelivery(host, deliveryId, outcome, after => {
    if (outcome.state === 'accepted') return after
    if (outcome.state === 'unconfirmed') {
      const at = send.kind === 'held' ? send.at : undefined
      return { ...after, lastActions: withUnconfirmed(after.lastActions, text, at, deliveryId) }
    }
    const { reason } = outcome
    if (send.kind === 'done') {
      const woken = after.ledger.closed.filter(c => c.doneNotification?.id === deliveryId)
      const lastActions = woken.reduce(
        (actions, c) => withFailure(actions, [c.id], c.at, reason, deliveryId),
        after.lastActions,
      )
      return { ...after, lastActions, ledger: refuseDoneNotification(after.ledger, deliveryId, reason) }
    }
    const { row, at } = send
    const lastActions = withFailure(after.lastActions, [row], at, reason, deliveryId)
    const last = lastActions[row]
    const failedAnswer = last?.kind === 'mark' && last.delivery?.state === 'failed' && last.delivery.id === deliveryId
    return { ...after, lastActions, ledger: failedAnswer ? reopenOnFailure(after.ledger, row, at) : after.ledger }
  })
}
