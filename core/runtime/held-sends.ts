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
 * The held messages that are due, each as the rows that share it. Answers wait until none is still held for Undo,
 * then go as one message, one line each, so the agent reads every answer as the person's own words in one prompt.
 */
function dueSends(s: Session, now: number, applied: ReadonlySet<string>): string[][] {
  const held = Object.entries(s.lastActions).filter(
    ([, a]) => a.delivery?.state === 'held' && (!a.commandId || applied.has(a.commandId)),
  )
  const isDue = (a: LastAction) => a.delivery?.state === 'held' && a.delivery.until <= now
  const answers = held.filter(([id, a]) => isJoinableAnswer(s, id, a)).sort(([, a], [, b]) => a.at - b.at)
  const others = held.filter(row => !answers.includes(row) && isDue(row[1])).map(([id]) => [id])
  const areAnswersDue = answers.length > 0 && answers.every(([, a]) => isDue(a))

  return areAnswersDue ? [...others, answers.map(([id]) => id)] : others
}

/**
 * Releases whose message has a delivery id on its rows and whose outcome is not recorded yet, by that id. A second
 * press on one of those rows waits for it, as `pressWait` says, so `deliver` reads the rows the message carries.
 */
const releasing = new Map<string, Release>()

const deliveryIdOf = (last: LastAction | undefined) =>
  last?.delivery && 'id' in last.delivery ? last.delivery.id : undefined

/** Whether a release is sending `last`'s message. */
export function isReleasing(last: LastAction | undefined): boolean {
  const id = deliveryIdOf(last)
  return id !== undefined && releasing.has(id)
}

/** Names the delivery a release sends, or with null, that it sends none. */
type Track = (deliveryId: string | null) => void

/**
 * A running release. `reached` waits until its message reached `deliver`, which can wait a whole turn to return, or
 * until it turned out to send none. `done` settles once its outcome is recorded.
 */
type Release = { reached: () => Promise<void>; done: Promise<void> }

/**
 * Starts `release`, which names its delivery through `track` before its rows carry it, and calls `delivering` once it
 * has called `deliver`.
 */
function tracked(release: (track: Track, delivering: () => void) => Promise<void>): Release {
  let delivered = () => {}
  const isDelivering = new Promise<void>(resolve => (delivered = resolve))
  let ended: { resolve: () => void; reject: (err: unknown) => void } = { resolve: () => {}, reject: () => {} }
  const done = new Promise<void>((resolve, reject) => (ended = { resolve, reject }))
  const started: Release = { reached: () => Promise.race([isDelivering, done]), done }
  let current: string | null = null
  const track: Track = deliveryId => {
    if (current !== null) releasing.delete(current)
    current = deliveryId
    if (deliveryId !== null) releasing.set(deliveryId, started)
  }
  release(track, delivered)
    .finally(() => track(null))
    .then(ended.resolve, ended.reject)

  return started
}

/**
 * Sends each answer and Fix whose Undo window has passed, as its press would have sent it. Undo drops a held press
 * before this runs, so it sends nothing. A refused answer reopens its question, as a refused press does.
 */
export async function releaseHeldSends<S extends Session>(host: WakeHost<S>, current?: S): Promise<void> {
  const s = current ?? (await host.read())
  const due = dueSends(s, await host.now(), await appliedIn(host, s))
  for (const rows of due) await releaseRows(host, rows, false).done
}

/**
 * What a press waits for of a release it starts or finds: its outcome, or when the host's `deliver` returns only once
 * the message runs, a whole turn later, only until it reached `deliver`, so the press settles while a turn runs.
 */
const pressWait = (host: Pick<WakeHost<Session>, 'isDeliveryHeldUntilRun'>, release: Release) =>
  host.isDeliveryHeldUntilRun ? release.reached() : release.done

/**
 * Sends the answers and Fixes whose Undo window has passed, then the Done notice that is due, as `releaseHeldSends`
 * and `wakeForDone` do, for a press: it waits for each as `pressWait` says.
 */
export async function sendDueForPress<S extends Session>(host: WakeHost<S>): Promise<void> {
  const s = await host.read()
  const due = dueSends(s, await host.now(), await appliedIn(host, s))
  for (const rows of due) await pressWait(host, releaseRows(host, rows, false))
  await pressWait(
    host,
    tracked((track, delivering) => wakeTracked(host, track, delivering)),
  )
}

/**
 * Sends row `id`'s held message now, before Undo's window ends, or waits for the release already sending it. A second
 * press on the row replaces its last press, so the held message goes first, with its row, or it would never go.
 * `deliver` reads the row, since a host finds the act of the message's press there. It waits as `pressWait` says: on a
 * host whose `deliver` returns at once, a refusal still finds the row and marks it Not sent.
 */
export async function releaseHeldSendEarly<S extends Session>(host: WakeHost<S>, id: string): Promise<void> {
  await pressWait(host, releaseRows(host, [id], true))
  const sending = deliveryIdOf((await host.read()).lastActions[id])
  const other = sending === undefined ? undefined : releasing.get(sending)
  if (other) await pressWait(host, other)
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
function releaseRows<S extends Session>(host: WakeHost<S>, ids: string[], isEarly: boolean): Release {
  return tracked((track, delivering) => releaseTracked(host, ids, isEarly, track, delivering))
}

async function releaseTracked<S extends Session>(
  host: WakeHost<S>,
  ids: string[],
  isEarly: boolean,
  track: Track,
  delivering: () => void,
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
  if (started) await sendDeferred(host, started, attempt, delivering)
}

/**
 * Tells the agent about rows closed with Done once their settle window has passed and no main-agent turn runs. A
 * refused message marks those rows with why, so they read "Not sent" and offer Undo.
 */
export async function wakeForDone<S extends Session>(host: WakeHost<S>): Promise<void> {
  await tracked((track, delivering) => wakeTracked(host, track, delivering)).done
}

async function wakeTracked<S extends Session>(host: WakeHost<S>, track: Track, delivering: () => void): Promise<void> {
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
  await sendDeferred(host, startedState, attempt, delivering)
}

async function sendDeferred<S extends Session>(
  host: WakeHost<S>,
  started: S,
  send: DeferredSend | null,
  delivering: () => void,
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
      delivering()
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
