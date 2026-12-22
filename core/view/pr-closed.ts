import type { Closed, LastAction, Ledger, PrView, PrViews } from '../../types'
import { closedState, MAX_CLOSED } from '../domain/ledger-close'
import { forgeName, forgeOfRef, prName, prNumberText } from '../domain/forge'
import type { PrLinks } from '../domain/pr-fetch'
import { RUNNING_MARK } from './help'
import type { Effect } from './press-reducer'
import { localLast, pendingResult } from './pressed'
import type { PrPress } from './pr-press'
import { prMarkId } from './pr-rows'
import { isTracked, prCloseOf } from './pr-views'
import type { DrawnPr } from './pr-views'
import { closedMark, ROW_COPY } from './rows'
import type { ResultMark } from './rows'

/**
 * A line of the PRs tab's Closed list, as `closedLineView` reads it: a PR the person dismissed, or one a fetch found
 * merged or closed, by its Dismiss record. `reopen` is the press its Reopen sends. `canRestore` is false on the line
 * of a PR whose Reopen is reading it back. `isFailed` marks the line of a PR whose Reopen could not read it back.
 */
export type ClosedPr = Pick<Closed, 'how'> & {
  id: string
  ref: string
  delivery: null
  outcomeLabel: string
  mark: ResultMark
  title: string
  closedAt: number
  canRestore: boolean
  isFailed: boolean
  reopen: PrPress
}

/** The status of a Closed line whose Reopen reads its PR back. */
export const PR_REOPENING_LABEL = 'Reopening…'

/** The start of the status of a Closed line whose Reopen could not read its PR back. Reopen then reads it again. */
export const PR_REOPEN_FAILED_LABEL = 'Could not reopen'

const PR_MARK_PREFIX = prMarkId('')

/** A PR's title on its Closed line: its number, then the title its Dismiss kept, or the number alone. */
function lineTitle(ref: string, title: string | undefined): string {
  const number = prNumberText(ref)

  return title ? `${number} ${title}` : number
}

/** Why a read that ended with no error still left a reopened PR with no view. */
const prNotReturned = (ref: string) => `${forgeName(forgeOfRef(ref))} did not return it`

/** Why a Reopen could not read back its PR, while the tab tracks the PR and it still has no view, or null. */
function reopenFailure(last: LastAction | undefined, prState: PrViews, links: PrLinks, ref: string): string | null {
  const isWithoutView = prState.views[ref] === undefined && isTracked(prState, links, ref)
  if (last?.action !== 'pr-undo' || !isWithoutView) return null
  if (last.result?.state === 'failed') return last.result.parts.find(p => p.error !== null)?.error ?? 'the read failed'

  return last.result?.state === 'done' ? prNotReturned(ref) : null
}

/** Whether `last` is a Reopen still reading back a PR that has no view yet. */
function isReopening(last: LastAction, prState: PrViews, links: PrLinks, ref: string): boolean {
  return (
    last.action === 'pr-undo' &&
    last.result?.state === 'pending' &&
    prState.views[ref] === undefined &&
    isTracked(prState, links, ref)
  )
}

function closedPrOf(ref: string, last: LastAction, prState: PrViews, links: PrLinks): ClosedPr | null {
  const line = { id: prMarkId(ref), ref, delivery: null, reopen: { action: 'pr-undo', ref }, isFailed: false } as const
  if (isReopening(last, prState, links, ref))
    return {
      ...line,
      how: 'dismissed',
      outcomeLabel: PR_REOPENING_LABEL,
      mark: { text: RUNNING_MARK, isRunning: true },
      title: lineTitle(ref, last.prTitle),
      closedAt: last.dismissedAt ?? last.at,
      canRestore: false,
    }
  const failure = reopenFailure(last, prState, links, ref)
  if (failure !== null)
    return {
      ...line,
      how: 'dismissed',
      outcomeLabel: `${PR_REOPEN_FAILED_LABEL}: ${failure}`,
      isFailed: true,
      mark: closedMark('dismissed', null),
      title: lineTitle(ref, last.prTitle),
      closedAt: last.dismissedAt ?? last.at,
      canRestore: true,
    }
  if (last.action !== 'pr-dismiss' || isTracked(prState, links, ref)) return null
  const close = prCloseOf(last)

  return {
    ...line,
    how: close.how,
    outcomeLabel: close.outcome,
    mark: closedMark(closedState(close), null),
    title: lineTitle(ref, last.prTitle ?? prState.views[ref]?.title),
    closedAt: last.at,
    canRestore: true,
  }
}

