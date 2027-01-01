import type { NamedSession } from '../../core/domain/named-session'
import type { SessionKey } from '../../core/domain/session-tree'
import { drawnLists, steppedIndex } from '../../core/view/action-plan'
import { latestUndo, tabUndos } from '../../core/view/shown-undos'
import { isScopedRowId } from '../../core/view/scoped-plan'
import type { SessionView } from '../../core/view/session-view'
import { isStatusEmpty } from '../../core/view/empty-tab'
import type { ShownTab } from '../../core/view/tabs'
import type { UiEvent } from '../../core/view/ui-controller-types'
import { openRowOf, selectedOf } from '../../core/view/ui-controller-selection'
import type { Block, Button } from './blocks'
import { buttonEvents, reopenEvents, titleClickEvents } from './controller'
import { isOwnTabEmpty } from './tab-rows'
import { foldClickOpens } from './fold-all'
import { stopScreenOf } from './draw-stop'
import { showNamed } from './go-to-ask'
import type { LookContext } from './look-presses'
import type { PanePages } from './pane-pages'
import { openPointsEvents } from './points-field'
import type { TabRows } from './row-inputs'
import type { DrawnProjects } from './draw-project-list'
import type { DrawnRows } from './scope-draw'
import type { HereIoOf } from './scope-context'
import type { ScopeController } from './scope-controller'
import type { ScopedList } from './scoped-list'
import type { SessionPage } from './session-page'

/** A list with what each of its rows and buttons stood for as they were drawn. */
type DrawnList = { list: ScopedList; rows: DrawnRows }

/** What one draw showed that a press or a key can act on. */
export type DrawnOn = {
  page: SessionPage
  /** The view the page's own rows were drawn from, or null while All or Help covers the page. */
  view: SessionView | null
  /** All's list, which covers the page, or null. */
  all: DrawnList | null
  /** The rows of other sessions on the page, with the ids of their blocks and buttons, or null. */
  runs: (DrawnList & { ids: ReadonlySet<string> }) | null
}

/**
 * Whether the page has a row of its own on its tab, which holds the cursor unless it is on another session's row. The
 * row of an open reply holds it also while the session's file can't be read, so the reply shows again once it can.
 */
export const hasOwnRow = ({ ui, view }: Pick<SessionPage, 'ui' | 'view'>): boolean =>
  ui.typing !== null || (view !== null && selectedOf(ui, view, ui.tab) !== null)

/** The row of the page that the cursor of Asks went to by itself, or as a press closed a row. Null on an open dialog. */
function ownRowByItself({ ui, view }: Pick<SessionPage, 'ui' | 'view'>): string | null {
  const cursor = ui.selection.needsYou
  const isMovedForPerson = cursor.pressMovedAt !== undefined || cursor.isByItself === true
  const isPicked = ui.typing !== null || (cursor.id !== null && !isMovedForPerson)
  if (ui.tab !== 'needsYou' || view === null || isPicked) return null
  const id = selectedOf(ui, view, ui.tab)
  const isDialog = view.needsYou.questions.some(r => r.id === id && r.type === 'dialog')

  return isDialog ? null : id
}

/** Whether `tab` has nothing of the page's own session, once its inbox was read, so the list of projects can fill it. */
export function isTabEmpty(
  { ui, readSession }: Pick<SessionPage, 'ui' | 'readSession'>,
  view: SessionView | null,
  tab: ShownTab,
  now: number,
): boolean {
  if (view === null || readSession === null) return false
  if (tab === 'overview') return isStatusEmpty(view)
  if (tab === 'prs') return view.prs.drawn.length === 0

  return isOwnTabEmpty(view, tab, ui.shownSince ?? now, stopScreenOf(readSession))
}

