import { appliedCommands, confirmRemoteDelivery, hasCommandRows } from './remote-command-state'
import type { Delivery, LastAction, Session } from '../../types'
import { recordPress } from '../view/pressed'
import {
  doneWake,
  markSentToAgent,
  refuseDoneNotification,
  reopenOnFailure,
  withFailure,
  withUnconfirmed,
} from '../view/press-reducer'
import { attemptRunner, recordDelivery } from './session-presses'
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
  | 'mayJoinSends'
>

/** The commands whose press ran, read when `s` names any command, which a held message of a command waits for. */
async function appliedIn<S extends Session>(host: Pick<WakeHost<S>, 'commands'>, s: S): Promise<ReadonlySet<string>> {
  return hasCommandRows(s) ? appliedCommands(host.commands, s) : new Set()
}

/** Whether row `id`'s held message is an answer that can share a message with other answers. A Codex dialog reads its reply only as a whole message. */
function isJoinableAnswer(s: Session, id: string, last: LastAction): boolean {
  if (last.kind !== 'mark' || last.delivery?.state !== 'held' || last.delivery.by?.action !== 'answer') return false
  const closed = s.ledger.closed.findLast(c => c.id === id && c.at === last.at)

  return closed?.how === 'answered' && !closed.item?.dialog
}

/**
 * The held messages that are due, each as the rows that share it. When `mayJoin`, answers wait until none is still
 * held for Undo, then go as one message, one line each, so the agent reads every answer as the person's own words in
 * one prompt. Otherwise each answer goes alone once its own Undo ends.
 */
function dueSends(s: Session, now: number, applied: ReadonlySet<string>, mayJoin: boolean): string[][] {
  const held = Object.entries(s.lastActions).filter(
    ([, a]) => a.delivery?.state === 'held' && (!a.commandId || applied.has(a.commandId)),
  )
  const isDue = (a: LastAction) => a.delivery?.state === 'held' && a.delivery.until <= now
  const answers = held.filter(([id, a]) => isJoinableAnswer(s, id, a)).sort(([, a], [, b]) => a.at - b.at)
  const others = held.filter(row => !answers.includes(row) && isDue(row[1])).map(([id]) => [id])
  if (!mayJoin) return [...others, ...answers.filter(([, a]) => isDue(a)).map(([id]) => [id])]
  const areAnswersDue = answers.length > 0 && answers.every(([, a]) => isDue(a))

  return areAnswersDue ? [...others, answers.map(([id]) => id)] : others
}

/**
 * Releases whose message has a delivery id on its rows but has not reached `deliver` yet, by that id. A second press
 * on one of those rows waits, so `deliver` reads the rows the message carries.
 */
const releasing = new Map<string, Promise<void>>()

const deliveryIdOf = (last: LastAction | undefined) =>
  last?.delivery && 'id' in last.delivery ? last.delivery.id : undefined

/** Whether a release is about to send `last`'s message. */
export function isReleasing(last: LastAction | undefined): boolean {
  const id = deliveryIdOf(last)
  return id !== undefined && releasing.has(id)
}

/** Names the delivery a release is about to send, or with null, that it reached `deliver` or sends nothing. */
type Track = (deliveryId: string | null) => void

/** Runs `release`, which names its delivery through `track` before its rows carry it. */
async function tracked(release: (track: Track) => Promise<void>): Promise<void> {
  let current: { id: string; reached: () => void } | null = null
  const track: Track = deliveryId => {
    if (current) {
      releasing.delete(current.id)
      current.reached()
    }
    current = null
    if (deliveryId === null) return
    let reached = () => {}
    releasing.set(deliveryId, new Promise<void>(resolve => (reached = resolve)))
    current = { id: deliveryId, reached }
  }
  try {
    await release(track)
  } finally {
    track(null)
  }
}

/**
 * Sends each answer and Fix whose Undo window has passed, as its press would have sent it. Undo drops a held press
 * before this runs, so it sends nothing. A refused answer reopens its question, as a refused press does.
 */
export async function releaseHeldSends<S extends Session>(host: WakeHost<S>, current?: S): Promise<void> {
  const s = current ?? (await host.read())
  const due = dueSends(s, await host.now(), await appliedIn(host, s), host.mayJoinSends?.(s) ?? true)
  for (const rows of due) await releaseRows(host, rows, false)
}

/**
 * Sends row `id`'s held message now, before Undo's window ends, or waits until the release already sending it reaches
 * `deliver`. A second press on the row replaces its last press, so the held message goes first or it would never go.
 * `deliver` reads the row before that, since a host finds the act of the message's press there.
 */
export async function releaseHeldSendEarly<S extends Session>(host: WakeHost<S>, id: string): Promise<void> {
  await releaseRows(host, [id], true)
  const sending = deliveryIdOf((await host.read()).lastActions[id])
  if (sending !== undefined) await releasing.get(sending)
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
  { kind: 'held'; rows: { id: string; at: number }[] } | { kind: 'done' }
)

/** Sends the held messages of `ids` that are due, or all of them when `isEarly`, as one message. */
async function releaseRows<S extends Session>(host: WakeHost<S>, ids: string[], isEarly: boolean): Promise<void> {
  await tracked(track => releaseTracked(host, ids, isEarly, track))
}

