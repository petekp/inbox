// Keeps an earlier reply out of a turn while the person can still cancel the reply that changes it. The press that sends
// the new reply takes the earlier message out of Codex's queue, which would otherwise start a turn for it as soon as the
// chat is idle. Cancel queues it again. When the new reply leaves, one message carries both, the earlier one first.

import type { CommandStore } from '../../core/runtime/remote-command-state'
import { attemptRunner, recordDelivery } from '../../core/runtime/session-presses'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { sendsWithId, withDeliveries, withUnconfirmed } from '../../core/view/press-reducer'
import { isHeldSend } from '../../core/view/pressed'
import type { Delivery, LastAction } from '../../types'
import { dialogAnswersOf } from './dialog-reply'
import { promptsSince } from './handover'
import type { TakeOutcome } from './message-queue'
import { jsonRecord, textOf } from './rollout-rows'
import { turnEventOf } from './rollout-turns'
import type { SessionState, TakenBack } from './state'

type Sent = SessionState['sent'][number]

/** How long the server that took a press may still be taking its earlier message out. Another server then does it. */
export const TAKE_LIMIT_MS = 15_000

type TakenBackHost = {
  now: () => number
  read: () => Promise<SessionState>
  update: (change: (s: SessionState) => SessionState | Promise<SessionState>) => Promise<SessionState>
  commands?: CommandStore
  /** The id of this server, which the records of its own presses carry. */
  owner: string
  /** Takes messages out of Codex's queue, wherever they stand there. Null when Codex did not say what it holds. */
  take: (s: SessionState, messages: readonly Taken[]) => Promise<ReadonlyMap<string, TakeOutcome> | null>
  /** The end of the chat's log, as lines. */
  lines: (s: SessionState) => Promise<string[]>
  /** The ids in Codex's queue, or null when Codex cannot say. */
  queued: (s: SessionState) => Promise<ReadonlySet<string> | null>
  queue: (s: SessionState, message: string) => Promise<SendOutcome>
}

type Taken = { queuedId: string; text: string }

const isTalk = ({ press }: Sent) => press?.action === 'explain' || press?.action === 'compare'

/** The ids of the messages row action `last` sent that are not known to have arrived. */
const openIdsOf = (last: LastAction | undefined): string[] =>
  [last?.delivery, ...(last?.earlierSends ?? []).map(s => s.delivery)].flatMap(d =>
    (d?.state === 'queued' || d?.state === 'unconfirmed') && d.id !== undefined ? [d.id] : [],
  )

/**
 * `after`, a change made to `before`, with a record of each earlier message on a row whose new reply it holds, and with
 * the records of a reply it cancelled marked. Saved with the press itself, so no message leaves the queue unrecorded.
 */
