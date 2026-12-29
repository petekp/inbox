import {
  appliedCommands,
  confirmRemoteDelivery,
  hasCommandRows,
  reopenedOnRefusal,
  withRefusedSend,
} from './remote-command-state'
import type { Delivery, LastAction, Session } from '../../types'
import { pressedEarlierLine } from '../domain/inbox-text'
import { reopenRefusedAnswers, withAnswerMessage } from '../domain/ledger-reopen'
import { isPressedBefore } from '../domain/presence'
import { isHeldSend, recordPress } from '../view/pressed'
import {
  doneWake,
  isDoneNoticeDue,
  markSentToAgent,
  reopenRefusedDone,
  withFailure,
  withUnconfirmed,
} from '../view/press-reducer'
import { withWaitsMarked } from './held-waits'
import type { HeldWaits } from './held-waits'
import { attemptRunner, recordDelivery } from './session-presses'
import type { SendOutcome } from './session-presses'
import type { SessionHost } from './session-host'

export type WakeHost<S extends Session> = HeldWaits<S> &
  Pick<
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
export async function appliedIn<S extends Session>(
  host: Pick<WakeHost<S>, 'commands'>,
  s: S,
): Promise<ReadonlySet<string>> {
  return hasCommandRows(s) ? appliedCommands(host.commands, s) : new Set()
}

/** Whether row `id`'s held message is an answer that can share a message with other answers. A Codex dialog reads its reply only as a whole message. */
function isJoinableAnswer(s: Session, id: string, last: LastAction): boolean {
  if (last.kind !== 'mark' || last.delivery?.state !== 'held' || last.delivery.by?.action !== 'answer') return false
  const closed = s.ledger.closed.findLast(c => c.id === id && c.at === last.at)

  return closed?.how === 'answered' && !closed.item?.dialog
}

/** Whether the agent can read row `id`'s held message beside another. A Codex dialog reads its reply only as a whole message. */
export function canGoBeside(s: Session, id: string, last: LastAction): boolean {
  const closed = s.ledger.closed.findLast(c => c.id === id && c.at === last.at)

  return last.delivery?.state === 'held' && !closed?.item?.dialog
}

type HeldRow = { id: string; last: LastAction; held: { message: string } }

/** The messages of `rows` as one, with a line under those the person pressed before the last message they typed. */
function orderedMessage(s: Session, rows: HeldRow[]): string {
  const typed = s.presence.typedTime
  const isEarlier = ({ id, last }: HeldRow) => !!typed && isPressedBefore(typed, last.at) && canGoBeside(s, id, last)
  const earlier = rows.filter(isEarlier)
  const later = rows.filter(row => !isEarlier(row))
  const line = earlier.length > 0 ? [pressedEarlierLine(earlier.length)] : []

  return [...earlier.map(row => row.held.message), ...line, ...later.map(row => row.held.message)].join('\n')
}

/**
 * The held messages that are due, each as the rows that share it. Answers wait until none is still held for Cancel,
 * then go as one message, one line each, so the agent reads every answer as the person's own words in one prompt. When
 * `waitOf` says they wait for the turn, each goes as its own message, in the order they were pressed. One that waits for
 * the person's next message is never due.
 */
function dueSends(
  s: Session,
  now: number,
  applied: ReadonlySet<string>,
  waitOf: (message: string) => 'turn' | 'message' | null,
): string[][] {
  const waitsFor = (a: LastAction, what: 'turn' | 'message') =>
    a.delivery?.state === 'held' && waitOf(a.delivery.message) === what
  const held = Object.entries(s.lastActions).filter(
    ([, a]) => isHeldSend(a) && !waitsFor(a, 'message') && (!a.commandId || applied.has(a.commandId)),
  )
  const isDue = (a: LastAction) => a.delivery?.state === 'held' && a.delivery.until <= now
  const answers = held.filter(([id, a]) => isJoinableAnswer(s, id, a)).sort(([, a], [, b]) => a.at - b.at)
  const joined = new Set(answers)
  const others = held.filter(row => !joined.has(row) && isDue(row[1])).map(([id]) => [id])
  const areAnswersDue = answers.length > 0 && answers.every(([, a]) => isDue(a))
  const due = areAnswersDue ? [...others, answers.map(([id]) => id)] : others
  if (!held.some(([, a]) => waitsFor(a, 'turn'))) return due
  const pressedAt = (id: string) => s.lastActions[id]?.at ?? 0

  return due
    .flat()
    .sort((a, b) => pressedAt(a) - pressedAt(b))
    .map(id => [id])
}

/**
 * Releases whose message has a delivery id on its rows and whose outcome is not recorded yet, by that id. A second
 * press on one of those rows waits for it, as `releaseHeldSendEarly` says, so `deliver` reads the rows the message
 * carries.
 */
