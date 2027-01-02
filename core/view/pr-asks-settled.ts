// When a pull request has a row in Asks, and what the row holds. Every write settles the rows, through `pruned`, so each
// host and look draws the same ones.

import type { Closed, Item, Ledger, PrAsk, PrView, Session } from '../../types'
import { isAgentStill } from '../domain/ask-order'
import { closeItem } from '../domain/ledger-close'
import { forgeOfRef, prNumberText } from '../domain/forge'
import { isMessageOnItsWay } from '../domain/last-actions'
import { pressesOf } from '../domain/kept-presses'
import { sessionPrs } from '../domain/pr-fetch'
import {
  answersMerge,
  isAboutPr,
  isConflictUnread,
  isReadyToMerge,
  mayStillStand,
  MERGE_ASKED_AFTER_MS,
  mergeNeed,
  orderNeed,
  workNeeds,
} from '../domain/pr-ask'
import type { IsThreadSent } from '../domain/prs'
import { standingOrder } from './merge-order'
import { declinedOf, questionsOnTheirWay, withDeclinedNeeds } from './pr-asks-answered'
import { MERGE_ORDER_ID, prCheckId, prMarkId, prRowOf, prThreadId, threadSentIn } from './pr-rows'
import { isWholePrSend } from './pr-press'
import { ownOpenPrs, trackedPrRefs } from './pr-views'
import { isMergeUnsent, isOrderUnsent, ORDER_PRESSES } from './unsent-merges'

/** How long a row that left can come back in its old place, so the rows under it do not move. */
const SAME_PLACE_MS = 60_000

type Closing = Pick<Closed, 'how' | 'outcome'>
/** What becomes of a row: it shows `ask`, it stays as it is, open or not, or it leaves. */
type Verdict = { is: 'show'; ask: string; prAsk: PrAsk } | { is: 'stay' } | { is: 'leave'; closing: Closing }

const STAY: Verdict = { is: 'stay' }
const leave = (how: Closing['how'], outcome: string): Verdict => ({ is: 'leave', closing: { how, outcome } })
const HANDLED = leave('update', 'Nothing left to do')
const MERGED = leave('update', 'Merged')
const CLOSED = leave('expired', 'Closed')
const OVER = leave('update', 'No longer applies')
const REPLACED = leave('update', 'Replaced by a question')

const mergeAsk = (pr: Pick<PrView, 'title'>): string => `Merge “${pr.title}”?`

const orderAsk = (first: string, view: PrView | undefined, count: number): string => {
  const noun = forgeOfRef(first) === 'gitlab' ? 'merge requests' : 'PRs'
  const one = view ? mergeAsk(view) : `Merge ${prNumberText(first)}?`

  return count === 1 ? one : `Merge these ${count} ${noun} in this order?`
}

const NEVER_SENT: IsThreadSent = () => false

/** What the verdicts on the rows of one session read. */
type Facts = {
  s: Session
  now: number
  /** The session's own open pull requests, whose rows it may raise. A draft waits on nobody. */
  own: ReadonlyMap<string, PrView>
  repo: string | null
  isStill: boolean
  /** When the agent last ended a turn. A pull request read before then may miss what the turn did. */
  turnEndedAt: number
  isSent: IsThreadSent
  /** The merges of the agent's order were not sent, and the person has not closed a question about them since. */
  isOrderUnsent: boolean
  /** The agent's open questions, without the inbox's own rows, and those whose answer has not reached it. */
  questions: Item[]
  /** The agent's open tasks. */
  tasks: Item[]
}

/** Whether the person closed the agent's own question about a merge of its order since they last pressed that order. */
function isOrderAnswered(s: Session): boolean {
  const { closed, prOrder } = s.ledger
  const pressedAt = s.lastActions[MERGE_ORDER_ID]?.at ?? 0
  const { repo } = sessionPrs(s)
  const asked = closed.filter(c => c.item?.prAsk === undefined)

  return asked.some(c => prOrder?.refs.some(ref => answersMerge(c, ref, pressedAt, repo)))
}

