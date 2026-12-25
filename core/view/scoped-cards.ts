import {
  partitionStatusNodes,
  scopedRowOrigin,
  type LiveTerminal,
  type ScopedAskRow,
  type ScopedStatusNode,
  type ScopedView,
} from './scoped-view'
import { compareAsksOwnFirst } from './scoped-groups'
import { scopedAskId } from './scoped-plan'
import { delegateMark } from './scoped-status'
import { sessionDisplayName, type SessionKey } from '../domain/session-tree'

/** How many rows a card shows. The rest are on its session's page. */
const CARD_ROWS_MAX = 3

export const SESSION_CARD_COPY = {
  open: 'Open',
  moreForYou: (count: number) => `${count} more for you`,
  waitsInTerminal: (name: string) => `${name} waits in its terminal`,
  isBlocked: (name: string) => `${name} is blocked`,
}

/** Why a card may miss something: a session it holds is not read yet or does not answer. */
type UnreadNote = 'reading' | 'unreachable' | "can't be read"

/** A helper, or a coordinator, that waits on the person's answer or approval in its own terminal. */
export type BlockedAgent = {
  id: string
  title: string
  mark: ReturnType<typeof delegateMark>
  /** The session that started it, with its machine when it is not this one, or null when none did. */
  startedBy: { sessionKey: SessionKey; name: string } | null
  summary: string | null
  /** Its own session, or the one that started it when All lists no session of its own. */
  opens: SessionKey
  /** Where it waits, or null when Herdr lists no terminal for it. */
  terminal: string | null
}

/** One thing in a card that needs the person: an ask, a stopped turn or an open dialog, or an agent that waits. */
export type CardRow = { is: 'ask'; id: string; row: ScopedAskRow } | { is: 'agent'; id: string; agent: BlockedAgent }

/**
 * A session at the top of All, or a coordinator that another one runs: its name, what it does now, and what in it needs
 * the person. A card holds its session and the sessions under it, down to the next coordinator, which has its own card
 * inside this one. So each row is in one card only.
 */
export type SessionCard = {
  kind: 'coordinator' | 'session'
  sessionKey: SessionKey
  name: string
  /** The session's machine, when it is not this one, and the parent it lost, or null. */
  origin: string | null
  /** What the session does now, as its Status headline says it, or null before its Status has one. */
  sentence: string | null
  unread: UnreadNote | null
  /** The first `CARD_ROWS_MAX` things that need the person, and the one with an open reply when it is not among them. */
  rows: CardRow[]
  /** How many more there are. */
  moreCount: number
  /** The coordinators it runs. */
  cards: SessionCard[]
}

/** The sessions and rows the last draw showed, by session key and row id, in their order. */
export type ShownOrder = readonly string[]

export type SessionsPage = {
  /**
   * A card for every coordinator that none runs, and for every other session with open work. Coordinators with something
   * waiting come first, then other sessions with something waiting, then the coordinators with nothing waiting, then the
   * rest.
   */
  cards: SessionCard[]
  /** The sessions with no open work, which All folds away. */
  quiet: ScopedStatusNode[]
  /** The order to keep once a draw shows this page. */
  order: ShownOrder
}

const everyUnder = (node: ScopedStatusNode): ScopedStatusNode[] => [node, ...node.children.flatMap(everyUnder)]

const runsOthers = (node: ScopedStatusNode): boolean =>
  node.children.some(child => child.state !== 'ended' || runsOthers(child))

/** A session is a coordinator by its label too, so it stays one between tasks, while it runs no session. */
const isCoordinator = (node: ScopedStatusNode): boolean =>
  runsOthers(node) || (node.hasCoordinatorLabel === true && node.state !== 'ended')

const heldBy = (node: ScopedStatusNode): ScopedStatusNode[] => [
  node,
  ...node.children.filter(child => !isCoordinator(child)).flatMap(heldBy),
]

const coordinatorsUnder = (node: ScopedStatusNode): ScopedStatusNode[] =>
  node.children.flatMap(child => (isCoordinator(child) ? [child] : coordinatorsUnder(child)))