const releasing = new Map<string, Release>()

const deliveryIdOf = (last: LastAction | undefined) =>
  last?.delivery && 'id' in last.delivery ? last.delivery.id : undefined

/** Whether a release is sending `last`'s message. */
export function isReleasing(last: LastAction | undefined, heldUntilRun = false): boolean {
  const id = deliveryIdOf(last)
  const release = id !== undefined ? releasing.get(id) : undefined
  return release !== undefined && !(heldUntilRun && release.hasReachedHost)
}

/** Names the delivery a release sends, or with null, that it sends none. */
type Track = (deliveryId: string | null) => void

/**
 * A running release. `delivered` resolves once its message reached `deliver`, which can wait a whole turn to return,
 * and never if it sends none. `done` settles once its outcome is recorded.
 */
type Release = { delivered: Promise<void>; done: Promise<void>; hasReachedHost: boolean }

/**
 * Starts `release`, which names its delivery through `track` before its rows carry it, and calls `delivering` once it
 * has called `deliver`.
 */
function tracked(release: (track: Track, delivering: () => void) => Promise<void>): Release {
  let delivering = () => {}
  const delivered = new Promise<void>(resolve => (delivering = resolve))
  let ended: { resolve: () => void; reject: (err: unknown) => void } = { resolve: () => {}, reject: () => {} }
  const done = new Promise<void>((resolve, reject) => (ended = { resolve, reject }))
  const started: Release = { delivered, done, hasReachedHost: false }
  let current: string | null = null
  const track: Track = deliveryId => {
    if (current !== null && releasing.get(current) === started) releasing.delete(current)
    current = deliveryId
    if (deliveryId !== null) releasing.set(deliveryId, started)
  }
  release(track, () => {
    started.hasReachedHost = true
    delivering()
  })
    .finally(() => track(null))
    .then(ended.resolve, ended.reject)

  return started
}

/** The held messages that are due in the saved session, each as the rows that share it. */
async function dueNow<S extends Session>(host: WakeHost<S>, current?: S): Promise<string[][]> {
  const s = current ?? (await host.read())
  if (!Object.values(s.lastActions).some(last => last.delivery?.state === 'held')) return []

  return dueSends(s, await host.now(), await appliedIn(host, s), message => host.waitsFor?.(s, message) ?? null)
}

/**
 * Sends each held message whose Cancel window has passed, as its press would have sent it. Cancel drops a held press
 * before this runs, so it sends nothing. A refused answer reopens its question, as a refused press does.
 */
export async function releaseHeldSends<S extends Session>(host: WakeHost<S>, current: S): Promise<S> {
  const due = await dueNow(host, current)
  if (!due.length) return withWaitsMarked(host, current)
  const pending: Promise<void>[] = []
  for (const rows of due) {
    const release = releaseRows(host, rows, false)
    if (due.length > 1 && waitsUntilDelivered(host)) {
      await Promise.race([release.delivered, release.done])
      pending.push(release.done)
    } else await release.done
  }
  if (pending.length) await Promise.all(pending)
  return host.read()
}

/**
 * Whether a press waits for a release only until its message reached `deliver`: on a host whose `deliver` returns
 * only once the message runs, a whole turn later, so the press settles while a turn runs. Elsewhere it waits for the
 * outcome.
 */
const waitsUntilDelivered = (host: Pick<WakeHost<Session>, 'isDeliveryHeldUntilRun'>) =>
  host.isDeliveryHeldUntilRun === true

/**
 * Sends the held messages whose Cancel window has passed, then the Done notice that is due, as `releaseHeldSends`
 * and `wakeForDone` do, for an Undo press. Each starts once the one before it recorded its outcome, and a failed
 * answer or Fix still lets the Done notice go. Returns once they all ended, or, as `waitsUntilDelivered` says, once the
 * first message reached `deliver`, while the rest go on.
 */
export async function sendDueForPress<S extends Session>(host: WakeHost<S>): Promise<void> {
  let deliveredFirst = () => {}
  const isFirstDelivered = new Promise<void>(resolve => (deliveredFirst = resolve))
  const run = (release: Release) => {
    void release.delivered.then(deliveredFirst)
    return release.done
  }
  const sending = (async () => {
    try {
      for (const rows of await dueNow(host)) await run(releaseRows(host, rows, false))
    } finally {
      await run(tracked((track, delivering) => wakeTracked(host, track, delivering)))
    }
  })()
  await (waitsUntilDelivered(host) ? Promise.race([isFirstDelivered, sending]) : sending)
}