function factsOf(s: Session, now: number): Facts {
  const { lastTurnEnd, lastReplyAt } = s.presence
  const agentAsks = s.ledger.items.filter(i => i.prAsk === undefined && i.startsMilestone === undefined)

  return {
    s,
    now,
    own: new Map([...ownOpenPrs(s)].filter(([, pr]) => !pr.isDraft)),
    repo: sessionPrs(s).repo,
    isStill: isAgentStill(s, now),
    turnEndedAt: Math.max(lastTurnEnd?.at ?? 0, lastReplyAt ?? 0),
    isSent: threadSentIn(s.lastActions),
    isOrderUnsent: isOrderUnsent({ ...s, views: s.prViews.views, turns: s.presence }) && !isOrderAnswered(s),
    questions: [...agentAsks.filter(i => i.kind === 'question'), ...questionsOnTheirWay(s)],
    tasks: agentAsks.filter(i => i.kind === 'task'),
  }
}

/** Whether a message that hands over something of `pr` has not reached the agent, so no turn has started on it yet. */
function isHandOffOut({ s }: Facts, pr: PrView): boolean {
  const ids = [
    prMarkId(pr.ref),
    ...pr.threads.map(t => prThreadId(pr, t)),
    ...pr.checks.map(c => prCheckId(pr, c)),
    MERGE_ORDER_ID,
  ]

  return ids.some(id => pressesOf(s.lastActions[id]).some(press => isMessageOnItsWay(press, s)))
}

/** Whether what a fetch read of `pr` is what the agent left: nothing of the agent runs, and the read is newer. */
const isCurrent = (f: Facts, pr: PrView): boolean =>
  f.isStill && pr.error === null && (pr.fetchedAt ?? 0) > f.turnEndedAt && !isHandOffOut(f, pr)

/** Whether `pr` may raise a row that asks for its merge: it was ready for long enough, and nothing of the agent runs. */
const isMergeDue = (f: Facts, pr: PrView): boolean =>
  isCurrent(f, pr) && pr.readySince !== undefined && f.now - pr.readySince >= MERGE_ASKED_AFTER_MS

const isAsked = (f: Facts, asks: readonly Item[], pr: PrView): boolean =>
  asks.some(item => isAboutPr(item, pr.ref, f.repo, f.s.ledger.overview))

/**
 * Whether the press of the row's merge button is held or on its way, or the agent has it and still works, so the pull
 * request may change under it.
 */
const isMerging = ({ s, isStill }: Facts, id: string, action: string): boolean => {
  const last = s.lastActions[id]

  return last?.action === action && (!isStill || isMessageOnItsWay(last, s))
}

const isPrMergeUnsent = ({ s }: Facts, ref: string): boolean =>
  isMergeUnsent(s.lastActions[prMarkId(ref)], ['pr-merge'], s.presence)

/** The merge row `open` as it is, without the merge, since its pull request is not ready. It says why nothing was sent. */
const withoutMerge = ({ ask }: Item, prAsk: PrAsk): Verdict => ({ is: 'show', ask, prAsk: { ...prAsk, ready: [] } })

const openRow = (ledger: Ledger, id: string): Item | undefined => ledger.items.find(i => i.id === id && i.prAsk)

/**
 * What is left of the agent's order, for one row to ask for. One pull request that is left keeps an open row, and is
 * enough for one whose merges were not sent.
 */