/** Whether the ask holds its session up until the person acts, as a stopped turn or an open dialog does. */
const holdsUp = ({ ask }: ScopedAskRow): boolean => ask.kind !== 'question' && ask.kind !== 'task'

/** What a session does now, in one sentence. */
export function sessionSentence({ head, goal }: Pick<ScopedStatusNode, 'head' | 'goal'>): string | null {
  return head?.description || head?.title || goal || null
}

/**
 * The helpers and coordinators in `nodes` that wait on the person, without one whose session already lists its stopped
 * turn or open dialog. An agent's terminal says live whether it waits. What the Status of the session that started it
 * says can be older, so it counts only for a helper with no terminal in the list.
 */
function blockedAgentsOf(
  nodes: ReadonlyMap<SessionKey, ScopedStatusNode>,
  terminals: readonly LiveTerminal[],
): BlockedAgent[] {
  const live = [...nodes.values()].filter(n => n.state !== 'ended')
  const helperOf = (n: ScopedStatusNode, t: LiveTerminal) =>
    n.delegates.find(d => d.status !== 'finished' && n.host === t.host && d.ref === t.ref)
  const startedBy = (n: ScopedStatusNode) => ({
    sessionKey: n.sessionKey,
    name: [sessionDisplayName(n.sessionName), scopedRowOrigin(n.host, null)].filter(Boolean).join(' · '),
  })
  const mark = delegateMark({ status: 'blocked' })

  const listed = terminals.flatMap((t): BlockedAgent[] => {
    const own = t.sessionKey === null ? undefined : nodes.get(t.sessionKey)
    if (!t.isBlocked || own?.asks.some(holdsUp)) return []
    const starter = live.find(n => n.children.some(c => c === own)) ?? live.find(n => helperOf(n, t))
    if (!starter && !(own && isCoordinator(own))) return []
    const helper = starter && helperOf(starter, t)
    const name = helper?.name ?? (own && sessionDisplayName(own.sessionName))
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
      })),
  )
  return [...listed, ...unlisted]
}

function originOf({ host, orphanedUnder }: ScopedStatusNode): string | null {
  const lostParent = orphanedUnder && `Parent ${sessionDisplayName(orphanedUnder.name)} (${orphanedUnder.reason})`

  return [scopedRowOrigin(host, null), lostParent].filter(Boolean).join(' · ') || null
}

const byName = (a: ScopedStatusNode, b: ScopedStatusNode): number =>
  sessionDisplayName(a.sessionName).localeCompare(sessionDisplayName(b.sessionName)) ||
  a.sessionKey.localeCompare(b.sessionKey)

/** Why `nodes` may miss something, or null once each was read. */
function unreadNoteOf(nodes: readonly ScopedStatusNode[], unreadable: ReadonlySet<SessionKey>): UnreadNote | null {
  if (nodes.some(n => n.state === 'unreachable')) return 'unreachable'
  if (nodes.some(n => unreadable.has(n.sessionKey))) return "can't be read"
  return nodes.some(n => n.isUnread) ? 'reading' : null
}

/** What waits in its own terminal or holds its session up first, then `compareAsksOwnFirst`. */
const compareRows = (own: SessionKey) => {
  const compareAsks = compareAsksOwnFirst(own)
  const rankOf = (r: CardRow) => (r.is === 'agent' ? 0 : holdsUp(r.row) ? 1 : 2)

  return (a: CardRow, b: CardRow): number =>
    rankOf(a) - rankOf(b) || (a.is === 'ask' && b.is === 'ask' ? compareAsks(a.row, b.row) : 0)
}

/** The sessions and rows `cards` show, in the order to draw them. */
export const shownIn = (cards: readonly SessionCard[]): string[] =>
  cards.flatMap(c => [c.sessionKey, ...c.rows.map(r => r.id), ...shownIn(c.cards)])

