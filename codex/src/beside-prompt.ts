// Gives the presses that wait for Cancel beside the prompt the person typed after them, and settles them once Codex has run it.

import { randomUUID } from 'node:crypto'

import { pressedFirstNote } from '../../core/domain/inbox-text'
import { isPressedBefore, typedAt, typedSinceTurn } from '../../core/domain/presence'
import { givePressedBefore, pressedBeforeRead, queuedBefore } from '../../core/runtime/pressed-before-typed'
import { lockedCommandStore } from '../../node-host/session-state'
import type { TypedTime } from '../../types'
import { isPersonTrigger } from './core'
import type { HookInput } from './hook-input'
import { givableMessages, notConfirmed, readyBesideTyped, sentToCodexQueue, withoutKept } from './kept'
import type { KeptSend } from './kept'
import { SETTLE_WINDOW_MS } from './settle'
import type { sessionStore, SessionState } from './state'
import { CODEX } from './texts'
import { triggerOfTurn } from './transcript'

/**
 * Codex keeps about 2,500 tokens of what a hook adds to a prompt, 10,000 bytes, and replaces the rest with a path to a
 * file. The rest of the notes can grow a little between their measure and their write.
 */
export const CONTEXT_BYTES = 9_000

type Store = ReturnType<typeof sessionStore>

/** What a hook releases held presses with. */
export const heldHost = (store: Store, dir: string, id: string, now: () => number) => ({
  ...store,
  now,
  commands: lockedCommandStore(dir, id, now),
  newId: randomUUID,
  settleWindowMs: SETTLE_WINDOW_MS,
})

export type HeldHost = ReturnType<typeof heldHost>

/**
 * Gives when the person typed the prompt in `input`, for a session and a time. One that starts a turn was typed just
 * then when the app's composer started it, and in the CLI when it is the first after a stop, since Codex holds its own
 * queue until that prompt's turn is over. Any other can have waited since before the last turn ended, as
 * `typedSinceTurn` says.
 */
export async function typedTimeOf(input: HookInput, rolloutPath: string | null, isInApp: boolean) {
  const prompt = input.prompt ?? ''
  const isFromComposer = isInApp && isPersonTrigger(await triggerOfTurn(rolloutPath, input.turn_id))

  return (s: SessionState, at: number): TypedTime | null => {
    const isFirstAfterStop = !isInApp && s.stopped === true
    const isJustTyped = !s.presence.isTurnRunning && (isFromComposer || isFirstAfterStop)

    return isJustTyped ? typedAt(prompt, at) : typedSinceTurn(s, prompt, at)
  }
}

/**
 * What the agent reads beside the prompt in `input` about the presses made before `typed`, when it was typed, or null.
 * `notes` are the prompt's other notes. Codex runs this hook before it accepts the prompt, so
 * the presses read queued until `settleBesidePrompt` sees the prompt's turn run.
 */
export async function giveBesidePrompt(
  host: HeldHost,
  input: HookInput,
  typed: TypedTime | null,
  notes: string[],
): Promise<string | null> {
  if (input.agent_id || !input.turn_id || !typed) return null
  const { turn_id: turnId, prompt = '' } = input
  const s = await host.read()
  const queued = queuedBefore({ ...s, sent: sentToCodexQueue(s) }, prompt, typed)
  const others = queued === null ? notes : [...notes, queued]
  const room = CONTEXT_BYTES - Buffer.byteLength(others.join('\n\n'))
  const kept = await takeKept(host, { turnId, prompt, typed, room })
  const pressed = await givePressedBefore(CODEX, host, prompt, typed, room, kept)
  if (pressed)
    await host.update(x => ({ ...x, besidePrompt: withDelivery(x.besidePrompt, turnId, pressed.deliveryId) }))
  const first = pressed?.note ?? (kept.length > 0 ? pressedFirstNote(CODEX, kept.join('\n')) : null)
  const both = [first, queued].filter(note => note !== null)

  return both.length > 0 ? both.join('\n\n') : null
}

const withDelivery = (beside: SessionState['besidePrompt'], turnId: string, deliveryId: string) => ({
  turnId,
  deliveryIds: [...(beside?.turnId === turnId ? beside.deliveryIds : []), deliveryId],
})

/** Takes the messages Inbox kept that the person pressed before `prompt`, and gives their texts, oldest first. */
async function takeKept(
  host: HeldHost,
  { turnId, prompt, typed, room }: { turnId: string; prompt: string; typed: TypedTime; room: number },
): Promise<string[]> {
  const next = (s: SessionState) => {
    const isFromPress = s.sent.some(x => x.text.trim() === prompt.trim())
    const pressedBefore = readyBesideTyped(s, host.now()).filter(x => isPressedBefore(typed, x.pressedAt ?? x.at))

    return isFromPress ? [] : givableMessages(pressedBefore, room)
  }
  if (next(await host.read()).length === 0) return []
  let taken: KeptSend[] = []
  await host.update(s => {
    taken = next(s)
    const deliveryIds = taken.map(x => x.deliveryId)

    return taken.length === 0 ? s : { ...withoutKept(s, deliveryIds), besidePrompt: { turnId, deliveryIds } }
  })

  return taken.map(x => x.text)
}

/**
 * Settles the presses given beside the last prompt, at a later hook. A hook of that prompt's turn shows the agent has
 * them. A hook of another turn does not say whether Codex refused the prompt or the person stopped its turn, so the
 * presses then read not confirmed.
 */
export async function settleBesidePrompt(host: HeldHost, input: HookInput): Promise<void> {
  const { besidePrompt } = await host.read()
  if (!besidePrompt || input.agent_id || !input.turn_id) return
  const { turnId, deliveryIds } = besidePrompt
  const reason = 'Codex did not say whether it ran the prompt these went beside.'
  for (const deliveryId of deliveryIds)
    await (input.turn_id === turnId ? pressedBeforeRead(host, deliveryId) : notConfirmed(host, deliveryId, reason))
  await host.update(({ besidePrompt: _, ...s }) => s)
}
