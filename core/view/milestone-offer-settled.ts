// When the row that offers the next milestone shows. Every write settles it, through `pruned` or the mod's
// `replaceDrawn`, so each host and look draws the same row at the same time.

import type { Ledger, MilestoneOffer, Session } from '../../types'
import { inIdOrder } from '../domain/ledger-close'
import { isMessageOnItsWay } from '../domain/last-actions'
import { isWorkOnTypedWords, START, startAsk } from '../domain/milestone-offer'
import { isReplyAction } from '../domain/presses'
import { hasAgentPlan } from '../domain/status-agent-plan'
import { withStatusOfWork } from './status-milestone-mark'

/** Whether the last turn ended with no reply for the inbox model to read: it was cancelled, failed or cut off. */
function endedWithNoReply({ presence, turn }: Session): boolean {
  const { isTurnRunning, turnsStarted, lastTurnEnd } = presence
  const isCutOff = turn.cutOff?.turnsStarted === turnsStarted
  const isLastTurnStopped = lastTurnEnd?.turn === turnsStarted && lastTurnEnd.how !== 'finished'

  return !isTurnRunning && (isCutOff || (isLastTurnStopped && !lastTurnEnd.isStillRead))
}

/** Whether the ledger call and the Status call read every turn that ended with a reply, and no turn runs. */
function isEveryTurnRead(s: Session): boolean {
  const { isTurnRunning, turnsStarted, turnsApplied } = s.presence
  const isStatusCurrent = s.pending.length === 0 && s.overviewTurn >= turnsApplied

  return !isTurnRunning && isStatusCurrent && (turnsApplied >= turnsStarted || endedWithNoReply(s))
}

const closeOf = (ledger: Ledger, id: string) => ledger.closed.findLast(c => c.id === id)

/** The offer with its milestone's name as it is now, or null once the milestone started, ended or left the agent's plan. */
function offerOfPlan({ overview, milestoneOffer: offer }: Ledger): MilestoneOffer | null {
  const m = overview?.milestones.find(x => x.id === offer?.item.startsMilestone)
  if (!offer || !overview || !m || !hasAgentPlan(overview)) return null
  if (withStatusOfWork(m, overview).status !== 'queued') return null

  return { ...offer, item: { ...offer.item, ask: startAsk(m) } }
}

/** Whether the agent has the person's last press on the row, and a turn started since. */
function hasAgentTakenUp(s: Session, id: string): boolean {
  const last = s.lastActions[id]
  if (last?.turnsStarted === undefined) return true

  return s.presence.turnsStarted > last.turnsStarted && !isMessageOnItsWay(last, s)
}

/** Whether the person's own words answered the row and reached the agent. */
function isRepliedTo(s: Session, id: string): boolean {
  const last = s.lastActions[id]
  const hasArrived = last?.delivery === undefined || last.delivery.state === 'arrived'

  return isReplyAction(last?.action) && hasArrived && hasAgentTakenUp(s, id)
}

/** Whether a press or reply on the row has not reached the agent, or was refused, so the row has to show that. */
function hasMessageOut(s: Session, id: string): boolean {
  const delivery = s.lastActions[id]?.delivery

  return delivery !== undefined && delivery.state !== 'arrived'
}

/** Whether something else has to happen before the milestone can start. */
function isHeldUp(s: Session, offer: MilestoneOffer): boolean {
  const { ledger, overviewFailure, presence } = s
  const { overview: o } = ledger
  if (o === null) return true
  const isWorkRunning = o.children.some(c => c.endedAt === null) || presence.workLeftIn === presence.turnsStarted
  // With no Status after a later reply, nothing says that the milestone did not start in it.
  const mayHaveStarted = overviewFailure !== null && !offer.isFromLastReply

  return isWorkRunning || mayHaveStarted
}

