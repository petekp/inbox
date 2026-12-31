import type { LastAction, PrView, Session } from '../../types'
import { forgeName, forgeOfRef, prName } from '../domain/forge'
import { pressesOf } from '../domain/kept-presses'
import { capitalized } from '../domain/press-labels'
import { checkKey, headNamedIn, readiness, waitsForApproval } from '../domain/prs'
import { prRowOf, threadSentIn } from './pr-rows'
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
])

/** Whether the press held on row `id` asks for work that a change to the PR can make wrong. */
export const needsPrRead = (id: string, last: LastAction | undefined): boolean =>
  last !== undefined && prRowOf(id) !== null && READS_PR.has(last.action)

/** A press on a PR that a change to the PR can make wrong: its action, every row it is on, and the message it sends. */
type CheckedPress = { ref: string; action: string; rows: readonly string[]; message: string }

/** The press that message `sent` carries, on whichever rows still keep it, or null when no change to a PR can make it wrong. */
export function checkedPressOf(
  { lastActions }: Pick<Session, 'lastActions'>,
  sent: { deliveryId: string; text: string },
): CheckedPress | null {
  const pressOn = (row: string) =>
    pressesOf(lastActions[row]).find(({ delivery }) => delivery && 'id' in delivery && delivery.id === sent.deliveryId)
  const rows = prRowFirst(Object.keys(lastActions).filter(row => prRowOf(row) !== null && pressOn(row) !== undefined))
  const [lead = ''] = rows
  const ref = prRowOf(lead)?.ref
  const action = pressOn(lead)?.action
  if (ref === undefined || action === undefined || !READS_PR.has(action)) return null

  return { ref, action, rows, message: sent.text }
}

/** `prPressRefusal` for the press held on `rows`. */
export function heldPrRefusal(s: Session, rows: readonly string[], readSince: number): string | null {
  const [lead = ''] = rows
  const last = s.lastActions[lead]
  const row = prRowOf(lead)
  if (!last || !row || !needsPrRead(lead, last)) return null
  const message = last.delivery?.state === 'held' ? last.delivery.message : ''

  return prPressRefusal(s, { ref: row.ref, action: last.action, rows, message }, readSince)
}

/**
 * Why `press` must not go now, or null when it still applies. `readSince` is when the read of the PR for this check
 * began, so an older view does not count. Neither does one whose comments could not be read, which has an `error`.
 */
export function prPressRefusal(s: Session, press: CheckedPress, readSince: number): string | null {
  const pr = s.prViews.views[press.ref]
  const name = capitalized(prName(press.ref, pr?.number))
  if (pr?.state === 'MERGED') return `${name} was merged.`
  if (pr && pr.state !== 'OPEN') return `${name} was closed.`
  if (!trackedPrRefs(s.prViews, s.ledger).has(press.ref)) return `${name} is no longer tracked in this session.`
  const isRead = pr?.fetchedAt !== undefined && pr.fetchedAt >= readSince && !pr.error
  if (!isRead) return `${name} could not be read${pr?.error ? `: ${pr.error.replace(/\.$/, '')}` : ''}.`

  return changeSincePress(s, pr, press, name)
}

function changeSincePress(
  s: Session,
  pr: PrView,
  { action, rows, message }: CheckedPress,
  name: string,
): string | null {
  const isSent = threadSentIn(s.lastActions)
  switch (action) {
    case 'pr-merge': {
      const head = headNamedIn(message)
      if (head !== pr.headSha)
        return head && pr.headSha
          ? `${name} has new commits since you pressed.`
          : `${name} could not be checked for new commits.`
      const shown = readiness(pr, isSent)

      return shown.status === 'ready' ? null : `${name} now reads "${shown.text}".`
    }
    case 'pr-conflicts':
      if (pr.mergeable === 'UNKNOWN') return `${forgeName(forgeOfRef(pr.ref))} is still checking ${name} for conflicts.`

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
