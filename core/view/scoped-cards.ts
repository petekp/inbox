import {
  partitionStatusNodes,
  scopedRowOrigin,
  type LiveTerminal,
  type ScopedAskRow,
  type ScopedStatusNode,
  type ScopedView,
} from './scoped-view'
import { compareAsksOwnFirst } from './scoped-groups'
import { scopedAskId, TERMINAL_WAIT_MARK } from './scoped-plan'
import { sessionMark } from './scoped-status'
import { sessionDisplayName, type SessionKey } from '../domain/session-tree'

export const SESSION_CARD_COPY = { openPage: 'Open page', fold: 'Fold', unfold: 'Unfold' }

/** Why a line about a session may miss something: a session it covers is not read yet or does not answer. */
export type UnreadNote = 'reading' | 'unreachable' | "can't be read"

export type SessionLine = {
  sessionKey: SessionKey
  node: ScopedStatusNode
  mark: ReturnType<typeof sessionMark>
  name: string
  /** The session's machine, when it is not this one, and the parent it lost, or null. */
  origin: string | null
  /** What the session does now, as its Status headline says it, or null before its Status has one. */
  sentence: string | null
  /** The questions and tasks to list under the session, in the order to draw them. */
  asks: ScopedAskRow[]
  unread: UnreadNote | null
}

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
 * A coordinator as All draws it: a header that folds the rows of what the card holds. A card holds its coordinator and
 * the sessions under it, down to the next coordinator, which has its own card. So each ask is in one card only.
 */
export type SessionCard = SessionLine &
  TreePlace & {
    kind: 'card'
    /** Whether the cards of the coordinators it runs follow. */
    hasCardsUnder: boolean
    counts: { questions: number; tasks: number }
    /** Nothing the card holds waits on the person, and every session it holds was read. */
    isClear: boolean
    isOpen: boolean
  }

/** A session that is no coordinator and that none runs, as All draws it. */
type OtherSession = SessionLine & { kind: 'session' }

/**
 * A helper, or a coordinator, that waits on the person's answer or approval in its own terminal. All draws it above every
 * card, as it draws an open dialog.
 */
export type BlockedAgent = {
  id: string
  name: string
  mark: typeof TERMINAL_WAIT_MARK
  /** The session that started it, with its machine when it is not this one, or null when none did. */
  startedBy: string | null
  summary: string | null
  /** Its own session, or the one that started it when All lists no session of its own. */
  opens: SessionKey
}

/** What the person folded or opened, by coordinator. */
export type CardFolds = ReadonlyMap<SessionKey, boolean>

/** The sessions and rows the last draw showed, by session key and row id, in their order. */
export type ShownOrder = readonly string[]

export type SessionsPage = {
  blockedAgents: BlockedAgent[]
  /**
   * A card for every coordinator, each followed by those of the coordinators it runs, and a line for every other session
   * with open work. Coordinators with something waiting come first, then other sessions with something waiting, then the
   * coordinators with nothing waiting, then the rest.
   */
  sessions: (SessionCard | OtherSession)[]
  /** The sessions with no open work, which All folds away. */
  quiet: ScopedStatusNode[]
  /** The folds to keep once a draw shows this page. */
  folds: CardFolds
  /** The order to keep once a draw shows this page. */
  order: ShownOrder
}

/** A session and every session under it. */
export const everyUnder = (node: ScopedStatusNode): ScopedStatusNode[] => [node, ...node.children.flatMap(everyUnder)]

const runsOthers = (node: ScopedStatusNode): boolean =>
  node.children.some(child => child.state !== 'ended' || runsOthers(child))

/** A session is a coordinator by its label too, so it stays one between tasks, while it runs no session. */
export const isCoordinator = (node: ScopedStatusNode): boolean =>
  runsOthers(node) || (node.hasCoordinatorLabel === true && node.state !== 'ended')

