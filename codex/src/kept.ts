// The messages Inbox keeps for the agent itself. Codex starts a message in its own queue only once the chat is idle, and
// holds that queue after the person stops a turn. So while a turn runs, or after a stop, Inbox keeps what a press sends,
// and a hook gives it: beside a tool call, at the turn's end, or beside the next message the person types.

import type { Closed } from '../../types'
import { pressedEarlierLine } from '../../core/domain/inbox-text'
import { pressesOf } from '../../core/domain/kept-presses'
import { isPressedBefore } from '../../core/domain/presence'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import { withMessageWaiting } from '../../core/runtime/message-moves'
import { pressedBeforeRefused } from '../../core/runtime/pressed-before-typed'
import { saveDeliveryOutcome } from '../../core/runtime/remote-command-state'
import { attemptRunner, recordDelivery } from '../../core/runtime/session-presses'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { isReplyAction } from '../../core/domain/presses'
import { sendsWithId, withRewrite } from '../../core/view/press-reducer'
import { prRowOf } from '../../core/view/pr-rows'
import { isHeldSend } from '../../core/view/pressed'
import { hasMissedPrompt, heardState } from './core'
import { answeredAgain, dialogAnswersOf } from './dialog-reply'
import type { SessionState } from './state'
import { handedOverText } from './texts'

type Sent = SessionState['sent'][number]
export type KeptSend = Sent & { deliveryId: string }

/**
 * The most a hook gives the agent, in bytes. Codex saves hook text over about 2,500 tokens to a file and shows the
 * agent only its start and end.
 */
export const GIVEN_BYTES = 8_000

/** How long a send whose fate the inbox does not know may still reach Codex's queue. `queueMessage` gives up at half. */
const SEND_LANDS_WITHIN_MS = 30_000

const REPLACED = 'you changed this answer before Codex read it.'
const STOPPED_BEFORE_READ = 'you stopped Codex before it could read this. Send it again once Codex is working.'

/** Whether Codex runs the inbox's hooks in this chat. Without them, only Codex's own queue reaches the agent. */
const hasHooks = (s: SessionState) => s.hooksTrust === undefined && heardState(s.heard) !== 'none'

/**
 * Whether a hook can give the agent `message`. An answer to an open dialog closes it only as the person's own message,
 * and a long message would reach the agent cut.
 */
const canBeGiven = (message: string) =>
  dialogAnswersOf(message).length === 0 && Buffer.byteLength(handedOverText('', message)) <= GIVEN_BYTES

const isKept = (s: SessionState, x: Sent): x is KeptSend =>
  x.deliveryId !== null && (s.kept?.includes(x.deliveryId) ?? false)

const pressedAtOf = (x: Sent) => x.pressedAt ?? x.at

/** `text`, which the person pressed before the last message they typed, with the line that says so. */
export function withEarlierLine(text: string): string {
  const line = pressedEarlierLine(1)

  return text.endsWith(line) ? text : `${text}\n${line}`
}

/** Whether `x` answers a question. A reply typed on a question names no press. */
function isAnswer(s: SessionState, x: Sent): boolean {
  const isAsked = (item: { id: string; kind: string } | undefined) => item?.id === x.row && item?.kind === 'question'
  const isTyped = x.press === null && (s.ledger.items.some(isAsked) || s.ledger.closed.some(c => isAsked(c.item)))

  return isTyped || x.press?.action === 'answer' || isReplyAction(x.press?.action)
}

/**
 * Whether the person answered the row of answer `x` again. `x` then never goes to the agent alone: it goes in one message
 * with the later answer. While Cancel can take the later one back, the row still holds `x`.
 */
