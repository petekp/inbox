// Hands a message a press queued to the agent while its turn runs. Codex starts a queued message only once the chat is
// idle, so the hook that runs after a tool call takes the message out of the queue and gives it to the agent beside
// the call's result. The chat's log shows whether the agent got it, by the press's id. A turn that ended without it
// queues the message again.

import type { DelegateRead } from '../../core/remote/hc-terminals'
import { markArrived } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import { attemptRunner, recordDelivery } from '../../core/runtime/session-presses'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { compacted, recordPrompt, startTurn } from '../../core/runtime/session-turns'
import { withArrival, withUnconfirmed } from '../../core/view/press-reducer'
import { isTabOpen } from './core'
import { dialogAnswersOf } from './dialog-reply'
import { contentText, jsonRecord, record, textOf } from './rollout-rows'
import { turnEventOf } from './rollout-turns'
import type { Handover, SessionState } from './state'
import { CODEX, handedOverText, handedOverTag } from './texts'

type Sent = SessionState['sent'][number]
type QueuedSend = Sent & { deliveryId: string; queuedId: string }

/** Codex saves hook text over about 2,500 tokens to a file and shows the agent only a part of it. */
const HANDED_OVER_CHARS = 8_000
const MESSAGE_CHARS = 5_000

/** How long after a turn's end Codex may still be starting a queued message, whose prompt no log shows yet. */
export const QUEUE_START_MS = 3_000

/**
 * The messages a hook may hand over, in the order they were queued. They stop at the first one that has to arrive as
 * the person's own message: an answer to an open dialog, which closes the dialog only that way, or one too long for a
 * hook.
 */
export function waitingMessages(s: SessionState): QueuedSend[] {
  const queued = s.sent.filter(
    (x): x is QueuedSend =>
      x.phase === 'accepted' &&
      x.queuedId !== null &&
      x.deliveryId !== null &&
      !s.handovers?.some(h => h.deliveryId === x.deliveryId),
  )
  const stop = queued.findIndex(x => x.text.length > MESSAGE_CHARS || dialogAnswersOf(x.text).length > 0)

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

/**
 * Takes the waiting messages out of Codex's queue and gives what the agent reads beside its tool call, or null when
 * nothing waits. Each message is saved as being handed over first, so a hook that dies in between loses none.
 */
export async function handOver(
  host: HandoverHost,
  turnId: string,
  take: (s: SessionState, queuedIds: string[]) => Promise<ReadonlyMap<string, boolean>>,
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
  const [taken, delegate] = await Promise.all([
    take(
      claimed,
      claims.map(c => c.queuedId),
    ),
    readDelegate(),
  ])
  const handed = claims.filter(c => taken.get(c.queuedId) === true)
  const gone = claims.filter(c => taken.get(c.queuedId) === false)
  if (handed.length === 0 && gone.length === 0) return null
  let text = ''
  await host.update(s => {
    const left = without(
      s,
      gone.map(c => c.deliveryId),
    )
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
    const fits = whole.length <= HANDED_OVER_CHARS
    text = fits ? whole : messages.join('\n\n')

    return fits ? waiting : { ...waiting, told: s.told }
  })

  return handed.length === 0 ? null : text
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

type Ended = 'running' | 'ended' | 'unknown'

/**
 * Whether the turn a message was handed over in ended, as `lines` show it. `currentTurnId` is the turn whose prompt
 * hook asks, so every other turn is over. Without it, the log must show the end, with no turn started since, and
 * Codex must have had time to start what it still held in its queue. It is unknown when the lines start after the
 * handover, since the message may stand before them.
 */
function turnEnd(h: Handover, lines: readonly string[], now: number, currentTurnId: string | undefined): Ended {
  const timeOf = (line: string) => Date.parse(textOf(jsonRecord(line).timestamp))
  const isOver = currentTurnId !== undefined && currentTurnId !== h.turnId
  const newestLine = lines.findLast(line => turnEventOf(line) !== null)
  const newest = newestLine === undefined ? null : turnEventOf(newestLine)
  const hasSettled =
    newestLine !== undefined && newest?.kind !== 'started' && now - timeOf(newestLine) >= QUEUE_START_MS
  if (!isOver && !hasSettled) return 'running'
  const first = lines.find(line => !Number.isNaN(timeOf(line)))

  return first !== undefined && timeOf(first) <= h.at ? 'ended' : 'unknown'
}

function isSavedAsPrompt(h: Handover, lines: readonly string[]): boolean {
  return lines.some(line => {
    if (!line.includes('"user"')) return false
    const row = jsonRecord(line)
    const p = record(row.payload)
    const isPrompt = row.type === 'response_item' && p.type === 'message' && p.role === 'user'

    return isPrompt && Date.parse(textOf(row.timestamp)) >= h.at && contentText(p.content).trim() === h.text.trim()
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
 * Settles each handed-over message by the chat's log. One the log holds has arrived. One that a turn ended without is
 * queued again, unless Codex still has it. One the log cannot tell reads not confirmed, so the person can send it
 * again. With `onlyArrivals`, as while the turn runs, nothing is queued again.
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
  const left = s.handovers.filter(h => isSent(h) && !arrived.includes(h.deliveryId))
  const ends = left.map(h => ({ h, end: turnEnd(h, lines, host.now(), at.currentTurnId) }))
  const unknown = ends.filter(x => x.end === 'unknown').map(x => x.h)
  if (unknown.length > 0) await host.update(x => unknown.reduce(withNotConfirmed, x))
  const lost = ends.filter(x => x.end === 'ended').map(x => x.h)
  if (lost.length === 0) return
  const queued = await host.queued(s)
  if (queued === null) return
  for (const h of lost) {
    if (queued.has(h.queuedId) || isSavedAsPrompt(h, lines)) await host.update(x => without(x, [h.deliveryId]))
    else await sendAgain(host, h)
  }
}

function withNotConfirmed(s: SessionState, h: Handover): SessionState {
  return {
    ...without(s, [h.deliveryId]),
    lastActions: withUnconfirmed(s.lastActions, h.text, undefined, h.deliveryId),
    sent: s.sent.map(x => (x.deliveryId === h.deliveryId ? { ...x, phase: 'uncertain' as const, queuedId: null } : x)),
  }
}

/** Queues a lost message again. The agent never read the inbox text beside it either, so its next prompt carries that. */
async function sendAgain(host: SettleHost, h: Handover): Promise<void> {
  let isClaimed = false
  const claimed = await host.update(s => {
    isClaimed = s.handovers?.some(x => x.deliveryId === h.deliveryId) ?? false
    if (!isClaimed) return s
    const attempting = withNotConfirmed(s, h)

    return compacted({
      ...attempting,
      sent: attempting.sent.map(x =>
        x.deliveryId === h.deliveryId ? { ...x, phase: 'attempting' as const, ...attemptRunner(host.commands) } : x,
      ),
    })
  })
  if (!isClaimed) return
  await recordDelivery(host, h.deliveryId, await host.queue(claimed, h.text))
}
