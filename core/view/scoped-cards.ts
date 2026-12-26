import {
  partitionStatusNodes,
  scopedRowOrigin,
  sessionShortName,
  type LiveTerminal,
  type ScopedAskRow,
  type ScopedStatusNode,
  type ScopedView,
} from './scoped-view'
import type { RowFrom } from './scoped-from'
import { compareAsksOwnFirst } from './scoped-groups'
import { scopedAskId, TERMINAL_WAIT_MARK } from './scoped-plan'
import { sessionDisplayName, type SessionKey } from '../domain/session-tree'

/** How many rows a card shows. The rest are on its session's page. */
const CARD_ROWS_MAX = 3

export const SESSION_CARD_COPY = {
  open: 'Open',
  moreForYou: (count: number) => `${count} more for you`,
  /** What a session does now, before its Status says it. */
  working: 'Working',
  idle: 'Idle',
  waitsInTerminal: (name: string) => `${name} waits in its terminal`,
  waitsInItsTerminal: 'Waits in its terminal',
  /** Over the row that an empty tab leads with, from session `name`. */
  nextIn: (name: string) => `Next, in ${name}`,
  isBlocked: (name: string) => `${name} is blocked`,
}

/** Why a card or a line about a session may miss something: a session it covers is not read yet or does not answer. */
export type UnreadNote = 'reading' | 'unreachable' | "can't be read"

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
}

/**
 * One thing in a card that needs the person: an ask, a stopped turn or an open dialog, or an agent that waits. An ask
 * with `settled` is one a press settled, which keeps its place for now.
 */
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
  /** Whether its agent works on a turn now. */
  isWorking: boolean
  unread: UnreadNote | null
  /** The first `CARD_ROWS_MAX` things that need the person, and those `sessionsPage` shows past that. */
  rows: CardRow[]
  /** How many more there are. */
  moreCount: number
  /** The coordinators it runs. */
  cards: SessionCard[]
}

/** Whether a card's row takes the cursor, as every one does but a settled one. */
export const isOpenRow = (r: CardRow): boolean => r.is === 'agent' || r.row.settled === undefined

/** Whether a card, or one inside it, has something for the person, or a row a press just settled. */
export const needsPerson = (card: SessionCard): boolean =>
  card.rows.length > 0 || card.moreCount > 0 || card.cards.some(needsPerson)

/** Where a session's line sits among those of the coordinators above it, for the connectors a look draws beside it. */
export type TreePlace = {
  /** How many coordinators run this one, one above the other. */
  depth: number
  /** Whether this is the last line among its siblings. Null for one at the top. */
  branch: 'mid' | 'last' | null
  /** For each depth above the line's own, whether the line it hangs from there has a sibling below. */
  ancestorHasMore: boolean[]
}

export const TOP_PLACE: TreePlace = { depth: 0, branch: null, ancestorHasMore: [] }

/** The place of a line under the one at `parent`. `hasMore` says whether a sibling follows it. */
export const placeUnder = ({ depth, branch, ancestorHasMore }: TreePlace, hasMore: boolean): TreePlace => ({
  depth: depth + 1,
  branch: hasMore ? 'mid' : 'last',
  ancestorHasMore: branch === null ? [] : [...ancestorHasMore, branch === 'mid'],
})

/**
 * The place of a session, by its key, or of a row, by its id. `left` is null while it shows. Once it left, it is a
 * number, higher the later it left, or 'taken' when a later question of its session has the place.
 */
type ShownPlace = { id: string; left: number | 'taken' | null }

/** The sessions and rows a page showed since the person came to it, in their order. */
export type ShownOrder = readonly ShownPlace[]

