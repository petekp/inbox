import type { SessionKey } from '../../core/domain/session-tree'
import { SESSION_CARD_COPY } from '../../core/view/scoped-cards'
import type { PageBlockedAgent } from '../../core/view/coordinator-page'
import type { SessionCard, SessionLine, SessionsPage } from '../../core/view/scoped-cards'
import { NEEDS_YOU_NOW, scopedRowSource } from '../../core/view/scoped-groups'
import { scopedAskId } from '../../core/view/scoped-plan'
import type { ScopedAskRow } from '../../core/view/scoped-view'
import type { Block, StatusLine, TreeStroke } from './blocks'
import { button } from './blocks'
import { cardIdOf } from './card-block'
import type { CardBlock } from './card-block'
import { addReplyTarget, type ScopedActionTarget, type ScopedReplyTarget } from './draw-scoped'
import { askRowBlock, type ScopedRowUi } from './draw-scoped-ask'
import { pastStrokes } from './draw-scoped-tree'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'

/** What the page's rows draw with, and the maps that what they do is added to. */
type PageRows = {
  ui: ScopedRowUi
  actions: Map<string, ScopedActionTarget>
  replyTargets: Map<string, ScopedReplyTarget>
  lookup: (key: SessionKey) => RowSession | undefined
  clock: RowClock
}

const shownCards = (page: SessionsPage): SessionCard[] => page.cards.filter(c => c.isOpen)

const rowIdsIn = (lines: readonly SessionLine[]): string[] => lines.flatMap(l => l.asks.map(scopedAskId))

/** The rows the page shows, in the order it draws them. */
export const pageRowIds = (page: SessionsPage): string[] => rowIdsIn([...shownCards(page), ...page.sessions])

/** The page's rows in the same order, with the rows its folded cards hide. */
export const everyPageRowId = (page: SessionsPage): string[] => rowIdsIn([...page.cards, ...page.sessions])

/** The card each row is in, whether or not the card shows it. */
export const cardKeysOf = (page: SessionsPage): ReadonlyMap<string, SessionKey> =>
  new Map(page.cards.flatMap(c => c.asks.map((row): [string, SessionKey] => [scopedAskId(row), c.sessionKey])))

function askBlock(row: ScopedAskRow, line: SessionLine, depth: number, tree: TreeStroke[], o: PageRows): Block {
  const entry = o.lookup(row.sessionKey)
  const isOwn = row.sessionKey === line.sessionKey
  const source = scopedRowSource(
    { ...row, shownAgent: null },
    { id: line.sessionKey, title: line.name, sessionKey: line.sessionKey },
  )
  addReplyTarget(o.replyTargets, row, entry)

  return askRowBlock(row, {
    ui: o.ui,
    isSelected: scopedAskId(row) === o.ui.selectedKey,
    actions: o.actions,
    entry,
    opens: row.sessionKey,
    age: o.clock.ageOf(row.ask.at),
    ...(source ? { source } : {}),
    context: isOwn ? null : row.goal,
    depth,
    ...(tree.length > 0 ? { tree } : {}),
  })
}

/**
 * A coordinator's header, then its rows while it is open. The rows line up with the header's tile. In a card with other
 * cards under it, they step in instead, on the connector that runs to those cards.
 */
