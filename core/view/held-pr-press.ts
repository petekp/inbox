import type { LastAction, PrView, Session } from '../../types'
import { prName } from '../domain/forge'
import { capitalized } from '../domain/press-labels'
import { checkKey, headNamedIn, readiness, waitsForApproval } from '../domain/prs'
import { prRowOf, threadSentIn } from './pr-rows'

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

/**
 * Why the PR press held on `rows` must not go now, or null when it still applies or needs no read. `readSince` is when
 * the read of the PR for this check began, so an older view does not count.
 */
export function heldPrRefusal(s: Session, rows: readonly string[], readSince: number): string | null {
  const [lead = ''] = rows
  const last = s.lastActions[lead]
  const row = prRowOf(lead)
  if (!last || !row || !needsPrRead(lead, last)) return null
  const pr = s.prViews.views[row.ref]
  const name = capitalized(prName(row.ref, pr?.number))
  if (pr?.state === 'MERGED') return `${name} was merged.`
  if (pr && pr.state !== 'OPEN') return `${name} was closed.`
  const isRead = pr?.fetchedAt !== undefined && pr.fetchedAt >= readSince
  if (!isRead) return `${name} could not be read${pr?.error ? `: ${pr.error.replace(/\.$/, '')}` : ''}.`
  const message = last.delivery?.state === 'held' ? last.delivery.message : ''

  return changeSincePress(s, pr, { action: last.action, rows, message, name })
}

type HeldPress = { action: string; rows: readonly string[]; message: string; name: string }

function changeSincePress(s: Session, pr: PrView, { action, rows, message, name }: HeldPress): string | null {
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
      return pr.mergeable === 'CONFLICTING' ? null : `${name} no longer has conflicts.`
    case 'pr-ask-review':
      return waitsForApproval(pr, isSent) ? null : `${name} no longer waits for a review.`
    case 'check-fix': {
      const failing = new Set(pr.checks.filter(c => c.bucket === 'fail').map(checkKey))
      const isFailing = rows.some(id => failing.has(prRowOf(id)?.key ?? ''))

      return isFailing ? null : `This check no longer fails on ${name}.`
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
