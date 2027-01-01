import type { Closed, Delivery, LastAction, Ledger, PointSend, Press, RowNote, Session } from '../../types'
import { isRepliedSince } from '../domain/closed-answers'
import { reopenItem } from '../domain/ledger-close'
import { messages } from '../domain/press-messages'
import { pressed } from './pressed'
import type { PressContext } from './pressed'
import type { RowPress } from '../domain/presses'

export type Effect =
  | { kind: 'send'; text: string; by: Press | null }
  /**
   * `needsServer` when a server on this computer has to answer at `target`, which is checked before the open. `shows`
   * lists the files a previews page shows, for a look that fetches the page from another machine.
   */
  | { kind: 'open'; target: string; name: string; needsServer?: true; shows?: string[] }
  | { kind: 'copy'; text: string; name: string; isCommand: boolean }
  /** Copies the text of the file at `path`, on the session's machine, read as the press runs. */
  | { kind: 'copy-file'; path: string; name: string }
  | { kind: 'refresh-prs'; name: string }
  | { kind: 'rerun'; repo: string; run: string; name: string }
  /** Scrolls the conversation to a transcript row, `requestId`. */
  | { kind: 'scroll'; requestId: string; name: string }

/** What a host opens, copies or scrolls to itself. */
export type HostEffect = Extract<Effect, { kind: 'open' | 'copy' | 'copy-file' | 'scroll' }>

/**
 * `last` null leaves the row's last action as it was.
 * `stale` when the row the press was drawn for is gone or changed under it.
 */
export type PressResult =
  { ledger: Ledger; last: LastAction | null; effects: Effect[]; reopenedId?: string; dropLast?: true } | { stale: true }

/**
 * Whether a row closed with Done still waits for the message that tells the agent, which only the current turn's tasks
 * get. A task the person replied on since gets none, since the reply is their latest word on it, unless the reply was
 * refused or may be lost.
 */
export function isDoneNoticeDue(c: Closed, s: Pick<Session, 'ledger' | 'lastActions' | 'sent'>): boolean {
  const isUntold = c.how === 'done' && c.outcome === 'done' && !c.isSentToAgent && !c.doneNotification

  return isUntold && c.item?.turn === s.ledger.turn && !isRepliedSince(c, s)
}

export function doneWake(
  s: Pick<Session, 'ledger' | 'lastActions' | 'sent'>,
  ctx: { now: number; windowMs: number; isTurnRunning: boolean },
): { text: string; ids: string[] } | null {
  if (ctx.isTurnRunning) return null
  const waited = s.ledger.closed.filter(c => isDoneNoticeDue(c, s))
  if (waited.length === 0 || waited.some(c => ctx.now - c.at < ctx.windowMs)) return null

  return { text: messages.done(waited.map(c => c.ask)), ids: waited.map(c => c.id) }
}

export function markSentToAgent(ledger: Ledger, ids: string[], notificationId?: string): Ledger {
  return {
    ...ledger,
    closed: ledger.closed.map(c =>
      ids.includes(c.id)
        ? { ...c, isSentToAgent: true, ...(notificationId ? { doneNotification: { id: notificationId } } : {}) }
        : c,
    ),
  }
}

/** Reopens each task whose Done message, `notificationId`, was refused, since the agent does not know it is done. */
export function reopenRefusedDone(ledger: Ledger, notificationId: string): Ledger {
  return ledger.closed
    .filter(c => c.how === 'done' && c.doneNotification?.id === notificationId)
    .reduce((l, c) => reopenItem(l, c.id), ledger)
}

const STALE_TEXT = 'This changed before your press. Nothing was sent.'

export function noteText(): string {
  return STALE_TEXT
}

/**
 * Whether a press was saved and the message it sent, if any, is known to have reached the agent. A reply's draft is
 * deleted only then, so Reply brings back words whose send failed, went stale or could not be confirmed.
 */
export function isPressConfirmed(outcome: {
  error: string | null
  note: RowNote['note'] | null
  isUnconfirmed: boolean
}): boolean {
  return outcome.error === null && outcome.note === null && !outcome.isUnconfirmed
}

/**
 * Pure: it reads only its arguments.
 */
