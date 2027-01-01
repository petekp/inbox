import type { Closed, LastAction } from '../../types'
import { closedState } from '../domain/ledger-close'
import { offersUndo } from './pressed'
import {
  outcomeLabel,
  ROW_COPY,
  SEND_STEPS,
  settledLabel,
  settledLabelAt,
  type ClosedDelivery,
  type SettledState,
} from './rows'
import { canCancelHeld, canUndoClose, keepsUndoSpace, type Placing } from './timing'

/**
 * The state of a row closed at `at`, drawn in place with its outcome. Its close sets whether it offers Undo. An
 * answer pressed in the inbox offers it too, while its message waits for the settle window to pass.
 */
export function closedRowState(
  closed: Pick<Closed, 'how' | 'outcome' | 'isSentToAgent'> & { askedAs?: string },
  at: number,
  now: number,
  settleWindowMs: number,
  delivery: ClosedDelivery,
  { isPressedAnswer = false, sendsMessage = false }: { isPressedAnswer?: boolean; sendsMessage?: boolean } = {},
): SettledState {
  const isResponse = closed.how === 'answered' && closed.askedAs === undefined
  const canUndoAnswer = isPressedAnswer && canCancelHeld(delivery, at, now, settleWindowMs)

  return {
    is: 'settled',
    label: outcomeLabel(closed),
    at,
    canUndo: canUndoAnswer || canUndoClose(closed, at, now, settleWindowMs),
    offersUndo: isPressedAnswer || offersUndo(closed),
    undoLabel: isPressedAnswer ? ROW_COPY.cancel : ROW_COPY.undo,
    closedAs: closedState(closed),
    delivery,
    ...(isResponse ? { isResponse } : {}),
    ...(sendsMessage ? { sendsMessage } : {}),
  }
}

/** The state of a row whose message, sent by `last` and at `delivery`, hands its work to the agent. */
export const handOffState = (
  last: LastAction,
  label: string,
  delivery: ClosedDelivery,
  { now, settleWindowMs }: Pick<Placing, 'now' | 'settleWindowMs'>,
): SettledState => ({
  is: 'settled',
  label,
  at: last.at,
  canUndo: canCancelHeld(delivery, last.at, now, settleWindowMs),
  offersUndo: true,
  undoLabel: ROW_COPY.cancel,
  delivery,
  closedAs: 'handled',
  sendsMessage: true,
  ...(last.reply !== undefined ? { reply: last.reply } : {}),
})

/** A settled row's state with `sentAt`, when its message is queued and the host has recorded when it left. */
export const withSentAt = (state: SettledState, send: LastAction | undefined): SettledState => {
  const sentAt = send?.delivery?.state === 'queued' ? send.delivery.sentAt : undefined

  return sentAt !== undefined ? { ...state, sentAt } : state
}

/** A settled row's state with `keepsUndoSpace`, as `core/view/timing.ts:keepsUndoSpace` says. */
export const withUndoSpace = (state: SettledState, placing: Placing): SettledState =>
  keepsUndoSpace(state, placing) ? { ...state, keepsUndoSpace: true } : state

/**
 * Every label a settled row can read until it leaves. Its result sits beside the title only where each of them fits
 * there, so the row keeps one form while its message goes out.
 */
export function settledLabels(state: SettledState): string[] {
  return state.sendsMessage ? SEND_STEPS.map(step => settledLabelAt(state, step)) : [settledLabel(state)]
}
