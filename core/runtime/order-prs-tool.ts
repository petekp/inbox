import type { Host } from '../domain/model-text'
import { prNumberText, refOf } from '../domain/forge'
import { repoOfName } from '../domain/pr-refs'
import { isLeftOut, MAX_ORDERED_PRS, tabPrs } from '../domain/pr-fetch'
import { ORDER_LIMITS, tooLongText } from '../domain/field-limits'
import { dismissal, isDismissed, prCloseOf } from '../view/pr-views'
import type { LastAction, Ledger, PrViews } from '../../types'
import { type ToolAnswer, trimmed, unchanged } from './tool-answer'

export function orderDescription(host: Host): string {
  return `Set the order of the user's PRs in ${host.prsIn}, when the user asks for an order there. Those PRs show first, in this order. Each call replaces the order, and an empty numbers list clears it.`
}

/** The most PRs a sentence of the answer lists: half an order, so a longer group or the rest of the order always fits. */
const MAX_NAMED = Math.floor(MAX_ORDERED_PRS / 2)

/** The PRs' numbers as "#398", "#398 and #405" or "#398, #405 and #412". */
function numbersText(refs: string[]): string {
  const numbers = refs.map(ref => prNumberText(ref))
  const first = numbers.slice(0, -1).join(', ')

  return first ? `${first} and ${numbers.at(-1)}` : `${numbers.at(-1)}`
}

/** A sentence's subject for some of an order's PRs: their numbers, or past `MAX_NAMED` the numbers of the rest. */
function named(some: string[], order: string[]): string {
  if (some.length <= MAX_NAMED) return numbersText(some)
  const rest = order.filter(ref => !some.includes(ref))

  return rest.length === 0 ? `All ${some.length}` : `The ${some.length} PRs other than ${numbersText(rest)}`
}

/**
 * How the tab lost a PR the order keeps off it. Only the person's Dismiss leaves a Closed line with Reopen, and the
 * Closed list keeps every such line. A PR a fetch found merged or closed never offers Reopen, and a PR an earlier order
 * dropped with no Dismiss saved has no line.
 */
type KeptOffHow = 'dismissed' | 'merged' | 'closed' | 'unmarked'

function keptOffHow(lastActions: Record<string, LastAction>, ref: string): KeptOffHow {
  const mark = dismissal(lastActions, ref)
  if (mark === null) return 'unmarked'
  const { how } = prCloseOf(mark)

  return how === 'update' ? 'merged' : how === 'expired' ? 'closed' : 'dismissed'
}

/** The answer's sentence for the PRs in `some`, which the order keeps off the tab for the same reason, `how`. */
function keptOffText(host: Host, some: string[], order: string[], how: KeptOffHow): string {
  if (some.length === 0) return ''
  const isOne = some.length === 1
  const subject = named(some, order)
  if (how === 'dismissed')
    return isOne
      ? ` ${subject} was dismissed from the tab and stays off it. Its line in the Closed list at the end of ${host.prsIn} has Reopen, which brings it back if the user wants it, so it needs no task.`
      : ` ${subject} were dismissed from the tab and stay off it. Their lines in the Closed list at the end of ${host.prsIn} have Reopen, which brings them back if the user wants them, so they need no task.`
  if (how === 'unmarked')
    return isOne
      ? ` ${subject} was dismissed from the tab and stays off it.`
      : ` ${subject} were dismissed from the tab and stay off it.`
  const state = how === 'merged' ? 'merged' : 'closed without a merge'

  return isOne
    ? ` ${subject} was ${state}, so it stays off the tab and needs no task.`
    : ` ${subject} were ${state}, so they stay off the tab and need no task.`
}

/** A PR number as the agent gave it, as 3401 or "#3401", or null when it is not one. */
function prNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim().replace(/^#/, '')) : NaN

  return Number.isInteger(n) && n > 0 ? n : null
}

/**
 * Sets the PRs tab's order from an `order_prs` call. The tab shows and fetches each PR the order ranks, without
 * linking it, so a new order or an empty list, which clears it, takes the old order's PRs off the tab. A PR the
 * person or a fetch dismissed stays off it, as does one `isLeftOut` names. The tab shows the branch's PR either way.
 */
