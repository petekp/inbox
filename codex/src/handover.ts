// Hands a message a press queued to the agent while its turn runs. Codex starts a queued message only once the chat is
// idle, so the hook that runs after a tool call takes the message out of the queue and gives it to the agent beside
// the call's result. The chat's log shows whether the agent got it, by the press's id. When the turn ended without it
// and nothing came after it, the message is queued again. Otherwise its row reads not confirmed.

import type { DelegateRead } from '../../core/remote/hc-terminals'
import { markArrived } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import { attemptRunner, recordDelivery } from '../../core/runtime/session-presses'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { compacted, recordPrompt, startTurn } from '../../core/runtime/session-turns'
import { withArrival, withUnconfirmed } from '../../core/view/press-reducer'
import { isTabOpen } from './core'
import { dialogAnswersOf } from './dialog-reply'
import type { TakeOutcome } from './message-queue'
import { QUEUE_LOST_AFTER_MS } from './rollout-arrivals'
import { contentText, jsonRecord, record, textOf } from './rollout-rows'
import { turnEventOf } from './rollout-turns'
import type { Handover, SessionState } from './state'
import { CODEX, handedOverText, handedOverTag } from './texts'

type Sent = SessionState['sent'][number]
type QueuedSend = Sent & { deliveryId: string; queuedId: string }

/**
 * The most a hook gives the agent, in bytes. Codex saves hook text over about 2,500 tokens to a file and shows the
 * agent only its start and end.
 */
const HANDED_OVER_BYTES = 8_000

/** How long the PostToolUse hook can run, which `hooks.json` sets. Until then it can still take a claimed message. */
export const HOOK_LIMIT_MS = 30_000

/** How long after a turn's end Codex may still be starting a queued message, whose prompt no log shows yet. */
export const QUEUE_START_MS = 3_000

/**
 * The messages a hook may hand over, in the order they were queued. There are none while an earlier one is unsettled,
 * so no message overtakes another. They stop at the first one that has to arrive as the person's own message: an answer
 * to an open dialog, which closes the dialog only that way, or one that does not fit in a hook's text.
 */
export function waitingMessages(s: SessionState): QueuedSend[] {
  if (s.handovers?.length) return []
  const queued = s.sent.filter(
    (x): x is QueuedSend => x.phase === 'accepted' && x.queuedId !== null && x.deliveryId !== null,
  )
  let bytes = 0
  const stop = queued.findIndex(x => {
    bytes += Buffer.byteLength(handedOverText(x.deliveryId, x.text))

    return bytes > HANDED_OVER_BYTES || dialogAnswersOf(x.text).length > 0
  })

  return stop < 0 ? queued : queued.slice(0, stop)
}

const without = (s: SessionState, deliveryIds: readonly string[]): SessionState => ({
  ...s,
  handovers: s.handovers?.filter(h => !deliveryIds.includes(h.deliveryId)),
})

type HandoverHost = {
  now: () => number
  read: () => Promise<SessionState>
  update: (change: (s: SessionState) => SessionState | Promise<SessionState>) => Promise<SessionState>
}

/** Whether `h` is still the claim of its message, which no other process has settled. */
const isClaimed = (s: SessionState, h: Handover) => s.handovers?.some(x => x.deliveryId === h.deliveryId) ?? false

/** The session once Codex's queue no longer holds `h`, which the hook did not take. */
const withoutQueued = (s: SessionState, h: Handover): SessionState => ({
  ...without(s, [h.deliveryId]),
  sent: s.sent.map(x => (x.deliveryId === h.deliveryId ? { ...x, queuedId: null } : x)),
})

/**
 * Takes the waiting messages out of Codex's queue and gives what the agent reads beside its tool call, or null when
 * nothing waits. Each message is saved as being handed over first, so a hook that dies in between loses none. One that
 * `take` gives no answer for stays claimed until the turn is over.
 */
