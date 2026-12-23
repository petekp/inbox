import { partitionStatusNodes, type ScopedAskRow, type ScopedStatusNode, type ScopedView } from './scoped-view'
import { compareGroupedAsks } from './scoped-groups'
import { scopedAskId } from './scoped-plan'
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
  /** What the session does now, as its Status headline says it, or null before its Status has one. */
  sentence: string | null
  /** The questions and tasks to list under the session, in the order to draw them. */
  asks: ScopedAskRow[]
  unread: UnreadNote | null
}

/**
 * A coordinator as All draws it: a header that folds the rows of what the card holds. A card holds its coordinator and
 * the sessions under it, down to the next coordinator, which has its own card. So each ask is in one card only.
 */
export type SessionCard = SessionLine & {
  /** How many coordinators run this one, one above the other. */
  depth: number
  /** Whether this is the last card among its siblings. Null for a card at the top. */
  branch: 'mid' | 'last' | null
  /** For each depth above the card's own, whether the card it hangs from there has a sibling below. */
  ancestorHasMore: boolean[]
  /** Whether the cards of the coordinators it runs follow. */
  hasCardsUnder: boolean
  counts: { questions: number; tasks: number }
  /** Nothing the card holds waits on the person, and every session it holds was read. */
  isClear: boolean
  isOpen: boolean
}

/** What the person folded or opened, by coordinator. */
export type CardFolds = ReadonlyMap<SessionKey, boolean>

/** The sessions and rows the last draw showed, by session key and row id, in their order. */
export type ShownOrder = readonly string[]

export type SessionsPage = {
  /** Every coordinator, each followed by the coordinators it runs. */
  cards: SessionCard[]
  /** The sessions that are no coordinator and that none runs. */
  sessions: SessionLine[]
  /** The sessions with no open work, which All folds away. */
  quiet: ScopedStatusNode[]
  /** The folds to keep once a draw shows this page. */
  folds: CardFolds
  /** The order to keep once a draw shows this page. */
  order: ShownOrder
}

const everyUnder = (node: ScopedStatusNode): ScopedStatusNode[] => [node, ...node.children.flatMap(everyUnder)]

const runsOthers = (node: ScopedStatusNode): boolean =>
  node.children.some(child => child.state !== 'ended' || runsOthers(child))

/** A session is a coordinator by its role too, so it stays one between tasks, while it runs no session. */
const isCoordinator = (node: ScopedStatusNode): boolean =>
  runsOthers(node) || (node.role === 'coordinator' && node.state !== 'ended')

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

const isWaiting = (nodes: readonly ScopedStatusNode[]): boolean => nodes.some(n => n.asks.length > 0)

/** Sessions with something waiting on them or under them first, then by name. */
function byNeed(a: ScopedStatusNode, b: ScopedStatusNode): number {
  return (
    Number(isWaiting(everyUnder(b))) - Number(isWaiting(everyUnder(a))) ||
    sessionDisplayName(a.sessionName).localeCompare(sessionDisplayName(b.sessionName)) ||
    a.sessionKey.localeCompare(b.sessionKey)
  )
}

function unreadNoteOf(nodes: readonly ScopedStatusNode[], unreadable: ReadonlySet<SessionKey>): UnreadNote | null {
  if (nodes.some(n => n.state === 'unreachable')) return 'unreachable'
  if (nodes.some(n => unreadable.has(n.sessionKey))) return "can't be read"
  return nodes.some(n => n.isUnread) ? 'reading' : null
}

/**
 * All, as cards for the coordinators and lines for the rest. `folds` and `order` are what the last draw kept, both
 * empty at first. Once every session was read, the first card with rows opens, and what shows holds its order from then
 * on. A new ask changes a count or adds a row last. It never opens a card or moves a row.
 */
export function sessionsPage(view: ScopedView, folds: CardFolds, order: ShownOrder): SessionsPage {
  const places = new Map(order.map((id, place) => [id, place]))
  const unreadable = new Set(view.degradedSources.flatMap(d => d.affectedSessionKeys))
  const inShownOrder = <T>(items: readonly T[], idOf: (item: T) => string): T[] => {
    const placeOf = (item: T) => places.get(idOf(item)) ?? places.size
    return [...items].sort((a, b) => placeOf(a) - placeOf(b))
  }
  const ordered = (nodes: readonly ScopedStatusNode[]) => inShownOrder([...nodes].sort(byNeed), n => n.sessionKey)
  const lineOf = (node: ScopedStatusNode, held: readonly ScopedStatusNode[]): SessionLine => {
    const asks = held.flatMap(n => n.asks).filter(isCardAsk)
    return {
      sessionKey: node.sessionKey,
      node,
      mark: sessionMark(node, asks.length > 0 && node.asks.every(isCardAsk)),
      name: sessionDisplayName(node.sessionName),
      sentence: sessionSentence(node),
      asks: inShownOrder(asks.sort(compareGroupedAsks), scopedAskId),
      unread: unreadNoteOf(held, unreadable),
    }
  }
  const cardsOf = (nodes: readonly ScopedStatusNode[], ancestorHasMore: boolean[], depth: number): SessionCard[] =>
    ordered(nodes).flatMap((node, i): SessionCard[] => {
      const held = heldBy(node)
      const line = lineOf(node, held)
      const hasMore = i < nodes.length - 1
      const nested = coordinatorsUnder(node)
      const questions = line.asks.filter(r => r.ask.kind === 'question').length
      const isRowShown = line.asks.some(r => places.has(scopedAskId(r)))
      const card: SessionCard = {
        ...line,
        depth,
        branch: depth === 0 ? null : hasMore ? 'mid' : 'last',
        ancestorHasMore,
        hasCardsUnder: nested.length > 0,
        counts: { questions, tasks: line.asks.length - questions },
        isClear: !isWaiting(held) && line.unread === null,
        isOpen: folds.get(node.sessionKey) ?? isRowShown,
      }
      return [card, ...cardsOf(nested, depth === 0 ? [] : [...ancestorHasMore, hasMore], depth + 1)]
    })

  const [coordinators, others] = [true, false].map(is => view.status.nodes.filter(n => isCoordinator(n) === is))
  const { active, quiet } = partitionStatusNodes(others ?? [])
  const unopened = cardsOf(coordinators ?? [], [], 0)
  const isEveryRead = view.unreadSessions === 0
  const opensFirst = isEveryRead && order.length === 0
  const firstWithRows = opensFirst ? unopened.find(c => c.asks.length > 0) : undefined
  const cards = unopened.map(c => (c === firstWithRows && !folds.has(c.sessionKey) ? { ...c, isOpen: true } : c))
  const sessions = ordered(active).map(n => lineOf(n, everyUnder(n)))
  const isKept = isEveryRead || order.length > 0
  const shownIn = (l: SessionLine, isOpen: boolean) => [l.sessionKey, ...(isOpen ? l.asks.map(scopedAskId) : [])]

  return {
    cards,
    sessions,
    quiet,
    folds: isKept ? new Map([...folds, ...cards.map((c): [SessionKey, boolean] => [c.sessionKey, c.isOpen])]) : folds,
    order: isKept ? [...cards.flatMap(c => shownIn(c, c.isOpen)), ...sessions.flatMap(s => shownIn(s, true))] : order,
  }
}
