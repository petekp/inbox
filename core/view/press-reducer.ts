import type { Closed, Delivery, LastAction, Ledger, Press, RowNote } from '../../types'
import { reopenFinding, reopenItem } from '../domain/ledger-close'
import { isPersonsAnswer } from '../domain/ledger-update-checks'
import { withAnswersTakenBack } from '../domain/point-answers'
import { messages } from '../domain/press-messages'
import { pressed } from './pressed'
import type { PressContext } from './pressed'
import type { RowPress } from '../domain/presses'

export type Effect =
  | { kind: 'send'; text: string; by: Press | null }
  | { kind: 'open'; target: string; name: string }
  | { kind: 'copy'; text: string; name: string; isCommand: boolean }
  | { kind: 'refresh-prs'; name: string }
  | { kind: 'rerun'; repo: string; run: string; name: string }
  /** Scrolls the conversation to a transcript row, `requestId`. */
  | { kind: 'scroll'; requestId: string; name: string }

/**
 * `last` null leaves the row's last action as it was.
 * `stale` when the row the press was drawn for is gone or changed under it.
 */
export type PressResult =
  { ledger: Ledger; last: LastAction | null; effects: Effect[]; reopenedId?: string; dropLast?: true } | { stale: true }

/** Whether a row closed with Done still waits for the message that tells the agent, which only the current turn's tasks get. */
export function isDoneNoticeDue(c: Ledger['closed'][number], turn: Ledger['turn']): boolean {
  return c.how === 'done' && c.outcome === 'done' && !c.isSentToAgent && !c.doneNotification && c.item?.turn === turn
}

export function doneWake(
  ledger: Ledger,
  ctx: { now: number; windowMs: number; isTurnRunning: boolean },
): { text: string; ids: string[] } | null {
  if (ctx.isTurnRunning) return null
  const waited = ledger.closed.filter(c => isDoneNoticeDue(c, ledger.turn))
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

/** A known delivery id acknowledges its press; old id-less receipts match only old id-less actions by time. */
export function withArrival(
  lastActions: Record<string, LastAction>,
  message: string,
  pressedAt?: number,
  deliveryId?: string | null,
): Record<string, LastAction> {
  const isWaiting = (
    a: LastAction,
  ): a is LastAction & { delivery: Extract<Delivery, { state: 'queued' | 'unconfirmed' }> } =>
    (a.delivery?.state === 'queued' || a.delivery?.state === 'unconfirmed') && a.delivery.message === message
  let at = pressedAt
  if (!deliveryId && at === undefined) {
    for (const action of Object.values(lastActions)) {
      if (isWaiting(action) && action.delivery.id === undefined) at = Math.min(at ?? Infinity, action.at)
    }
  }
  let next = lastActions
  for (const [id, action] of Object.entries(lastActions)) {
    const current =
      isWaiting(action) &&
      (deliveryId ? action.delivery.id === deliveryId : action.delivery.id === undefined && action.at === at)
    const prior = action.priorReply
    const earlier = deliveryId && prior?.id === deliveryId && !prior.arrived ? prior : null
    const { priorAnswers, ...others } = action
    const hasEarlierAnswers = Boolean(deliveryId) && priorAnswers?.id === deliveryId
    if (!current && !earlier && !hasEarlierAnswers) continue
    if (next === lastActions) next = { ...lastActions }
    next[id] = {
      ...(hasEarlierAnswers ? others : action),
      ...(earlier ? { priorReply: { id: earlier.id, arrived: true } } : {}),
      ...(current && !earlier ? { delivery: { state: 'arrived' } } : {}),
    }
  }
  return next
}

/** Marks each message still in the agent's queue unconfirmed, or only those `isLost` picks, once it may never run. */
export function withQueuedUnconfirmed(
  lastActions: Record<string, LastAction>,
  isLost: (a: LastAction) => boolean = () => true,
): Record<string, LastAction> {
  return Object.fromEntries(
    Object.entries(lastActions).map(([id, a]) => [
      id,
      a.delivery?.state === 'queued' && isLost(a)
        ? { ...a, delivery: { ...a.delivery, state: 'unconfirmed' as const } }
        : a,
    ]),
  )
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
      action.delivery?.state === 'queued' &&
      action.delivery.message === message &&
      (deliveryId
        ? action.delivery.id === deliveryId
        : pressedAt === undefined || (action.delivery.id === undefined && action.at === pressedAt))
        ? { ...action, delivery: { ...action.delivery, state: 'unconfirmed' as const } }
        : action,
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
    return a?.at === at &&
      (a.delivery?.state === 'queued' || a.delivery?.state === 'unconfirmed') &&
      (deliveryId ? a.delivery.id === deliveryId : a.delivery.id === undefined) &&
      matches(a.delivery.message)
      ? [[id, { ...a, delivery: delivery(a.delivery) }] as const]
      : []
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
      rows.includes(id) &&
      action.at === at &&
      (action.delivery?.state === 'queued' || action.delivery?.state === 'unconfirmed') &&
      (deliveryId ? action.delivery.id === deliveryId : action.delivery.id === undefined) &&
      action.delivery.message === message
        ? { ...action, delivery: { ...action.delivery, message: entered } }
        : action,
    ]),
  )
}

/** How the person closes a row. An `update` close of a question can record their answer too, as its outcome says. */
const PERSONS_CLOSES: ReadonlySet<Closed['how']> = new Set(['answered', 'done', 'dismissed'])

/** Whether question, task or finding `id` is open in `ledger`. */
export const isRowOpen = (ledger: Ledger, id: string): boolean =>
  ledger.items.some(i => i.id === id) || ledger.findings.some(f => f.id === id)

/**
 * `ledger` with row `id` open again after the message of its press at `at` was not sent, when that press closed the
 * row, or anything but the person closed it since. A row the person answered, finished or dismissed since stays closed.
 * The answers that message gave to a question's points are taken back.
 */
export function reopenOnFailure(ledger: Ledger, id: string, at: number): Ledger {
  if (isRowOpen(ledger, id)) return withAnswersTakenBack(ledger, id, at)
  const closed = ledger.closed.findLast(c => c.id === id)
  if (closed) {
    const isClosedByPress = closed.how === 'answered' && closed.at === at
    const isAnsweredInChat = closed.how === 'update' && isPersonsAnswer(closed.outcome)
    const reopens = isClosedByPress || (closed.at >= at && !PERSONS_CLOSES.has(closed.how) && !isAnsweredInChat)

    return withAnswersTakenBack(closed.item && reopens ? reopenItem(ledger, id) : ledger, id, at)
  }
  const finding = ledger.closedFindings.findLast(f => f.id === id)

  return finding && finding.closedAt >= at && !PERSONS_CLOSES.has(finding.how) ? reopenFinding(ledger, id) : ledger
}
