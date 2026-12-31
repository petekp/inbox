// The rows the inbox adds to the ledger itself: the offer to start a milestone, and what a pull request needs. No model
// and no agent wrote them, so a tool call or an update reads and changes the ledger without them.

import type { Item, Ledger } from '../../types'
import { closedAt, inIdOrder } from './ledger-close'

export const isInboxRow = (item: Item | undefined): boolean =>
  item?.startsMilestone !== undefined || item?.prAsk !== undefined

/** `ledger` as a model or a tool reads it: without the rows, open or closed, that the inbox alone made and keeps. */
export function withoutInboxRows(ledger: Ledger): Ledger {
  const items = ledger.items.filter(i => !isInboxRow(i))
  const closed = ledger.closed.filter(c => !isInboxRow(c.item))
  const hasNone = items.length === ledger.items.length && closed.length === ledger.closed.length

  return hasNone ? ledger : { ...ledger, items, closed }
}

/** `ledger` with the inbox's own rows of `before` put back, once a tool or a model changed it without them. */
export function withInboxRows(ledger: Ledger, before: Ledger): Ledger {
  const isMissing = (rows: { id: string }[], id: string) => !rows.some(row => row.id === id)
  const open = before.items.filter(i => isInboxRow(i) && isMissing(ledger.items, i.id))
  const closed = before.closed.filter(c => isInboxRow(c.item) && isMissing(ledger.closed, c.id))
  if (open.length === 0 && closed.length === 0) return ledger

  return {
    ...ledger,
    items: open.reduce(inIdOrder, ledger.items),
    closed: closed.reduce((records, c) => {
      const later = records.findIndex(x => closedAt(x) > closedAt(c))
      return later < 0 ? [...records, c] : records.toSpliced(later, 0, c)
    }, ledger.closed),
  }
}
