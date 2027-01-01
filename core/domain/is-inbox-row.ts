import type { Item } from '../../types'

/** Whether the inbox added `item` itself, as `inbox-rows.ts` says, so no agent or model asked it. */
export const isInboxRow = (item: Item | undefined): boolean =>
  item?.startsMilestone !== undefined || item?.prAsk !== undefined
