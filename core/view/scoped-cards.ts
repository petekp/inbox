import {
  scopedRowOrigin,
  type LiveTerminal,
  type ScopedAskRow,
  type ScopedStatusNode,
  type ScopedView,
} from './scoped-view'
import { sessionShortName } from './session-short-name'
import type { RowFrom } from './scoped-from'
import { TERMINAL_WAIT_MARK } from './scoped-plan'
import { sessionDisplayName, type SessionKey } from '../domain/session-tree'

export const SESSION_CARD_COPY = {
  waitsInTerminal: (name: string) => `${name} waits in its terminal`,
  waitsInItsTerminal: 'Waits in its terminal',
  /** Over the row that an empty tab leads with, from session `name`. */
  nextIn: (name: string) => `Next, in ${name}`,
  isBlocked: (name: string) => `${name} is blocked`,
}

/** A helper, or a coordinator, that waits on the person's answer or approval in its own terminal. */
export type BlockedAgent = {
  id: string
  title: string
  mark: typeof TERMINAL_WAIT_MARK
  /** The session that started it, with its machine when it is not this one, or null when none did. */
  startedBy: { sessionKey: SessionKey; name: string; from: RowFrom } | null
  summary: string | null
  /** Its own session, or the one that started it when All lists no session of its own. */
  opens: SessionKey
  /** Where it waits, or null when Herdr lists no terminal for it. */
  terminal: string | null
  /** When it began to wait, or null when Herdr does not say. */
  since: number | null
  /** What the Status of the session that started it calls it, as a helper's `ref`, or null for one with none. */
  ref: string | null
}

/**
 * One thing on a page that needs the person: an ask, a stopped turn or an open dialog, or an agent that waits. An ask
 * with `settled` is one a press settled, which keeps its place for now.
 */
export type CardRow = { is: 'ask'; id: string; row: ScopedAskRow } | { is: 'agent'; id: string; agent: BlockedAgent }

/** Whether a row takes the cursor, as every one does but a settled one. */
export const isOpenRow = (r: CardRow): boolean => r.is === 'agent' || r.row.settled === undefined

/**
 * The place of a session, by its key, or of a row, by its id. `left` is null while it shows. Once it left, it is a
 * number, higher the later it left, or 'taken' when a later question of its session has the place.
 */
type ShownPlace = { id: string; left: number | 'taken' | null }

/** The sessions and rows a page showed since the person came to it, in their order. */
export type ShownOrder = readonly ShownPlace[]

/** A session and every session under it. */
export const everyUnder = (node: ScopedStatusNode): ScopedStatusNode[] => [node, ...node.children.flatMap(everyUnder)]

const runsOthers = (node: ScopedStatusNode): boolean =>
  node.children.some(child => child.state !== 'ended' || runsOthers(child))

/** A session is a coordinator by its label too, so it stays one between tasks, while it runs no session. */
export const isCoordinator = (node: ScopedStatusNode): boolean =>
  runsOthers(node) || (node.hasCoordinatorLabel === true && node.state !== 'ended')

/** Whether the ask holds its session up until the person acts, as a stopped turn or an open dialog does. */
export const holdsUp = ({ ask }: ScopedAskRow): boolean => ask.kind !== 'question' && ask.kind !== 'task'

/** What a session does now, in one sentence. */
export function sessionSentence({ head, goal }: Pick<ScopedStatusNode, 'head' | 'goal'>): string | null {
  return head?.description || head?.title || goal || null
}

/**
 * The helpers and coordinators in `nodes` that wait on the person, without one whose session already lists its stopped
 * turn or open dialog. An agent's terminal says live whether it waits. What the Status of the session that started it
 * says can be older, so it counts only for a helper with no terminal in the list. On the page of session `pageKey`,
 * a helper that session started does not name it.
 */