async function releaseTracked<S extends Session>(
  host: WakeHost<S>,
  ids: string[],
  isEarly: boolean,
  track: Track,
): Promise<void> {
  let attempt: DeferredSend | null = null
  const attemptId = host.newId()
  const applied = await appliedIn(host, await host.read())
  const started = await host
    .update(async s => {
      // A host may run the change again on a newer session, where Undo or another release already took a row.
      attempt = null
      track(null)
      const now = await host.now()
      const rows = ids.flatMap(id => {
        const last = s.lastActions[id]
        const held = last?.delivery
        if (!last || held?.state !== 'held' || (held.until > now && !isEarly)) return []
        if (last.commandId && !applied.has(last.commandId)) return []
        return [{ id, last, held }]
      })
      const first = rows[0]
      if (!first) return s
      await host.prepare?.(s)
      const text = rows.map(row => row.held.message).join('\n')
      const commandIds = rows.flatMap(row => (row.last.commandId ? [row.last.commandId] : []))
      const deliveryId = rows.length === 1 && first.last.commandId ? `${first.last.commandId}:send` : attemptId
      attempt = { kind: 'held', rows: rows.map(row => ({ id: row.id, at: row.last.at })), deliveryId, text }
      track(deliveryId)
      const delivery: Delivery = {
        state: host.isDeliveryHeldUntilRun ? 'queued' : 'unconfirmed',
        message: text,
        id: deliveryId,
        sentAt: now,
      }
      const sentRows = Object.fromEntries(rows.map(row => [row.id, { ...row.last, delivery }]))

      return {
        ...s,
        lastActions: { ...s.lastActions, ...sentRows },
        sent: [
          ...s.sent,
          {
            text,
            press: first.held.by,
            at: now,
            row: first.id,
            queuedId: null,
            pressedAt: first.last.at,
            deliveryId,
            phase: 'attempting' as const,
            commandIds,
            ...attemptRunner(host.commands),
          },
        ],
      }
    })
    .catch(async (err: unknown) => {
      const reason = err instanceof Error ? err.message : String(err)
      await host.update(s => ids.reduce((refused, id) => refusedHeld(refused, id, reason), s))
      return null
    })
  if (started) await sendDeferred(host, started, attempt, track)
}

/**
 * Tells the agent about rows closed with Done once their settle window has passed and no main-agent turn runs. A
 * refused message marks those rows with why, so they read "Not sent" and offer Undo.
 */
export async function wakeForDone<S extends Session>(host: WakeHost<S>): Promise<void> {
  await tracked(track => wakeTracked(host, track))
}

async function wakeTracked<S extends Session>(host: WakeHost<S>, track: Track): Promise<void> {
  const first = await host.read()
  const applied = await appliedIn(host, first)
  const check = async (s: S) =>
    doneWake(
      { ...s.ledger, closed: s.ledger.closed.filter(c => !c.commandId || applied.has(c.commandId)) },
      {
        now: await host.now(),
        windowMs: host.settleWindowMs,
        isTurnRunning: s.presence.isTurnRunning,
        mayJoin: host.mayJoinSends?.(s) ?? true,
      },
    )
  if (!(await check(first))) return
  let attempt: DeferredSend | null = null
  const deliveryId = host.newId()
  const startedState = await host.update(async s => {
    // A host may run the change again on a newer session, which can have nothing left to send.
    attempt = null
    track(null)
    const wake = await check(s)
    const firstRow = wake?.ids[0]
    if (!wake || firstRow === undefined) return s
    await host.prepare?.(s)
    attempt = { kind: 'done', deliveryId, text: wake.text }
    track(deliveryId)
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
          ...attemptRunner(host.commands),
        },
      ],
    }
  })
  await sendDeferred(host, startedState, attempt, track)
}

async function sendDeferred<S extends Session>(
  host: WakeHost<S>,
  started: S,
  send: DeferredSend | null,
  track: Track,
): Promise<void> {
  if (!send) return
  const { deliveryId, text } = send
  await confirmRemoteDelivery(host, started, deliveryId)
  const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err))
  const outcome: SendOutcome = await host.read().then(
    s => {
      const sending = host
        .deliver(s, text, deliveryId)
        .catch((err: unknown): SendOutcome => ({ state: 'unconfirmed', reason: reasonOf(err) }))
      track(null)
      return sending
    },
    (err: unknown): SendOutcome => ({ state: 'rejected', reason: reasonOf(err) }),
  )
  await recordDelivery(host, deliveryId, outcome, after => {
    if (outcome.state === 'accepted') return after
    if (outcome.state === 'unconfirmed') {
      const at = send.kind === 'held' ? send.rows[0]?.at : undefined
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
    return send.rows.reduce((failed, { id, at }) => {
      const lastActions = withFailure(failed.lastActions, [id], at, reason, deliveryId)
      const last = lastActions[id]
      const isFailedAnswer =
        last?.kind === 'mark' && last.delivery?.state === 'failed' && last.delivery.id === deliveryId
      return { ...failed, lastActions, ledger: isFailedAnswer ? reopenOnFailure(failed.ledger, id, at) : failed.ledger }
    }, after)
  })
}
