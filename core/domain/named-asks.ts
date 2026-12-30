import type { Item, Ledger } from '../../types'
import { closeItem } from './ledger-close'
import { destinationOf, fitsTopic, namedSession, sendsElsewhere, type NameableSession } from './named-session'

/** A session by its id, with the ids of the questions and tasks its summary lists as settled. */
export type RunningSession = NameableSession & { settled: readonly string[] }

/** Whether `item` sends the person to another session by its wording alone, with no step of its own. */
export const isSentElsewhere = (item: Item): boolean => item.helps.length === 0 && sendsElsewhere(item.ask)

/** `item`, tied to the question or task `id` of `session`. */
const tiedTo = (item: Item, session: RunningSession, id: string): Item => ({
  ...item,
  waitsFor: { session: session.key, id, ask: item.ask, title: session.asks.find(ask => ask.id === id)?.title ?? '' },
})

/**
 * `item` once the one it was tied to is settled in `session`: `'settled'`, unless another open there can be what its
 * text means, or can be the settled one, called `title`, in new words.
 */
function afterSettled(item: Item, title: string, session: RunningSession): Item | 'settled' {
  const fitting = destinationOf(item.ask, [session])?.askIds ?? []
  const [next, ...others] = session.asks.filter(ask => {
    const isAsked = ask.kind === 'question' || ask.kind === 'task'
    return isAsked && (fitting.includes(ask.id) || fitsTopic(title, ask))
  })
  if (next === undefined) return 'settled'

  return others.length === 0 ? tiedTo(item, session, next.id) : item
}

/** `item` after a look at `sessions`: with the question or task it means, once that is one, or `'settled'`. */
function lookedAt(item: Item, ownId: string, sessions: readonly RunningSession[]): Item | 'settled' {
  const { waitsFor } = item
  if (waitsFor?.ask === item.ask) {
    const session = sessions.find(({ key }) => key === waitsFor.session)
    return session?.settled.includes(waitsFor.id) ? afterSettled(item, waitsFor.title, session) : item
  }
  const named = namedSession(item.ask, sessions)
  const session = sessions.find(({ key }) => key === named?.key)
  if (session === undefined || typeof named?.askId !== 'string' || named.key === ownId) return item

  return tiedTo(item, session, named.askId)
}

/**
 * `ledger` with each question and task closed that sent the person to another session for one question or task, once
 * that session lists it as settled. The first look that finds it open there ties the two. When another open there fits
 * by then, that one takes its place. One that means several, or whose session says nothing about it, stays. A closed one
 * loses the tie, so Undo keeps it open.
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
    const { waitsFor: _, ...untied } = item
    const next = looked === 'settled' ? untied : looked
    const updated = { ...l, items: l.items.map(i => (i.id === item.id ? next : i)) }

    return looked === 'settled'
      ? closeItem(updated, item.id, { how: 'done', outcome: 'settled in that session' }, now)
      : updated
  }, ledger)
}