export function withEarlierReplies(
  before: SessionState,
  after: SessionState,
  now: number,
  owner: string,
): SessionState {
  if (after.lastActions === before.lastActions) return after
  const isCancelled = (r: TakenBack) => {
    const was = before.lastActions[r.row]

    return isHeldSend(was) && was?.at === r.replyAt && after.lastActions[r.row]?.at !== r.replyAt
  }
  const isNewReply = (row: string) => {
    const [was, reply] = [before.lastActions[row], after.lastActions[row]]

    return isHeldSend(reply) && !(isHeldSend(was) && was?.at === reply?.at)
  }
  const kept = (after.takenBack ?? []).map(r => {
    if (isCancelled(r)) return { ...r, isCancelled: true }
    const reply = after.lastActions[r.row]

    // The person cancelled one reply and sent another before the earlier message was back in the queue.
    return r.isCancelled && reply && isNewReply(r.row) ? { ...r, isCancelled: false, replyAt: reply.at } : r
  })
  const found = Object.entries(after.lastActions).flatMap(([row, reply]) => {
    if (!isNewReply(row)) return []
    const last = before.lastActions[row]
    const open = openIdsOf(last)
    const record = (sent: Sent, state: TakenBack['state']): TakenBack => {
      return { row, replyAt: reply.at, sent, last: last ?? null, at: now, state, owner }
    }
    const isClaimed = (x: Sent) => after.handovers?.some(h => h.deliveryId === x.deliveryId) ?? false
    const inQueue = after.sent.flatMap(x => {
      const isWaiting = x.phase === 'attempting' || (x.phase === 'accepted' && x.queuedId !== null)
      const isEarlier = x.deliveryId !== null && (open.includes(x.deliveryId) || (x.row === row && isWaiting))
      if (!isEarlier || isTalk(x)) return []

      return [record(x, isWaiting && !isClaimed(x) ? 'taking' : 'missed')]
    })
    const outOfQueue = kept.filter(r => r.row !== row && r.state === 'taken' && open.includes(r.sent.deliveryId ?? ''))

    return [...inQueue, ...outOfQueue.map(r => record(r.sent, 'taken'))]
  })
  const missed = found.filter(r => r.state === 'missed')
  if (kept.length + found.length === 0) return after

  return missed.reduce(withEarlierMaybeRead, { ...after, takenBack: [...kept, ...found] })
}

/** The session with the reply that changes `r` saying that the earlier one may already have reached the agent. */
function withEarlierMaybeRead(s: SessionState, r: TakenBack): SessionState {
  const last = s.lastActions[r.row]
  if (last?.at !== r.replyAt) return s

  return { ...s, lastActions: { ...s.lastActions, [r.row]: { ...last, mayFollowEarlier: true } } }
}

const withoutRecords = (s: SessionState, isGone: (r: TakenBack) => boolean | undefined): SessionState => ({
  ...s,
  takenBack: s.takenBack?.filter(r => !isGone(r)),
})

const NEVER_SENT = 'its message left Codex’s queue when another answer in it changed.'

/** The session with each row that still waits for a taken message of `records` reading Not sent, since none will come. */
function withNeverSent(s: SessionState, records: readonly TakenBack[]): SessionState {
  const ids = records.flatMap(r => (r.state === 'taken' && r.sent.deliveryId ? [r.sent.deliveryId] : []))

  return ids.length === 0
    ? s
    : { ...s, lastActions: withDeliveryOf(s.lastActions, ids, () => ({ state: 'failed', reason: NEVER_SENT })) }
}

/** `lastActions` with `change` applied to each delivery on its way whose id is one of `ids`. */
const withDeliveryOf = (
  lastActions: SessionState['lastActions'],
  ids: readonly string[],
  change: () => Delivery,
): SessionState['lastActions'] =>
  Object.fromEntries(
    Object.entries(lastActions).map(([row, last]) => [
      row,
      withDeliveries(last, ({ delivery }) =>
        (delivery.state === 'queued' || delivery.state === 'unconfirmed') && ids.includes(delivery.id ?? '')
          ? change()
          : delivery,
      ),
    ]),
  )

const isSameMessage = (r: TakenBack, other: TakenBack) => r.sent.deliveryId === other.sent.deliveryId

/** The first of the records of each message. */
const eachMessage = (records: readonly TakenBack[]) =>
  records.filter((r, n) => records.findIndex(x => isSameMessage(x, r)) === n)

/**
 * Takes the recorded messages out of Codex's queue, and queues again each whose new reply was cancelled. Each step is
 * saved before the next one acts on Codex.
 */