export function applyPress(ledger: Ledger, last: LastAction | undefined, p: RowPress, ctx: PressContext): PressResult {
  const r = pressed(ledger, last, p, ctx)

  return 'stale' in r || !r.last ? r : { ...r, last: withQueued(r.last, r.effects) }
}

export function withQueued(last: LastAction, effects: Effect[]): LastAction {
  const send = effects.find(e => e.kind === 'send')

  return send ? { ...last, delivery: { state: 'queued', message: send.text } } : last
}

export function withDeliveryId(
  lastActions: Record<string, LastAction>,
  rows: string[],
  at: number,
  message: string,
  id: string,
): Record<string, LastAction> {
  return Object.fromEntries(
    Object.entries(lastActions).map(([row, action]) => [
      row,
      rows.includes(row) &&
      action.at === at &&
      action.delivery?.state === 'queued' &&
      action.delivery.id === undefined &&
      action.delivery.message === message
        ? { ...action, delivery: { ...action.delivery, id } }
        : action,
    ]),
  )
}

type SentAt = Pick<PointSend, 'at' | 'delivery'>

/**
 * `action` with what `change` makes of its delivery, of that of each earlier press and send it keeps and of that of the
 * press Cancel would put back, or `action` itself.
 */
export function withDeliveries(action: LastAction, change: (send: SentAt) => Delivery): LastAction {
  const { at, delivery, earlierSends, earlierPresses } = action
  const changed = delivery && change({ at, delivery })
  const previous = changed?.state === 'held' ? changed.previous : undefined
  const putBack = previous && withDeliveries(previous, change)
  const own = changed?.state === 'held' && putBack !== previous ? { ...changed, previous: putBack } : changed
  const earlier = earlierSends?.map(s => ({ ...s, delivery: change(s) }))
  const presses = earlierPresses?.map(press => withDeliveries(press, change))
  const isSame =
    own === delivery &&
    !earlier?.some((s, i) => s.delivery !== earlierSends?.[i]?.delivery) &&
    !presses?.some((press, i) => press !== earlierPresses?.[i])
  if (isSame) return action

  return {
    ...action,
    ...(own ? { delivery: own } : {}),
    ...(earlier ? { earlierSends: earlier } : {}),
    ...(presses ? { earlierPresses: presses } : {}),
  }
}

const putBackOf = ({ delivery }: LastAction): LastAction[] =>
  delivery?.state === 'held' && delivery.previous ? [delivery.previous] : []

/** Each send row action `action` holds: its own, those of the press Cancel would put back, and the earlier ones it keeps. */
export const sendsOf = (action: LastAction): Pick<LastAction, 'at' | 'delivery'>[] => [
  action,
  ...putBackOf(action).flatMap(sendsOf),
  ...(action.earlierSends ?? []),
  ...(action.earlierPresses ?? []),
]

/** Whether message `id` was refused, and it was the press of `action`, one it keeps or the one Cancel would put back. */
export const isRefusedIn = (action: LastAction | undefined, id: string): boolean =>
  action !== undefined &&
  [action, ...putBackOf(action), ...(action.earlierPresses ?? [])].some(
    ({ delivery }) => delivery?.state === 'failed' && delivery.id === id,
  )

/** Each message with delivery id `id` in `lastActions`, with its row and when it was pressed. */
export const sendsWithId = (lastActions: Record<string, LastAction>, id: string): { row: string; at: number }[] =>
  Object.entries(lastActions).flatMap(([row, action]) =>
    sendsOf(action).flatMap(({ at, delivery }) =>
      delivery && 'id' in delivery && delivery.id === id ? [{ row, at }] : [],
    ),
  )

function arrivedOf(delivery: Delivery): Delivery {
  const sentAt = 'sentAt' in delivery ? delivery.sentAt : undefined

  return { state: 'arrived', ...(sentAt !== undefined && { sentAt }) }
}