function mergeOrder(f: Facts) {
  const order = f.s.ledger.prOrder
  const standing = standingOrder(f.s)
  const isPressed = openRow(f.s.ledger, MERGE_ORDER_ID) !== undefined || f.isOrderUnsent
  const least = isPressed ? 1 : 2
  if (!order || standing.length < least) return null
  const blockedAt = standing.findIndex(({ ref, hold }) => {
    const pr = f.own.get(ref)

    return hold !== null || !pr || !isReadyToMerge(pr, f.isSent)
  })
  const mergeable = blockedAt < 0 ? standing : standing.slice(0, blockedAt)

  return {
    ranked: order.refs,
    refs: standing.map(({ ref }) => ref),
    holds: Object.fromEntries(standing.flatMap(({ ref, hold }) => (hold ? [[ref, hold] as const] : []))),
    prs: standing.flatMap(({ ref }) => f.own.get(ref) ?? []),
    ready: mergeable.flatMap(({ ref }) => f.own.get(ref) ?? []),
  }
}

type MergeOrder = ReturnType<typeof mergeOrder>

const isMergeAnswered = ({ s, repo }: Facts, pr: PrView): boolean =>
  s.ledger.closed.some(closed => answersMerge(closed, pr.ref, pr.readySince ?? 0, repo))

function mergeVerdict(f: Facts, pr: PrView, open: Item | undefined, order: MergeOrder): Verdict {
  const isShown = open?.prAsk?.is === 'merge'
  if (isShown && isMerging(f, prMarkId(pr.ref), 'pr-merge')) return STAY
  const isInOrder = order?.refs.includes(pr.ref) === true
  const isWanted = isReadyToMerge(pr, f.isSent) && (isShown || isMergeDue(f, pr))
  if (isWanted && !isInOrder && !isMergeAnswered(f, pr) && !isAsked(f, f.tasks, pr))
    return { is: 'show', ask: mergeAsk(pr), prAsk: { is: 'merge', refs: [pr.ref], needs: [mergeNeed(pr)] } }

  const isUnsent = !isInOrder && isPrMergeUnsent(f, pr.ref)
  if (open?.prAsk?.is === 'merge' && isUnsent && !isReadyToMerge(pr, f.isSent)) return withoutMerge(open, open.prAsk)

  return isShown ? OVER : HANDLED
}

/** Whether the agent was handed the row since it last named something new. */
const isHandedOver = ({ s }: Facts, row: Item): boolean => {
  const last = s.lastActions[row.id]

  return last !== undefined && isWholePrSend(last.action) && last.at >= (row.reportedAt ?? row.at ?? 0)
}

function prVerdict(f: Facts, ref: string, order: MergeOrder): Verdict {
  const { ledger, prViews } = f.s
  const isTracked = trackedPrRefs(prViews, ledger).has(ref)
  const open = openRow(ledger, prMarkId(ref))
  const view = prViews.views[ref]
  if (view?.state === 'MERGED') return MERGED
  if (view && view.state !== 'OPEN') return CLOSED
  const pr = f.own.get(ref)
  const isMergeOut = isMerging(f, prMarkId(ref), 'pr-merge')
  const isMergeKept = open?.prAsk?.is === 'merge' && (isMergeOut || isPrMergeUnsent(f, ref))
  if (!pr && view && isTracked && open?.prAsk && isMergeKept && !isMergeOut) return withoutMerge(open, open.prAsk)
  if (!pr) return isTracked && (!view || isMergeKept) ? STAY : OVER
  if (isAsked(f, f.questions, pr)) return REPLACED
  if (open && isConflictUnread(pr, open.prAsk?.needs ?? []) && !isHandedOver(f, open)) return STAY
  const isRead = isCurrent(f, pr)
  const needs = workNeeds(pr, isRead ? f.isSent : NEVER_SENT)
  if (needs.length === 0) return mergeVerdict(f, pr, open, order)
  if (isRead) return { is: 'show', ask: pr.title, prAsk: { is: 'work', refs: [ref], needs } }

  return open?.prAsk?.is === 'merge' && !isMergeKept ? OVER : STAY
}