export async function settleTakenBack(host: TakenBackHost): Promise<void> {
  const s = await host.read()
  if (!s.takenBack?.length) return
  const isMine = (r: TakenBack) => r.owner === host.owner || host.now() - r.at >= TAKE_LIMIT_MS
  const taking = eachMessage(s.takenBack.filter(r => r.state === 'taking' && isMine(r)))
  if (taking.length > 0) {
    // A send that was under way at the press has its place in the queue by now.
    const now = taking.map(r => ({ ...r, sent: s.sent.find(x => x.deliveryId === r.sent.deliveryId) ?? r.sent }))
    const messages = now.flatMap(({ sent: { queuedId, text } }) => (queuedId === null ? [] : [{ queuedId, text }]))
    const outcomes = messages.length > 0 ? await host.take(s, messages) : null
    await host.update(x => now.reduce((acc, r) => withOutcome(acc, r, outcomes?.get(r.sent.queuedId ?? '')), x))
  }
  const settled = await host.update(x => {
    const over = x.takenBack?.filter(r => isReplyOver(x, r)) ?? []

    return over.length === 0 ? x : withoutRecords(withNeverSent(x, over), r => over.includes(r))
  })
  const cancelled = settled.takenBack?.filter(r => r.isCancelled && r.state !== 'taking') ?? []
  for (const r of eachMessage(cancelled)) await putBack(host, r)
}

function withOutcome(s: SessionState, taken: TakenBack, outcome: TakeOutcome | undefined): SessionState {
  const isTaken = outcome === 'taken'
  const records = s.takenBack?.filter(r => isSameMessage(r, taken) && r.state === 'taking') ?? []
  const state = isTaken ? ('taken' as const) : ('missed' as const)
  const settled = {
    ...s,
    takenBack: s.takenBack?.map(r => (records.includes(r) ? { ...r, state, sent: taken.sent } : r)),
    sent: isTaken
      ? s.sent.filter(x => x.deliveryId !== taken.sent.deliveryId)
      : s.sent.map(x => (outcome === 'gone' && x.deliveryId === taken.sent.deliveryId ? { ...x, queuedId: null } : x)),
  }

  return isTaken ? settled : records.reduce(withEarlierMaybeRead, settled)
}

/** Whether the reply that changes `r` was not cancelled, and is neither held nor on its way to Codex. */
function isReplyOver(s: SessionState, r: TakenBack): boolean {
  if (r.isCancelled || r.state === 'taking') return false
  const last = s.lastActions[r.row]
  if (last?.at !== r.replyAt) return true
  const { delivery } = last
  const isSending =
    delivery?.state === 'unconfirmed' && s.sent.some(x => x.deliveryId === delivery.id && x.phase === 'attempting')

  return !isHeldSend(last) && !isSending
}

/**
 * Queues the message of `r` again after Cancel, or leaves it in the queue it never left. It goes back only when nothing
 * the person sent since would then reach the agent before it, and never after a stop, since Codex holds its queue until
 * the person's next message has had its turn. Otherwise its row reads not confirmed, so the person decides.
 */
async function putBack(host: TakenBackHost, r: TakenBack): Promise<void> {
  const { deliveryId, queuedId } = r.sent
  if (deliveryId === null) return
  const s = await host.read()
  const [queued, lines] = await Promise.all([host.queued(s), host.lines(s)])
  const isStillQueued = queuedId !== null && (queued?.has(queuedId) ?? false)
  const isOthers = (id: string) => !s.sent.some(x => x.queuedId === id)
  const isQueueClear = queued !== null && ![...queued].some(isOthers)
  const canReturn = r.state === 'taken' && isQueueClear && isUnchangedSince(r.at, lines)
  let isSending = false
  const claimed = await host.update(x => {
    isSending = false
    if (!x.takenBack?.some(o => isSameMessage(o, r) && o.isCancelled)) return x
    const isChangedElsewhere = x.takenBack.some(o => isSameMessage(o, r) && !o.isCancelled)
    const left = withoutRecords(x, o => isSameMessage(o, r) && o.isCancelled)
    if (isChangedElsewhere) return left
    const hasArrived = r.state === 'missed' && !x.sent.some(o => o.deliveryId === deliveryId)
    const restored = r.last && !x.lastActions[r.row] ? { ...x.lastActions, [r.row]: r.last } : x.lastActions
    if (hasArrived)
      return { ...left, lastActions: withDeliveryOf(restored, [deliveryId], () => ({ state: 'arrived' })) }
    const isHandedOver = x.handovers?.some(h => h.deliveryId === deliveryId) ?? false
    if (r.state === 'missed' && (isStillQueued || isHandedOver)) return { ...left, lastActions: restored }
    isSending = canReturn
    const phase = canReturn ? ('attempting' as const) : ('uncertain' as const)
    const sent = { ...r.sent, at: host.now(), queuedId: null, phase, ...attemptRunner(host.commands) }

    return {
      ...left,
      lastActions: withUnconfirmed(restored, r.sent.text, undefined, deliveryId),
      sent: [...x.sent.filter(o => o.deliveryId !== deliveryId), sent],
    }
  })
  if (isSending) await recordDelivery(host, deliveryId, await host.queue(claimed, r.sent.text))
}