function isAnsweredAgain(s: SessionState, x: Sent): boolean {
  const last = x.row === null ? undefined : s.lastActions[x.row]
  const isLastAnswer = last?.action === 'answer' || isReplyAction(last?.action)
  if (!last || !isLastAnswer || last.at < pressedAtOf(x) || !isAnswer(s, x)) return false
  const deliveries = Object.values(s.lastActions).flatMap(({ delivery, earlierSends = [] }) => [
    delivery,
    ...earlierSends.map(send => send.delivery),
  ])

  return !deliveries.some(d => d !== undefined && 'id' in d && d.id === x.deliveryId)
}

const isRowHeld = (s: SessionState, x: Sent) => x.row !== null && isHeldSend(s.lastActions[x.row])

/** Whether the later answer on the row of `x` is still held for Cancel, or its send has yet to reach `keepIfWaiting`. */
const isLaterOnItsWay = (s: SessionState, x: Sent) =>
  isRowHeld(s, x) || s.sent.some(y => y.row === x.row && y.phase === 'attempting')

/** `s` without the kept answers whose later one was refused before it could join them, and those answers. */
function withoutReplaced(s: SessionState): { session: SessionState; replaced: KeptSend[] } {
  const replaced = s.sent.filter(x => isKept(s, x)).filter(x => isAnsweredAgain(s, x) && !isLaterOnItsWay(s, x))

  return { session: withoutSent(s, replaced), replaced }
}

/**
 * `s` with message `deliveryId` holding the kept answers the person gave on its row before it, in the order pressed, and
 * its text then, or null when there are none. A row that closed with an earlier answer closes with this one instead, so
 * Cancel opens the row again.
 */
function withEarlierJoined(s: SessionState, deliveryId: string): { session: SessionState; text: string | null } {
  const own = s.sent.find(x => x.deliveryId === deliveryId)
  const earlier = s.sent
    .filter(x => isKept(s, x))
    .filter(x => x.deliveryId !== deliveryId && x.row === own?.row && isAnsweredAgain(s, x))
    .toSorted((a, b) => pressedAtOf(a) - pressedAtOf(b))
  if (!own || own.row === null || earlier.length === 0) return { session: s, text: null }
  const { row } = own
  const isBeforeTyped = (x: Sent) => !!s.presence.typedTime && isPressedBefore(s.presence.typedTime, pressedAtOf(x))
  const textOf = (x: Sent) => (isBeforeTyped(x) && !isBeforeTyped(own) ? withEarlierLine(x.text) : x.text)
  const text = [...earlier.map(textOf), own.text].reduce(answeredAgain)
  const last = s.lastActions[row]
  const isClosedEarlier = (c: Closed) => c.how === 'answered' && earlier.some(x => x.deliveryId === c.answerMessage?.id)
  const closed = s.ledger.closed.map(c =>
    c.id === row && isClosedEarlier(c) && last?.reply !== undefined
      ? { ...c, outcome: last.reply, at: last.at, answerMessage: { id: deliveryId } }
      : c,
  )
  const commandIds = [...earlier, own].flatMap(x => x.commandIds ?? [])
  const session = {
    ...withoutSent(s, earlier),
    ledger: { ...s.ledger, closed },
    lastActions: withRewrite(s.lastActions, [row], pressedAtOf(own), own.text, text, deliveryId),
  }

  return {
    session: {
      ...session,
      sent: session.sent.map(x => (x.deliveryId === deliveryId ? { ...x, text, commandIds } : x)),
    },
    text,
  }
}

async function noteReplaced(host: Pick<KeptHost, 'commands'>, replaced: readonly KeptSend[]): Promise<void> {
  for (const x of replaced) {
    const carried = { ids: x.commandIds ?? [], arrived: false }
    await saveDeliveryOutcome(host.commands, carried, x.deliveryId, { state: 'rejected', reason: REPLACED })
  }
}

/** Takes out the kept answers a later one replaced for good. */
export async function dropReplaced(host: Pick<KeptHost, 'update' | 'commands'>): Promise<void> {
  let replaced: KeptSend[] = []
  await host.update(s => {
    const without = withoutReplaced(s)
    replaced = without.replaced

    return without.session
  })
  await noteReplaced(host, replaced)
}

