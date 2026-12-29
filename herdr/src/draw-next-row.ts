import { elsewhereOf, hasHadRows, isNextOpen, type KeptNext, type NextRow } from '../../core/view/next-session'
import type { EmptyElsewhere, NextTab } from '../../core/view/empty-tab'
import { holdsUpLineOf } from '../../core/view/rows'
import { SETTLED_MS } from '../../core/view/timing'
import { SESSION_CARD_COPY } from '../../core/view/scoped-cards'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import type { SessionKey } from '../../core/domain/session-tree'
import { NOT_NOW_KEY } from '../../core/view/help'
import { PUT_AWAY_COPY, askedBy, canPutAway } from '../../core/view/next-put-away'
import { button, type Block, type Button } from './blocks'
import { addReplyTarget } from './draw-ask-groups'
import { blockedAgentBlock } from './draw-blocked-agent'
import { idsIn } from './draw-coordinator'
import { askRowBlock } from './draw-scoped-ask'
import { findingRowBlock, type PageRows } from './draw-scoped-rows'
import { scopedSettledBlock } from './draw-scoped-settled'
import type { ScopedActionTarget } from './draw-scoped'
import { isSettlingAway, type PutAwayDraw, type PutAwayPress } from './put-away'
import type { RowSession } from './row-inputs'

/** The next session's row that a list last drew on an empty tab, by its block, and the session it is from. */
export type DrawnNext = {
  id: string
  sessionKey: SessionKey
  /** Whether it was picked while some sessions were still unread, so the next draw picks again. */
  isEarly: boolean
}

/** The next session's row that a list last drew on each tab. */
export type NextByTab = { readonly [T in NextTab]?: DrawnNext }

/** What the page of one session draws for the next session that needs the person. */
export type NextRows = {
  tab: NextTab
  /** What the tab's empty text says of the other sessions. */
  elsewhere: EmptyElsewhere
  /** Whether some session has ever had a row for the tab. */
  isTabUsed: boolean
  /** The title that names the session, then its row. Empty when no session has one. */
  blocks: Block[]
  /** The row, or null when none is drawn. */
  row: DrawnNext | null
  /** Whether the cursor can be on the row, as it can't once a press settled it. */
  isOpenRow: boolean
  /** Every block and button here, so a press on one goes to the row's own session. */
  ids: ReadonlySet<string>
  /** When the row arrived, which its age counts from. */
  times: number[]
  /** The put-away rows that their sessions no longer have. */
  gone: readonly string[]
}

type NextGroup = { id: string; title: string; sessionKey: SessionKey }

/** The line under an ask's title: that only its terminal can answer a question dialog, or the work the ask holds up. */
const sourceOf = ({ ask }: ScopedAskRow): string | null =>
  ask.kind === 'dialog' ? SESSION_CARD_COPY.waitsInItsTerminal : holdsUpLineOf(ask.holdsUp)

function askBlock(row: ScopedAskRow, group: NextGroup, o: PageRows): Block {
  if (row.settled) return scopedSettledBlock(row, row.settled, o)
  const entry = o.lookup(row.sessionKey)
  addReplyTarget(o.replyTargets, row, entry)

  return askRowBlock(row, {
    ui: o.ui,
    isSelected: `scoped:${row.key}` === o.ui.selectedKey,
    actions: o.actions,
    entry,
    age: o.clock.ageOf(row.ask.at),
    card: { source: sourceOf(row), isOwn: false, isPlainSource: true },
    opens: row.sessionKey,
    context: holdsUpLineOf(row.ask.holdsUp) === null ? row.goal : null,
    group,
  })
}

function rowBlock(next: NextRow, group: NextGroup, o: PageRows): Block {
  if (next.is === 'ask') return askBlock(next.row, group, o)
  if (next.is === 'agent') return blockedAgentBlock(next.agent, next.sessionKey, null, o)
  return findingRowBlock(next.row, o, next.id === o.ui.selectedKey, group)
}

/** Registers a press of Not now or its Undo on `next`, by the id of its button. */
function putAwayTarget(id: string, next: NextRow, is: PutAwayPress['is'], closedAt?: number): ScopedActionTarget {
  const row = { id: next.id, sessionKey: next.sessionKey, asked: askedBy(next) }
  const { sessionKey } = next
  return { id, sessionKey, label: '', preconditions: [], putAway: { is, row }, ...(closedAt && { closedAt }) }
}