/**
 * Sends row `id`'s held message now, before Cancel's window ends, or waits for the release already sending it. A second
 * press on the row replaces its last press, so the held message goes first, with its row, or it would never go.
 * `deliver` reads the row, since a host finds the act of the message's press there. It waits as `waitsUntilDelivered`
 * says: on a host whose `deliver` returns at once, a refusal still finds the row and marks it Not sent. A failure of
 * the release it starts fails the press, as it did before the press saved anything; one of a release it finds does not.
 */
export async function releaseHeldSendEarly<S extends Session>(host: WakeHost<S>, id: string): Promise<void> {
  const isQuick = !waitsUntilDelivered(host)
  const own = releaseRows(host, [id], true)
  await (isQuick ? own.done : Promise.race([own.delivered, own.done]))
  const sending = deliveryIdOf((await host.read()).lastActions[id])
  const other = sending === undefined ? undefined : releasing.get(sending)
  if (!other) return
  const ended = other.done.catch(() => undefined)
  await (isQuick ? ended : Promise.race([other.delivered, ended]))
}

/** Marks a held row Not sent with `reason`, and opens it again as `reopenedOnRefusal` says. */
function refusedHeld<S extends Session>(s: S, id: string, reason: string): S {
  const last = s.lastActions[id]
  if (last?.delivery?.state !== 'held') return s

  return {
    ...reopenedOnRefusal(s, id, last.at),
    lastActions: { ...s.lastActions, [id]: { ...last, delivery: { state: 'failed', reason } } },
  }
}

type DeferredSend = { deliveryId: string; text: string } & (
  { kind: 'held'; rows: { id: string; at: number }[] } | { kind: 'done' }
)

/**
 * Sends the held messages of `ids` that are due, or all of them when `isEarly`, as one message. `isBesideTyped` says
 * the message goes beside the one the person typed after it, whose note gives their order.
 */
export function releaseRows<S extends Session>(
  host: WakeHost<S>,
  ids: string[],
  isEarly: boolean,
  isBesideTyped = false,
): Release {
  return tracked((track, delivering) => releaseTracked(host, ids, { isEarly, isBesideTyped }, track, delivering))
}

async function releaseTracked<S extends Session>(
  host: WakeHost<S>,
  ids: string[],
  { isEarly, isBesideTyped }: { isEarly: boolean; isBesideTyped: boolean },
  track: Track,
  delivering: () => void,
): Promise<void> {
  let attempt: DeferredSend | null = null
  const attemptId = host.newId()
  const applied = await appliedIn(host, await host.read())
  const started = await host
    .update(async s => {
      // A host may run the change again on a newer session, where Cancel or another release already took a row.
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
      const text = isBesideTyped ? rows.map(row => row.held.message).join('\n') : orderedMessage(s, rows)
      const commandIds = rows.flatMap(row => (row.last.commandId ? [row.last.commandId] : []))
      const deliveryId = rows.length === 1 && first.last.commandId ? `${first.last.commandId}:send` : attemptId
      const pressedRows = rows.map(row => ({ id: row.id, at: row.last.at }))
      attempt = { kind: 'held', rows: pressedRows, deliveryId, text }
      track(deliveryId)
      const delivery: Delivery = {
        state: host.isDeliveryHeldUntilRun ? 'queued' : 'unconfirmed',
        message: text,
        id: deliveryId,
        sentAt: now,
      }
      // The turn that answers the message starts after it leaves, so a turn that ran while it was held does not count.
      const { turnsStarted } = s.presence
      const sentRows = Object.fromEntries(rows.map(row => [row.id, { ...row.last, turnsStarted, delivery }]))

      return {
        ...s,
        ledger: withAnswerMessage(s.ledger, pressedRows, deliveryId),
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
 * refused message opens those tasks again, and each reads "Not sent" with why.
 */
export async function wakeForDone<S extends Session>(host: WakeHost<S>, current: S): Promise<void> {
  await tracked((track, delivering) => wakeTracked(host, track, delivering, current)).done
}

async function wakeTracked<S extends Session>(
  host: WakeHost<S>,
  track: Track,
  delivering: () => void,
  current?: S,
): Promise<void> {
  const first = current ?? (await host.read())
  if (host.isStopped?.(first)) return
  if (first.presence.isTurnRunning || !first.ledger.closed.some(c => isDoneNoticeDue(c, first.ledger.turn))) return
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
    const woken = new Set(wake.ids)
    for (const closed of s.ledger.closed) {
      if (!woken.has(closed.id)) continue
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
  const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err))
  const outcome: SendOutcome = await confirmRemoteDelivery(host, started, deliveryId)
    .then(() => host.read())
    .then(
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
      return { ...after, lastActions, ledger: reopenRefusedDone(after.ledger, deliveryId) }
    }
    const refused = send.rows.reduce((failed, row) => withRefusedSend(failed, row, reason, deliveryId), after)
    return { ...refused, ledger: reopenRefusedAnswers(refused.ledger, deliveryId) }
  })
}
