import type { Item, Ledger } from '../../types'
import { closeItem } from './ledger-close'
import { namedSession, sendsElsewhere, type NameableSession } from './named-session'

/**
 * A session by its id. `pending` holds the ids of what waits there: each open ask of any kind, and each question or task
 * whose answer is still on its way or being worked on. `mayHaveEnded` says nothing could tell whether its process runs.
 */
export type RunningSession = NameableSession & { pending: readonly string[]; mayHaveEnded?: true }

/** Whether `item` sends the person to another session by its wording alone, with no step of its own. */
export const isSentElsewhere = (item: Item): boolean => item.helps.length === 0 && sendsElsewhere(item.ask)

const isSameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(x => b.includes(x))

/** `item` after a look at `sessions`: with what it saw waiting where it sends the person, or `'answered'`. */
function lookedAt(item: Item, ownId: string, sessions: readonly RunningSession[]): Item | 'answered' {
  const named = namedSession(item.ask, sessions)
  const session = sessions.find(s => s.key === named?.key)
  if (named === null || session === undefined || session.key === ownId) return item
  const { seenWaiting: last } = item
  const seen = last?.session === session.key && last.ask === item.ask ? last : null
  const meant = session.pending.filter(id => named.askIds.includes(id) || seen?.meant.includes(id))
  const others = session.pending.filter(id => !meant.includes(id))
  if (meant.length > 0) {
    const isUnchanged = seen !== null && isSameList(seen.meant, meant) && isSameList(seen.others, others)
    return isUnchanged ? item : { ...item, seenWaiting: { session: session.key, ask: item.ask, meant, others } }
  }
  // One that came since may be the same question in other words.
  const isSure = session.mayHaveEnded !== true && others.every(id => seen?.others.includes(id))

  return seen !== null && isSure ? 'answered' : item
}

/**
 * `ledger` with each question and task closed that sent the person to another session, once what it was seen to mean
 * there is no longer pending and nothing new has come in its place. One whose session has ended, can't be told apart from
 * another or was never seen waiting stays. `sessions` are those that run, session `ownId` among them. A closed one loses
 * what it saw, so Undo keeps it open.
 */
export function settleNamedAsks(
  ledger: Ledger,
  ownId: string,
  sessions: readonly RunningSession[],
  now: number,
): Ledger {
  return ledger.items.filter(isSentElsewhere).reduce((l, item) => {
    const looked = lookedAt(item, ownId, sessions)
    if (looked === item) return l
    const { seenWaiting: _, ...unseen } = item
    const next = looked === 'answered' ? unseen : looked
    const updated = { ...l, items: l.items.map(i => (i.id === item.id ? next : i)) }

    return looked === 'answered'
      ? closeItem(updated, item.id, { how: 'done', outcome: 'answered in that session' }, now)
      : updated
  }, ledger)
}
