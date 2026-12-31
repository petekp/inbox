import {
  addNewRows,
  ARRIVAL_TABS,
  followTo,
  isPrsTabEmpty,
  listedRowIds,
  openRowIds,
  prRowIds,
  recordRows,
  seenResults,
  seenSteps,
  showNewRows,
  TINT_MS,
  type NewRows,
  type ShownResult,
} from './arrivals'
import { feedbackOf, statusPlaces } from './feedback'
import { isPrRowId } from '../domain/presses'
import { needsYouRows } from './needs-you'
import { allRows } from './rows'
import type { SessionView } from './session-view'
import { isRowTab, type ShownTab } from './tabs'
import { isDrawnInPlace, isSeenAt, writingOn } from './timing'
import type { TimeAway } from './timing'
import { isListInUse, tabWaits } from './ui-controller-selection'
import {
  type HostFacts,
  type UiState,
  type UiStep,
  NO_UI_CURSOR,
  ROW_TAB_IDS,
  withCommands,
} from './ui-controller-types'
import type { Tab } from '../../types'

export const newRowsOf = (ui: UiState): NewRows => new Map(Object.entries(ui.newRows))

const asRecord = (rows: NewRows) => Object.fromEntries(rows)

/** Whether the shown row tab draws only its empty text. */
function isShownEmpty(ui: UiState, view: SessionView, tab: Tab): boolean {
  if (tab === 'prs') return isPrsTabEmpty(view.prs.drawn.length, ui.host.isFetchingPrs)
  const rows = tab === 'needsYou' ? needsYouRows(view) : view.findings.rows

  const hasBlocker = tab === 'needsYou' && ui.host.hasAsksBlocker

  return rows.length === 0 && !hasBlocker
}

/**
 * Shows `tab` as a move the person did not make: Help closes, the tab's cursor and scroll start over, and an open
 * field closes with its draft kept.
 */
function moveTo(ui: UiState, tab: ShownTab, now: number): UiStep {
  const selection = isRowTab(tab) ? { ...ui.selection, [tab]: NO_UI_CURSOR } : ui.selection

  return withCommands(shownTab({ ...ui, selection }, tab, now), { kind: 'tab-shown', tab, startsOver: true })
}

/** How many times away the state holds. When a new one passes that, rows that settled before the oldest one ended fold. */
const MOST_TIMES_AWAY = 8

/** The times away of a tab that begins to show at `now`. */
const firstTimesAway = (isSeen: boolean, now: number): TimeAway[] => (isSeen ? [] : [{ from: now, to: null }])

/** `ui` once the person cannot see its tab, from `now`. */
function outOfSight(ui: UiState, now: number): UiState {
  const isAway = ui.timesAway.at(-1)?.to === null
  if (isAway || ui.shownSince === null) return ui
  const [oldest, ...newer] = ui.timesAway
  const isFull = ui.timesAway.length >= MOST_TIMES_AWAY
  const kept = isFull ? { shownSince: oldest?.to ?? ui.shownSince, timesAway: newer } : ui

  return { ...ui, shownSince: kept.shownSince, timesAway: [...kept.timesAway, { from: now, to: null }] }
}

/** `ui` showing `tab`. The person's own switch keeps the target tab's cursor. */
export function shownTab(ui: UiState, tab: ShownTab, now: number): UiState {
  if (ui.isHelpShown) return shownTab(helpShown(ui, false, now), tab, now)
  const isChanged = tab !== ui.tab
  const newRows = ui.isVisible && isRowTab(tab) ? asRecord(showNewRows(newRowsOf(ui), tab, now)) : ui.newRows

  return {
    ...ui,
    tab,
    shownSince: isChanged && ui.shownSince !== null ? now : ui.shownSince,
    timesAway: isChanged ? firstTimesAway(ui.isVisible, now) : ui.timesAway,
    typing: isChanged ? null : ui.typing,
    pointsPage: isChanged ? null : ui.pointsPage,
    heldArrivals: {},
    heldClose: isChanged ? {} : ui.heldClose,
    newRows,
  }
}

export function opened(ui: UiState, now: number, isFirst = false): UiState {
  return {
    ...ui,
    shownSince: now,
    timesAway: firstTimesAway(ui.isVisible && !ui.isHelpShown, now),
    isOpening: true,
    opensOnAsks: true,
    isFirstOpen: isFirst,
    rowsSeen: {},
    newRows: {},
    closedSeen: {},
    pendingResults: [],
    heldArrivals: {},
  }
}

