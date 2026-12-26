import type { SessionKey } from '../../core/domain/session-tree'
import { SESSION_CARD_COPY, isOpenRow, needsPerson, type CardRow, type SessionCard } from '../../core/view/scoped-cards'
import type { PageBlockedAgent } from '../../core/view/coordinator-page'
import { scopedRowSource } from '../../core/view/scoped-groups'
import type { Block, Button, RowBlock, TreeStroke } from './blocks'
import { button, GO_THERE } from './blocks'
import type { CardBlock } from './card-block'
import { addReplyTarget } from './draw-scoped'
import { askRowBlock } from './draw-scoped-ask'
import { fromLines } from './draw-scoped-buttons'
import type { PageRows } from './draw-scoped-rows'
import { scopedSettledBlock } from './draw-scoped-settled'

/** Where a block hangs: its depth, its connectors, and the columns that run on past it to the blocks below. */
type Place = { depth: number; tree: TreeStroke[]; past: TreeStroke[] }

const headerIdOf = ({ kind, sessionKey }: SessionCard): string =>
  `${kind === 'coordinator' ? 'card' : 'scoped-node'} ${sessionKey}`

const underwayIdOf = (card: SessionCard): string => `underway ${headerIdOf(card)}`

/** The headers and open rows of `cards`, in the order to draw them. */
export const cardStopIds = (cards: readonly SessionCard[]): string[] =>
  cards.flatMap(c => [headerIdOf(c), ...c.rows.filter(isOpenRow).map(r => r.id), ...cardStopIds(c.cards)])

/** The first open row of `cards`, or null. */
export const firstCardRowId = (cards: readonly SessionCard[]): string | null =>
  cards.flatMap(c => [c.rows.find(isOpenRow)?.id ?? firstCardRowId(c.cards)]).find(id => id !== null) ?? null

/**
 * An agent that waits in its own terminal, at `place` in the card of session `holderKey`, or on that session's page
 * when `place` is null. Its row opens to why it waits and the way there. A card names the session that started it under
 * the row's title, and a page on the open row's "From" line.
 */
export function blockedAgentBlock(
  agent: PageBlockedAgent,
  holderKey: SessionKey,
  place: Pick<Place, 'depth' | 'tree'> | null,
  o: PageRows,
): RowBlock {
  const { id, startedBy } = agent
  const sessionKey = agent.opens ?? holderKey
  const isSelected = id === o.ui.selectedKey
  const isCollapsed = o.ui.collapsedRows.has(id)
  const isOpen = isSelected && !isCollapsed
  const terminal = agent.terminal ?? o.lookup(sessionKey)?.terminal
  const buttonId = `${id} session`
  if (isOpen && terminal)
    o.actions.set(buttonId, {
      id: buttonId,
      sessionKey,
      label: GO_THERE,
      preconditions: [],
      focusTerminal: terminal,
    })
  const starter = startedBy === null || startedBy.sessionKey === holderKey ? null : startedBy
  const isStarterFollowed = starter?.sessionKey === o.ui.followedKey
  const from =
    starter && isOpen && place === null
      ? fromLines(starter.from, {
          id: `${id} starter`,
          sessionKey: starter.sessionKey,
          terminal: isStarterFollowed ? null : (o.lookup(starter.sessionKey)?.terminal ?? null),
          actions: o.actions,
        })
      : []

  return {
    kind: 'row',
    id,
    depth: place?.depth ?? 0,
    tree: place?.tree ?? [],
    mark: agent.mark,
    title: agent.title,
    age: null,
    ...(starter && place ? { source: starter.name } : {}),
    ...(agent.opens === null ? {} : { opens: agent.opens }),
    feedback: null,
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...(isCollapsed ? { isCollapsed: true as const } : {}),
    body: [
      ...(isOpen && agent.summary ? [{ part: 'context' as const, text: agent.summary, tone: 'muted' as const }] : []),
      ...from,
    ],
    buttons: isOpen && terminal ? [button(buttonId, GO_THERE, 'normal', { is: 'focusTerminal' })] : [],
    field: null,
  }
}