/** The heading's Not now. Once pressed it leaves its place empty while the row has its Undo. */
function notNowButtons(
  next: NextRow,
  { canSave }: PutAwayDraw,
  isAway: boolean,
  actions: PageRows['actions'],
): Button[] {
  const canPress = canSave && canPutAway(next) && (isAway || isNextOpen(next))
  if (!canPress) return []
  const id = `${next.id} not-now`
  if (isAway) return [{ ...button(id, PUT_AWAY_COPY.notNow, 'quiet'), isSpent: true }]
  actions.set(id, putAwayTarget(id, next, 'not-now'))

  return [button(id, PUT_AWAY_COPY.notNow, 'quiet', { is: 'nothing' }, NOT_NOW_KEY)]
}

/** The row in the place it had, just after Not now, with its Undo. */
function putAwayBlock(next: NextRow, group: NextGroup, { settling }: PutAwayDraw, o: PageRows): Block {
  const ui = { ...o.ui, selectedKey: null }
  const open = rowBlock(next, group, { ...o, ui, actions: new Map(), replyTargets: new Map() })
  if (settling === null || open.kind !== 'row') return open
  const { at } = settling.row
  const undoId = `${next.id} put-away undo`
  const undo = { ...button(undoId, PUT_AWAY_COPY.undo, 'normal'), runsOutAt: at + SETTLED_MS }
  if (settling.canUndo) o.actions.set(undoId, putAwayTarget(undoId, next, 'undo', at))
  const { kind, id, depth, title, age } = open

  return {
    ...{ kind, id, depth, title, age },
    mark: open.mark && { ...open.mark, tone: 'muted', isRunning: false },
    isAgeHidden: true,
    feedback: null,
    settled: { label: PUT_AWAY_COPY.settled, markTint: null, at },
    isDim: false,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: [settling.canUndo ? undo : { ...undo, isSpent: true }],
    field: null,
  }
}

const timesOf = (next: NextRow): number[] => {
  if (next.is === 'agent' || !isNextOpen(next)) return []
  return [next.is === 'ask' ? next.row.ask.at : next.row.finding.at]
}

/**
 * The next session's row for `tab` of session `pageKey`'s page, out of `view`, which holds every session. `kept` is
 * the row to keep while it is there. With `isKeptOnly`, no other row takes its place. `putAway` holds those the person
 * put away.
 */
export function drawNextRow(
  {
    view,
    pageKey,
    tab,
    kept,
    isKeptOnly,
    wasTabUsed,
    putAway,
  }: {
    view: ScopedView
    pageKey: SessionKey
    tab: NextTab
    kept: (DrawnNext & KeptNext) | null
    isKeptOnly: boolean
    wasTabUsed: boolean
    putAway: PutAwayDraw
  },
  sessions: ReadonlyMap<SessionKey, RowSession>,
  rows: PageRows,
): NextRows {
  const { next: found, isNothingAnywhere, working, unread, gone } = elsewhereOf(view, pageKey, tab, kept, putAway.rows)
  const isKept = kept !== null && found?.id === kept.id
  const next = isKeptOnly && !isKept ? null : found
  const ledgers = [...sessions.values()].flatMap(s => s.readable?.session.ledger ?? [])
  const isTabUsed = wasTabUsed || ledgers.some(ledger => hasHadRows(ledger, tab))
  const elsewhere = {
    isNextDrawn: next !== null,
    isNothingAnywhere,
    working,
    unread,
    isFirstTime: isNothingAnywhere && !isTabUsed,
  }
  if (next === null)
    return { tab, elsewhere, isTabUsed, blocks: [], row: null, isOpenRow: false, ids: new Set(), times: [], gone }
  const { id, sessionKey, sessionName } = next
  const group = { id: `next ${tab} ${sessionKey}`, title: SESSION_CARD_COPY.nextIn(sessionName), sessionKey }
  const isAway = isSettlingAway(next, putAway)
  const heading: Block = {
    kind: 'heading',
    id: group.id,
    text: group.title,
    count: null,
    mark: null,
    buttons: notNowButtons(next, putAway, isAway, rows.actions),
    isLabel: false,
    isNameCut: true,
  }
  const block = isAway ? putAwayBlock(next, group, putAway, rows) : rowBlock(next, group, rows)

  return {
    tab,
    elsewhere,
    isTabUsed,
    blocks: [heading, block],
    row: { id, sessionKey, isEarly: unread > 0 && (!isKept || kept.isEarly) },
    isOpenRow: isNextOpen(next) && !isAway,
    ids: new Set([heading, block].flatMap(idsIn)),
    times: isAway ? [] : timesOf(next),
    gone,
  }
}