/** Whether anything the person pressed still waits to reach the agent through Inbox. */
export const hasWaiting = (s: SessionState): boolean =>
  (s.kept?.length ?? 0) > 0 || Object.values(s.lastActions).some(isHeldSend)

/** Whether a stop still counts once another turn runs: what waits for the person's next message waits on. */
export const isStopKept = (s: SessionState): boolean => s.stopped === true && hasHooks(s) && hasWaiting(s)

/** Whether a hook gave the agent `x` and nothing has shown yet that it arrived. */
const isGiven = (s: SessionState, x: Sent) => s.handovers?.some(h => h.deliveryId === x.deliveryId) ?? false

/** Whether Codex's queue holds `x`, as far as the inbox knows. */
const isInCodexQueue = (s: SessionState, x: Sent) =>
  x.phase === 'accepted' &&
  x.deliveryId !== null &&
  !isKept(s, x) &&
  !isGiven(s, x) &&
  sendsWithId(s.lastActions, x.deliveryId).some(({ row }) =>
    pressesOf(s.lastActions[row]).some(({ delivery }) => delivery?.state === 'queued'),
  )

/** The messages Codex's queue holds or is about to, which the agent reads after a prompt typed now. */
export const sentToCodexQueue = (s: SessionState): Sent[] =>
  s.sent.filter(x => (x.phase === 'attempting' && !isKept(s, x)) || isInCodexQueue(s, x))

/** Whether the agent has yet to read a message sent before `deliveryId`, so that one has to wait behind it. */
const isBehindAnother = (s: SessionState, deliveryId?: string) =>
  s.sent.some(x => x.deliveryId !== deliveryId && (isKept(s, x) || x.phase === 'attempting' || isInCodexQueue(s, x)))

/**
 * What a message a press sends waits for, as `HeldWaits.waitsFor` says. When a turn after a stop ran no prompt hook, no
 * hook may ever give the message, so it waits for nothing and is refused.
 */
export function waitsFor(s: SessionState, message: string, deliveryId?: string): 'turn' | 'message' | null {
  if (!hasHooks(s)) return null
  if (s.stopped) return canBeGiven(message) && !hasMissedPrompt(s.heard) ? 'message' : null

  return s.presence.isTurnRunning || isBehindAnother(s, deliveryId) ? 'turn' : null
}

export type KeptHost = {
  now: () => number
  read: () => Promise<SessionState>
  update: (change: (s: SessionState) => SessionState | Promise<SessionState>) => Promise<SessionState>
  commands?: CommandStore
}

/**
 * Keeps message `deliveryId` when it has to wait, and gives the outcome of its send. Null when it can go to Codex's
 * queue now. After a stop that queue would run it after the person's next message, so one no hook can give is refused.
 * The earlier answers on its row join it in the same save.
 */
export async function keepIfWaiting(
  host: Pick<KeptHost, 'update' | 'commands'>,
  message: string,
  deliveryId: string,
): Promise<SendOutcome | null> {
  let outcome: SendOutcome | null = null
  let replaced: KeptSend[] = []
  await host.update(saved => {
    outcome = null
    const without = withoutReplaced(saved)
    const joined = withEarlierJoined(without.session, deliveryId)
    replaced = without.replaced
    const s = joined.session
    const hasJoined = joined.text !== null && !s.stopped
    if (hasJoined || waitsFor(s, joined.text ?? message, deliveryId) !== null) {
      outcome = { state: 'accepted', queuedId: null }

      return {
        ...s,
        kept: [...(s.kept ?? []), deliveryId],
        sent: s.sent.map(x => (x.deliveryId === deliveryId ? { ...x, phase: 'accepted' as const } : x)),
      }
    }
    if (s.stopped) outcome = { state: 'rejected', reason: STOPPED_BEFORE_READ }

    return s
  })
  await noteReplaced(host, replaced)

  return outcome
}