function cardBlocks(card: SessionCard, o: PageRows): Block[] {
  const { depth, hasCardsUnder } = card
  const past = pastStrokes(card.ancestorHasMore)
  const id = cardIdOf(card.sessionKey)
  const header: CardBlock = {
    kind: 'card',
    id,
    opens: card.sessionKey,
    depth,
    tree: [
      ...past,
      ...(card.branch === null ? [] : [{ depth: depth - 1, is: card.branch }]),
      ...(hasCardsUnder ? [{ depth, is: 'down' as const }] : []),
    ],
    name: card.name,
    origin: card.origin,
    sentence: card.sentence,
    note: card.unread,
    counts: card.counts,
    isClear: card.isClear,
    isOpen: card.isOpen,
    toggle:
      card.asks.length === 0
        ? null
        : button(`${id} toggle`, card.isOpen ? SESSION_CARD_COPY.fold : SESSION_CARD_COPY.unfold, 'quiet', {
            is: 'view',
            change: { toggleFold: id },
          }),
  }
  if (!card.isOpen) return [header]
  const beside = card.branch === 'mid' ? [...past, { depth: depth - 1, is: 'past' as const }] : past
  const tree = hasCardsUnder ? [...beside, { depth, is: 'mid' as const }] : beside

  return [header, ...card.asks.map(row => askBlock(row, card, hasCardsUnder ? depth + 1 : depth, tree, o))]
}

/** A session that is no coordinator: its name and its sentence, then what waits on it. */
function lineBlocks(line: SessionLine, o: PageRows): Block[] {
  const { asks } = line
  const under = [line.origin, line.sentence].filter(text => text !== null)
  const session: StatusLine = {
    kind: 'status',
    id: `scoped-node ${line.sessionKey}`,
    depth: 0,
    mark: line.mark,
    name: line.name,
    isBold: false,
    nameLevel: 'supporting',
    stall: line.unread ? { text: line.unread, tone: 'muted' } : null,
    under: under.map(text => ({ text, level: 'muted' })),
    buttons: [],
    opens: line.sessionKey,
    ...(asks.length > 0 ? { tree: [{ depth: 0, is: 'down' }] } : {}),
  }

  return [
    session,
    ...asks.map((row, i) => askBlock(row, line, 1, [{ depth: 0, is: i === asks.length - 1 ? 'last' : 'mid' }], o)),
  ]
}

function blockedAgentBlock(agent: PageBlockedAgent): StatusLine {
  const under = [agent.startedBy, agent.summary].filter(text => text !== null)

  return {
    kind: 'status',
    id: agent.id,
    depth: 0,
    mark: agent.mark,
    name: agent.name,
    isBold: false,
    nameLevel: 'plain',
    stall: null,
    under: under.map(text => ({ text, level: 'muted' })),
    buttons: [],
    ...(agent.opens === null ? {} : { opens: agent.opens }),
  }
}

/** The stopped turns and open dialogs in `blocks`, then the helpers and coordinators that wait in their own terminal, under one title that counts both. */
export function withBlockedAgents(blocks: readonly Block[], agents: readonly PageBlockedAgent[]): Block[] {
  if (agents.length === 0) return [...blocks]
  const title = `scoped-group-${NEEDS_YOU_NOW.id}`
  const rows = agents.map(blockedAgentBlock)
  if (blocks.some(b => b.id === title)) {
    const counted = blocks.map(b =>
      b.kind === 'heading' && b.id === title ? { ...b, count: (b.count ?? 0) + rows.length } : b,
    )
    return [...counted, ...rows]
  }
  const heading: Block = {
    kind: 'heading',
    id: title,
    text: NEEDS_YOU_NOW.title,
    count: rows.length,
    mark: { text: '!', tone: 'needsYou', isRunning: false },
    buttons: [],
    isLabel: false,
  }

  return [...blocks, heading, ...rows]
}

/** The coordinators' cards, then the other sessions, with a section's space between the two and above them. */
export function sessionsPageBlocks(page: SessionsPage, o: PageRows, isFirst: boolean): Block[] {
  const cards = page.cards.flatMap(card => cardBlocks(card, o))
  const lines = page.sessions.flatMap(line => lineBlocks(line, o))
  const isSpacedAbove = !isFirst && cards.length + lines.length > 0
  const areBothShown = cards.length > 0 && lines.length > 0

  return [
    ...(isSpacedAbove ? [{ kind: 'gap' as const, id: 'gap sessions' }] : []),
    ...cards,
    ...(areBothShown ? [{ kind: 'gap' as const, id: 'gap other sessions' }] : []),
    ...lines,
  ]
}
