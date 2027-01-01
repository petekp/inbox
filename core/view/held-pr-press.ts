import type { LastAction, PrView, Session } from '../../types'
import { forgeName, forgeOfRef, prName } from '../domain/forge'
import { pressesOf } from '../domain/kept-presses'
import { capitalized } from '../domain/press-labels'
import { isReadyToMerge } from '../domain/pr-ask'
import { checkKey, headNamedIn, headsNamedIn, prompts, readiness, waitsForApproval } from '../domain/prs'
import { orderGap } from './merge-order'
import { MERGE_ORDER_ID, prRowOf, threadSentIn } from './pr-rows'
import { trackedPrRefs } from './pr-views'

/** The rows that hold the same press as row `id`: Address all holds its message on the PR's row and on each comment's. */
function rowsOfPress(lastActions: Record<string, LastAction>, id: string): string[] {
  const last = lastActions[id]
  const ref = prRowOf(id)?.ref
  if (ref === undefined || last?.delivery?.state !== 'held') return [id]
  const { message } = last.delivery
  const rows = Object.entries(lastActions).flatMap(([other, { at, delivery }]) => {
    const isSamePress = at === last.at && delivery?.state === 'held' && delivery.message === message

    return isSamePress && prRowOf(other)?.ref === ref ? [other] : []
  })

  return prRowFirst(rows)
}

function prRowFirst(rows: readonly string[]): string[] {
  const isPrRow = (row: string) => prRowOf(row)?.part === undefined

  return [...rows.filter(isPrRow), ...rows.filter(row => !isPrRow(row))]
}

/** The presses held on `ids`, each as every row that holds it, the PR's own row first. */
export function pressesIn(lastActions: Record<string, LastAction>, ids: readonly string[]): string[][] {
  const seen = new Set<string>()

  return ids.flatMap(id => {
    if (seen.has(id)) return []
    const rows = rowsOfPress(lastActions, id)
    rows.forEach(row => seen.add(row))

    return [rows]
  })
}

const READS_PR: ReadonlySet<string> = new Set([
  'pr-merge',
  'pr-conflicts',
  'pr-ask-review',
  'pr-address-all',
  'thread-address',
  'check-fix',
  'pr-fix-all',
  'pr-merge-order',
  'pr-merge-first',
])

const isPrPressRow = (id: string): boolean => id === MERGE_ORDER_ID || prRowOf(id) !== null

/** Whether the press held on row `id` asks for work that a change to the PR can make wrong. */
export const needsPrRead = (id: string, last: LastAction | undefined): boolean =>
  last !== undefined && isPrPressRow(id) && READS_PR.has(last.action)

/** Whether a press that `needsPrRead` is held in `lastActions`. */
export const holdsPrPress = (lastActions: Record<string, LastAction>): boolean =>
  Object.entries(lastActions).some(([id, last]) => last.delivery?.state === 'held' && needsPrRead(id, last))

/**
 * A press on a PR that a change to the PR can make wrong. `ref` is null for a press on the merge order's row. It has its action,
 * every row it is on, and the message it sends.
 */
type CheckedPress = { ref: string | null; action: string; rows: readonly string[]; message: string }

/** The press that message `sent` carries, on whichever rows still keep it, or null when no change to a PR can make it wrong. */
export function checkedPressOf(
  { lastActions }: Pick<Session, 'lastActions'>,
  sent: { deliveryId: string; text: string },
): CheckedPress | null {
  const pressOn = (row: string) =>
    pressesOf(lastActions[row]).find(({ delivery }) => delivery && 'id' in delivery && delivery.id === sent.deliveryId)
  const rows = prRowFirst(Object.keys(lastActions).filter(row => isPrPressRow(row) && pressOn(row) !== undefined))
  const [lead] = rows
  if (lead === undefined) return null
  const action = pressOn(lead)?.action
  if (action === undefined || !READS_PR.has(action)) return null

  return { ref: prRowOf(lead)?.ref ?? null, action, rows, message: sent.text }
}

/** `prPressRefusal` for the press held on `rows`. */
export function heldPrRefusal(s: Session, rows: readonly string[], readSince: number): string | null {
  const [lead = ''] = rows
  const last = s.lastActions[lead]
  if (!last || !needsPrRead(lead, last)) return null
  const message = last.delivery?.state === 'held' ? last.delivery.message : ''

  return prPressRefusal(s, { ref: prRowOf(lead)?.ref ?? null, action: last.action, rows, message }, readSince)
}

/**
 * Why `press` must not go now, or null when it still applies. `readSince` is when the read of the PR for this check
 * began, so an older view does not count. Neither does one whose comments could not be read, which has an `error`.
 */
export function prPressRefusal(s: Session, press: CheckedPress, readSince: number): string | null {
  return press.ref === null
    ? orderRefusal(s, press, readSince)
    : onePrRefusal(s, { ...press, ref: press.ref }, headNamedIn(press.message), readSince)
}

