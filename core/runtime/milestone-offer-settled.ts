// When the row that offers the next milestone shows. Every write settles it, through `pruned` or the mod's
// `replaceDrawn`, so each host and look draws the same row at the same time.

import type { Item, Ledger, MilestoneOffer, Session } from '../../types'
import { restates } from '../domain/ask-match'
import { inIdOrder } from '../domain/ledger-close'
import { isMessageOnItsWay } from '../domain/last-actions'
import { START, startAsk } from '../domain/milestone-offer'
import { isReplyAction } from '../domain/presses'
import { hasAgentPlan } from '../domain/status-agent-plan'
import { reachesMilestone } from '../view/status-goal-page'
import { withStatusOfWork } from '../view/status-milestone-mark'

/**
 * Whether the ledger call and the Status call read every turn that ended with a reply, and no turn runs. A turn that was
 * cancelled or failed has no reply to read.
 */
function isEveryTurnRead({ presence, pending, overviewTurn, turn }: Session): boolean {
  const { isTurnRunning, turnsStarted, turnsApplied, lastTurnEnd } = presence
  const isStatusCurrent = pending.length === 0 && overviewTurn >= turnsApplied
  const isCutOff = turn.cutOff?.turnsStarted === turnsStarted
  const isLastTurnStopped = lastTurnEnd?.turn === turnsStarted && lastTurnEnd.how !== 'finished'
  const endedWithNoReply = isCutOff || (isLastTurnStopped && !lastTurnEnd.isStillRead)

  return !isTurnRunning && isStatusCurrent && (turnsApplied >= turnsStarted || endedWithNoReply)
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

/** Whether an open ask comes before the milestone: one of the reply that offered it, or one that holds it up. */
function isAskFirst({ overview: o, items }: Ledger, { item, turn, at }: MilestoneOffer): boolean {
  const milestone = item.startsMilestone
  const holdsUp = (i: Item) =>
    o !== null && milestone !== undefined && reachesMilestone(o, o.askSubjects[i.id] ?? [], milestone)

  // A turn that starts with no prompt, as at a background task's end, has the number of the turn before it.
  const isOfThatReply = (i: Item) => i.turn === turn && (i.at ?? 0) <= at

  return items.some(
    i => i.startsMilestone === undefined && (isOfThatReply(i) || holdsUp(i) || restates(i.ask, item.ask)),
  )
}

/** Whether something else has to happen before the milestone can start. */
function isHeldUp({ ledger, overviewFailure, presence }: Session, offer: MilestoneOffer): boolean {
  const { overview: o } = ledger
  if (o === null) return true
  const isWorkRunning = o.children.some(c => c.endedAt === null) || presence.workLeftIn === presence.turnsStarted
  // With no Status after a later reply, nothing says that the milestone did not start in it.
  const mayHaveStarted = overviewFailure !== null && !offer.isFromLastReply

  return isAskFirst(ledger, offer) || isWorkRunning || mayHaveStarted
}

/** Whether the row stays on screen through a turn: the person asked about it in that turn, or types a reply on it. */
function isInUse(s: Session, offer: MilestoneOffer): boolean {
  const { id } = offer.item
  if (!s.ledger.items.some(i => i.id === id)) return false
  const last = s.lastActions[id]
  const isTurnAboutIt = last?.kind === 'talk' && s.presence.turnsStarted <= (last.turnsStarted ?? 0) + 1

  return (isTurnAboutIt && !isAskFirst(s.ledger, offer)) || s.heldRows.includes(id) || s.typed?.drafts[id] !== undefined
}

/** `s` with the row back as an open one once the agent took the other step the person picked, such as "Push first". */
function withStepTaken<S extends Session>(s: S, id: string): S {
  const { [id]: _taken, ...lastActions } = s.lastActions

  return { ...s, lastActions, ledger: { ...s.ledger, closed: s.ledger.closed.filter(c => c.id !== id) } }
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
 * `s` with the row that offers the next milestone shown, hidden or gone. It shows while the person can act on it: no turn
 * runs, both calls have read the last one, nothing the session started still runs, and no other ask comes first. Hidden,
 * it comes back in its place. It goes for good once its milestone starts, or once the agent has the person's Start or
 * typed reply. A dismissed row keeps its offer, so Undo can bring it back.
 */
export function withMilestoneOfferSettled<S extends Session>(s: S): S {
  if (!s.ledger.milestoneOffer && !s.ledger.items.some(i => i.startsMilestone !== undefined)) return s
  const offer = offerOfPlan(s.ledger)
  if (offer === null || isRepliedTo(s, offer.item.id)) return withOffer(s, null)
  const { id } = offer.item
  const closed = closeOf(s.ledger, id)
  if (!closed || closed.how === 'dismissed') return withOffer(s, offer)
  if (closed.how !== 'answered') return withOffer(s, null)
  if (!hasAgentTakenUp(s, id) || !isEveryTurnRead(s)) return withOffer(s, offer)
  if (closed.outcome === START) return withOffer(s, null)

  return withOffer(withStepTaken(s, id), offer)
}
