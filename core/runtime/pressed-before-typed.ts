import type { Session, TypedTime } from '../../types'
import { pressedFirstNote, stillQueuedNote } from '../domain/inbox-text'
import type { Host } from '../domain/model-text'
import { isPressedBefore } from '../domain/presence'
import { clip } from '../domain/text'
import { canGoBeside, orderedMessage } from './held-messages'
import { appliedIn, releaseRows, type WakeHost } from './held-sends'
import { withMessageReadBeside } from './message-moves'
import { markArrived } from './remote-command-state'
import { recordDelivery } from './session-presses'

type GiveHost<S extends Session> = Pick<
  WakeHost<S>,
  'now' | 'read' | 'readDurable' | 'commands' | 'update' | 'refreshPrs' | 'prsReadAt' | 'newId' | 'settleWindowMs'
>

/** The messages given beside a typed one: the note for the agent, and the delivery id on their rows. */
type PressedBefore = { note: string; deliveryId: string }

/**
 * `typedBefore` is when the person typed the message before this one, or when the agent read it if the host does not
 * know. `earlier` are messages the host took itself, which the note gives first.
 */
type BesideOptions = { typedBefore?: number; roomBytes?: number; earlier?: readonly string[] }

/**
 * Ends the Cancel wait of every press made before `text`, which the person typed while no turn ran, and returns the note
 * that gives the agent their messages beside it. Sent later, an older "Yes" would follow the person's newer "stop". It
 * returns null and changes nothing when none waits, when a press or another agent sent `text`, when `typed` is null
 * because the order is unknown, or when the note would take more than `roomBytes`. A press that waits for a typed message
 * came before the one that carries it, at any time. One pressed before `typedBefore` also has the line that says so, since
 * the agent may have read that message first. The rows read queued until the host calls `pressedBeforeRead` or
 * `pressedBeforeRefused`.
 */
export async function givePressedBefore<S extends Session>(
  names: Host,
  host: GiveHost<S>,
  text: string,
  typed: TypedTime | null,
  { typedBefore = 0, roomBytes = Infinity, earlier = [] }: BesideOptions = {},
): Promise<PressedBefore | null> {
  const s = await host.read()
  const isFromPress = s.sent.some(x => x.text.trim() === text.trim())
  if (!typed || isFromPress) return null
  const applied = await appliedIn(host, s)
  const held = Object.entries(s.lastActions)
    .flatMap(([id, last]) => {
      const isReady = canGoBeside(s, id, last) && (!last.commandId || applied.has(last.commandId))
      if (last.delivery?.state !== 'held' || !isReady) return []
      if (!last.delivery.waitsForMessage && !isPressedBefore(typed, last.at)) return []

      return [{ id, last, held: last.delivery }]
    })
    .sort((a, b) => a.last.at - b.last.at)
  const noteOf = (messages: string[]) => pressedFirstNote(names, [...earlier, ...messages].join('\n'))
  const note = noteOf([orderedMessage(s, held, typedBefore)])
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
  await releaseRows(beside, ids, true, typedBefore).done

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
    if (!s.sent.some(send => send.deliveryId === deliveryId)) return s

    return { ...withMessageReadBeside(s, deliveryId), sent: s.sent.filter(send => send.deliveryId !== deliveryId) }
  })
  await markArrived(host.commands, deliveryId)
}

/**
 * Opens the rows of the messages given as `deliveryId` again as not sent, when the typed message beside them was refused.
 * With `canWaitAgain`, messages that all waited for a typed message wait for the next one instead.
 */
export async function pressedBeforeRefused<S extends Session>(
  host: Pick<GiveHost<S>, 'read' | 'update' | 'commands'>,
  deliveryId: string,
  reason: string,
  canWaitAgain = false,
): Promise<void> {
  const held = (await host.read()).sent.find(x => x.deliveryId === deliveryId)?.held ?? []
  const hasWaited = held.length > 0 && held.every(({ delivery }) => delivery.waitsForMessage)
  await recordDelivery(host, deliveryId, { state: canWaitAgain && hasWaited ? 'taken-back' : 'rejected', reason })
}