export async function handOver(
  host: HandoverHost,
  turnId: string,
  take: (s: SessionState, messages: readonly Handover[]) => Promise<ReadonlyMap<string, TakeOutcome>>,
  readDelegate: () => Promise<DelegateRead>,
): Promise<string | null> {
  if (waitingMessages(await host.read()).length === 0) return null
  let claims: Handover[] = []
  const claimed = await host.update(s => {
    claims = waitingMessages(s).map(({ deliveryId, queuedId, text }) => {
      return { deliveryId, queuedId, text, turnId, at: host.now() }
    })

    return claims.length === 0 ? s : { ...s, handovers: [...(s.handovers ?? []), ...claims] }
  })
  if (claims.length === 0) return null
  const [outcomes, delegate] = await Promise.all([take(claimed, claims), readDelegate()])
  if (outcomes.size === 0) return null
  const withOutcome = (outcome: TakeOutcome) => claims.filter(c => outcomes.get(c.queuedId) === outcome)
  let text: string | null = null
  await host.update(s => {
    const taken = withOutcome('taken')
    const handed = taken.filter(c => isClaimed(s, c))
    // Another process settled these while the hook took them, so their turn is over.
    const tooLate = taken.filter(c => !isClaimed(s, c) && s.sent.some(x => x.queuedId === c.queuedId))
    const settled = tooLate.reduce(withNotConfirmed, withOutcome('gone').reduce(withoutQueued, s))
    const left = without(
      settled,
      withOutcome('left').map(c => c.deliveryId),
    )
    if (handed.length === 0) return left
    const messages = handed.map(c => handedOverText(c.deliveryId, c.text))
    const arriving = withArrived(
      left,
      handed.map(c => c.deliveryId),
    )
    const noted = handed.reduce(
      (acc, c) => {
        const press = s.sent.find(x => x.deliveryId === c.deliveryId)?.press ?? null
        const isOpen = isTabOpen(s, host.now())
        const sentBy = { press, deliveryId: c.deliveryId }
        const r = recordPrompt(CODEX, startTurn(acc.state), c.text, isOpen, sentBy, 'prompt', delegate, false)

        return { state: r.state, notes: [...acc.notes, ...r.notes] }
      },
      { state: arriving, notes: [] as string[] },
    )
    const { lastActions, sent, handovers } = left
    const waiting = { ...noted.state, lastActions, sent, handovers }
    const whole = [...messages, ...noted.notes].join('\n\n')
    const fits = Buffer.byteLength(whole) <= HANDED_OVER_BYTES
    text = fits ? whole : messages.join('\n\n')

    return fits ? waiting : { ...waiting, told: s.told }
  })

  return text
}

/** The ids of the handed-over messages the chat's log holds, each in the text a hook gave the agent. */
function deliveriesIn(lines: readonly string[], handovers: readonly Handover[]): string[] {
  const texts = lines.flatMap(line => {
    if (!line.includes('inbox_message')) return []
    const row = jsonRecord(line)
    const p = record(row.payload)
    const isHookText = row.type === 'response_item' && p.type === 'message' && p.role === 'developer'

    return isHookText ? [contentText(p.content)] : []
  })

  return handovers.filter(h => texts.some(t => t.includes(handedOverTag(h.deliveryId)))).map(h => h.deliveryId)
}

function withArrived(s: SessionState, deliveryIds: readonly string[]): SessionState {
  const lastActions = deliveryIds.reduce((actions, id) => {
    const sent = s.sent.find(x => x.deliveryId === id)

    return sent ? withArrival(actions, sent.text, undefined, id) : actions
  }, s.lastActions)
  const sent = s.sent.filter(x => x.deliveryId === null || !deliveryIds.includes(x.deliveryId))

  return { ...without(s, deliveryIds), lastActions, sent }
}

/**
 * How the turn a message was handed over in stands, as `lines` show it. It is `passed` when it is over and the agent
 * has read something since, and `unknown` when it is over and the lines start after the handover, since the message may
 * stand before them.
 */
type TurnState = 'running' | 'ended' | 'passed' | 'unknown'

/**
 * `currentTurnId` is the turn whose prompt hook asks, so every other turn is over. Without it, the log must show the
 * end or a later turn, and Codex must have had time to start what it still held in its queue.
 */
function turnState(h: Handover, lines: readonly string[], now: number, currentTurnId: string | undefined): TurnState {
  const timeOf = (line: string) => Date.parse(textOf(jsonRecord(line).timestamp))
  const newestLine = lines.findLast(line => turnEventOf(line) !== null)
  const newest = newestLine === undefined ? null : turnEventOf(newestLine)
  const isLaterTurn = newest !== null && newest.id !== h.turnId
  const hasSettled =
    newestLine !== undefined && newest?.kind !== 'started' && now - timeOf(newestLine) >= QUEUE_START_MS
  const isOver = currentTurnId === undefined ? isLaterTurn || hasSettled : currentTurnId !== h.turnId
  if (!isOver) return 'running'
  const first = lines.find(line => !Number.isNaN(timeOf(line)))
  const isCovered = first !== undefined && timeOf(first) <= h.at
  if (!isCovered) return 'unknown'
  const isPassed = currentTurnId !== undefined || isLaterTurn || promptsSince(h, lines).length > 0

  return isPassed ? 'passed' : 'ended'
}

/** The text of each message the log saved as the person's own since the handover. */
function promptsSince(h: Handover, lines: readonly string[]): string[] {
  return lines.flatMap(line => {
    if (!line.includes('"user"')) return []
    const row = jsonRecord(line)
    const p = record(row.payload)
    const isPrompt = row.type === 'response_item' && p.type === 'message' && p.role === 'user'

    return isPrompt && Date.parse(textOf(row.timestamp)) >= h.at ? [contentText(p.content).trim()] : []
  })
}

