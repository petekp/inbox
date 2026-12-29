// Gives the presses that wait for Cancel beside the prompt the person typed after them, and settles them once Codex has run it.

import { randomUUID } from 'node:crypto'

import { isAgentMessage } from '../../core/domain/conversation'
import { pressedFirstNote } from '../../core/domain/inbox-text'
import { isPressedBefore, typedAt, typedSinceTurn } from '../../core/domain/presence'
import { givePressedBefore, pressedBeforeRead, queuedBefore } from '../../core/runtime/pressed-before-typed'
import { lockedCommandStore } from '../../node-host/session-state'
import type { TypedTime } from '../../types'
import type { HookInput } from './hook-input'
import {
  dropReplaced,
  givableMessages,
  hasWaiting,
  notConfirmed,
  readyBesideTyped,
  sentToCodexQueue,
  withoutKept,
} from './kept'
import type { KeptSend } from './kept'
import { SETTLE_WINDOW_MS } from './settle'
import type { sessionStore, SessionState } from './state'
import { CODEX } from './texts'
import { turnStartIn } from './transcript'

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
 * What the prompt in `input` says about a session as it was before it: whether it starts a turn, when the person typed
 * it, and what it does to a stop.
 */
export async function promptFacts(input: HookInput, rolloutPath: string | null) {
  const prompt = input.prompt ?? ''
  const { trigger, before } = await turnStartIn(rolloutPath, input.turn_id)
  /** The server can see the turn in the chat's log first and save that it runs, so the turn's id decides. */
  const startsTurn = (s: SessionState): boolean => {
    const { promptTurns } = s.heard
    const isNewTurn = input.turn_id !== undefined && promptTurns.length > 0 && !promptTurns.includes(input.turn_id)

    return !input.agent_id && (!s.presence.isTurnRunning || isNewTurn)
  }
  const isStopped = (s: SessionState): boolean => s.stopped === true || (startsTurn(s) && before?.isStopped === true)
  const isFromPress = (s: SessionState) => s.sent.some(x => x.text.trim() === prompt.trim())
  const isTyped = (s: SessionState) => !input.agent_id && !isAgentMessage(prompt) && !isFromPress(s)

  return {
    startsTurn,
    /**
     * When the person typed the prompt, or null when that is not known. One right after a stop counts as typed when the
     * agent reads it. One that joins a turn started since the stop, or waited for its end, may have been typed at any
     * time in that turn. One from Codex's queue can have waited there from before any press. Any other is as
     * `typedSinceTurn` says.
     */
    typedTime(s: SessionState, at: number): TypedTime | null {
      const { turnStartedAt } = s.presence
      if (!startsTurn(s)) return s.stopped && turnStartedAt !== null ? typedAt(prompt, turnStartedAt) : null
      if (trigger === 'queue') return null
      if (isStopped(s)) {
        const typed = typedAt(prompt, at)
        const isRightAfterStop = before === null || before.isStopped

        return typed && !isRightAfterStop
          ? { ...typed, unsure: { from: before.startedAt, to: Math.min(before.endedAt, at) } }
          : typed
      }

      return typedSinceTurn({ ...s, presence: { ...s.presence, isTurnRunning: false } }, prompt, at)
    },
    /** Whether the prompt lets go what waits since a stop. Only a message the person typed does. */
    isReleasing: (s: SessionState): boolean => isStopped(s) && isTyped(s),
    /** Whether the stop still counts after the prompt, as when another agent's message starts a turn. */
    isStillStopped: (s: SessionState): boolean => isStopped(s) && !isTyped(s) && hasWaiting(s),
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
  // A press goes only once every one before it could, so none goes past a kept message that does not fit.
  const pressed = kept.isCut ? null : await givePressedBefore(CODEX, host, prompt, typed, room, kept.texts)
  if (pressed)
    await host.update(x => ({ ...x, besidePrompt: withDelivery(x.besidePrompt, turnId, pressed.deliveryId) }))
  await dropReplaced(host)
  const first = pressed?.note ?? (kept.texts.length > 0 ? pressedFirstNote(CODEX, kept.texts.join('\n')) : null)
  const both = [first, queued].filter(note => note !== null)

  return both.length > 0 ? both.join('\n\n') : null
}

const withDelivery = (beside: SessionState['besidePrompt'], turnId: string, deliveryId: string) => ({
  turnId,
  deliveryIds: [...(beside?.turnId === turnId ? beside.deliveryIds : []), deliveryId],
})

/**
 * Takes the messages Inbox kept that the person pressed before `prompt`, and gives their texts in that order, and whether
 * one of them did not fit.
 */
async function takeKept(
  host: HeldHost,
  { turnId, prompt, typed, room }: { turnId: string; prompt: string; typed: TypedTime; room: number },
): Promise<{ texts: string[]; isCut: boolean }> {
  const next = (s: SessionState) => {
    const isFromPress = s.sent.some(x => x.text.trim() === prompt.trim())
    const pressedBefore = readyBesideTyped(s, host.now()).filter(x => isPressedBefore(typed, x.pressedAt ?? x.at))

    const given = isFromPress ? [] : givableMessages(pressedBefore, room)

    return { given, isCut: given.length < pressedBefore.length }
  }
  const seen = next(await host.read())
  if (seen.given.length === 0) return { texts: [], isCut: seen.isCut }
  let taken: KeptSend[] = []
  let isCut = false
  await host.update(s => {
    const now = next(s)
    taken = now.given
    isCut = now.isCut
    const deliveryIds = taken.map(x => x.deliveryId)

    return taken.length === 0 ? s : { ...withoutKept(s, deliveryIds), besidePrompt: { turnId, deliveryIds } }
  })

  return { texts: taken.map(x => x.text), isCut }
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