/** Where the page draws rows of other sessions on its tab. `last` is the list of projects as last drawn. */
export function tabRowsOf(
  page: Pick<SessionPage, 'ui' | 'readSession'>,
  view: SessionView | null,
  hasRuns: boolean,
  last: DrawnProjects,
  now: number,
): TabRows {
  const { ui } = page
  const { tab } = ui
  const at = { tab, hasOwnRow: hasOwnRow({ ui, view }), ownRow: ownRowByItself({ ui, view }), hasRuns }
  if (isTabEmpty(page, view, tab, now)) return { ...at, projectsUse: 'all' }
  const isListKept = last.rows.length > 0 && (last.tab === tab || (view === null && last.isUnderMessage))
  if (!isListKept) return { ...at, projectsUse: 'none' }

  return { ...at, projectsUse: view === null ? 'under-message' : 'kept' }
}

/** The list that has block or button `id`, or null for one of the page's own. */
export const listOf = ({ all, runs }: DrawnOn, id: string): DrawnList | null => all ?? (runs?.ids.has(id) ? runs : null)

/**
 * A click on the title of the page's own row `id`. While the cursor is on a row of another session, the page draws no
 * row of its own open, so a click on the one the controller holds open only gives the page its cursor back.
 */
export function clickOwnTitle(
  { page, runs }: DrawnOn,
  { id, isOpen, isAll }: { id: string; isOpen: boolean; isAll: boolean },
  cx: LookContext,
): void {
  const isCursorElsewhere = runs !== null && runs.list.selectedKey !== null
  const view = page.view
  const isHeldOpen = view !== null && openRowOf(page.ui, view, page.ui.tab) === id
  if (isCursorElsewhere && isHeldOpen && !isAll) {
    runs.list.yieldCursor()
    page.apply([{ type: 'select', tab: page.ui.tab, id, by: 'click' }], cx)
    return cx.notify()
  }
  page.apply(titleClickEvents(id, isOpen, isAll), cx)
}

/** The row of another session that a button on the page's Status shows on another tab, or null. */
function runRowShownBy({ does }: Button): { tab: ShownTab; id: string } | null {
  const shown = does.is === 'view' && 'showRow' in does.change ? does.change.showRow : null

  return shown !== null && isScopedRowId(shown.id) ? shown : null
}

/** Presses `button` of the page itself. With `isAll`, a fold's button folds or opens every fold of the tab. `blocks` are those on screen, whose open row opens again for its field. */
function pressOwnButton(
  { page, view }: DrawnOn,
  button: Button,
  by: { isKey: boolean; isAll: boolean },
  { blocks, pages }: { blocks: readonly Block[]; pages: Pick<PanePages, 'showRunRow'> },
  cx: LookContext,
): void {
  const { does } = button
  const runRow = runRowShownBy(button)
  if (runRow !== null) return pages.showRunRow(runRow.tab, runRow.id, cx)
  const reopened = does.is === 'type' ? reopenEvents(blocks, page.ui, page.view, does.rowId) : []
  const opening = by.isAll && view !== null ? foldClickOpens(does, page.ui, view) : null
  const events: UiEvent[] =
    opening === null
      ? buttonEvents(does, page.ui, by.isKey ? 'key' : 'click')
      : [{ type: 'fold-all', isOpening: opening }]
  page.apply([...reopened, ...events], cx, { button, view })
}

/** What a press uses of the pane. */
type PressedPane = {
  readonly blocks: readonly Block[]
  readonly pages: PanePages
  /** The pages the person's moves lead to, drawn or not. */
  nextPages(): PanePages
  movePage(place: string, move: (pages: PanePages) => void, cx: LookContext): void
  /** Keeps the page and tab on screen. */
  stay(cx: LookContext): void
  focusTerminal(terminal?: string): void
  hereIo: HereIoOf
  readonly scopes: Pick<ScopeController, 'provider' | 'goToAsk'>
}

const openAt = (pane: PressedPane, key: SessionKey, steps: UiEvent[], { id }: Button, cx: LookContext) =>
  pane.movePage(pane.nextPages().place, pages => pages.openAt(key, steps, cx, id), cx)

/** Takes the person to the session `to` names, or opens its page here when its terminal has no pane to go to. */
function goToNamed(pane: PressedPane, to: NamedSession, button: Button, cx: LookContext): void {
  const { provider, goToAsk } = pane.scopes
  const terminal = provider.entryOf(to.key)?.terminal
  const isThere = terminal != null && goToAsk.go(to, terminal, Date.now())
  if (!isThere) return openAt(pane, to.key, showNamed(to), button, cx)
  cx.notify()
}