function rowBlock(r: CardRow, card: SessionCard, place: Place, o: PageRows): Block {
  if (r.is === 'agent') return blockedAgentBlock(r.agent, card.sessionKey, place, o)
  const { row } = r
  const entry = o.lookup(row.sessionKey)
  const isOwn = row.sessionKey === card.sessionKey
  const source = scopedRowSource(
    { ...row, shownAgent: null },
    { id: card.sessionKey, title: card.name, sessionKey: card.sessionKey },
  )
  const { depth, tree } = place
  if (row.settled) return scopedSettledBlock(row, row.settled, o, { depth, tree, ...(source ? { source } : {}) })
  addReplyTarget(o.replyTargets, row, entry)

  return askRowBlock(row, {
    ui: o.ui,
    isSelected: r.id === o.ui.selectedKey,
    actions: o.actions,
    entry,
    opens: row.sessionKey,
    age: o.clock.ageOf(row.ask.at),
    card: { source, isOwn },
    context: isOwn ? null : row.goal,
    depth,
    tree,
  })
}

type Item = (place: Place) => Block[]

const goThereButton = (card: SessionCard, o: PageRows): Button | null => {
  const { sessionKey } = card
  const terminal = o.lookup(sessionKey)?.terminal
  if (!terminal || sessionKey === o.ui.followedKey) return null
  const id = `${headerIdOf(card)} go`
  o.actions.set(id, { id, sessionKey, label: GO_THERE, preconditions: [], focusTerminal: terminal })

  return button(id, GO_THERE, 'quiet', { is: 'focusTerminal' })
}

const underwayBlock = (card: SessionCard, { depth, tree }: Place, o: PageRows): Block => ({
  kind: 'underway',
  id: underwayIdOf(card),
  depth,
  tree,
  isWorking: card.isWorking,
  text: card.sentence ?? (card.isWorking ? SESSION_CARD_COPY.working : SESSION_CARD_COPY.idle),
  goThere: goThereButton(card, o),
})

const moreBlock = (card: SessionCard, { depth, tree }: Place): Block => ({
  kind: 'cardMore',
  id: `more ${headerIdOf(card)}`,
  opens: card.sessionKey,
  header: headerIdOf(card),
  depth,
  tree,
  text: SESSION_CARD_COPY.moreForYou(card.moreCount),
})

/** What a session's card holds under its name: what it does now, its rows, the way to the rest, and the coordinators it runs. */
const itemsOf = (card: SessionCard, isOneLine: boolean, o: PageRows): Item[] => [
  ...(isOneLine ? [] : [(place: Place) => [underwayBlock(card, place, o)]]),
  ...card.rows.map(r => (place: Place) => [rowBlock(r, card, place, o)]),
  ...(card.moreCount > 0 ? [(place: Place) => [moreBlock(card, place)]] : []),
  ...card.cards.map(c => (place: Place) => insideBlocks(c, place, o)),
]

const nameBlock = (
  card: SessionCard,
  { depth, tree }: Place,
  form: Pick<CardBlock, 'isInside' | 'isOneLine'>,
  o: PageRows,
): CardBlock => ({
  kind: 'card',
  id: headerIdOf(card),
  opens: card.sessionKey,
  depth,
  tree,
  name: card.name,
  origin: card.origin,
  sentence: form.isOneLine ? card.sentence : null,
  note: card.unread,
  isSelected: headerIdOf(card) === o.ui.selectedKey,
  ...form,
})

/** A coordinator inside another one's card: its name, then on its connectors all it holds. */
function insideBlocks(card: SessionCard, place: Place, o: PageRows): Block[] {
  const { depth, past } = place
  const isOneLine = !needsPerson(card)
  const items = itemsOf(card, isOneLine, o)

  return [
    nameBlock(card, place, { isInside: true, isOneLine }, o),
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

const TOP: Place = { depth: 0, tree: [], past: [] }

/** Each session's name, and under it the card of all it holds, whose first level hangs on no connector. */
export function sessionsPageBlocks(cards: readonly SessionCard[], o: PageRows): Block[] {
  return cards.flatMap((card): Block[] => {
    const held = itemsOf(card, false, o).flatMap(blocksAt => blocksAt(TOP))
    const end: Block = { kind: 'cardEnd', id: `end ${headerIdOf(card)}` }
    const cardId = underwayIdOf(card)

    return [
      nameBlock(card, TOP, { isInside: false, isOneLine: false }, o),
      ...[...held, end].map(b => ({ ...b, cardId })),
    ]
  })
}