export function blockedAgentsOf(
  nodes: ReadonlyMap<SessionKey, ScopedStatusNode>,
  terminals: readonly LiveTerminal[],
  pageKey: SessionKey | null = null,
): BlockedAgent[] {
  const live = [...nodes.values()].filter(n => n.state !== 'ended')
  const helperOf = (n: ScopedStatusNode, t: LiveTerminal) =>
    n.delegates.find(d => d.status !== 'finished' && n.host === t.host && d.ref === t.ref)
  const startedBy = (n: ScopedStatusNode): BlockedAgent['startedBy'] =>
    n.sessionKey === pageKey
      ? null
      : {
          sessionKey: n.sessionKey,
          name: [sessionDisplayName(n.sessionName), scopedRowOrigin(n.host, null)].filter(Boolean).join(' · '),
          from: { name: sessionShortName(n.sessionName, n.head), origin: scopedRowOrigin(n.host, null) },
        }
  const mark = TERMINAL_WAIT_MARK

  const listed = terminals.flatMap((t): BlockedAgent[] => {
    const own = t.sessionKey === null ? undefined : nodes.get(t.sessionKey)
    if (!t.isBlocked || own?.asks.some(holdsUp)) return []
    const starter = live.find(n => n.children.some(c => c === own)) ?? live.find(n => helperOf(n, t))
    if (!starter && !(own && isCoordinator(own))) return []
    const helper = starter && helperOf(starter, t)
    const name = own ? sessionDisplayName(own.sessionName) : helper?.name
    const opens = own ?? starter
    if (name === undefined || !opens) return []
    return [
      {
        id: `scoped-blocked ${t.address}`,
        title: SESSION_CARD_COPY.waitsInTerminal(name),
        mark,
        startedBy: starter ? startedBy(starter) : null,
        summary: helper?.summary ?? null,
        opens: opens.sessionKey,
        terminal: t.address,
        since: t.stateSince,
        ref: t.ref,
      },
    ]
  })
  const unlisted = live.flatMap(n =>
    n.delegates
      .filter(d => d.status === 'blocked' && !terminals.some(t => t.host === n.host && t.ref === d.ref))
      .map(d => ({
        id: `scoped-blocked ${n.sessionKey} ${d.ref ?? d.name}`,
        title: SESSION_CARD_COPY.isBlocked(d.name),
        mark,
        startedBy: startedBy(n),
        summary: d.summary,
        opens: n.sessionKey,
        terminal: null,
        since: null,
        ref: d.ref ?? null,
      })),
  )
  return [...listed, ...unlisted]
}

/** The ids of `shown`, with each one of `kept` that no longer shows still after the one it followed. */
function withPlacesHeld(kept: ShownOrder, shown: readonly string[]): string[] {
  const isShown = new Set(shown)
  const held = [...shown]
  kept.forEach(({ id }, n) => {
    const before = kept[n - 1]
    if (!isShown.has(id)) held.splice(before === undefined ? 0 : held.indexOf(before.id) + 1, 0, id)
  })

  return held
}

/** What the id of a question or a task has before its number, the same all through its session. Null for other rows. */
const sessionOfAsk = (id: string): string | null => /^(.*\bscoped:.*\/i)\d+$/.exec(id)?.[1] ?? null

/**
 * How a page of several sessions keeps the order its last draws showed, `order`: a new item comes last, and one that
 * left and came back, as when a press on it failed, takes its place again. A new question or task, which can follow up
 * the last one of its session that left, takes the place of that one. Each place is taken once. `isOpening` sorts the
 * page afresh instead. `orderWith` gives the order to keep once a draw shows `shown`, which starts once every session
 * was read.
 */
export function keepsShownOrder(
  order: ShownOrder,
  { unreadSessions }: Pick<ScopedView, 'unreadSessions'>,
  isOpening = false,
) {
  const kept = isOpening ? [] : order
  const placeOf = new Map(kept.map(({ id }, place) => [id, place]))
  const takenNow = new Set<string>()
  const lastLeftFirst = kept
    .flatMap(({ id, left }) =>
      left === 'taken' ? [] : [{ id, session: sessionOfAsk(id), at: left ?? Number.MAX_SAFE_INTEGER }],
    )
    .sort((a, b) => b.at - a.at)

  const inShownOrder = <T>(items: readonly T[], idOf: (item: T) => string): T[] => {
    const isListed = new Set(items.map(idOf))
    const places = new Map<string, number>()
    for (const id of isListed) {
      const session = sessionOfAsk(id)
      const isFree = (p: { id: string }) => !isListed.has(p.id) && !takenNow.has(p.id)
      const isNewAsk = session !== null && !placeOf.has(id)
      const freed = isNewAsk ? lastLeftFirst.find(p => p.session === session && isFree(p)) : undefined
      if (freed) takenNow.add(freed.id)
      places.set(id, placeOf.get(freed?.id ?? id) ?? kept.length)
    }
    const at = (item: T) => places.get(idOf(item)) ?? kept.length
    return [...items].sort((a, b) => at(a) - at(b))
  }

  const isKept = unreadSessions === 0 || order.length > 0
  const orderWith = (shown: readonly string[]): ShownOrder => {
    if (!isKept) return order
    const isShown = new Set(shown)
    const leavesNow = 1 + kept.reduce((last, { left }) => (typeof left === 'number' ? Math.max(last, left) : last), 0)
    return withPlacesHeld(kept, shown).map(id => {
      const was = kept[placeOf.get(id) ?? kept.length]
      const left = isShown.has(id) ? null : takenNow.has(id) ? 'taken' : (was?.left ?? leavesNow)
      return was?.left === left ? was : { id, left }
    })
  }

  return { orderWith, inShownOrder }
}
