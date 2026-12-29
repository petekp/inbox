import type { Session, TypedTime } from '../../types'
import { pressedFirstNote, stillQueuedNote } from '../domain/inbox-text'
import type { Host } from '../domain/model-text'
import { reopenRefusedAnswers } from '../domain/ledger-reopen'
import { isPressedBefore } from '../domain/presence'
import { clip } from '../domain/text'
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
 * Ends the Cancel wait of every press made before `text`, which the person typed while no turn ran, and returns the note
 * that gives the agent their messages beside it. Sent later, an older "Yes" would follow the person's newer "stop". It
 * returns null and changes nothing when none waits, when a press or another agent sent `text`, when `typed` is null
 * because the order is unknown, or when the note would take more than `roomBytes`. The rows read queued until the host
 * calls `pressedBeforeRead` or `pressedBeforeRefused`. `earlier` are messages the host took itself, which the note gives
 * first.
 */
export async function givePressedBefore<S extends Session>(
  names: Host,
  host: GiveHost<S>,
  text: string,
  typed: TypedTime | null,
  roomBytes = Infinity,
  earlier: readonly string[] = [],
): Promise<PressedBefore | null> {
  const s = await host.read()
  const isFromPress = s.sent.some(x => x.text.trim() === text.trim())
  if (!typed || isFromPress) return null
  const applied = await appliedIn(host, s)
  const held = Object.entries(s.lastActions)
    .flatMap(([id, last]) => {
      const isReady = canGoBeside(s, id, last) && (!last.commandId || applied.has(last.commandId))
      if (last.delivery?.state !== 'held' || !isReady || !isPressedBefore(typed, last.at)) return []

      return [{ id, at: last.at, message: last.delivery.message }]
    })
    .sort((a, b) => a.at - b.at)
  const noteOf = (messages: string[]) => pressedFirstNote(names, [...earlier, ...messages].join('\n'))
  const note = noteOf(held.map(row => row.message))
  const isTooLong = new TextEncoder().encode(note).byteLength > roomBytes
  if (held.length === 0 || isTooLong) return null
  const given: PressedBefore[] = []
  const beside: WakeHost<S> = {
    ...host,
    isDeliveryHeldUntilRun: true,
    deliver: async (_s, message, deliveryId) => {
      given.push({ note: noteOf([message]), deliveryId })

      return { state: 'accepted', queuedId: null }
    },
  }
  const ids = held.map(row => row.id)
  await releaseRows(beside, ids, true, true).done

  return given[0] ?? null
}

/**
 * The note beside `text`, which the person typed at `typed`, that names each message they pressed before it and the
 * agent has not read. The host's queue holds those messages, so their text can no longer say which came first.
 */
export function queuedBefore(s: Session, text: string, typed: TypedTime | null): string | null {
  const isFromPress = s.sent.some(x => x.text.trim() === text.trim())
  if (!typed || isFromPress) return null
  const isEarlier = (at: number | null) => at !== null && isPressedBefore(typed, at)
  const earlier = s.sent
    .filter(send => isEarlier(send.pressedAt) && send.phase !== 'uncertain')
    .flatMap(send => {
      const answers = s.ledger.closed.filter(
        c => c.how === 'answered' && c.answerMessage?.id === send.deliveryId && isEarlier(c.at),
      )
      if (answers.length > 0) return answers.map(c => `answer to "${c.ask}": ${firstLine(c.outcome)}`)

      return [`message, which starts "${firstLine(send.text)}"`]
    })

  return earlier.length > 0 ? stillQueuedNote(earlier) : null
}

const firstLine = (text: string) => clip(text.trim().split('\n', 1)[0] ?? '', 200).replace(/[.\s]+$/, '')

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