type SessionsPage = {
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

/** A session and every session under it. */
export const everyUnder = (node: ScopedStatusNode): ScopedStatusNode[] => [node, ...node.children.flatMap(everyUnder)]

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
export function unreadNoteOf(
  nodes: readonly ScopedStatusNode[],
  unreadable: ReadonlySet<SessionKey>,
): UnreadNote | null {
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

/**
 * All, as a card for each session. A row a press settled shows past the limit too, and counts as waiting nowhere.
 * `order` is what the last draw showed, empty at first. Once every session was read, what shows holds its order until
 * the person comes to All again, as `keepsShownOrder` says. A row past the limit counts in `moreCount`.
 * `alwaysShown` are the rows past the limit that show all the same: one with an open reply, and each whose last press
 * failed, so its error can be read. `isOpening` says the person comes to All with this draw, which sorts it afresh.
 */
export function sessionsPage(
  view: ScopedView,
  order: ShownOrder,
  alwaysShown: ReadonlySet<string> = new Set(),
  isOpening = false,
): SessionsPage {
  const { orderWith, inShownOrder } = keepsShownOrder(order, view, isOpening)
  const unreadable = new Set(view.degradedSources.flatMap(d => d.affectedSessionKeys))
  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const blockedAgents = blockedAgentsOf(nodes, view.terminals)
  const holders = new Set(blockedAgents.map(a => a.opens))
  const isWaiting = (node: ScopedStatusNode): boolean =>
    everyUnder(node).some(n => n.asks.length > 0 || holders.has(n.sessionKey))
  const settledOf = (n: ScopedStatusNode) => view.settled.asks.filter(r => r.sessionKey === n.sessionKey)
  const hasSettled = (node: ScopedStatusNode) => everyUnder(node).some(n => settledOf(n).length > 0)
  const groups = new Map([...nodes.values()].map(n => [n, (isWaiting(n) ? 0 : 2) + (isCoordinator(n) ? 0 : 1)]))
  const groupOf = (n: ScopedStatusNode) => groups.get(n) ?? groups.size
  const byNeed = (a: ScopedStatusNode, b: ScopedStatusNode) => groupOf(a) - groupOf(b) || byName(a, b)
  const listedRows = new Map<SessionKey, readonly CardRow[]>()
  const listedIn = (cards: readonly SessionCard[]): string[] =>
    cards.flatMap(c => [c.sessionKey, ...(listedRows.get(c.sessionKey) ?? []).map(r => r.id), ...listedIn(c.cards)])
  const cardsOf = (nodes: readonly ScopedStatusNode[]): SessionCard[] =>
    inShownOrder([...nodes].sort(byNeed), n => n.sessionKey).map(cardOf)
  const cardOf = (node: ScopedStatusNode): SessionCard => {
    const held = isCoordinator(node) ? heldBy(node) : everyUnder(node)
    const heldKeys = new Set(held.map(n => n.sessionKey))
    const listed: CardRow[] = [
      ...blockedAgents.filter(a => heldKeys.has(a.opens)).map(agent => ({ is: 'agent' as const, id: agent.id, agent })),
      ...held
        .flatMap(n => [...n.asks, ...settledOf(n)])
        .map(row => ({ is: 'ask' as const, id: scopedAskId(row), row })),
    ]
    const sorted = inShownOrder(listed.sort(compareRows(node.sessionKey)), r => r.id)
    listedRows.set(node.sessionKey, sorted)
    const rows = sorted.filter((r, i) => i < CARD_ROWS_MAX || !isOpenRow(r) || alwaysShown.has(r.id))

    return {
      kind: isCoordinator(node) ? 'coordinator' : 'session',
      sessionKey: node.sessionKey,
      name: sessionDisplayName(node.sessionName),
      origin: originOf(node),
      sentence: sessionSentence(node),
      isWorking: node.isWorking,
      unread: unreadNoteOf(held, unreadable),
      rows,
      moreCount: sorted.length - rows.length,
      cards: cardsOf(coordinatorsUnder(node)),
    }
  }

  const hasCard = (n: ScopedStatusNode) => isCoordinator(n) || isWaiting(n) || hasSettled(n)
  const { active, quiet } = partitionStatusNodes(view.status.nodes.filter(n => !hasCard(n)))
  const shown = view.status.nodes.filter(hasCard)
  const cards = cardsOf([...shown, ...active])

  return { cards, quiet, order: orderWith(listedIn(cards)) }
}
