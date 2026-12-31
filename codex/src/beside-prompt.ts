// Gives the presses that wait for Cancel beside the prompt the person typed after them.

import { randomUUID } from 'node:crypto'

import { isAgentMessage } from '../../core/domain/conversation'
import { pressedFirstNote } from '../../core/domain/inbox-text'
import type { Run } from '../../core/domain/gh'
import { isPressedBefore, typedAt, typedSinceTurn } from '../../core/domain/presence'
import { releaseRows } from '../../core/runtime/held-sends'
import { hookPrRead } from '../../core/runtime/hook-pr-read'
import { givePressedBefore, queuedBefore } from '../../core/runtime/pressed-before-typed'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { checkedPressOf, prPressRefusal } from '../../core/view/held-pr-press'
import { lockedCommandStore } from '../../node-host/session-state'
import type { TypedTime } from '../../types'
import { isPersonTrigger } from './core'
import type { HookInput } from './hook-input'
import {
  dropReplaced,
  givableMessages,
  hasWaiting,
  keepIfWaiting,
  readyBesideTyped,
  refuseKept,
  rowsAnsweredAgain,
  sentToCodexQueue,
  withEarlierLine,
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
export const heldHost = (store: Store, dir: string, id: string, now: () => number, run: Run) => ({
  ...store,
  now,
  refreshPrs: hookPrRead({ ...store, now }, run),
  commands: lockedCommandStore(dir, id, now),
  newId: randomUUID,
  settleWindowMs: SETTLE_WINDOW_MS,
})

export type HeldHost = ReturnType<typeof heldHost>

/**
 * Whether a turn's prompt can be one the person typed, by what started the turn. A typed message starts one with `user`
 * in the CLI, and with `queue` when it waited in Codex's queue. An older Codex does not say what started a turn.
 */
const canBeTyped = (trigger: string | null) =>
  trigger === null || trigger === 'user' || trigger === 'queue' || isPersonTrigger(trigger)

/**
 * What the prompt in `input` says about a session as it was before it: whether it starts a turn, when the person typed
 * it, and what it does to a stop.
 */
export async function promptFacts(input: HookInput, rolloutPath: string | null) {
  const prompt = input.prompt ?? ''
  const { trigger, isAfterStop } = await turnStartIn(rolloutPath, input.turn_id)
  /** The server can see the turn in the chat's log first and save that it runs, so the turn's id decides. */
  const startsTurn = (s: SessionState): boolean => {
    const { promptTurns } = s.heard
    const isNewTurn = input.turn_id !== undefined && promptTurns.length > 0 && !promptTurns.includes(input.turn_id)

    return !input.agent_id && (!s.presence.isTurnRunning || isNewTurn)
  }
  const isStopped = (s: SessionState): boolean => s.stopped === true || (startsTurn(s) && isAfterStop)
  const isFromPress = (s: SessionState) => s.sent.some(x => x.text.trim() === prompt.trim())
  /** The trigger tells of the prompt that started the turn, and the person can type into a turn an automation started. */
  const isTyped = (s: SessionState) =>
    !input.agent_id && !isAgentMessage(prompt) && !isFromPress(s) && (!startsTurn(s) || canBeTyped(trigger))
  /** Whether the prompt lets go what waits since a stop. Only a message the person typed does. */
  const isReleasing = (s: SessionState): boolean => isStopped(s) && isTyped(s)

  return {
    startsTurn,
    isTyped,
    isReleasing,
    /**
     * When the person typed the prompt, or null when that is not known. One that lets go what waited since a stop counts
     * as typed when the agent reads it, so it is newer than each of those presses. Any other from Codex's queue can have
     * waited there from before a press. The rest are as `typedSinceTurn` says.
     */
    typedTime(s: SessionState, at: number): TypedTime | null {
      if (isReleasing(s)) return typedAt(prompt, at)
      if (!startsTurn(s) || trigger === 'queue' || !canBeTyped(trigger)) return null

      return typedSinceTurn({ ...s, presence: { ...s.presence, isTurnRunning: false } }, prompt, at)
    },
    /** Whether the stop still counts after the prompt, as when another agent's message starts a turn. */
    isStillStopped: (s: SessionState): boolean => isStopped(s) && !isTyped(s) && hasWaiting(s),
  }
}

/**
 * What the agent reads beside the prompt in `input` about the presses made before `typed`, when it was typed, or null.
 * `notes` are the prompt's other notes. Codex runs this hook before it accepts the prompt, so
 * the presses read queued until `settleHandovers` finds them in the chat's log.
 */
export async function giveBesidePrompt(
  host: HeldHost,
  input: HookInput,
  typed: TypedTime | null,
  notes: string[],
): Promise<string | null> {
  if (input.agent_id || !input.turn_id || !typed) return null
  const { turn_id: turnId, prompt = '' } = input
  await joinAnsweredAgain(host, typed)
  await refuseChangedPrs(host, prompt, typed)
  const s = await host.read()
  const typedBefore = s.presence.lastTypedMessageAt ?? 0
  const queued = queuedBefore({ ...s, sent: sentToCodexQueue(s) }, prompt, typed)
  const others = queued === null ? notes : [...notes, queued]
  const room = CONTEXT_BYTES - Buffer.byteLength(others.join('\n\n'))
  const kept = await takeKept(host, { turnId, prompt, typed, typedBefore, room })
  // A press goes only once every one before it could, so none goes past a kept message that does not fit.
  const options = { typedBefore, roomBytes: room, earlier: kept.texts }
  const pressed = kept.isCut ? null : await givePressedBefore(CODEX, host, prompt, typed, options)
  if (pressed) await host.update(x => withHandovers(x, [pressed.deliveryId], turnId, host.now()))
  await dropReplaced(host)
  const first = pressed?.note ?? (kept.texts.length > 0 ? pressedFirstNote(CODEX, kept.texts.join('\n')) : null)
  const both = [first, queued].filter(note => note !== null)

  return both.length > 0 ? both.join('\n\n') : null
}

const withHandovers = (s: SessionState, deliveryIds: string[], turnId: string, at: number): SessionState => {
  const given = deliveryIds.map(deliveryId => ({ deliveryId, turnId, at, isBesidePrompt: true as const }))

  return { ...s, handovers: [...(s.handovers ?? []), ...given] }
}

/** Ends the Cancel wait of each answer whose row has an earlier one kept, so `keepIfWaiting` makes them one message. */
async function joinAnsweredAgain(host: HeldHost, typed: TypedTime): Promise<void> {
  const isBefore = (s: SessionState, row: string) => isPressedBefore(typed, s.lastActions[row]?.at ?? Infinity)
  const s = await host.read()
  const rows = rowsAnsweredAgain(s).filter(row => isBefore(s, row))
  const deliver = async (_s: SessionState, message: string, deliveryId: string): Promise<SendOutcome> =>
    (await keepIfWaiting(host, message, deliveryId)) ?? { state: 'rejected', reason: 'nothing it could go with waits.' }
  for (const row of rows) await releaseRows({ ...host, isDeliveryHeldUntilRun: true, deliver }, [row], true, 0).done
}

/** The messages Inbox kept that the person pressed before they typed `prompt`, which a press did not send. */
function keptBefore(s: SessionState, prompt: string, typed: TypedTime, now: number): KeptSend[] {
  const isFromPress = s.sent.some(x => x.text.trim() === prompt.trim())

  return isFromPress ? [] : readyBesideTyped(s, now).filter(x => isPressedBefore(typed, x.pressedAt ?? x.at))
}

/**
 * Reads the PRs again when a press on one would go beside `prompt`, and refuses each that no longer applies. A held
 * press has the same check in `releaseRows`, which a press kept under a later one on its row does not reach.
 */
async function refuseChangedPrs(host: HeldHost, prompt: string, typed: TypedTime): Promise<void> {
  const isChecked = (s: SessionState, x: KeptSend) => checkedPressOf(s, x) !== null
  const before = await host.read()
  if (!keptBefore(before, prompt, typed, host.now()).some(x => isChecked(before, x))) return
  const readSince = host.now()
  await host.refreshPrs().catch(() => undefined)
  const s = await host.read()
  const going = new Set(keptBefore(s, prompt, typed, host.now()).map(x => x.deliveryId))
  await refuseKept(host, s, x => {
    const press = going.has(x.deliveryId) ? checkedPressOf(s, x) : null

    return press && prPressRefusal(s, press, readSince)
  })
}

type TakenBeside = { turnId: string; prompt: string; typed: TypedTime; typedBefore: number; room: number }

/**
 * Takes the messages Inbox kept that the person pressed before `prompt`, and gives their texts in that order, and whether
 * one of them did not fit. One pressed before `typedBefore` has the line that says so.
 */
async function takeKept(
  host: HeldHost,
  { turnId, prompt, typed, typedBefore, room }: TakenBeside,
): Promise<{ texts: string[]; isCut: boolean }> {
  const next = (s: SessionState) => {
    const isEarlier = (x: KeptSend) => (x.pressedAt ?? x.at) < typedBefore
    const pressedBefore = keptBefore(s, prompt, typed, host.now()).map(x =>
      isEarlier(x) ? { ...x, text: withEarlierLine(x.text) } : x,
    )
    const given = givableMessages(pressedBefore, room)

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

    return taken.length === 0 ? s : withHandovers(withoutKept(s, deliveryIds), deliveryIds, turnId, host.now())
  })

  return { texts: taken.map(x => x.text), isCut }
}
