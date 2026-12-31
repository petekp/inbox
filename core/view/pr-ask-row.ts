// What a pull request's row in Asks says, and the comments that open under it.

import type { Item, PrAsk, PrThread, PrView, PrViews } from '../../types'
import { prNumberText } from '../domain/forge'
import { commentsOfNeeds, isReadyToMerge, needCounts } from '../domain/pr-ask'
import { failingChecks } from '../domain/pr-checks'
import { plural } from '../domain/text'
import type { OrderHold } from './merge-order'
import type { DrawnPr } from './pr-views'
import { prRefreshFailedText, threadRowId } from './pr-rows'
import { isWholePrSend } from './pr-press'
import type { RowPresses } from './row-presses'
import { DOT } from './rows'
import type { RowView } from './rows'

type Views = PrViews['views']

/** Whether the agent has what the row asks for, by the row's presses, until a fetch has read the pull request since. */
export const isWorkOut = ({ out }: Pick<RowPresses, 'out'>): boolean => out.some(isWholePrSend)

/** The lines under the row's title: `noteLine` on every form of the row, the others while it is open. */
type PrAskLines = Pick<RowView, 'noteLine' | 'contextLine' | 'pointLines'>

const NO_LINES: PrAskLines = { noteLine: null, contextLine: null, pointLines: null }

function needsText(needs: readonly string[]): string {
  const { conflicts, checks, comments } = needCounts(needs)

  return [
    ...(conflicts > 0 ? ['merge conflict'] : []),
    ...(comments > 0 ? [plural(comments, 'comment', 'comments')] : []),
    ...(checks > 0 ? [plural(checks, 'failed check', 'failed checks')] : []),
  ].join(', ')
}

const readyLine = (pr: PrView): string =>
  `${pr.checks.some(c => c.bucket === 'pass') ? 'Checks pass' : 'No checks ran'}, no open comments`

const HOLD_TEXTS: Record<OrderHold, string> = {
  unread: 'not read yet',
  unreadable: 'could not be read',
  draft: 'a draft',
  elsewhere: 'not from this session',
  dismissed: 'dismissed',
}

/** One line of the merge order: its place, the pull request, and what still holds it up. */
function orderLine(pr: PrView | undefined, ref: string, n: number, hold: OrderHold | undefined): string {
  const name = pr ? `${prNumberText(ref)} ${pr.title}` : prNumberText(ref)
  const notReady = pr && !isReadyToMerge(pr) ? 'not ready' : null
  const why = hold ? HOLD_TEXTS[hold] : notReady

  return `${n + 1}. ${name}${why ? `${DOT}${why}` : ''}`
}

export function prAskLines({ is, refs, needs, ready = [], holds = {} }: PrAsk, views: Views): PrAskLines {
  const failed = refs.map(ref => views[ref]?.error ?? null).find(error => error !== null) ?? null
  const failedText = failed === null ? null : prRefreshFailedText(failed)
  if (is === 'order')
    return {
      noteLine: failedText ?? `${ready.length} of ${refs.length} ready to merge`,
      contextLine: null,
      pointLines: refs.map((ref, n) => orderLine(views[ref], ref, n, holds[ref])).join('\n'),
    }
  const [ref] = refs
  const pr = ref === undefined ? undefined : views[ref]
  if (ref === undefined || !pr) return NO_LINES
  const said = is === 'work' ? needsText(needs) : readyLine(pr)
  const failing = is === 'work' ? failingChecks(pr).map(c => c.name) : []

  return {
    noteLine: [prNumberText(ref), failedText ?? said].join(DOT),
    contextLine: failing.length > 0 ? `Failed: ${failing.join(', ')}` : null,
    pointLines: null,
  }
}

/** The label of the button that shows or hides a row's `count` comments. */
export const commentsLabel = (count: number, isShown: boolean): string =>
  `${isShown ? 'Hide' : 'Read'} ${plural(count, 'comment', 'comments')}`

/** How many comments open under the row, which only an open or handed-off one shows. */
export function commentCount({ item, state }: Pick<RowView, 'item' | 'state'>): number {
  const isShown = state.is === 'open' || state.is === 'handedOff'

  return isShown && item?.prAsk ? needCounts(item.prAsk.needs).comments : 0
}

/** The row ids of the comments `item` can show, the same as on the PRs tab. */
export function commentRowIds(item: Item | null): string[] {
  const [ref] = item?.prAsk?.refs ?? []

  return ref === undefined ? [] : commentsOfNeeds(item?.prAsk?.needs ?? []).map(({ id }) => threadRowId(ref, id))
}

type CommentFolds = { optionsShown: readonly string[]; collapsed: readonly string[] }

/** The comments drawn open under `row`, each as `draw` gives it. A row the person folded to its title shows none. */
export function shownComments<R>(
  row: Pick<RowView, 'id' | 'item' | 'state'>,
  drawn: readonly Pick<DrawnPr, 'pr'>[],
  { optionsShown, collapsed }: CommentFolds,
  draw: (pr: PrView, thread: PrThread, isLast: boolean) => R,
): R[] {
  const isShown = commentCount(row) > 0 && optionsShown.includes(row.id) && !collapsed.includes(row.id)
  const pr = drawn.find(d => d.pr.ref === row.item?.prAsk?.refs[0])?.pr
  if (!pr || !isShown) return []
  const ids = new Set(commentRowIds(row.item))
  const threads = pr.threads.filter(t => ids.has(threadRowId(pr.ref, t.id)))

  return threads.map((t, n) => draw(pr, t, n === threads.length - 1))
}
