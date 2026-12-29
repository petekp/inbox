import type { Session } from '../../types'
import { isAgentMessage } from '../domain/conversation'
import { pressedFirstNote } from '../domain/inbox-text'
import type { Host } from '../domain/model-text'
import { reopenRefusedAnswers } from '../domain/ledger-reopen'
import { sendsWithId, withArrival } from '../view/press-reducer'
import { appliedIn, canGoBeside, releaseRows, type WakeHost } from './held-sends'
import { markArrived, withRefusedSend } from './remote-command-state'
import { recordDelivery } from './session-presses'

type GiveHost<S extends Session> = Pick<
  WakeHost<S>,
  'now' | 'read' | 'readDurable' | 'commands' | 'update' | 'newId' | 'settleWindowMs'
>

/** The messages given beside a typed one: the note for the agent, and the delivery id on their rows. */
type PressedBefore = { note: string; deliveryId: string }

/**
 * Ends the Cancel wait of every press made before `typed`, a prompt the person sent, and returns the note that gives
 * the agent their messages beside it, or null when none waits. Sent later, an older "Yes" would follow the person's
 * newer "stop". A prompt that a press or another agent sent changes nothing. The rows read queued until the host calls
 * `pressedBeforeRead` or `pressedBeforeRefused`, unless `isRead` says the prompt already reached the agent.
 */
export async function givePressedBefore<S extends Session>(
  names: Host,
  host: GiveHost<S>,
  typed: string,
  { isRead }: { isRead: boolean },
): Promise<PressedBefore | null> {
  const s = await host.read()
  const isTypedByPerson = !isAgentMessage(typed) && !s.sent.some(x => x.text.trim() === typed.trim())
  if (!isTypedByPerson) return null
  const applied = await appliedIn(host, s)
  const rows = Object.entries(s.lastActions)
    .filter(([id, last]) => canGoBeside(s, id, last) && (!last.commandId || applied.has(last.commandId)))
    .sort(([, a], [, b]) => a.at - b.at)
    .map(([id]) => id)
  if (rows.length === 0) return null
  const given: PressedBefore[] = []
  const beside: WakeHost<S> = {
    ...host,
    isDeliveryHeldUntilRun: true,
    deliver: async (_s, text, deliveryId) => {
      given.push({ note: pressedFirstNote(names, text), deliveryId })

      return { state: 'accepted', queuedId: null }
    },
  }
  await releaseRows(beside, rows, true).done
  const [pressed] = given
  if (!pressed) return null
  if (isRead) await pressedBeforeRead(host, pressed.deliveryId)

  return pressed
}

/** Marks the messages given as `deliveryId` read, once the typed message beside them reached the agent. */
export async function pressedBeforeRead<S extends Session>(
  host: Pick<GiveHost<S>, 'update' | 'commands'>,
  deliveryId: string,
): Promise<void> {
  await host.update(s => {
    const text = s.sent.find(send => send.deliveryId === deliveryId)?.text
    if (text === undefined) return s

    return {
      ...s,
      lastActions: withArrival(s.lastActions, text, undefined, deliveryId),
      sent: s.sent.filter(send => send.deliveryId !== deliveryId),
    }
  })
  await markArrived(host.commands, deliveryId)
}

/** Opens the rows of the messages given as `deliveryId` again as not sent, when the typed message beside them was refused. */
export async function pressedBeforeRefused<S extends Session>(
  host: Pick<GiveHost<S>, 'update' | 'commands'>,
  deliveryId: string,
  reason: string,
): Promise<void> {
  await recordDelivery(host, deliveryId, { state: 'rejected', reason }, s => {
    const rows = sendsWithId(s.lastActions, deliveryId).map(({ row, at }) => ({ id: row, at }))
    const refused = rows.reduce((failed, row) => withRefusedSend(failed, row, reason, deliveryId), s)

    return { ...refused, ledger: reopenRefusedAnswers(refused.ledger, deliveryId) }
  })
}
