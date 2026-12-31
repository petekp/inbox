// The lists of the Asks tab: the agent's questions, its tasks, and the pull requests that need the person.

import type { Item, Ledger } from '../../types'
import { compareSaidItStops } from '../domain/ask-order'
import type { RowView } from './rows'

/**
 * Each list's items in drawn order, as the agent said at `cameAt` which questions stop it. A pull request that needs the
 * person later goes under those before it.
 */
export function needsYouOrder(
  ledger: Ledger,
  cameAt: number | null,
): { questions: Item[]; tasks: Item[]; prs: Item[] } {
  const stoppingThenNewest = (a: Item, b: Item) => compareSaidItStops(a, b, cameAt) || b.turn - a.turn
  const oldest = (a: Item, b: Item) => (a.at ?? 0) - (b.at ?? 0) || a.id.localeCompare(b.id)
  const asks = ledger.items.filter(i => i.prAsk === undefined)

  return {
    questions: asks.filter(i => i.kind === 'question').sort(stoppingThenNewest),
    tasks: asks.filter(i => i.kind === 'task').sort(stoppingThenNewest),
    prs: ledger.items.filter(i => i.prAsk).sort(oldest),
  }
}

/** The pull requests with a row in Asks, which the PRs tab's number leaves out, so no need counts twice. */
export const askedPrs = ({ items }: Pick<Ledger, 'items'>): ReadonlySet<string> =>
  new Set(items.flatMap(i => i.prAsk?.refs ?? []))

/** Every row of the Asks tab in drawn order. */
export const needsYouRows = ({
  needsYou,
}: {
  needsYou: Record<'questions' | 'tasks' | 'prs', RowView[]>
}): RowView[] => [...needsYou.questions, ...needsYou.tasks, ...needsYou.prs]