/** Presses `button` on the page or list `on` drew it on. */
export function pressDrawnButton(
  pane: PressedPane,
  on: DrawnOn,
  button: Button,
  by: { isKey: boolean; isAll: boolean },
  cx: LookContext,
): void {
  const { page } = on
  const { does } = button
  if (does.is === 'points' && does.session !== undefined && does.event.type === 'open-points') {
    const { session, event } = does
    return openAt(pane, session, openPointsEvents(event.id), button, cx)
  }
  if (does.is === 'goToAsk') return goToNamed(pane, does.to, button, cx)
  const from = listOf(on, button.id)
  if (does.is === 'type') pane.stay(cx)
  if (from) {
    const { list, rows } = from
    list.handleButton(button, rows, cx, {
      focusTerminal: terminal => pane.focusTerminal(terminal),
      hereIo: pane.hereIo,
      isAll: by.isAll,
    })
    return pane.pages.leaveUnshown(list)
  }
  if (does.is === 'focusTerminal') return pane.focusTerminal(page.entry?.terminal)
  if (does.is === 'copy') return page.queue.copies.copy(does, cx)
  pressOwnButton(on, button, by, pane, cx)
}

/** The list that has the open text field, or null when the page has it or none is open. */
export const typingListOf = ({ all, runs }: DrawnOn): DrawnList | null =>
  all ?? (runs !== null && runs.list.typing !== null ? runs : null)

/** Runs what a key does on the rows drawn, on the page or the list that has the row it names. */
export function applyKeyEvent(on: DrawnOn, event: UiEvent, cx: LookContext): void {
  if (event.type === 'step') return stepRows(on, event, cx)
  if (event.type === 'undo-key') return undoLast(on, event, cx)
  const from =
    event.type === 'collapse' ? listOf(on, event.id) : event.type === 'close-field' ? typingListOf(on) : on.all
  if (from) from.list.apply(event, cx)
  else on.page.apply([event], cx)
}

/** Presses the Undo or Cancel of the row that closed last, whichever session's it is. */
function undoLast({ page, view, all, runs }: DrawnOn, event: UiEvent, cx: LookContext): void {
  const { tab } = page.ui
  const from = all ?? runs
  const targets = [...(from?.rows.actions.values() ?? [])]
  const theirs = latestUndo(targets.flatMap(t => (t.closedAt === undefined ? [] : [{ at: t.closedAt, target: t }])))
  const isOwnShown = all === null && view !== null && tab !== 'overview'
  const ownLists = isOwnShown
    ? drawnLists(
        view,
        () => true,
        r => r,
      )
    : null
  const own =
    isOwnShown && ownLists ? latestUndo(tabUndos(tab, ownLists, view.prs.drawn, view.lastActions, Date.now())) : null
  const isTheirsLast = theirs !== null && (!own || theirs.at > own.at)
  if (from !== null && isTheirsLast) from.list.pressTarget(theirs.target, from.rows, cx)
  else if (all === null) page.apply([event], cx)
}

/** Moves the cursor from the row it is on now to the next of `event.ids`, whichever session's it is. */
function stepRows({ page, all, runs }: DrawnOn, event: Extract<UiEvent, { type: 'step' }>, cx: LookContext): void {
  if (all) return all.list.apply(event, cx)
  if (runs === null) return page.apply([event], cx)
  const { ids, by } = event
  const view = page.view
  const from = runs.list.selectedKey ?? (view && selectedOf(page.ui, view, page.ui.tab))
  const at = from === null ? -1 : ids.indexOf(from)
  const to = ids[steppedIndex(at, by, ids.length)]
  if (to === undefined) return
  if (runs.ids.has(to)) return runs.list.stepRow([to], by, cx)
  const isFromOwn = from !== null && at >= 0 && !runs.ids.has(from)
  const own = ids.filter(id => !runs.ids.has(id))
  page.apply([isFromOwn ? { ...event, ids: own } : { type: 'select', tab: page.ui.tab, id: to, by: 'key' }], cx)
}