/**
 * The session's PRs, those a merge order can send first and in its order. PRs of one branch have the same head, which
 * is all a message names them by.
 */
function likeliestFirst({ prViews, ledger }: Session): PrView[] {
  const tracked = trackedPrRefs(prViews, ledger)
  const canGo = ({ state, ref }: PrView) => state === 'OPEN' && tracked.has(ref)
  const order = ledger.prOrder?.refs ?? []
  const rank = ({ ref }: PrView) => (order.includes(ref) ? order.indexOf(ref) : order.length)

  return Object.values(prViews.views).sort((a, b) => Number(canGo(b)) - Number(canGo(a)) || rank(a) - rank(b))
}

/** The same for the merges of the agent's order, which go as one message, so one that must not go holds back all. */
function orderRefusal(s: Session, press: CheckedPress, readSince: number): string | null {
  const heads = headsNamedIn(press.message)
  if (heads.length === 0) return 'The PRs could not be checked for new commits.'
  const views = likeliestFirst(s)
  const going: string[] = []
  for (const head of heads) {
    const pr = views.find(({ ref, headSha }) => headSha === head && !going.includes(ref))
    if (!pr) return 'A PR in this order has new commits since you pressed.'
    const refusal = onePrRefusal(s, { ...press, ref: pr.ref, action: 'pr-merge' }, head, readSince)
    if (refusal !== null) return refusal
    going.push(pr.ref)
  }

  return orderGap(s, going)
}

type OnePrPress = CheckedPress & { ref: string }

function onePrRefusal(s: Session, press: OnePrPress, head: string | undefined, readSince: number): string | null {
  const pr = s.prViews.views[press.ref]
  const name = capitalized(prName(press.ref, pr?.number))
  if (pr?.state === 'MERGED') return `${name} was merged.`
  if (pr && pr.state !== 'OPEN') return `${name} was closed.`
  if (!trackedPrRefs(s.prViews, s.ledger).has(press.ref)) return `${name} is no longer tracked in this session.`
  const isRead = pr?.fetchedAt !== undefined && pr.fetchedAt >= readSince && !pr.error
  if (!isRead) return `${name} could not be read${pr?.error ? `: ${pr.error.replace(/\.$/, '')}` : ''}.`

  return changeSincePress(s, pr, press, head, name)
}

const conflictsUnread = (pr: PrView, name: string): string =>
  `${forgeName(forgeOfRef(pr.ref))} is still checking ${name} for conflicts.`

function changeSincePress(
  s: Session,
  pr: PrView,
  { action, rows, message }: OnePrPress,
  head: string | undefined,
  name: string,
): string | null {
  const isSent = threadSentIn(s.lastActions)
  switch (action) {
    case 'pr-merge': {
      if (head !== pr.headSha)
        return head && pr.headSha
          ? `${name} has new commits since you pressed.`
          : `${name} could not be checked for new commits.`

      return isReadyToMerge(pr, isSent) ? null : `${name} now reads "${readiness(pr, isSent).text}".`
    }
    case 'pr-conflicts':
      if (pr.mergeable === 'UNKNOWN') return conflictsUnread(pr, name)

      return pr.mergeable === 'CONFLICTING' ? null : `${name} no longer has conflicts.`
    case 'pr-ask-review':
      return waitsForApproval(pr, isSent) ? null : `${name} no longer waits for a review.`
    case 'check-fix': {
      const keys = new Set(rows.map(id => prRowOf(id)?.key))
      const buckets = new Set(pr.checks.filter(c => keys.has(checkKey(c))).map(c => c.bucket))
      if (buckets.has('fail')) return null

      return buckets.has('pending')
        ? `This check is running again on ${name}.`
        : `This check no longer fails on ${name}.`
    }
    case 'pr-fix-all': {
      const keys = new Set(rows.map(id => prRowOf(id)?.key))
      const hasConflict = pr.mergeable === 'CONFLICTING' && message.includes(prompts.resolve(pr))
      const buckets = new Set(pr.checks.filter(c => keys.has(checkKey(c))).map(c => c.bucket))
      const hasComment = pr.threads.some(t => t.isWaiting && keys.has(t.id))

      if (hasConflict || buckets.has('fail') || hasComment) return null
      if (pr.mergeable === 'UNKNOWN' && message.includes(prompts.resolve(pr))) return conflictsUnread(pr, name)

      return buckets.has('pending')
        ? `The failed checks are running again on ${name}.`
        : `${name} no longer needs this.`
    }
    default: {
      const waiting = new Set(pr.threads.filter(t => t.isWaiting).map(t => t.id))
      const threads = rows.flatMap(id => prRowOf(id)?.key ?? [])
      if (threads.some(id => waiting.has(id))) return null

      return threads.length === 1
        ? `The comment on ${name} no longer waits for you.`
        : `The comments on ${name} no longer wait for you.`
    }
  }
}