export function closed(ui: UiState): UiState {
  return {
    ...ui,
    shownSince: null,
    timesAway: [],
    typing: null,
    pointsPage: null,
    isHelpShown: false,
    isOpening: false,
    opensOnAsks: false,
    isFirstOpen: false,
    listInput: null,
    heldArrivals: {},
    heldClose: {},
  }
}

/** Whether the person can see the tab's rows. */
const isTabSeen = (ui: UiState): boolean => ui.isVisible && !ui.isHelpShown && ui.shownSince !== null

/**
 * `ui` as the person sees its tab again. Nothing that happened meanwhile moves: a row closed meanwhile is folded, and the
 * title tint of the tab's new rows starts now. A row that closed before they looked away keeps its place and its Undo.
 */
function backInSight(ui: UiState, now: number): UiState {
  if (!isTabSeen(ui)) return ui
  const newRows = isRowTab(ui.tab) ? asRecord(showNewRows(newRowsOf(ui), ui.tab, now)) : ui.newRows

  return { ...ui, timesAway: ui.timesAway.map(time => ({ from: time.from, to: time.to ?? now })), newRows }
}

/** Help shown or closed. */
export function helpShown(ui: UiState, isShown: boolean, now: number): UiState {
  if (ui.isHelpShown === isShown) return ui
  const next = { ...ui, isHelpShown: isShown }

  return isShown ? outOfSight(next, now) : backInSight(next, now)
}

/** A page that shows again also reconsiders Asks. */
export function visible(ui: UiState, isVisible: boolean, now: number): UiState {
  if (ui.isVisible === isVisible) return ui
  const next = { ...ui, isVisible }

  return isVisible ? { ...backInSight(next, now), opensOnAsks: true } : outOfSight(next, now)
}

/**
 * When the person first saw each row close, for its title tint. Rows past their tint drop out. A row that closed out of
 * their sight counts from their return, if it is still in place then.
 */
function seenClosed(ui: UiState, view: SessionView, now: number): Record<string, number> {
  const seen: Record<string, number> = {}
  for (const r of allRows(view)) {
    if (r.state.is !== 'settled') continue
    const key = `${r.id}:${r.state.at}`
    const isSeenNow = isTabSeen(ui) && isDrawnInPlace(r, ui.shownSince, ui.timesAway)
    const isSeen = isSeenAt(r.state.at, ui) || isSeenNow
    const at = ui.closedSeen[key] ?? (isSeen && now - r.state.at < TINT_MS ? now : undefined)
    if (at !== undefined && now - at < TINT_MS) seen[key] = at
  }

  return seen
}

/** When the person first saw each step that changed while they were away, for its title tint. */
const seenChangedSteps = (ui: UiState, view: SessionView, now: number): Record<string, number> =>
  seenSteps(ui.closedSeen, view.steps?.steps ?? [], isTabSeen(ui) && ui.tab === 'overview', now)

/** `ui` with a tint clock for each closed row and changed step in sight, such as one a return to the tab shows before the next read. */
export const withSeenClosed = (ui: UiState, view: SessionView, now: number): UiState => ({
  ...ui,
  closedSeen: { ...ui.closedSeen, ...seenClosed(ui, view, now), ...seenChangedSteps(ui, view, now) },
})

/** The press result each row and each PR, thread and check shows, and the press whose result an open, copy or note covers. */
function resultsIn(view: SessionView, now: number): ShownResult[] {
  const rows = allRows(view).map(r => ({ id: r.id, f: r.feedback }))
  const prs = Object.entries(view.lastActions)
    .filter(([id]) => isPrRowId(id))
    .map(([id, last]) => ({ id, f: feedbackOf(id, last, undefined, view.turns, now) }))

  return [...rows, ...prs].flatMap(({ id, f: shown }) => {
    const { atTitle, underActions } = statusPlaces(shown, true)
    const f = underActions ?? atTitle
    if (!f) return []
    const isCovering = f.is === 'local' || f.is === 'note'

    return [isCovering ? { id, f, coveredAt: view.lastActions[id]?.at } : { id, f }]
  })
}

/** The clocks of the closed rows', changed steps' and done results' tints after a read of `view`. */
function seenTints(ui: UiState, view: SessionView, now: number): Pick<UiState, 'closedSeen' | 'pendingResults'> {
  const was = { seen: new Map(Object.entries(ui.closedSeen)), pending: ui.pendingResults }
  const results = seenResults(was, resultsIn(view, now), isTabSeen(ui), now)

  return {
    closedSeen: { ...seenClosed(ui, view, now), ...seenChangedSteps(ui, view, now), ...results.seen },
    pendingResults: results.pending,
  }
}