/** `asked` is the ledger with the rows of the single pull requests settled. */
function orderVerdict(f: Facts, order: MergeOrder, asked: Ledger): Verdict {
  const open = openRow(f.s.ledger, MERGE_ORDER_ID)
  if (!order) {
    const states = open?.prAsk?.refs.map(ref => f.s.prViews.views[ref]?.state) ?? []

    return states.includes('MERGED') ? MERGED : OVER
  }
  if (order.prs.some(pr => isAsked(f, f.questions, pr))) return REPLACED
  const isOut = ORDER_PRESSES.some(action => isMerging(f, MERGE_ORDER_ID, action))
  if (open && isOut) return STAY
  const [first] = order.ready
  const [next = ''] = order.refs
  const isNextUnread = order.holds[next] === 'unread' || order.holds[next] === 'unreadable'
  const isUnsent = f.isOrderUnsent
  if (isNextUnread && !isUnsent && open?.prAsk?.refs[0] === next) return STAY
  const isWorkAsked = openRow(asked, prMarkId(next))?.prAsk?.is === 'work'
  const isReasonKept = isUnsent && !isWorkAsked
  if (!first && !isReasonKept) return OVER
  const view = first ?? f.s.prViews.views[next]
  const isAnyHandedOver = order.prs.some(pr => isHandOffOut(f, pr))
  const isDue = first !== undefined && isMergeDue(f, first) && !isAnyHandedOver
  const isWanted = open !== undefined || isUnsent || isDue
  const isAnswered = view !== undefined && isMergeAnswered(f, view)
  const isAskedElsewhere = isAnswered || order.prs.some(pr => isAsked(f, f.tasks, pr))
  if (!isWanted || isAskedElsewhere) return OVER
  const { refs, holds } = order
  const ready = order.ready.map(({ ref, headSha = '' }) => ({ ref, headSha }))

  return {
    is: 'show',
    ask: orderAsk(next, view, refs.length),
    prAsk: {
      is: 'order',
      refs,
      needs: [orderNeed(order.ranked, view ?? { ref: next })],
      ready,
      ...(Object.keys(holds).length > 0 ? { holds } : {}),
    },
  }
}

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

type Views = Session['prViews']['views']

/** `needs` of the first of `refs`, each once, as far as each may still stand. */
function stillStanding(needs: readonly string[], refs: readonly string[], views: Views): string[] {
  const [pr] = refs.map(ref => views[ref])

  return [...new Set(needs)].filter(need => pr === undefined || mayStillStand(pr, need))
}

/** The needs the person dismissed on the row of the close record `closed`, as far as each may still stand. */
function dismissedIn(closed: Closed | undefined, views: Views): string[] {
  const prAsk = closed?.item?.prAsk
  if (!prAsk) return []
  const dismissed = [...(prAsk.dismissed ?? []), ...(closed.how === 'dismissed' ? prAsk.needs : [])]

  return stillStanding(dismissed, prAsk.refs, views)
}

/** The needs the person said no to in a question since they last handed over all of the row `id`, which asks `prAsk`. */
function declinedIn(ledger: Ledger, id: string, prAsk: PrAsk, s: Session): string[] {
  const [ref] = prAsk.refs
  const handedOver = pressesOf(s.lastActions[id]).find(press => isWholePrSend(press.action))
  if (ref === undefined || prAsk.is !== 'work') return []

  return declinedOf(ledger, ref, handedOver?.at ?? 0)
}

/**
 * `ledger` with the row `id` as its verdict says. Unchanged when it already is. Once the person handed over all a row
 * names, what the agent left of it counts again, dismissed before or not.
 */
