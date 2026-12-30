import { firstUnsent, firstWaiting, nextToOpen, openOnArrival } from '../../core/view/open-row'
import { recordRows } from '../../core/view/arrivals'
import type { advanceSelection as AdvanceSelection } from '../client-shared'

export const advanceSelection: typeof AdvanceSelection = ([signature, inbox, place, before]) => {
  const collapsed = new Set(place.collapsed)
  const pick = (
    rows: { id: string; waiting: boolean; state?: string; feedbackTone?: string; failed?: boolean; folded?: boolean }[],
    chosen: string,
    previousIds: string[],
    previousIndex: number,
    restIds: string[] = [],
  ) => {
    const ids = rows.map(row => row.id)
    const isUnsent = (row: (typeof rows)[number]) =>
      row.state === undefined
        ? row.failed === true && row.folded !== true
        : row.state === 'open' && row.feedbackTone === 'error'
    const unsent = new Set(rows.filter(isUnsent).map(row => row.id))
    const waits = rows.map(row => ({
      id: row.id,
      isWaiting: row.waiting || unsent.has(row.id),
      hasResponse: !row.waiting,
      isCollapsed: collapsed.has(row.id),
      isHeld: row.state === 'held',
    }))
    const selection = (id: string) => ({ id, ids, index: Math.max(0, ids.indexOf(id)) })
    const wasListed = before.signature && before.session === inbox.key ? previousIds : undefined
    const byItself = () => firstWaiting(waits) ?? firstUnsent(waits, wasListed, id => unsent.has(id)) ?? ''
    const noPreviousRows = !before.signature || previousIds.length === 0
    if (!chosen && noPreviousRows) return selection(byItself())

    const recorded = recordRows(before.signature ? { rows: new Set(previousIds) } : {}, { rows: ids })
    const remembered = chosen === 'closed' ? place.collapsed.findLast(id => recorded.seen.rows?.has(id)) : undefined
    const isLegacyClosed = chosen === 'closed' && !remembered
    if (isLegacyClosed) {
      const arrived = firstWaiting(waits, new Set(recorded.added.rows))
      return { id: arrived ?? 'closed', ids, index: Math.max(0, ids.indexOf(arrived ?? '')) }
    }
    const picked = chosen === 'closed' ? (remembered ?? '') : chosen
    const isPickedFieldOpen = picked !== '' && place.reply === `${inbox.key}:${picked}`
    const arrival = isPickedFieldOpen ? null : openOnArrival(waits, picked || null, recorded.added.rows)
    let next = arrival ?? picked
    const isGone = next !== '' && !recorded.seen.rows?.has(next) && !restIds.includes(next)
    if (isGone) next = nextToOpen(waits, previousIndex).id ?? ''
    if (!next) next = byItself()
    return selection(next)
  }
  const asks = pick(inbox.asks, place.asksExpanded, before.askIds, before.askIndex)
  const finds = pick(inbox.findings, place.findsExpanded, before.findIds, before.findIndex)
  const prs = pick(
    inbox.prLines.filter(row => row.kind === 'thread' || row.kind === 'check'),
    place.prsExpanded,
    before.prIds,
    before.prIndex,
    inbox.prLines.filter(row => row.kind === 'block').map(row => row.id),
  )
  return {
    prs: prs.id,
    prIds: prs.ids,
    prIndex: prs.index,
    session: inbox.key,
    signature,
    asks: asks.id,
    finds: finds.id,
    askIds: asks.ids,
    findIds: finds.ids,
    askIndex: asks.index,
    findIndex: finds.index,
  }
}
