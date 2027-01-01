import type { ShownTab } from '../view/tabs'
import type { ListInput } from '../view/timing'
import { choicesListed } from './session-presence'
import { lookEndedOn, withLook, withLookInput } from './session-status'
import type { Looked } from './session-status'

const TAB_OPEN_MS = 15_000

/** Whether an MCP App tab has polled recently enough to count as open. */
export function isTabOpen(tabSeenAt: number, now: number): boolean {
  return tabSeenAt > 0 && now - tabSeenAt < TAB_OPEN_MS
}

/**
 * Updates Status look tracking on a view request from an MCP App tab, which names the tab it shows and when it last
 * had each Status subject row on screen since its last request, and each choice whose own line showed long enough to
 * count. `listInput` is the person's use of the page. A look ends when the tab switches away or when polls
 * stopped for longer than `TAB_OPEN_MS`.
 */
export function lookOnView<S extends Looked & { tabSeenAt: number; lookRows: Record<string, number> }>(
  saved: S,
  shownTab: ShownTab,
  now: number,
  rows: Record<string, number>,
  listInput: ListInput | null = null,
): S {
  const s = choicesListed(saved, Object.keys(rows))
  const wasClosed = s.tabSeenAt > 0 && !isTabOpen(s.tabSeenAt, now)
  const closed = wasClosed ? { ...lookEndedOn(s, s.tabSeenAt, s.lookRows), lookRows: {} } : s
  const lookRows = { ...closed.lookRows }
  for (const [id, at] of Object.entries(rows)) lookRows[id] = Math.max(lookRows[id] ?? at, at)
  const isStatusShown = shownTab === 'overview'

  const looked = withLookInput(withLook(closed, isStatusShown, now, lookRows, listInput), listInput)

  return { ...looked, lookRows: isStatusShown ? lookRows : {} }
}
