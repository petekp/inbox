import type { Item, Ledger } from '../../types'
import { closeItem } from './ledger-close'
import { namedSession, sendsElsewhere, type NameableSession } from './named-session'

/** A session by its id. `mayHaveEnded` says nothing could tell whether its process runs. */
export type RunningSession = NameableSession & { mayHaveEnded?: true }

/** Whether `item` sends the person to another session by its wording alone, with no step of its own. */
export const isSentElsewhere = (item: Item): boolean => item.helps.length === 0 && sendsElsewhere(item.ask)

/**
 * `ledger` with each question and task closed whose named session was seen with a fitting ask open and now has none. One
 * whose session has ended, can't be told apart from another or was never seen waiting stays. `sessions` are those that
 * run, session `ownId` among them. A closed one loses its mark, so Undo keeps it open.
 */
export function settleNamedAsks(
  ledger: Ledger,
  ownId: string,
  sessions: readonly RunningSession[],
  now: number,
): Ledger {
  return ledger.items.filter(isSentElsewhere).reduce((l, item) => {
    const named = namedSession(item.ask, sessions)
    if (named === null || named.key === ownId) return l
    const marked = (seenOpenIn: string | undefined): Ledger => ({
      ...l,
      items: l.items.map(({ seenOpenIn: before, ...i }) => {
        const mark = i.id === item.id ? seenOpenIn : before
        return mark === undefined ? i : { ...i, seenOpenIn: mark }
      }),
    })
    const wasSeen = item.seenOpenIn === named.key
    if (named.askIds.length > 0) return wasSeen ? l : marked(named.key)
    const isSureToRun = sessions.some(s => s.key === named.key && s.mayHaveEnded !== true)

    return wasSeen && isSureToRun
      ? closeItem(marked(undefined), item.id, { how: 'done', outcome: 'answered in that session' }, now)
      : l
  }, ledger)
}