/** The rows each tab lists, and the new ones since the last read. One that arrives out of sight waits to be tinted. */
export function recordTabs(ui: UiState, view: SessionView, host: HostFacts, now: number) {
  const listed = { ...listedRowIds(view), prs: host.isFetchingPrs ? null : prRowIds(view.prs.drawn) }
  const seen = Object.fromEntries(Object.entries(ui.rowsSeen).map(([t, ids]) => [t, new Set(ids)]))
  const recorded = recordRows<Tab>(seen, listed)
  const isOpen = ui.shownSince !== null
  const added = addNewRows(newRowsOf(ui), isOpen ? recorded.added : {})
  const newRows = isTabSeen(ui) && isRowTab(ui.tab) ? showNewRows(added, ui.tab, now) : added
  const rowsSeen = Object.fromEntries(Object.entries(recorded.seen).map(([t, ids]) => [t, [...(ids ?? [])]]))

  return {
    ui: { ...ui, host, rowsSeen, newRows: asRecord(newRows), ...seenTints(ui, view, now) },
    added: recorded.added,
  }
}

const hasAsksWaiting = (view: SessionView) => view.needsYou.count > 0

/**
 * The move an open makes: Asks when a row there waits, else away from an empty tab to one with open rows. The Status
 * page stays, unless the look opened on it with no tab the person chose.
 */
function openingMove(ui: UiState, view: SessionView, now: number): UiStep {
  const settled = { ...ui, isOpening: false, opensOnAsks: false, isFirstOpen: false }
  const isFree = !ui.isHelpShown && writingOn(ui) === null
  const isOnRowTab = isRowTab(ui.tab) && isFree
  const isOnFirstStatus = ui.tab === 'overview' && ui.isFirstOpen && isFree
  if (!isOnRowTab && !isOnFirstStatus) return withCommands(settled)
  if (ui.opensOnAsks && ui.tab !== 'needsYou' && hasAsksWaiting(view)) return moveTo(settled, 'needsYou', now)
  if (!isOnRowTab || !ui.isOpening || !isShownEmpty(ui, view, ui.tab as Tab)) return withCommands(settled)
  const to = followTo(ARRIVAL_TABS, ui.tab as Tab, true, { ...openRowIds(view), prs: [] })

  return to === null ? withCommands(settled) : moveTo(settled, to, now)
}

const merged = (a: Partial<Record<Tab, string[]>>, b: Partial<Record<Tab, string[]>>) =>
  Object.fromEntries(ROW_TAB_IDS.map(t => [t, [...new Set([...(a[t] ?? []), ...(b[t] ?? [])])]])) as Record<
    Tab,
    string[]
  >

/**
 * Follows rows that arrived to another tab while the shown one is empty. While the list is in use, they wait in
 * `heldArrivals`, and a later call checks again that the tab is empty and that each held row still waits.
 */
export function follow(ui: UiState, view: SessionView, added: Partial<Record<Tab, string[]>>, now: number): UiStep {
  const tab = ui.tab
  const isFollowing = isRowTab(tab) && ui.shownSince !== null && !ui.isHelpShown
  if (!isFollowing || !isShownEmpty(ui, view, tab)) return withCommands({ ...ui, heldArrivals: {} })
  const all = merged(ui.heldArrivals, added)
  const arrivals = Object.fromEntries(
    ROW_TAB_IDS.map(t => {
      const candidates = all[t]
      if (!candidates.length) return [t, candidates]
      const waiting = new Set(
        tabWaits(ui, view, t)
          .filter(row => row.isWaiting)
          .map(row => row.id),
      )
      return [t, candidates.filter(id => waiting.has(id))]
    }),
  ) as Record<Tab, string[]>
  if (isListInUse(ui, now)) return withCommands({ ...ui, heldArrivals: arrivals })
  const to = followTo(ARRIVAL_TABS, tab, true, arrivals)
  const cleared = { ...ui, heldArrivals: {} }

  return to === null ? withCommands(cleared) : moveTo(cleared, to, now)
}

/** What a read does to the tabs: it records rows, makes an open's move, or follows arrivals. */
export function readTabs(ui: UiState, view: SessionView, added: Partial<Record<Tab, string[]>>, now: number): UiStep {
  if (ui.host.keepsTab)
    return withCommands({ ...ui, isOpening: false, opensOnAsks: false, isFirstOpen: false, heldArrivals: {} })
  if (!ui.isOpening && !ui.opensOnAsks) return follow(ui, view, added, now)
  const opening = openingMove(ui, view, now)

  return opening.commands.length > 0 ? opening : follow(opening.ui, view, added, now)
}

export const hasHeldArrivals = (ui: UiState) => Object.values(ui.heldArrivals).some(ids => (ids ?? []).length > 0)
