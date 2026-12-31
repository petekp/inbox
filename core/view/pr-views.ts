import type { Closed, LastAction, PrView, PrViews, Session } from '../../types'
import { inPrOrder, rankOf } from '../domain/prs'
import { closedRowState, withUndoSpace } from './settled-state'
import { isSettledInPlace, isShownSince, isUndoLeft } from './timing'
import type { SettledState } from './rows'
import type { Placing } from './timing'
import { isLeftOut, splitLinked, tabPrs } from '../domain/pr-fetch'
import type { PrLinks } from '../domain/pr-fetch'
import { prMarkId } from './pr-rows'
import type { PrPress } from './pr-press'

/** The label of a dismissed PR's block while it settles. */
export const PR_DISMISSED_LABEL = 'Dismissed'
/** The labels of the block of a PR that had merged, or closed without merging, when a fetch or the person took it off the tab. */
export const PR_MERGED_LABEL = 'Merged'
export const PR_CLOSED_LABEL = 'Closed'

export function trackedPrRefs(prState: PrViews, links: PrLinks): ReadonlySet<string> {
  const refs = new Set(splitLinked(prState, links).tracked)
  if (prState.branchRef !== null) refs.add(prState.branchRef)

  return refs
}

/**
 * The session's own open pull requests, drafts too: the one of its branch, unless GitHub says another person wrote it,
 * and those the session made.
 */
export function ownOpenPrs({ prViews, ledger }: Pick<Session, 'prViews' | 'ledger'>): Map<string, PrView> {
  const { branchRef, views } = prViews
  const made = ledger.madePrs ?? []
  const own = [...trackedPrRefs(prViews, ledger)].flatMap(ref => {
    const pr = views[ref]
    const isMade = made.includes(ref)
    const isOwn = isMade || (ref === branchRef && pr?.isYours !== false)

    return pr && isOwn && pr.state === 'OPEN' ? [[ref, pr] as const] : []
  })

  return new Map(own)
}

/** The PR's Dismiss, by the person or by a fetch that found it finished, or null when its last press did not dismiss it. */
export function dismissal(lastActions: Record<string, LastAction>, ref: string): LastAction | null {
  const mark = lastActions[prMarkId(ref)]

  return mark?.action === 'pr-dismiss' ? mark : null
}

function dismissedAt(lastActions: Record<string, LastAction>, ref: string): number | null {
  return dismissal(lastActions, ref)?.at ?? null
}

export function isDismissed(lastActions: Record<string, LastAction>, ref: string): boolean {
  return dismissedAt(lastActions, ref) !== null
}

/**
 * How long a session keeps a dismissed PR's view after the Dismiss, whichever look shows the session. A look that
 * presses through another host, as Herdr does, saves no showing of its own, so this keeps the view for its settled
 * block and Undo. Each look still draws the block only while its own showing lasts.
 */
export const DISMISSED_VIEW_KEPT_MS = 60_000

export function keptPrViews(
  { prViews, ledger, lastActions, shownSince }: Pick<Session, 'prViews' | 'ledger' | 'lastActions' | 'shownSince'>,
  now: number,
): PrViews {
  const entries = Object.entries(prViews.views)
  if (entries.length === 0) return prViews
  const tracked = trackedPrRefs(prViews, ledger)
  const linked = new Set(tabPrs(ledger))
  const ranked = new Set(ledger.prOrder?.refs)
  const isViewKept = (ref: string) => {
    if (tracked.has(ref) || ranked.has(ref)) return true
    // Keeping a linked PR's excluded view prevents the next fetch from reading it again.
    if (linked.has(ref) && isLeftOut(prViews, ref, ledger.madePrs)) return true
    const at = dismissedAt(lastActions, ref)

    return at !== null && (now - at < DISMISSED_VIEW_KEPT_MS || isShownSince(at, shownSince))
  }
  const kept = entries.filter(([ref]) => isViewKept(ref))

  return kept.length === entries.length ? prViews : { ...prViews, views: Object.fromEntries(kept) }
}