export type SettleHost = HandoverHost & {
  commands?: CommandStore
  /** The end of the chat's log, as lines. */
  lines: (s: SessionState) => Promise<string[]>
  /** The ids in Codex's queue, or null when Codex cannot say. */
  queued: (s: SessionState) => Promise<ReadonlySet<string> | null>
  queue: (s: SessionState, message: string) => Promise<SendOutcome>
}

/**
 * Settles each handed-over message by the chat's log. One the log holds has arrived. One its turn ended without is
 * queued again when nothing reached the agent after it. Otherwise, as when the person has typed since, or when the log
 * or Codex cannot tell, its row reads not confirmed, so the person decides. With `onlyArrivals`, as while the turn
 * runs, only arrivals are settled.
 */
export async function settleHandovers(
  host: SettleHost,
  at: { currentTurnId?: string; onlyArrivals?: boolean } = {},
): Promise<void> {
  const s = await host.read()
  if (!s.handovers?.length) return
  const lines = await host.lines(s)
  const arrived = deliveriesIn(lines, s.handovers)
  const isSent = (h: Handover) => s.sent.some(x => x.deliveryId === h.deliveryId)
  const settled = s.handovers.filter(h => !isSent(h)).map(h => h.deliveryId)
  if (arrived.length > 0 || settled.length > 0) {
    await host.update(x => without(withArrived(x, arrived), settled))
    for (const id of arrived) await markArrived(host.commands, id)
  }
  if (at.onlyArrivals) return
  const isIdleSince = (h: Handover) =>
    !s.presence.isTurnRunning && host.now() - Math.max(h.at, s.presence.lastReplyAt ?? 0) >= QUEUE_LOST_AFTER_MS
  const over = s.handovers
    .filter(h => isSent(h) && !arrived.includes(h.deliveryId))
    .map(h => ({ h, turn: turnState(h, lines, host.now(), at.currentTurnId) }))
    .filter(({ h, turn }) => turn !== 'running' || isIdleSince(h))
  if (over.length === 0) return
  const queued = await host.queued(s)
  const lost: Handover[] = []
  for (const { h, turn } of over) {
    const isQueued = queued?.has(h.queuedId) ?? false
    const canStillBeTaken = isQueued && host.now() - h.at < HOOK_LIMIT_MS
    const canAskAgain = queued === null && turn === 'ended' && !isIdleSince(h)
    if (canStillBeTaken || canAskAgain) continue
    if (isQueued || promptsSince(h, lines).includes(h.text.trim())) await host.update(x => without(x, [h.deliveryId]))
    else if (queued !== null && turn === 'ended') lost.push(h)
    else await host.update(x => (isClaimed(x, h) ? withNotConfirmed(x, h) : x))
  }
  for (const h of lost) await sendAgain(host, h, lost)
}

function withNotConfirmed(s: SessionState, h: Handover): SessionState {
  return {
    ...without(s, [h.deliveryId]),
    lastActions: withUnconfirmed(s.lastActions, h.text, undefined, h.deliveryId),
    sent: s.sent.map(x => (x.deliveryId === h.deliveryId ? { ...x, phase: 'uncertain' as const, queuedId: null } : x)),
  }
}

/** Whether `h` is the newest message sent, beside the others in `lost`, and its row still waits for it. */
function isStillWanted(s: SessionState, h: Handover, lost: readonly Handover[]): boolean {
  const index = s.sent.findIndex(x => x.deliveryId === h.deliveryId)
  const isNewest = s.sent.slice(index + 1).every(x => lost.some(l => l.deliveryId === x.deliveryId))
  const isRowWaiting = Object.values(s.lastActions).some(
    a => a.delivery?.state === 'queued' && a.delivery.id === h.deliveryId,
  )

  return isNewest && (isRowWaiting || s.sent[index]?.row === null)
}

/** Queues a lost message again. The agent never read the inbox text beside it either, so its next prompt carries that. */
async function sendAgain(host: SettleHost, h: Handover, lost: readonly Handover[]): Promise<void> {
  let isSending = false
  const claimed = await host.update(s => {
    isSending = isClaimed(s, h) && isStillWanted(s, h, lost)
    if (!isClaimed(s, h)) return s
    const unconfirmed = withNotConfirmed(s, h)
    if (!isSending) return unconfirmed

    return compacted({
      ...unconfirmed,
      sent: unconfirmed.sent.map(x =>
        x.deliveryId === h.deliveryId ? { ...x, phase: 'attempting' as const, ...attemptRunner(host.commands) } : x,
      ),
    })
  })
  if (isSending) await recordDelivery(host, h.deliveryId, await host.queue(claimed, h.text))
}