const isOnItsWay = (x: Sent, now: number) =>
  x.phase === 'attempting' || (x.phase === 'uncertain' && now - x.at < SEND_LANDS_WITHIN_MS)

const keptUntil = (s: SessionState, waits: (x: Sent) => boolean): KeptSend[] => {
  const sent = s.sent.toSorted((a, b) => pressedAtOf(a) - pressedAtOf(b))
  const waitsForLater = (x: Sent) => isKept(s, x) && isAnsweredAgain(s, x) && isLaterOnItsWay(s, x)
  const stop = sent.findIndex(x => waits(x) || waitsForLater(x))

  return (stop < 0 ? sent : sent.slice(0, stop)).filter(x => isKept(s, x)).filter(x => !isAnsweredAgain(s, x))
}

/** The rows whose answer is held for Cancel while an earlier one on the row is kept. */
export const rowsAnsweredAgain = (s: SessionState): string[] =>
  s.sent.flatMap(x => (x.row !== null && isKept(s, x) && isRowHeld(s, x) && isAnsweredAgain(s, x) ? [x.row] : []))

/**
 * The kept messages that can go now, in the order pressed. They stop at one the agent may still get another way, and at
 * one that Cancel can still change what goes before: a later reply on its row, or an older press on another row.
 */
export function readyMessages(s: SessionState, now: number): KeptSend[] {
  const held = Object.values(s.lastActions).flatMap(({ at, delivery }) =>
    delivery?.state === 'held' && !delivery.waitsForMessage ? [{ at, until: delivery.until }] : [],
  )
  // Answers held together go out only once the last one's Cancel is over.
  const sentBy = Math.max(...held.map(h => h.until)) + SEND_LANDS_WITHIN_MS
  const isOlderHeld = (x: Sent) => now < sentBy && held.some(h => h.at < pressedAtOf(x))
  const waitsForCancel = (x: Sent) => isKept(s, x) && (isRowHeld(s, x) || isOlderHeld(x))

  return keptUntil(s, x => isOnItsWay(x, now) || isInCodexQueue(s, x) || waitsForCancel(x))
}

/** The kept messages that go beside a prompt typed after them, in the order pressed. */
export const readyBesideTyped = (s: SessionState, now: number): KeptSend[] => keptUntil(s, x => isOnItsWay(x, now))

/** The messages of `ready` that a hook can give in `room` bytes, up to the first that cannot go or does not fit. */
export function givableMessages(ready: readonly KeptSend[], room = GIVEN_BYTES): KeptSend[] {
  let bytes = 0
  const stop = ready.findIndex(x => {
    bytes += Buffer.byteLength(handedOverText(x.deliveryId, x.text))

    return bytes > room || !canBeGiven(x.text)
  })

  return stop < 0 ? [...ready] : ready.slice(0, stop)
}

/** `s` without the messages `gone`, which no one sends any more. */
function withoutSent(s: SessionState, gone: readonly KeptSend[]): SessionState {
  if (gone.length === 0) return s
  const ids = gone.map(x => x.deliveryId)

  return { ...withoutKept(s, ids), sent: s.sent.filter(x => x.deliveryId === null || !ids.includes(x.deliveryId)) }
}

export const withoutKept = (s: SessionState, deliveryIds: readonly string[]): SessionState => ({
  ...s,
  kept: s.kept?.filter(id => !deliveryIds.includes(id)),
})

/**
 * Sends the oldest kept message through Codex's queue once no turn runs, unless the person stopped the last one. A hook
 * gives the rest beside it.
 */
