import type { LastAction, Session } from '../../types'
import { isUnconfirmedSendRunning } from '../domain/last-actions'
import type { FeedbackTone } from './feedback'
import { deliveryLabel } from './rows'
import type { StatusKey } from './status-keys'
import { pendingDeliveryAt } from './timing'

/** The text field that Change this opens: its label, which is also its placeholder. */
export const CHOICE_FIELD = { placeholder: 'What should it do instead?' } as const

/**
 * What follows a choice the agent made alone: Change this until the person replies to it, then their words and how far
 * they got. Both are drawn while the reply can be sent again.
 */
export type ChoiceReply = { key: StatusKey | null; result: { text: string; tone: FeedbackTone } | null }

const changeThis = (id: string): StatusKey => ({
  press: { action: 'type-choice', id },
  label: 'Change this',
  hotkey: 'c',
  kind: 'view',
  emphasis: 'quiet',
})

const oneLine = (words: string) => words.replace(/\s+/g, ' ').trim()

export function choiceReply(
  id: string,
  { lastActions, sent }: Pick<Session, 'lastActions' | 'sent'>,
  now: number,
): ChoiceReply {
  const last: LastAction | undefined = lastActions[id]
  if (last === undefined) return { key: changeThis(id), result: null }
  const words = oneLine(last.reply ?? '')
  if (last.delivery?.state === 'failed')
    return { key: changeThis(id), result: { text: `Not sent: ${last.delivery.reason}`, tone: 'error' } }
  const pending = pendingDeliveryAt(last, now)
  const isUnconfirmed = pending === 'unconfirmed' && !isUnconfirmedSendRunning(last, sent)
  if (isUnconfirmed)
    return { key: changeThis(id), result: { text: deliveryLabel('unconfirmed', words), tone: 'muted' } }
  if (pending === null) return { key: null, result: { text: `✓ Sent: ${words}`, tone: 'muted' } }

  return {
    key: null,
    result: { text: deliveryLabel(pending === 'queued' ? 'queued' : 'sending', words), tone: 'muted' },
  }
}