/**
 * A PR block a look draws: a tracked PR, which is open, or a PR dismissed while the look shows the PRs tab, which
 * settles in place as a dismissed row does. `isRanked` says whether the agent's order ranks it. Ranked blocks draw
 * first, and a look starts the rest with `otherPrsStart`.
 */
export type DrawnPr = { pr: PrView; state: { is: 'open' } | SettledState; isRanked: boolean }

/** The PRs of the drawn blocks that are not settled. */
export function openPrViews(drawn: DrawnPr[]): PrView[] {
  return drawn.filter(d => d.state.is === 'open').map(d => d.pr)
}

/** How a PR's Dismiss closed it: merged, closed without a merge, or dismissed by the person while it was open. */
export function prCloseOf(mark: Pick<LastAction, 'text'>): Pick<Closed, 'how' | 'outcome'> {
  if (mark.text === PR_MERGED_LABEL) return { how: 'update', outcome: PR_MERGED_LABEL }
  if (mark.text === PR_CLOSED_LABEL) return { how: 'expired', outcome: PR_CLOSED_LABEL }

  return { how: 'dismissed', outcome: PR_DISMISSED_LABEL }
}

/**
 * How a settled block reads and marks its close: ✓ for a merge, the lapsed mark for a PR closed without one, ✕ for
 * the person's Dismiss. Each offers Undo while it lasts, which keeps the PR on the tab.
 */
function settledPrState(mark: LastAction, now: number, settleWindowMs: number, isUndoOut: boolean): SettledState {
  const state = closedRowState(prCloseOf(mark), mark.at, now, settleWindowMs, null)

  return { ...state, canUndo: isUndoOut || isUndoLeft(mark.at, now, settleWindowMs), offersUndo: true }
}

/**
 * The PR blocks a look draws, ordered by `inPrOrder`. A PR dismissed while the look shows the PRs tab stays as a
 * settled block as long as a settled row would, by `isSettledInPlace`, and offers Undo for `settleWindowMs`.
 */
export function drawnPrs(
  prState: PrViews,
  links: PrLinks,
  lastActions: Record<string, LastAction>,
  placing: Placing,
  isOwn: (ref: string) => boolean,
): DrawnPr[] {
  const { now, settleWindowMs } = placing
  const ranked = links.prOrder?.refs ?? []
  const views = Object.values(prState.views)
  if (views.length === 0) return []
  const tracked = trackedPrRefs(prState, links)
  const candidates = views.filter(pr => tracked.has(pr.ref) || dismissal(lastActions, pr.ref) !== null)
  const drawn = inPrOrder(candidates, ranked, isOwn).flatMap((pr): Omit<DrawnPr, 'isRanked'>[] => {
    if (tracked.has(pr.ref)) return [{ pr, state: { is: 'open' } }]
    const mark = dismissal(lastActions, pr.ref)
    if (mark === null) return []
    const state = settledPrState(mark, now, settleWindowMs, (placing.undoOut ?? []).includes(prMarkId(pr.ref)))

    return isSettledInPlace(state, placing, prMarkId(pr.ref)) ? [{ pr, state: withUndoSpace(state, placing) }] : []
  })

  return drawn.map(d => ({ ...d, isRanked: rankOf(d.pr, ranked) !== null }))
}

/**
 * The mark id of the settled PR block whose Undo a press leaves for the terminal's undo key: the block its Dismiss
 * settled, or the last drawn block of those Clear merged and closed settled, which share the newest Undo. That is the
 * Undo the undo key takes. Null for any other press, or when no such block draws.
 */
export function prUndoBlockAfter(drawn: DrawnPr[], p: PrPress): string | null {
  if (p.action === 'pr-dismiss')
    return drawn.some(d => d.pr.ref === p.ref && d.state.is === 'settled') ? prMarkId(p.ref) : null
  if (p.action !== 'pr-clear-finished') return null
  const undos = drawn.flatMap(d =>
    d.state.is === 'settled' && d.state.canUndo ? [{ ref: d.pr.ref, at: d.state.at }] : [],
  )
  const newestAt = Math.max(...undos.map(u => u.at))
  const last = undos.filter(u => u.at === newestAt).at(-1)

  return last ? prMarkId(last.ref) : null
}