/** A known delivery id acknowledges its press; old id-less receipts match only old id-less actions by time. */
export function withArrival(
  lastActions: Record<string, LastAction>,
  message: string,
  pressedAt?: number,
  deliveryId?: string | null,
): Record<string, LastAction> {
  const isWaiting = (d: Delivery | undefined): d is Extract<Delivery, { state: 'queued' | 'unconfirmed' }> =>
    (d?.state === 'queued' || d?.state === 'unconfirmed') && (deliveryId ? d.id === deliveryId : d.message === message)
  let at = pressedAt
  if (!deliveryId && at === undefined) {
    for (const action of Object.values(lastActions)) {
      for (const { at: sentAt, delivery } of sendsOf(action))
        if (isWaiting(delivery) && delivery.id === undefined) at = Math.min(at ?? Infinity, sentAt)
    }
  }
  let next = lastActions
  for (const [id, action] of Object.entries(lastActions)) {
    const isArriving = ({ at: sentAt, delivery }: SentAt) =>
      isWaiting(delivery) && (!!deliveryId || (delivery.id === undefined && sentAt === at))
    const arrived = withDeliveries(action, send => (isArriving(send) ? arrivedOf(send.delivery) : send.delivery))
    const prior = action.priorReply
    const earlier = deliveryId && prior?.id === deliveryId && !prior.arrived ? prior : null
    if (arrived === action && !earlier) continue
    if (next === lastActions) next = { ...lastActions }
    next[id] = { ...arrived, ...(earlier ? { priorReply: { id: earlier.id, arrived: true } } : {}) }
  }
  return next
}

export function withUnconfirmed(
  lastActions: Record<string, LastAction>,
  message: string,
  pressedAt?: number,
  deliveryId?: string | null,
): Record<string, LastAction> {
  return Object.fromEntries(
    Object.entries(lastActions).map(([id, action]) => [
      id,
      withDeliveries(action, ({ at, delivery }) =>
        delivery.state === 'queued' &&
        delivery.message === message &&
        (deliveryId
          ? delivery.id === deliveryId
          : pressedAt === undefined || (delivery.id === undefined && at === pressedAt))
          ? { ...delivery, state: 'unconfirmed' }
          : delivery,
      ),
    ]),
  )
}

export function withAcceptedSend(
  lastActions: Record<string, LastAction>,
  rows: string[],
  at: number,
  message: string,
  deliveryId: string,
): Record<string, LastAction> {
  return withQueuedDelivery(
    lastActions,
    rows,
    at,
    text => text === message,
    previous => ({
      state: 'queued',
      message,
      id: deliveryId,
      ...(previous.sentAt !== undefined && { sentAt: previous.sentAt }),
    }),
    deliveryId,
  )
}

function withQueuedDelivery(
  lastActions: Record<string, LastAction>,
  rows: string[],
  at: number,
  matches: (message: string) => boolean,
  delivery: (previous: Extract<Delivery, { state: 'queued' | 'unconfirmed' }>) => Delivery,
  deliveryId?: string,
): Record<string, LastAction> {
  const changed = rows.flatMap(id => {
    const a = lastActions[id]
    if (!a) return []
    const next = withDeliveries(a, ({ at: sentAt, delivery: d }) =>
      sentAt === at &&
      (d.state === 'queued' || d.state === 'unconfirmed') &&
      (deliveryId ? d.id === deliveryId : d.id === undefined) &&
      matches(d.message)
        ? delivery(d)
        : d,
    )
    return next === a ? [] : [[id, next] as const]
  })

  return changed.length === 0 ? lastActions : { ...lastActions, ...Object.fromEntries(changed) }
}

export function withFailure(
  lastActions: Record<string, LastAction>,
  rows: string[],
  at: number,
  reason: string,
  deliveryId?: string,
): Record<string, LastAction> {
  return withQueuedDelivery(
    lastActions,
    rows,
    at,
    () => true,
    () => ({ state: 'failed', reason, ...(deliveryId ? { id: deliveryId } : {}) }),
    deliveryId,
  )
}

export function withRewrite(
  lastActions: Record<string, LastAction>,
  rows: string[],
  at: number,
  message: string,
  entered: string,
  deliveryId?: string,
): Record<string, LastAction> {
  return Object.fromEntries(
    Object.entries(lastActions).map(([id, action]) => [
      id,
      rows.includes(id)
        ? withDeliveries(action, ({ at: sentAt, delivery }) =>
            sentAt === at &&
            (delivery.state === 'queued' || delivery.state === 'unconfirmed') &&
            (deliveryId ? delivery.id === deliveryId : delivery.id === undefined) &&
            delivery.message === message
              ? { ...delivery, message: entered }
              : delivery,
          )
        : action,
    ]),
  )
}
