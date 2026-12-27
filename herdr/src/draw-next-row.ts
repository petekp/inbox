import { elsewhereOf, hasHadRows, isNextOpen, type KeptNext, type NextRow } from '../../core/view/next-session'
import type { EmptyElsewhere, NextTab } from '../../core/view/empty-tab'
import { holdsUpLineOf } from '../../core/view/rows'
import { SESSION_CARD_COPY } from '../../core/view/scoped-cards'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import type { SessionKey } from '../../core/domain/session-tree'
import type { Block } from './blocks'
import { addReplyTarget } from './draw-ask-groups'
import { blockedAgentBlock } from './draw-cards'
import { idsIn } from './draw-coordinator'
import { askRowBlock } from './draw-scoped-ask'
import { findingRowBlock, type PageRows } from './draw-scoped-rows'
import { scopedSettledBlock } from './draw-scoped-settled'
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
}

type NextGroup = { id: string; title: string; sessionKey: SessionKey }

const waitsInTerminal = ({ ask }: ScopedAskRow): boolean => ask.kind === 'permission' || ask.kind === 'dialog'

/** The line under an ask's title: that only its terminal can answer it, or the work it holds up. */
const sourceOf = (row: ScopedAskRow): string | null =>
  waitsInTerminal(row) ? SESSION_CARD_COPY.waitsInItsTerminal : holdsUpLineOf(row.ask.holdsUp)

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

const timesOf = (next: NextRow): number[] => {
  if (next.is === 'agent' || !isNextOpen(next)) return []
  return [next.is === 'ask' ? next.row.ask.at : next.row.finding.at]
}

/**
 * The next session's row for `tab` of session `pageKey`'s page, out of `view`, which holds every session. `kept` is
 * the row to keep while it is there. With `isKeptOnly`, no other row takes its place.
 */
export function drawNextRow(
  {
    view,
    pageKey,
    tab,
    kept,
    isKeptOnly,
    wasTabUsed,
  }: {
    view: ScopedView
    pageKey: SessionKey
    tab: NextTab
    kept: (DrawnNext & KeptNext) | null
    isKeptOnly: boolean
    wasTabUsed: boolean
  },
  sessions: ReadonlyMap<SessionKey, RowSession>,
  rows: PageRows,
): NextRows {
  const { next: found, isNothingAnywhere, working, unread } = elsewhereOf(view, pageKey, tab, kept)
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
    return { tab, elsewhere, isTabUsed, blocks: [], row: null, isOpenRow: false, ids: new Set(), times: [] }
  const { id, sessionKey, sessionName } = next
  const group = { id: `next ${tab} ${sessionKey}`, title: SESSION_CARD_COPY.nextIn(sessionName), sessionKey }
  const heading: Block = {
    kind: 'heading',
    id: group.id,
    text: group.title,
    count: null,
    mark: null,
    buttons: [],
    isLabel: false,
    isNameCut: true,
  }
  const block = rowBlock(next, group, rows)

  return {
    tab,
    elsewhere,
    isTabUsed,
    blocks: [heading, block],
    row: { id, sessionKey, isEarly: unread > 0 && (!isKept || kept.isEarly) },
    isOpenRow: isNextOpen(next),
    ids: new Set([heading, block].flatMap(idsIn)),
    times: timesOf(next),
  }
}