export async function queueKept(
  host: KeptHost & { queue: (s: SessionState, message: string) => Promise<SendOutcome> },
): Promise<void> {
  const nextOf = (s: SessionState) => {
    const isIdle = !s.presence.isTurnRunning && !s.stopped

    return isIdle ? readyMessages(s, host.now())[0] : undefined
  }
  if (!nextOf(await host.read())) return
  let next: KeptSend | undefined
  const sending = await host.update(s => {
    next = nextOf(s)
    if (!next) return s
    const { deliveryId } = next

    return {
      ...withoutKept(s, [deliveryId]),
      sent: s.sent.map(x =>
        x.deliveryId === deliveryId ? { ...x, phase: 'attempting' as const, ...attemptRunner(host.commands) } : x,
      ),
    }
  })
  if (!next) return
  const outcome = await host.queue(sending, next.text)
  if (outcome.state === 'accepted') await recordDelivery(host, next.deliveryId, outcome)
  else if (outcome.state === 'rejected') await pressedBeforeRefused(host, next.deliveryId, outcome.reason)
  else await notConfirmed(host, next.deliveryId, outcome.reason)
}

/** Marks message `deliveryId` as one that may or may not have reached the agent, so its row says so. */
export const notConfirmed = (
  host: Pick<KeptHost, 'update' | 'commands'>,
  deliveryId: string,
  reason: string,
): Promise<void> => recordDelivery<SessionState>(host, deliveryId, { state: 'unconfirmed', reason })

/**
 * The session with each kept message back on its row as held for the person's next message, so its row says that and
 * Cancel can take it back. One whose row has a later press stays kept. Of those on several rows, only a PR press does.
 */
function withKeptHeld(s: SessionState): SessionState {
  const back = s.sent.flatMap(x => {
    if (!isKept(s, x) || !canBeGiven(x.text)) return []
    const rows = sendsWithId(s.lastActions, x.deliveryId).map(({ row }) => row)
    const isRowsOwn = rows.every(row => {
      const delivery = s.lastActions[row]?.delivery

      return delivery?.state === 'queued' && delivery.id === x.deliveryId
    })
    const isOnePress = rows.length === 1 || (rows.length > 1 && rows.every(row => prRowOf(row) !== null))
    if (!isOnePress || !isRowsOwn) return []
    const held = rows.map(row => {
      const previous = x.held?.find(h => h.row === row)?.delivery.previous

      return {
        row,
        delivery: {
          state: 'held' as const,
          message: x.text,
          until: x.at,
          by: x.press,
          ...(previous && { previous }),
        },
      }
    })

    return [{ deliveryId: x.deliveryId, held }]
  })
  const waiting = back.reduce(
    (acc, { deliveryId, held }) => withMessageWaiting(acc, deliveryId, STOPPED_BEFORE_READ, held),
    s,
  )
  const ids = back.map(b => b.deliveryId)

  return back.length === 0 ? s : withoutKept(waiting, ids)
}

/** After a stop, holds each kept message for the person's next one, and refuses the ones no hook can give. */
export async function holdKept(host: KeptHost): Promise<void> {
  await dropReplaced(host)
  const s = await host.update(x => (x.stopped && !hasMissedPrompt(x.heard) ? withKeptHeld(x) : x))
  if (s.stopped) await refuseKept(host, s, x => (waitsFor(s, x.text) === null ? STOPPED_BEFORE_READ : null))
}

/** Refuses each kept message too long for a hook, since Codex's queue would give it after the person's newer message. */
export const refuseLong = async (host: KeptHost): Promise<void> =>
  refuseKept(host, await host.read(), x => (canBeGiven(x.text) ? null : STOPPED_BEFORE_READ))

/** Refuses each kept message of `s` that `whyNot` gives a reason for, and its rows say it. */
export async function refuseKept(
  host: Pick<KeptHost, 'read' | 'update' | 'commands'>,
  s: SessionState,
  whyNot: (x: KeptSend) => string | null,
): Promise<void> {
  for (const x of s.sent.filter(sent => isKept(s, sent))) {
    const reason = whyNot(x)
    if (reason === null) continue
    await pressedBeforeRefused(host, x.deliveryId, reason)
    await host.update(saved => withoutKept(saved, [x.deliveryId]))
  }
}
