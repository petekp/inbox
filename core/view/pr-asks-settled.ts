// When a pull request has a row in Asks, and what the row holds. Every write settles the rows, through `pruned`, so each
// host and look draws the same ones.

import type { Closed, Item, Ledger, PrAsk, PrView, Session } from '../../types'
import { isAgentStill } from '../domain/ask-order'
import { closeItem } from '../domain/ledger-close'
import { forgeOfRef } from '../domain/forge'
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
import { declinedOf, questionsOnTheirWay, withDeclinedNeeds } from './pr-asks-answered'
import { MERGE_ORDER_ID, prCheckId, prMarkId, prRowOf, prThreadId, threadSentIn } from './pr-rows'
import { isWholePrSend } from './pr-press'
import { trackedPrRefs } from './pr-views'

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

const orderAsk = (prs: readonly PrView[]): string => {
  const [only] = prs
  const noun = only && forgeOfRef(only.ref) === 'gitlab' ? 'merge requests' : 'PRs'

  return prs.length === 1 && only ? mergeAsk(only) : `Merge these ${prs.length} ${noun} in this order?`
}

const NEVER_SENT: IsThreadSent = () => false

/** What the verdicts on the rows of one session read. */
type Facts = {
  s: Session
  now: number
  /** The open pull requests that are the session's own work, whose rows it may raise. */
  own: ReadonlyMap<string, PrView>
  repo: string | null
  isStill: boolean
  /** When the agent last ended a turn. A pull request read before then may miss what the turn did. */
  turnEndedAt: number
  isSent: IsThreadSent
  /** The agent's open questions, without the inbox's own rows, and those whose answer has not reached it. */
  questions: Item[]
  /** The agent's open tasks. */
  tasks: Item[]
}

/**
 * The session's own open pull requests: the one of its branch, and those it made. A draft waits on nobody, and one that
 * GitHub says another person wrote is theirs.
 */
function ownPrs(s: Session): Map<string, PrView> {
  const { branchRef, views } = s.prViews
  const made = s.ledger.madePrs ?? []
  const own = [...trackedPrRefs(s.prViews, s.ledger)].flatMap(ref => {
    const pr = views[ref]
    const isMade = made.includes(ref)
    const isOwn = isMade || (ref === branchRef && pr?.isYours !== false)

    return pr && isOwn && pr.state === 'OPEN' && !pr.isDraft ? [[ref, pr] as const] : []
  })

  return new Map(own)
}

function factsOf(s: Session, now: number): Facts {
  const { lastTurnEnd, lastReplyAt } = s.presence
  const agentAsks = s.ledger.items.filter(i => i.prAsk === undefined && i.startsMilestone === undefined)

  return {
    s,
    now,
    own: ownPrs(s),
    repo: sessionPrs(s).repo,
    isStill: isAgentStill(s, now),
    turnEndedAt: Math.max(lastTurnEnd?.at ?? 0, lastReplyAt ?? 0),
    isSent: threadSentIn(s.lastActions),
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

/** Whether the agent has the press of the row's merge button and still works, so the pull request may change under it. */
const isMerging = ({ s, isStill }: Facts, id: string, action: string): boolean =>
  !isStill && s.lastActions[id]?.action === action

const openRow = (ledger: Ledger, id: string): Item | undefined => ledger.items.find(i => i.id === id && i.prAsk)

/** The ranked pull requests a row can ask for in one go. One that is left of an open row keeps the row. */
function mergeOrder(f: Facts): { prs: PrView[]; ranked: readonly string[] } | null {
  const order = f.s.ledger.prOrder
  if (!order) return null
  const prs = order.refs.flatMap(ref => (order.dismissed.includes(ref) ? [] : (f.own.get(ref) ?? [])))
  const least = openRow(f.s.ledger, MERGE_ORDER_ID) ? 1 : 2

  return prs.length < least ? null : { prs, ranked: order.refs }
}

type MergeOrder = ReturnType<typeof mergeOrder>

const isMergeAnswered = ({ s, repo }: Facts, pr: PrView): boolean =>
  s.ledger.closed.some(closed => answersMerge(closed, pr, repo))

function mergeVerdict(f: Facts, pr: PrView, open: Item | undefined, order: MergeOrder): Verdict {
  const isShown = open?.prAsk?.is === 'merge'
  if (isShown && isMerging(f, prMarkId(pr.ref), 'pr-merge')) return STAY
  const isInOrder = order?.prs.some(x => x.ref === pr.ref) === true
  const isWanted = isReadyToMerge(pr, f.isSent) && (isShown || isMergeDue(f, pr))
  if (isWanted && !isInOrder && !isMergeAnswered(f, pr) && !isAsked(f, f.tasks, pr))
    return { is: 'show', ask: mergeAsk(pr), prAsk: { is: 'merge', refs: [pr.ref], needs: [mergeNeed(pr)] } }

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
  if (!pr) return view || !isTracked ? OVER : STAY
  if (isAsked(f, f.questions, pr)) return REPLACED
  if (open && isConflictUnread(pr, open.prAsk?.needs ?? []) && !isHandedOver(f, open)) return STAY
  const isRead = isCurrent(f, pr)
  const needs = workNeeds(pr, isRead ? f.isSent : NEVER_SENT)
  if (needs.length === 0) return mergeVerdict(f, pr, open, order)
  if (isRead) return { is: 'show', ask: pr.title, prAsk: { is: 'work', refs: [ref], needs } }

  return open?.prAsk?.is === 'merge' && !isMerging(f, prMarkId(ref), 'pr-merge') ? OVER : STAY
}

function orderVerdict(f: Facts, order: MergeOrder): Verdict {
  const open = openRow(f.s.ledger, MERGE_ORDER_ID)
  const [first] = order?.prs ?? []
  if (!order || !first) {
    const states = open?.prAsk?.refs.map(ref => f.s.prViews.views[ref]?.state) ?? []

    return states.includes('MERGED') ? MERGED : OVER
  }
  if (order.prs.some(pr => isAsked(f, f.questions, pr))) return REPLACED
  const isOut = ['pr-merge-order', 'pr-merge-first'].some(action => isMerging(f, MERGE_ORDER_ID, action))
  if (open && isOut) return STAY
  const isAnyHandedOver = order.prs.some(pr => isHandOffOut(f, pr))
  const isWanted = isReadyToMerge(first, f.isSent) && (open !== undefined || (isMergeDue(f, first) && !isAnyHandedOver))
  const isAskedElsewhere = isMergeAnswered(f, first) || order.prs.some(pr => isAsked(f, f.tasks, pr))
  if (!isWanted || isAskedElsewhere) return OVER
  const refs = order.prs.map(pr => pr.ref)
  const blockedAt = order.prs.findIndex(pr => !isReadyToMerge(pr, f.isSent))
  const inOrder = blockedAt < 0 ? order.prs : order.prs.slice(0, blockedAt)
  const ready = inOrder.map(({ ref, headSha = '' }) => ({ ref, headSha }))

  return {
    is: 'show',
    ask: orderAsk(order.prs),
    prAsk: { is: 'order', refs, needs: [orderNeed(order.ranked, first)], ready },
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
  const verdicts: [string, Verdict][] = [
    ...[...refs].map((ref): [string, Verdict] => [prMarkId(ref), prVerdict(f, ref, order)]),
    [MERGE_ORDER_ID, orderVerdict(f, order)],
  ]
  const ledger = verdicts.reduce(
    (l, [id, verdict]) => withVerdict(l, id, verdict, f),
    withDismissalsCurrent(answered, f),
  )

  return ledger === s.ledger ? s : { ...s, ledger }
}