/**
 * The PRs tab's Closed list, newest first: each PR off the tab that its Dismiss record names, and each PR whose Reopen
 * is reading it back or could not. It keeps the newest `MAX_CLOSED` lines and every line the person dismissed, as the Asks tab's
 * Closed list does. A look leaves out the PRs it still draws as blocks, by passing `drawnPrIds` to `closedShown`.
 */
export function closedPrs(prState: PrViews, links: PrLinks, lastActions: Record<string, LastAction>): ClosedPr[] {
  const lines = Object.entries(lastActions).flatMap(([id, last]) => {
    const ref = id.startsWith(PR_MARK_PREFIX) ? id.slice(PR_MARK_PREFIX.length) : null
    const line = ref === null ? null : closedPrOf(ref, last, prState, links)

    return line ? [line] : []
  })
  const oldestFirst = lines.sort((a, b) => a.closedAt - b.closedAt)

  return oldestFirst.filter((l, n) => n >= oldestFirst.length - MAX_CLOSED || l.how === 'dismissed').reverse()
}

/** The Closed lines of the PRs a look still draws as blocks, such as a PR it draws settled in place. */
export function drawnPrIds(drawn: readonly Pick<DrawnPr, 'pr'>[]): Set<string> {
  return new Set(drawn.map(d => prMarkId(d.pr.ref)))
}

/**
 * `ledger` with a dismissed PR back on the PRs tab: no longer dismissed from the agent's order, and linked when it was
 * linked or when the order no longer ranks it, so Reopen brings back even a PR only an order since cleared ranked.
 */
function withUndismissed(ledger: Ledger, ref: string, wasLinked: boolean): Ledger {
  const order = ledger.prOrder
  const isDismissedFromOrder = order?.dismissed.includes(ref) === true
  const isRanked = order?.refs.includes(ref) === true
  const isLinked = (wasLinked || !isRanked) && !ledger.prs.includes(ref)

  return {
    ...ledger,
    prs: isLinked ? [...ledger.prs, ref] : ledger.prs,
    prOrder: order && isDismissedFromOrder ? { ...order, dismissed: order.dismissed.filter(r => r !== ref) } : order,
  }
}

/**
 * Undo on a settled PR block, and Reopen on its Closed line: the PR back on the tab. While its view is kept the block
 * draws at once and the Dismiss record goes. Once the view is gone, the press reads the PR back, and its record holds
 * the read's result, so the line reads `PR_REOPENING_LABEL` until the block draws. A failed read, or one that did not
 * return the PR, leaves the line with its reason and Reopen, which reads it again. Null when the PR is on the tab or
 * no Dismiss took it off.
 */
export function reopened(
  ledger: Ledger,
  prState: PrViews,
  lastActions: Record<string, LastAction>,
  ref: string,
  ctx: { now: number; localPressId?: string },
): { ledger: Ledger; lasts: Record<string, LastAction>; drop: string[]; effects: Effect[] } | null {
  const id = prMarkId(ref)
  const dismissed = lastActions[id]
  const isRetry = reopenFailure(dismissed, prState, ledger, ref) !== null
  if (!isRetry && (isTracked(prState, ledger, ref) || dismissed?.action !== 'pr-dismiss')) return null
  if (dismissed === undefined) return null
  const back = isRetry ? ledger : withUndismissed(ledger, ref, dismissed.isUnlinked !== true)
  if (prState.views[ref]) return { ledger: back, lasts: {}, drop: [id], effects: [] }
  const effects: Effect[] = [{ kind: 'refresh-prs', name: prName(ref) }]
  const pending = pendingResult(effects, ctx.now, ctx.localPressId)
  const last: LastAction = {
    ...localLast(undefined, { action: 'pr-undo', text: ROW_COPY.reopen }, pending),
    dismissedAt: isRetry ? (dismissed.dismissedAt ?? dismissed.at) : dismissed.at,
    ...(dismissed.prTitle ? { prTitle: dismissed.prTitle } : {}),
  }

  return { ledger: back, lasts: { [id]: last }, drop: [], effects }
}

/**
 * `fetched` with each PR a Reopen read back counted as seen open, since the tab showed it before its Dismiss. A
 * merged or closed PR read with no earlier view would otherwise be left out of the tab, by `isLeftOut`.
 */
export function withReopenedSeen(
  fetched: Record<string, PrView>,
  lastActions: Record<string, LastAction>,
): Record<string, PrView> {
  return Object.fromEntries(
    Object.entries(fetched).map(([ref, view]) => [
      ref,
      lastActions[prMarkId(ref)]?.action === 'pr-undo' ? { ...view, wasSeenOpen: true } : view,
    ]),
  )
}