export function orderPrs(
  host: Host,
  ledger: Ledger,
  input: Record<string, unknown>,
  now: number,
  lastActions: Record<string, LastAction>,
  prViews: Pick<PrViews, 'views' | 'branchRef'>,
): ToolAnswer {
  if (!Array.isArray(input.numbers)) return unchanged(ledger, 'Not set: numbers must be a list of PR numbers.')
  if (input.numbers.length === 0) {
    if (ledger.prOrder === null) return unchanged(ledger, 'No order was set.')

    return {
      ledger: { ...ledger, prOrder: null },
      result: `Cleared. The PRs show in their usual order in ${host.prsIn}.`,
      personLine: 'PR order cleared',
    }
  }
  const numbers = input.numbers.map(prNumber)
  if (numbers.includes(null)) return unchanged(ledger, 'Not set: numbers must be PR numbers, such as 3401.')
  const known = [...ledger.prs, ...Object.keys(prViews.views), ...(prViews.branchRef ? [prViews.branchRef] : [])]
  const repo = repoOfName(trimmed(input.repo), known, null)
  if (repo === null) return unchanged(ledger, 'Not set: give repo as owner/name.')
  const refs = [...new Set(numbers.flatMap(n => (n === null ? [] : [refOf(repo, n)])))]
  if (refs.length > MAX_ORDERED_PRS) return unchanged(ledger, `Not set: an order ranks at most ${MAX_ORDERED_PRS} PRs.`)
  const label = trimmed(input.label)
  if (!label) return unchanged(ledger, 'Not set: give label, what the user does with the order.')
  const why = trimmed(input.why)
  if (!why) return unchanged(ledger, 'Not set: give why, the reason for this order.')
  const tooLong = tooLongText(input, ORDER_LIMITS)
  if (tooLong) return unchanged(ledger, `Not set: ${tooLong}`)
  const dismissed = refs.filter(ref => isDismissed(lastActions, ref) || ledger.prOrder?.dismissed.includes(ref))
  const isBranchPr = (ref: string) => ref === prViews.branchRef
  const keptOff = dismissed.filter(ref => !ledger.prs.includes(ref) && !isBranchPr(ref))
  const leftOut = refs.filter(
    ref => !keptOff.includes(ref) && !isBranchPr(ref) && isLeftOut(prViews, ref, ledger.madePrs),
  )
  const onTab = tabPrs(ledger)
  const added = refs.filter(
    ref => !onTab.includes(ref) && !dismissed.includes(ref) && !leftOut.includes(ref) && !isBranchPr(ref),
  )
  const isLongAndAllNew = added.length === refs.length && added.length > MAX_NAMED
  const addedText =
    added.length === 0
      ? ''
      : added.length === 1
        ? ` ${named(added, refs)} was not in the tab yet. It shows after the tab's next refresh, if the user wrote it and it is open.`
        : ` ${isLongAndAllNew ? `None of the ${added.length} was` : `${named(added, refs)} were not`} in the tab yet. They show after the tab's next refresh, if the user wrote them and they are open.`
  const leftOutText =
    leftOut.length === 0
      ? ''
      : ` ${named(leftOut, refs)} ${leftOut.length === 1 ? 'does not show in the tab, since it is' : 'do not show in the tab, since each is'} someone else's, or was already merged or closed.`
  const keptOffHows: KeptOffHow[] = ['dismissed', 'merged', 'closed', 'unmarked']
  const keptOffTexts = keptOffHows
    .map(how =>
      keptOffText(
        host,
        keptOff.filter(ref => keptOffHow(lastActions, ref) === how),
        refs,
        how,
      ),
    )
    .join('')

  const shown = refs.filter(ref => !keptOff.includes(ref) && !leftOut.includes(ref))
  const isOnePr = refs.length === 1

  function rankedText(): string {
    if (shown.length === 0) return `No PR in this order shows in ${host.prsIn}.`
    if (isOnePr) return `This PR shows first in ${host.prsIn}.`
    if (shown.length === 1) return `${named(shown, refs)} shows first in ${host.prsIn}.`
    const subject = shown.length === refs.length ? `These ${shown.length} PRs` : named(shown, refs)

    return `${subject} show first in ${host.prsIn}, in this order.`
  }

  return {
    ledger: {
      ...ledger,
      prOrder: { refs, label, why, statuses: {}, dismissed, by: host.agent, at: now },
    },
    result: `Set. ${rankedText()}${addedText}${leftOutText}${keptOffTexts}`,
    personLine: `PR order: ${label}, ${refs.length} ${isOnePr ? 'PR' : 'PRs'}`,
  }
}