/** Whether `lines` show that since `at` the person sent the agent nothing and stopped no turn. False when they start later. */
function isUnchangedSince(at: number, lines: readonly string[]): boolean {
  const first = lines.map(line => Date.parse(textOf(jsonRecord(line).timestamp))).find(time => !Number.isNaN(time))
  const newest = lines.map(turnEventOf).findLast(event => event !== null)

  return first !== undefined && first <= at && newest?.kind !== 'aborted' && promptsSince({ at }, lines).length === 0
}

/**
 * The text the reply `deliveryId` goes to the agent in: the messages taken back for it, then its own `message`. Its rows
 * and those of the messages it carries then wait for that one text. A reply to an open dialog goes alone, since Codex
 * reads it only as a whole message, and there it takes the place of the earlier one.
 */
export async function withEarlierText(
  host: Pick<TakenBackHost, 'read' | 'update' | 'now'>,
  message: string,
  deliveryId: string,
): Promise<string> {
  const recordsOf = (s: SessionState) => {
    const replies = sendsWithId(s.lastActions, deliveryId)

    return (s.takenBack ?? []).filter(r => !r.isCancelled && replies.some(x => x.row === r.row && x.at === r.replyAt))
  }
  if (recordsOf(await host.read()).length === 0) return message
  let text = message
  await host.update(s => {
    text = message
    const records = recordsOf(s)
    const taken = eachMessage(records.filter(r => r.state === 'taken'))
    const isDialogReply = [message, ...taken.map(r => r.sent.text)].some(t => dialogAnswersOf(t).length > 0)
    const carried = isDialogReply ? [] : taken
    text = [...carried.map(r => r.sent.text), message].join('\n')
    const ids = [deliveryId, ...carried.flatMap(r => r.sent.deliveryId ?? [])]
    const rows = taken.map(r => r.row)
    const answered = s.ledger.closed.filter(c => rows.includes(c.id)).map(c => c.id)
    // Another reply still waits to change one of these messages, which now reaches the agent before it does.
    const leaving = (s.takenBack ?? []).filter(r => !records.includes(r) && carried.some(c => isSameMessage(c, r)))
    const late = [...records.filter(r => r.state !== 'taken'), ...leaving.filter(r => !r.isCancelled)]
    const waiting = { state: 'unconfirmed' as const, message: text, id: deliveryId, sentAt: host.now() }
    const { lastActions } = isDialogReply ? withNeverSent(s, taken) : s
    const commandIds = carried.flatMap(r => r.sent.commandIds ?? [])

    return late.reduce(withEarlierMaybeRead, {
      ...withoutRecords(s, r => records.includes(r) || leaving.includes(r)),
      lastActions: withDeliveryOf(lastActions, ids, () => waiting),
      sent: s.sent.map(x =>
        x.deliveryId === deliveryId ? { ...x, text, commandIds: [...commandIds, ...(x.commandIds ?? [])] } : x,
      ),
      told: { ...s.told, closed: [...new Set([...s.told.closed, ...answered])] },
    })
  })

  return text
}
