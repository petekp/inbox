import type { LastAction, Session } from '../../types'
import { isChoiceId } from '../domain/choices'
import { isUnconfirmedSendRunning } from '../domain/last-actions'
import type { FeedbackTone } from './feedback'
import { UNDO_KEY } from './help'
import { deliveryLabel, ROW_COPY } from './rows'
import { isHeldUnderHand } from './shown-absence'
import type { NoteHolds } from './shown-absence'
import type { StatusKey } from './status-keys'
import { pendingDeliveryAt, SETTLED_MS } from './timing'

/** The text field that Change this opens: its label, which is also its placeholder. */
export const CHOICE_FIELD = { placeholder: 'What should it do instead?' } as const

/**
 * What follows a choice the agent made alone: Change this until the person replies to it, then their words and how far
 * they got. A button is drawn with them while the reply is held, to cancel it, and once it can be sent again.
 * `keepsKeySpace` says that Cancel has gone and its space stays, so nothing under it moves while the person uses the page.
 */
export type ChoiceReply = {
  key: StatusKey | null
  result: { text: string; tone: FeedbackTone } | null
  keepsKeySpace?: true
}

const changeThis = (id: string): StatusKey => ({
  press: { action: 'type-choice', id },
  label: 'Change this',
  hotkey: 'c',
  kind: 'view',
  emphasis: 'normal',
})

/** Takes back the reply to choice `id` while its host holds it. */
export const cancelReply = (id: string): StatusKey => ({
  press: { action: 'undo', id },
  label: ROW_COPY.cancel,
  hotkey: UNDO_KEY,
  kind: 'view',
  emphasis: 'quiet',
})

const oneLine = (words: string) => words.replace(/\s+/g, ' ').trim()

/** Whether a reply saved as `last` went out for sure. */
export const isReplySent = (last: LastAction, now: number): boolean =>
  last.delivery?.state !== 'failed' && pendingDeliveryAt(last, now) === null

/**
 * The choices the page keeps for the person's reply, whatever the agent writes meanwhile: those among `rows`, which
 * hold an open field or a draft, and those whose reply waits, failed, or went out with no look at the Status since. One
 * whose unsent reply the person took back stays until their next look too.
 */
export function repliedChoices(
  lastActions: Readonly<Record<string, LastAction>>,
  now: number,
  rows: Iterable<string>,
): Set<string> {
  const isSettled = (last: LastAction) => isReplySent(last, now) && last.isResultSeen === true
  const replied = Object.entries(lastActions).flatMap(([id, last]) => (isChoiceId(id) && !isSettled(last) ? [id] : []))

  return new Set([...[...rows].filter(isChoiceId), ...replied])
}

/**
 * When Cancel's time on the reply `last` ends, or when the reply left if that is later. A host can hold a reply for
 * longer than `SETTLED_MS`.
 */
export function cancelEndsAt({ at, delivery }: LastAction): number {
  const heldUntil = delivery?.state === 'held' ? delivery.until : undefined
  const leftAt = delivery && 'sentAt' in delivery ? delivery.sentAt : undefined

  return Math.max(at + SETTLED_MS, heldUntil ?? at, leftAt ?? at)
}

export function choiceReply(
  id: string,
  { lastActions, sent }: Pick<Session, 'lastActions' | 'sent'>,
  holds: NoteHolds,
  now: number,
): ChoiceReply {
  const last: LastAction | undefined = lastActions[id]
  const isTakenBack = last?.action === 'undo'
  if (last === undefined || isTakenBack) return { key: changeThis(id), result: null }
  const words = oneLine(last.reply ?? '')
  if (last.delivery?.state === 'failed')
    return { key: changeThis(id), result: { text: `Not sent: ${last.delivery.reason}`, tone: 'error' } }
  const pending = pendingDeliveryAt(last, now)
  const isUnconfirmed = pending === 'unconfirmed' && !isUnconfirmedSendRunning(last, sent)
  if (isUnconfirmed)
    return { key: changeThis(id), result: { text: deliveryLabel('unconfirmed', words), tone: 'muted' } }
  const text = pending === null ? `✓ Sent: ${words}` : deliveryLabel(pending === 'held' ? 'sending' : pending, words)
  const canCancel = last.delivery?.state === 'held' && (last.delivery.waitsForMessage || now < last.delivery.until)
  if (canCancel) return { key: cancelReply(id), result: { text, tone: 'muted' } }
  const endsAt = cancelEndsAt(last)
  // Its host has yet to send it, mark it as waiting or say why it failed, and the last two bring a button back.
  const isStillHeld = last.delivery?.state === 'held'
  const keepsKeySpace = isStillHeld || now < endsAt || isHeldUnderHand(endsAt, now, holds)

  return { key: null, result: { text, tone: 'muted' }, ...(keepsKeySpace && { keepsKeySpace }) }
}
