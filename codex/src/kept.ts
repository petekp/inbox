// The messages Inbox keeps for the agent itself. Codex starts a message in its own queue only once the chat is idle, and
// holds that queue after the person stops a turn. So while a turn runs, or after a stop, Inbox keeps what a press sends,
// and a hook gives it: beside a tool call, at the turn's end, or beside the next message the person types.

import type { CommandStore } from '../../core/runtime/remote-command-state'
import { pressedBeforeRefused } from '../../core/runtime/pressed-before-typed'
import { attemptRunner, recordDelivery } from '../../core/runtime/session-presses'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { sendsWithId, withUnconfirmed } from '../../core/view/press-reducer'
import { isHeldSend } from '../../core/view/pressed'
import { heardState } from './core'
import { dialogAnswersOf } from './dialog-reply'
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

const STOPPED_BEFORE_READ = 'you stopped Codex before it could read this. Send it again once Codex is working.'

/** Whether Codex runs the inbox's hooks in this chat. Without them, only Codex's own queue reaches the agent. */
export const hasHooks = (s: SessionState) => s.hooksTrust === undefined && heardState(s.heard) !== 'none'

/**
 * Whether a hook can give the agent `message`. An answer to an open dialog closes it only as the person's own message,
 * and a long message would reach the agent cut.
 */
const canBeGiven = (message: string) =>
  dialogAnswersOf(message).length === 0 && Buffer.byteLength(handedOverText('', message)) <= GIVEN_BYTES

const isKept = (s: SessionState, x: Sent): x is KeptSend =>
  x.deliveryId !== null && (s.kept?.includes(x.deliveryId) ?? false)

/** Whether a hook gave the agent `x` and nothing has shown yet that it arrived. */
const isGiven = (s: SessionState, x: Sent) =>
  x.deliveryId !== null &&
  ((s.handovers?.some(h => h.deliveryId === x.deliveryId) ?? false) ||
    (s.besidePrompt?.deliveryIds.includes(x.deliveryId) ?? false))

/** Whether Codex's queue holds `x`, as far as the inbox knows. */
const isInCodexQueue = (s: SessionState, x: Sent) =>
  x.phase === 'accepted' &&
  x.deliveryId !== null &&
  !isKept(s, x) &&
  !isGiven(s, x) &&
  sendsWithId(s.lastActions, x.deliveryId).some(({ row }) => s.lastActions[row]?.delivery?.state === 'queued')

/** The messages Codex's queue holds or is about to, which the agent reads after a prompt typed now. */
export const sentToCodexQueue = (s: SessionState): Sent[] =>
  s.sent.filter(x => (x.phase === 'attempting' && !isKept(s, x)) || isInCodexQueue(s, x))

/** Whether the agent has yet to read a message sent before `deliveryId`, so that one has to wait behind it. */
const isBehindAnother = (s: SessionState, deliveryId?: string) =>
  s.sent.some(x => x.deliveryId !== deliveryId && (isKept(s, x) || x.phase === 'attempting' || isInCodexQueue(s, x)))

/** What a message a press sends waits for, as `HeldWaits.waitsFor` says. */
export function waitsFor(s: SessionState, message: string, deliveryId?: string): 'turn' | 'message' | null {
  if (!hasHooks(s)) return null
  if (s.stopped) return canBeGiven(message) ? 'message' : null

  return s.presence.isTurnRunning || isBehindAnother(s, deliveryId) ? 'turn' : null
}

type KeptHost = {
  now: () => number
  read: () => Promise<SessionState>
  update: (change: (s: SessionState) => SessionState | Promise<SessionState>) => Promise<SessionState>
  commands?: CommandStore
}

/**
 * Keeps message `deliveryId` when it has to wait, and gives the outcome of its send. Null when it can go to Codex's
 * queue now. After a stop that queue would run it after the person's next message, so one no hook can give is refused.
 */
export async function keepIfWaiting(
  host: Pick<KeptHost, 'update'>,
  message: string,
  deliveryId: string,
): Promise<SendOutcome | null> {
  let outcome: SendOutcome | null = null
  await host.update(s => {
    outcome = null
    if (waitsFor(s, message, deliveryId) !== null) {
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

  return outcome
}

const isOnItsWay = (x: Sent, now: number) =>
  x.phase === 'attempting' || (x.phase === 'uncertain' && now - x.at < SEND_LANDS_WITHIN_MS)

const keptUntil = (s: SessionState, waits: (x: Sent) => boolean): KeptSend[] => {
  const stop = s.sent.findIndex(waits)

  return (stop < 0 ? s.sent : s.sent.slice(0, stop)).filter(x => isKept(s, x))
}

/**
 * The kept messages that can go now, oldest first. They stop at one the agent may still get another way, and at one
 * whose row has a later reply that Cancel can still take back, since that reply may change it, as "No" does after "Yes".
 */
export function readyMessages(s: SessionState, now: number): KeptSend[] {
  const hasHeldReply = (x: Sent) => isKept(s, x) && x.row !== null && isHeldSend(s.lastActions[x.row])

  return keptUntil(s, x => isOnItsWay(x, now) || isInCodexQueue(s, x) || hasHeldReply(x))
}

/** The kept messages that go beside a prompt typed after them, oldest first. The held replies on their rows go with them. */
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
): Promise<void> =>
  recordDelivery<SessionState>(host, deliveryId, { state: 'unconfirmed', reason }, s => {
    const text = s.sent.find(x => x.deliveryId === deliveryId)?.text

    return text === undefined ? s : { ...s, lastActions: withUnconfirmed(s.lastActions, text, undefined, deliveryId) }
  })

/**
 * The session with each kept message back on its row as held for the person's next message, so its row says that and
 * Cancel can take it back. One whose row has a later press stays kept.
 */
function withKeptHeld(s: SessionState): SessionState {
  const back = s.sent.flatMap(x => {
    if (!isKept(s, x) || !canBeGiven(x.text)) return []
    const [send, ...others] = sendsWithId(s.lastActions, x.deliveryId)
    const last = send && s.lastActions[send.row]
    const isRowsOwn = last?.delivery?.state === 'queued' && last.delivery.id === x.deliveryId
    if (!send || others.length > 0 || !isRowsOwn) return []
    const delivery = {
      state: 'held' as const,
      message: x.text,
      until: x.at,
      by: x.press,
      waitsForMessage: true as const,
    }

    return [{ deliveryId: x.deliveryId, row: send.row, last: { ...last, delivery } }]
  })
  if (back.length === 0) return s
  const ids = back.map(b => b.deliveryId)

  return {
    ...withoutKept(s, ids),
    lastActions: { ...s.lastActions, ...Object.fromEntries(back.map(b => [b.row, b.last])) },
    sent: s.sent.filter(x => x.deliveryId === null || !ids.includes(x.deliveryId)),
  }
}

/** After a stop, holds each kept message for the person's next one, and refuses the ones no hook can give. */
export async function holdKept(host: KeptHost): Promise<void> {
  const s = await host.update(x => (x.stopped ? withKeptHeld(x) : x))
  if (!s.stopped) return
  const refused = s.sent.filter(x => isKept(s, x) && !canBeGiven(x.text))
  for (const { deliveryId } of refused) {
    if (deliveryId === null) continue
    await pressedBeforeRefused(host, deliveryId, STOPPED_BEFORE_READ)
    await host.update(x => withoutKept(x, [deliveryId]))
  }
}