const heldBy = (node: ScopedStatusNode): ScopedStatusNode[] => [
  node,
  ...node.children.filter(child => !isCoordinator(child)).flatMap(heldBy),
]

const coordinatorsUnder = (node: ScopedStatusNode): ScopedStatusNode[] =>
  node.children.flatMap(child => (isCoordinator(child) ? [child] : coordinatorsUnder(child)))

/**
 * Whether a card or a session's line lists the ask. All draws the others, a stopped turn or an open dialog, above every
 * card, so that no fold hides them.
 */
export const isCardAsk = ({ ask }: ScopedAskRow): boolean => ask.kind === 'question' || ask.kind === 'task'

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
  const startedBy = (n: ScopedStatusNode) =>
    n.sessionKey === pageKey
      ? null
      : [sessionDisplayName(n.sessionName), scopedRowOrigin(n.host, null)].filter(Boolean).join(' · ')
  const mark = TERMINAL_WAIT_MARK

  const listed = terminals.flatMap((t): BlockedAgent[] => {
    const own = t.sessionKey === null ? undefined : nodes.get(t.sessionKey)
    if (!t.isBlocked || own?.asks.some(row => !isCardAsk(row))) return []
    const starter = live.find(n => n.children.some(c => c === own)) ?? live.find(n => helperOf(n, t))
    if (!starter && !(own && isCoordinator(own))) return []
    const helper = starter && helperOf(starter, t)
    const name = own ? sessionDisplayName(own.sessionName) : helper?.name
    const opens = own ?? starter
    if (name === undefined || !opens) return []
    return [
      {
        id: `scoped-blocked ${t.address}`,
        name,
        mark,
        startedBy: starter ? startedBy(starter) : null,
        summary: helper?.summary ?? null,
        opens: opens.sessionKey,
      },
    ]
  })
  const unlisted = live.flatMap(n =>
    n.delegates
      .filter(d => d.status === 'blocked' && !terminals.some(t => t.host === n.host && t.ref === d.ref))
      .map(d => ({
        id: `scoped-blocked ${n.sessionKey} ${d.ref ?? d.name}`,
        name: d.name,
        mark,
        startedBy: startedBy(n),
        summary: d.summary,
        opens: n.sessionKey,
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

/**
 * How a page of several sessions keeps the order its last draw showed, `order`: a new item comes last. `isOpening` sorts
 * the page afresh instead. `isKept` says whether to keep this draw's order, which starts once every session was read.
 */
export function keepsShownOrder(
  order: ShownOrder,
  { unreadSessions }: Pick<ScopedView, 'unreadSessions'>,
  isOpening = false,
) {
  const shown = new Set(order)
  const places = new Map((isOpening ? [] : order).map((id, place) => [id, place]))
  const inShownOrder = <T>(items: readonly T[], idOf: (item: T) => string): T[] => {
    const placeOf = (item: T) => places.get(idOf(item)) ?? places.size
    return [...items].sort((a, b) => placeOf(a) - placeOf(b))
  }

  return { isKept: unreadSessions === 0 || order.length > 0, wasShown: (id: string) => shown.has(id), inShownOrder }
}

/**
 * All, as cards for the coordinators and lines for the rest. `folds` and `order` are what the last draw kept, both
 * empty at first. Once every session was read, the first card with rows opens, and what shows holds its order until the
 * person comes to All again. A new ask changes a count or adds a row last. It never opens a card or moves a row.
 * `replyingTo` is the row with an open reply, whose card is always open, so a session that moves under a folded
 * coordinator keeps the reply. `isOpening` says the person comes to All with this draw, which sorts it afresh.
 */
export function sessionsPage(
  view: ScopedView,
  folds: CardFolds,
  order: ShownOrder,
  replyingTo: string | null = null,
  isOpening = false,
): SessionsPage {
  const { isKept, wasShown, inShownOrder } = keepsShownOrder(order, view, isOpening)
  const unreadable = new Set(view.degradedSources.flatMap(d => d.affectedSessionKeys))
  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const blockedAgents = inShownOrder(blockedAgentsOf(nodes, view.terminals), a => a.id)
  const holders = new Set(blockedAgents.map(a => a.opens))
  const isWaiting = (nodes: readonly ScopedStatusNode[]) =>
    nodes.some(n => n.asks.length > 0 || holders.has(n.sessionKey))
  const groups = new Map(
    [...nodes.values()].map(n => [n, (isWaiting(everyUnder(n)) ? 0 : 2) + (isCoordinator(n) ? 0 : 1)]),
  )
  const groupOf = (n: ScopedStatusNode) => groups.get(n) ?? groups.size
  const byNeed = (a: ScopedStatusNode, b: ScopedStatusNode) => groupOf(a) - groupOf(b) || byName(a, b)
  const ordered = (nodes: readonly ScopedStatusNode[]) => inShownOrder([...nodes].sort(byNeed), n => n.sessionKey)
  const lineOf = (node: ScopedStatusNode, held: readonly ScopedStatusNode[]): SessionLine => {
    const asks = held.flatMap(n => n.asks).filter(isCardAsk)
    return {
      sessionKey: node.sessionKey,
      node,
      mark: sessionMark(node, asks.length > 0 && node.asks.every(isCardAsk)),
      name: sessionDisplayName(node.sessionName),
      origin: originOf(node),
      sentence: sessionSentence(node),
      asks: inShownOrder(asks.sort(compareAsksOwnFirst(node.sessionKey)), scopedAskId),
      unread: unreadNoteOf(held, unreadable),
    }
  }
  const cardsOf = (nodes: readonly ScopedStatusNode[], parent: TreePlace | null): SessionCard[] =>
    ordered(nodes).flatMap((node, i): SessionCard[] => {
      const place = parent === null ? TOP_PLACE : placeUnder(parent, i < nodes.length - 1)
      const held = heldBy(node)
      const line = lineOf(node, held)
      const nested = coordinatorsUnder(node)
      const questions = line.asks.filter(r => r.ask.kind === 'question').length
      const isRowShown = line.asks.some(r => wasShown(scopedAskId(r)))
      const isReplyOpen = line.asks.some(r => scopedAskId(r) === replyingTo)
      const card: SessionCard = {
        kind: 'card',
        ...line,
        ...place,
        hasCardsUnder: nested.length > 0,
        counts: { questions, tasks: line.asks.length - questions },
        isClear: !isWaiting(held) && line.unread === null,
        isOpen: isReplyOpen || (folds.get(node.sessionKey) ?? isRowShown),
      }
      return [card, ...cardsOf(nested, place)]
    })

  const { active, quiet } = partitionStatusNodes(view.status.nodes.filter(n => !isCoordinator(n)))
  const unopened = ordered([...view.status.nodes.filter(isCoordinator), ...active]).flatMap(
    (n): SessionsPage['sessions'] =>
      isCoordinator(n) ? cardsOf([n], null) : [{ kind: 'session', ...lineOf(n, everyUnder(n)) }],
  )
  const isEveryRead = view.unreadSessions === 0
  const opensFirst = isEveryRead && order.length === 0
  const firstWithRows = opensFirst ? unopened.find(s => s.kind === 'card' && s.asks.length > 0) : undefined
  const sessions = unopened.map(s => (s === firstWithRows && !folds.has(s.sessionKey) ? { ...s, isOpen: true } : s))
  const cards = sessions.filter(s => s.kind === 'card')
  const shown = [
    ...blockedAgents.map(a => a.id),
    ...sessions.flatMap(s => [s.sessionKey, ...(s.kind === 'session' || s.isOpen ? s.asks.map(scopedAskId) : [])]),
  ]

  return {
    blockedAgents,
    sessions,
    quiet,
    folds: isKept ? new Map([...folds, ...cards.map((c): [SessionKey, boolean] => [c.sessionKey, c.isOpen])]) : folds,
    order: isKept ? shown : order,
  }
}
