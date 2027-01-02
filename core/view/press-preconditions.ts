import type { LastAction, PrView, Session } from '../../types'
import { NOTHING_HELD, refusal, rowVersion, rowVersions, type Precondition } from '../domain/preconditions'
import type { SummaryPrAsk } from '../domain/pr-ask'
import type { RowPress } from '../domain/presses'
import { isPrPress, pressRowId, type PrPress } from './pr-press'
import { isHeldSend } from './pressed'

/**
 * What a press from a view is checked against: each drawn row's version by row id, each drawn PR's head commit by ref,
 * and when each press whose message is held was made, by row id. A closed row with no held message, which can offer
 * Undo, has `NOTHING_HELD`, or the time of a message on its way, which can come back to wait. The view an older host
 * serves has no `held`, or only the held presses.
 */
export type DrawnVersions = {
  rows: Record<string, string>
  prHeads: Record<string, string>
  held?: Record<string, number>
}

/**
 * The versions of rows `rowIds` in session `s`, the head commits of `prs` that have one, and the held presses. `s` has
 * the last presses its host saved. A look can draw a press in `drawn` before that, and its row has no entry here.
 */
export function drawnVersions(
  s: Parameters<typeof rowVersions>[0] & Pick<Session, 'lastActions'>,
  rowIds: readonly string[],
  prs: readonly PrView[],
  drawn: Session['lastActions'] = s.lastActions,
): DrawnVersions {
  const isDrawnHeld = ([id, last]: [string, LastAction]) => isHeldSend(last) && drawn[id]?.at === last.at
  const closed = new Set([...s.ledger.closed, ...s.ledger.closedFindings].map(c => c.id))
  const isNothingHeld = (id: string) => closed.has(id) && !isHeldSend(s.lastActions[id]) && !isHeldSend(drawn[id])
  /** A message on its way can come back to wait for Cancel, with the time of its press. */
  const undoneAt = (id: string) => {
    const last = s.lastActions[id]
    const isOnItsWay = last?.delivery?.state === 'queued' || last?.delivery?.state === 'unconfirmed'

    return isOnItsWay ? last.at : NOTHING_HELD
  }

  return {
    rows: rowVersions(s, rowIds),
    prHeads: Object.fromEntries(prs.flatMap(pr => (pr.headSha === undefined ? [] : [[pr.ref, pr.headSha]]))),
    held: {
      ...Object.fromEntries(rowIds.filter(isNothingHeld).map(id => [id, undoneAt(id)])),
      ...Object.fromEntries(
        Object.entries(s.lastActions)
          .filter(isDrawnHeld)
          .map(([id, last]) => [id, last.at]),
      ),
    },
  }
}

/**
 * When the press that a Cancel `p` takes back was made, or `NOTHING_HELD` for an Undo on a row drawn with no held
 * message. Null when `view` does not say, and for any other press.
 */
export const cancelledAt = (view: { drawnVersions: DrawnVersions }, p: RowPress | PrPress): number | null =>
  !isPrPress(p) && p.action === 'undo' ? (view.drawnVersions.held?.[p.id] ?? null) : null

const isOrderPress = (p: RowPress | PrPress): boolean => p.action === 'pr-merge-order' || p.action === 'pr-merge-first'

/**
 * What a press checks when the host applies it, from the view the person pressed it in: a row press and one that merges
 * from the order's row, that its row is as drawn, Merge, that the PR's head is the one drawn, and Cancel and Undo, that
 * no newer press is held on the row. Other PR presses check nothing.
 */
export function drawnPreconditions(view: { drawnVersions: DrawnVersions }, p: RowPress | PrPress): Precondition[] {
  if (isPrPress(p) && !isOrderPress(p)) {
    const sha = 'ref' in p && p.action === 'pr-merge' ? view.drawnVersions.prHeads[p.ref] : undefined

    return 'ref' in p && sha !== undefined ? [{ kind: 'pr-head-sha', ref: p.ref, sha }] : []
  }
  const row = pressRowId(p)
  const version = view.drawnVersions.rows[row]
  const heldAt = cancelledAt(view, p)

  return [
    ...(version === undefined ? [] : [{ kind: 'row-version' as const, row, version }]),
    ...(heldAt === null ? [] : [{ kind: 'held-press' as const, row, at: heldAt }]),
  ]
}

/** What Merge checks besides its row when pressed on a page of several sessions: that the PR's head is the one drawn. */
export const askHeadCheck = (p: RowPress | PrPress, pr: SummaryPrAsk | undefined): Precondition[] =>
  p.action === 'pr-merge' && pr?.headSha ? [{ kind: 'pr-head-sha', ref: p.ref, sha: pr.headSha }] : []

/**
 * Why a press must not run, as its row reads it, or null when `when` has the check its action needs:
 * an answer, a reply or a merge from the order's row needs its row's version, and Merge needs its PR's head commit.
 */
export function missingCheck(p: RowPress | PrPress, when: readonly Precondition[]): string | null {
  switch (p.action) {
    case 'answer':
    case 'answer-points':
    case 'type':
    case 'pr-merge-order':
    case 'pr-merge-first':
      return when.some(c => c.kind === 'row-version' && c.row === pressRowId(p))
        ? null
        : 'This press does not name the version of its row. Nothing was sent. Update the inbox you pressed in, then press again.'
    case 'pr-merge':
      return when.some(c => c.kind === 'pr-head-sha' && c.ref === p.ref)
        ? null
        : 'This press does not name the commit to merge. Nothing was sent. Refresh the PRs tab, then press Merge again.'
    default:
      return null
  }
}

/** Whether `p` takes back a message still held, which it can however its row changed since it was drawn. */
export function isCancelOfHeld(s: Pick<Session, 'lastActions'>, p: RowPress | PrPress): boolean {
  return !isPrPress(p) && p.action === 'undo' && isHeldSend(s.lastActions[p.id])
}

/** The check that a row press's row is still as in `s`, the session the press was let through on. A Cancel needs none. */
export function rowUnchanged(s: Session, p: RowPress | PrPress): Precondition[] {
  if (isPrPress(p) || isCancelOfHeld(s, p)) return []

  return [{ kind: 'row-version', row: p.id, version: rowVersion(s, p.id) }]
}

/**
 * Why an Undo or Cancel came too late to stop its row's message, or null when no message of that row has left. A Talk
 * press never had a Cancel, so its message does not count.
 */
export function lateCancel(s: Pick<Session, 'lastActions'>, p: RowPress | PrPress): string | null {
  if (isPrPress(p) || p.action !== 'undo') return null
  const last = s.lastActions[p.id]
  const hadCancel = last?.kind !== 'talk' && last?.action !== 'done'
  const state = hadCancel ? last?.delivery?.state : undefined
  const hasLeft = state === 'queued' || state === 'unconfirmed' || state === 'arrived'

  return hasLeft ? 'Too late to cancel. The message was already sent.' : null
}

/** Why press `p` must not run on `s` at `now`, or null when each of `when` that applies to it holds. */
export function pressRefusal(
  s: Session,
  p: RowPress | PrPress,
  when: readonly Precondition[],
  now: number,
): string | null {
  const applying = isCancelOfHeld(s, p) ? when.filter(c => c.kind !== 'row-version') : when
  const reason = refusal(s, applying, now)

  return reason === null ? null : (lateCancel(s, p) ?? reason)
}