function withVerdict(ledger: Ledger, id: string, verdict: Verdict, { s, now }: Facts): Ledger {
  const open = openRow(ledger, id)
  if (verdict.is === 'stay') return ledger
  const others = ledger.closed.filter(c => c.id !== id)
  if (verdict.is === 'leave') return open ? closeItem({ ...ledger, closed: others }, id, verdict.closing, now) : ledger
  const closed = ledger.closed.findLast(c => c.id === id)
  const { views } = s.prViews
  const isAllHandedOver = s.lastActions[id]?.action === 'pr-fix-all'
  const dismissed = open
    ? stillStanding(isAllHandedOver ? [] : (open.prAsk?.dismissed ?? []), verdict.prAsk.refs, views)
    : [...new Set([...dismissedIn(closed, views), ...declinedIn(ledger, id, verdict.prAsk, s)])]
  const prAsk: PrAsk = { ...verdict.prAsk, ...(dismissed.length > 0 ? { dismissed } : {}) }
  const isAllDismissed = prAsk.needs.every(need => dismissed.includes(need))
  if (open && isAllDismissed) {
    const back = { ...ledger, closed: others, items: ledger.items.map(i => (i === open ? { ...open, prAsk } : i)) }

    return closeItem(back, id, { how: 'dismissed', outcome: 'Dismissed' }, now)
  }
  if (open) {
    if (open.ask === verdict.ask && isSame(open.prAsk, prAsk)) return ledger

    const hasNew = prAsk.needs.some(need => !open.prAsk?.needs.includes(need))
    const shown: Item = { ...open, ask: verdict.ask, prAsk, ...(hasNew ? { reportedAt: now } : {}) }

    return { ...ledger, items: ledger.items.map(i => (i === open ? shown : i)) }
  }
  if (isAllDismissed) return ledger
  const at = closed?.item && now - closed.at < SAME_PLACE_MS ? closed.item.at : now
  const item: Item = {
    id,
    kind: 'task',
    label: null,
    ask: verdict.ask,
    options: [],
    rec: null,
    helps: [],
    turn: ledger.turn,
    at,
    from: 'update',
    prAsk,
  }

  return { ...ledger, items: [...ledger.items, item], closed: others }
}

/** `ledger` with each dismissed row's record holding only the needs that may still stand, so one that comes back is new. */
function withDismissalsCurrent(ledger: Ledger, { s }: Facts): Ledger {
  let isChanged = false
  const closed = ledger.closed.map(c => {
    const prAsk = c.item?.prAsk
    if (!c.item || prAsk?.is !== 'work' || c.how !== 'dismissed') return c
    const needs = dismissedIn(c, s.prViews.views)
    if (needs.length === new Set([...prAsk.needs, ...(prAsk.dismissed ?? [])]).size) return c
    isChanged = true
    const { dismissed: _dismissed, ...rest } = prAsk

    return { ...c, item: { ...c.item, prAsk: { ...rest, needs } } }
  })

  return isChanged ? { ...ledger, closed } : ledger
}

/**
 * `s` with one row for each of its own pull requests that needs the person, and one for the agent's merge order. A
 * conflict, a failed check or a comment raises a row once the agent has stopped and a fetch has read the pull request
 * since. A pull request that has been ready to merge for `MERGE_ASKED_AFTER_MS` raises one that asks for the merge. A
 * question about the same work takes the row's place until its answer has reached the agent. A row leaves once nothing is
 * left to do. One the person dismissed comes back only for something new, and so does one whose work they said No to in
 * a question.
 */
export function withPrAsksSettled<S extends Session>(s: S, now: number): S {
  const rows = s.ledger.items.filter(i => i.prAsk)
  if (rows.length === 0 && Object.keys(s.prViews.views).length === 0) return s
  const f = factsOf(s, now)
  const answered = withDeclinedNeeds(s)
  const order = mergeOrder(f)
  const refs = new Set([...rows.flatMap(i => prRowOf(i.id)?.ref ?? []), ...f.own.keys()])
  const asked = [...refs].reduce(
    (l, ref) => withVerdict(l, prMarkId(ref), prVerdict(f, ref, order), f),
    withDismissalsCurrent(answered, f),
  )
  const ledger = withVerdict(asked, MERGE_ORDER_ID, orderVerdict(f, order, asked), f)

  return ledger === s.ledger ? s : { ...s, ledger }
}
