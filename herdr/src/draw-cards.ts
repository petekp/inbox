import type { SessionKey } from '../../core/domain/session-tree'
import { SESSION_CARD_COPY, type BlockedAgent, type CardRow, type SessionCard } from '../../core/view/scoped-cards'
import { scopedRowSource } from '../../core/view/scoped-groups'
import type { Block, RowBlock, TreeStroke } from './blocks'
import { button, GO_TO_TERMINAL } from './blocks'
import type { CardBlock } from './card-block'
import { addReplyTarget, type ScopedActionTarget, type ScopedReplyTarget } from './draw-scoped'
import { askRowBlock, type ScopedRowUi } from './draw-scoped-ask'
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

/** Where a block hangs: its depth, its connectors, and the columns that run on past it to the blocks below. */
type Place = { depth: number; tree: TreeStroke[]; past: TreeStroke[] }

const headerIdOf = ({ kind, sessionKey }: SessionCard): string =>
  `${kind === 'coordinator' ? 'card' : 'scoped-node'} ${sessionKey}`

/** The headers and rows of `cards`, in the order to draw them. */
export const cardStopIds = (cards: readonly SessionCard[]): string[] =>
  cards.flatMap(c => [headerIdOf(c), ...c.rows.map(r => r.id), ...cardStopIds(c.cards)])

/** The first row of `cards`, or null. */
export const firstCardRowId = (cards: readonly SessionCard[]): string | null =>
  cards.flatMap(c => [c.rows[0]?.id ?? firstCardRowId(c.cards)]).find(id => id !== null) ?? null

/** An agent that waits in its own terminal. Its row opens to why it waits and the way there. */
function agentBlock(agent: BlockedAgent, card: SessionCard, { depth, tree }: Place, o: PageRows): RowBlock {
  const { id, startedBy, opens } = agent
  const isSelected = id === o.ui.selectedKey
  const isCollapsed = o.ui.collapsedRows.has(id)
  const isOpen = isSelected && !isCollapsed
  const terminal = agent.terminal ?? o.lookup(opens)?.terminal
  const buttonId = `${id} session`
  if (isOpen && terminal)
    o.actions.set(buttonId, {
      id: buttonId,
      sessionKey: opens,
      label: GO_TO_TERMINAL,
      preconditions: [],
      focusTerminal: terminal,
    })
  const source = startedBy === null || startedBy.sessionKey === card.sessionKey ? null : startedBy.name

  return {
    kind: 'row',
    id,
    depth,
    tree,
    mark: agent.mark,
    title: agent.title,
    age: null,
    ...(source === null ? {} : { source, isSourceUnder: true as const }),
    opens,
    feedback: null,
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...(isCollapsed ? { isCollapsed: true as const } : {}),
    body: isOpen && agent.summary ? [{ part: 'context', text: agent.summary, tone: 'muted' }] : [],
    buttons: isOpen && terminal ? [button(buttonId, GO_TO_TERMINAL, 'normal', { is: 'focusTerminal' })] : [],
    field: null,
  }
}

function rowBlock(r: CardRow, card: SessionCard, place: Place, o: PageRows): Block {
  if (r.is === 'agent') return agentBlock(r.agent, card, place, o)
  const { row } = r
  const entry = o.lookup(row.sessionKey)
  const isOwn = row.sessionKey === card.sessionKey
  const source = scopedRowSource(
    { ...row, shownAgent: null },
    { id: card.sessionKey, title: card.name, sessionKey: card.sessionKey },
  )
  addReplyTarget(o.replyTargets, row, entry)

  return {
    ...askRowBlock(row, {
      ui: o.ui,
      isSelected: r.id === o.ui.selectedKey,
      actions: o.actions,
      entry,
      opens: row.sessionKey,
      age: o.clock.ageOf(row.ask.at),
      ...(source ? { source } : {}),
      context: isOwn ? null : row.goal,
      depth: place.depth,
      tree: place.tree,
    }),
    ...(source ? { isSourceUnder: true as const } : {}),
  }
}

/** A session's header, then on its connectors its rows, the way to the rest of them, and the coordinators it runs. */
function cardBlocks(card: SessionCard, { depth, tree, past }: Place, o: PageRows): Block[] {
  const id = headerIdOf(card)
  const items: ((place: Place) => Block[])[] = [
    ...card.rows.map(r => (place: Place) => [rowBlock(r, card, place, o)]),
    ...(card.moreCount > 0
      ? [
          (place: Place): Block[] => [
            {
              kind: 'cardMore',
              id: `more ${id}`,
              opens: card.sessionKey,
              header: id,
              depth: place.depth,
              tree: place.tree,
              text: SESSION_CARD_COPY.moreForYou(card.moreCount),
            },
          ],
        ]
      : []),
    ...card.cards.map(c => (place: Place) => cardBlocks(c, place, o)),
  ]
  const header: CardBlock = {
    kind: 'card',
    id,
    opens: card.sessionKey,
    depth,
    tree,
    name: card.name,
    origin: card.origin,
    sentence: card.sentence,
    note: card.unread,
    isSelected: id === o.ui.selectedKey,
  }

  return [
    header,
    ...items.flatMap((blocksAt, i) => {
      const isLast = i === items.length - 1
      return blocksAt({
        depth: depth + 1,
        tree: [...past, { depth, is: isLast ? 'last' : 'mid' }],
        past: isLast ? past : [...past, { depth, is: 'past' }],
      })
    }),
  ]
}

/** The cards. A coordinator's has a frame around all it holds, and other sessions stand in the list without one. */
export function sessionsPageBlocks(cards: readonly SessionCard[], o: PageRows): Block[] {
  return cards.flatMap((card): Block[] => {
    const id = headerIdOf(card)
    const isFramed = card.kind === 'coordinator'
    const end: Block[] = isFramed ? [{ kind: 'cardEnd', id: `end ${id}` }] : []

    return [...cardBlocks(card, { depth: 0, tree: [], past: [] }, o), ...end].map(b => ({
      ...b,
      card: { id, isFramed },
    }))
  })
}