/** `shown`, with each item of `order` that no longer shows still after the one it followed. */
function withPlacesHeld(order: ShownOrder, shown: ShownOrder): ShownOrder {
  const isShown = new Set(shown)
  const held = [...shown]
  order.forEach((id, n) => {
    const before = order[n - 1]
    if (!isShown.has(id)) held.splice(before === undefined ? 0 : held.indexOf(before) + 1, 0, id)
  })

  return held
}

/**
 * All, as a card for each session. `order` is what the last draw showed, empty at first. Once every session was read,
 * what shows holds its order until the person comes to All again: a new row goes last, or counts in `moreCount`,
 * and one that left and came back, as when a press on it failed, takes its place again.
 * `alwaysShown` are the rows past the limit that show all the same: one with an open reply, and each whose last press
 * failed, so its error can be read. `isOpening` says the person comes to All with this draw, which sorts it afresh.
 */
export function sessionsPage(
  view: ScopedView,
  order: ShownOrder,
  alwaysShown: ReadonlySet<string> = new Set(),
  isOpening = false,
): SessionsPage {
  const kept = isOpening ? [] : order
  const places = new Map(kept.map((id, place) => [id, place]))
  const unreadable = new Set(view.degradedSources.flatMap(d => d.affectedSessionKeys))
  const inShownOrder = <T>(items: readonly T[], idOf: (item: T) => string): T[] => {
    const placeOf = (item: T) => places.get(idOf(item)) ?? places.size
    return [...items].sort((a, b) => placeOf(a) - placeOf(b))
  }
  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const blockedAgents = blockedAgentsOf(nodes, view.terminals)
  const holders = new Set(blockedAgents.map(a => a.opens))
  const isWaiting = (node: ScopedStatusNode): boolean =>
    everyUnder(node).some(n => n.asks.length > 0 || holders.has(n.sessionKey))
  const groups = new Map([...nodes.values()].map(n => [n, (isWaiting(n) ? 0 : 2) + (isCoordinator(n) ? 0 : 1)]))
  const groupOf = (n: ScopedStatusNode) => groups.get(n) ?? groups.size
  const byNeed = (a: ScopedStatusNode, b: ScopedStatusNode) => groupOf(a) - groupOf(b) || byName(a, b)
  const cardsOf = (nodes: readonly ScopedStatusNode[]): SessionCard[] =>
    inShownOrder([...nodes].sort(byNeed), n => n.sessionKey).map(cardOf)
  const cardOf = (node: ScopedStatusNode): SessionCard => {
    const held = isCoordinator(node) ? heldBy(node) : everyUnder(node)
    const heldKeys = new Set(held.map(n => n.sessionKey))
    const waiting: CardRow[] = [
      ...blockedAgents.filter(a => heldKeys.has(a.opens)).map(agent => ({ is: 'agent' as const, id: agent.id, agent })),
      ...held.flatMap(n => n.asks).map(row => ({ is: 'ask' as const, id: scopedAskId(row), row })),
    ]
    const sorted = inShownOrder(waiting.sort(compareRows(node.sessionKey)), r => r.id)
    const rows = sorted.filter((r, i) => i < CARD_ROWS_MAX || alwaysShown.has(r.id))

    return {
      kind: isCoordinator(node) ? 'coordinator' : 'session',
      sessionKey: node.sessionKey,
      name: sessionDisplayName(node.sessionName),
      origin: originOf(node),
      sentence: sessionSentence(node),
      unread: unreadNoteOf(held, unreadable),
      rows,
      moreCount: sorted.length - rows.length,
      cards: cardsOf(coordinatorsUnder(node)),
    }
  }

  const { active, quiet } = partitionStatusNodes(view.status.nodes.filter(n => !isCoordinator(n) && !isWaiting(n)))
  const shown = view.status.nodes.filter(n => isCoordinator(n) || isWaiting(n))
  const cards = cardsOf([...shown, ...active])
  const isKept = view.unreadSessions === 0 || order.length > 0

  return { cards, quiet, order: isKept ? withPlacesHeld(kept, shownIn(cards)) : order }
}