/** Whether the row stays on screen through a turn: the person asked about it in that turn, or types a reply on it. */
function isInUse(s: Session, offer: MilestoneOffer): boolean {
  const { id } = offer.item
  if (!s.ledger.items.some(i => i.id === id)) return false
  const last = s.lastActions[id]
  const isTurnAboutIt = last?.kind === 'talk' && s.presence.turnsStarted <= (last.turnsStarted ?? 0) + 1

  return isTurnAboutIt || s.heldRows.includes(id) || s.typed?.drafts[id] !== undefined
}

/** `s` with the row back as an open one once the agent took the other step the person picked, such as "Push first". */
function withStepTaken<S extends Session>(s: S, id: string): S {
  const { [id]: _taken, ...lastActions } = s.lastActions

  return { ...s, lastActions, ledger: { ...s.ledger, closed: s.ledger.closed.filter(c => c.id !== id) } }
}

const START_NOT_SENT = 'Not sent, since the plan changed'

/** `s` with a Start still held for its Cancel taken back, once its milestone is no longer there to start. */
function withHeldStartTakenBack<S extends Session>(s: S, id: string): S {
  const last = s.lastActions[id]
  const closed = closeOf(s.ledger, id)
  if (last?.delivery?.state !== 'held' || closed?.how !== 'answered' || closed.outcome !== START) return s
  const delivery = { state: 'failed' as const, reason: START_NOT_SENT }
  const takenBack = { ...closed, how: 'expired' as const, outcome: START_NOT_SENT }

  return {
    ...s,
    lastActions: { ...s.lastActions, [id]: { ...last, delivery } },
    ledger: { ...s.ledger, closed: s.ledger.closed.map(c => (c === closed ? takenBack : c)) },
  }
}

function withOffer<S extends Session>(s: S, offer: MilestoneOffer | null): S {
  const { milestoneOffer: _before, ...ledger } = s.ledger
  const others = ledger.items.filter(i => i.startsMilestone === undefined)
  if (offer === null) return { ...s, ledger: { ...ledger, items: others } }
  const { id } = offer.item
  const isClosed = closeOf(s.ledger, id) !== undefined
  const isShown = !isClosed && (isInUse(s, offer) || (isEveryTurnRead(s) && !isHeldUp(s, offer)))
  const items = isShown ? inIdOrder(others, offer.item) : others

  return { ...s, ledger: { ...ledger, items, milestoneOffer: offer } }
}

/**
 * `s` with the row that offers the next milestone shown, hidden or gone, whatever else is open. It shows while the person
 * can act on it: no turn runs, both calls have read the last one, and no work the session started still runs. Hidden, it
 * comes back in its place. It goes for good once its milestone starts, once the agent has the person's Start or typed
 * reply, or once a later turn did other work. A dismissed row keeps its offer, so Undo can bring it back.
 */
export function withMilestoneOfferSettled<S extends Session>(s: S): S {
  const saved = s.ledger.milestoneOffer
  if (!saved) return s.ledger.items.some(i => i.startsMilestone !== undefined) ? withOffer(s, null) : s
  const planned = offerOfPlan(s.ledger)
  if (planned === null) return withOffer(withHeldStartTakenBack(s, saved.item.id), null)
  const hasStoppedWork = endedWithNoReply(s) && isWorkOnTypedWords(s.turn)
  const offer: MilestoneOffer = hasStoppedWork ? { ...planned, isOver: true } : planned
  const isOver = offer.isOver === true && !hasMessageOut(s, offer.item.id)
  if (isOver || isRepliedTo(s, offer.item.id)) return withOffer(s, null)
  const { id } = offer.item
  const closed = closeOf(s.ledger, id)
  if (!closed || closed.how === 'dismissed') return withOffer(s, offer)
  if (closed.how !== 'answered') return withOffer(s, null)
  if (!hasAgentTakenUp(s, id) || !isEveryTurnRead(s)) return withOffer(s, offer)
  if (closed.outcome === START) return withOffer(s, null)

  return withOffer(withStepTaken(s, id), offer)
}
