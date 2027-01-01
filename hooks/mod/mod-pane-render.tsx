import type { Elements, RenderInput, RenderSurface, SiteScroll } from 'claude-code'

import type { Tab } from '../../types'
import { drawnLists, latestUndo, rowsIn, tabUndos } from '../../core/view/action-plan'
import { bannerOf, DEMO_NOTICE } from '../../core/view/banners'
import { helpKeys, UNDO_KEY } from '../../core/view/help'
import { setDemo } from './mod-demo'
import { drawnOf, drawnReads, later } from './mod-drawn'
import { closeField, endFieldLeaves } from './mod-pane-input'
import { noteStatusTop, paneHandlers, paneViewKeys, restoreDesktopFocus, tellChoicesInView } from './mod-pane-handlers'
import { matchPaneEscape, paneDrawnOnDesktop, paneOpened } from './mod-pane-open'
import { followRailOffset, scrollToOpenRow } from './mod-pane-scroll'
import { keepBuild, paneInputs, paneVersions, placedAgain } from './mod-pane-reuse'
import { isFirstDrawnBack, paneReturned } from './mod-pane-sight'
import type { Mod } from './mod-ports'
import { cancelUndoScroll, mod, paneState } from './mod-state'
import { currentOwner } from './mod-sessions'
import { applyUiEvents, hostFactsOf } from './mod-ui'
import { landTerminalFrame } from './mod-ui-loop'
import { herdrAskKeys } from '../pane/pane-herdr-ask'
import { lookOf, paletteFor } from '../pane/palettes'
import { paneAskRows, paneAskTabs } from '../pane/pane-asks'
import type { PaneBase, PaneClient, Row } from '../pane/pane-context'
import { paneFrame } from '../pane/pane-frame'
import { paneHelp } from '../pane/pane-help'
import {
  closeKeysWithoutRow,
  FOCUS_REST_KEY,
  KEY_BINDING_SUFFIX,
  openedField,
  openFields,
  paneHasKeys,
  undoKey,
} from '../pane/pane-keys'
import { panePrRows } from '../pane/pane-pr-rows'
import { panePrBlocks } from '../pane/pane-prs'
import { paneRowFrame } from '../pane/pane-row-frame'
import { paneRowKeys } from '../pane/pane-row-keys'
import { paneRowLines } from '../pane/pane-row-lines'
import { paneRowParts } from '../pane/pane-row-parts'
import { paneRows } from '../pane/pane-rows'
import { paneNestedRows } from '../pane/pane-nested-rows'
import { shownComments } from '../../core/view/pr-ask-row'
import { RESIZE_SCROLL_MS, settledLayoutId } from '../pane/pane-selection'
import {
  DESKTOP_ROW_PAD,
  DESKTOP_WIDE_AT,
  DOCKED_TAB_ROWS,
  hasFixedTabs,
  SCROLL_BOX,
  INLINE_RAIL_AT,
  RAIL_GUTTER,
  TAB_PAD,
} from '../pane/pane-sizes'
import { paneStatus } from '../pane/pane-status'
import { paneStatusLines } from '../pane/pane-status-lines'
import { isStatusEmpty } from '../../core/view/empty-tab'
import { paneText } from '../pane/pane-text'
import { sightClient } from '../pane/pane-sight'
import { prBlockRows, threadSentIn } from '../../core/view/pr-rows'
import { NEEDS_YOU_GROUPS } from '../../core/view/rows'
import { GOAL_KEYS_ID, goalEditOf } from '../../core/view/status-keys'
import { stepsKeyRows, stepsSelected } from '../../core/view/steps-keys'
import { isRowTab, type ShownTab, shownTabs, tabBadge } from '../../core/view/tabs'
import { glued } from '../pane/terminal-text'
import { isChoiceId } from '../../core/domain/choices'
import { cellWidth } from '../../core/domain/text'
import { noticeOf, rowErrorOf } from '../../core/view/ui-controller'
import { selectRestored } from '../../core/view/ui-controller-restored'
import { collapsedOf, isGuardedRow, selectedOf } from '../../core/view/ui-controller-selection'
import type { UiEvent } from '../../core/view/ui-controller-types'
import { footerError } from '../../core/view/view'
import { withUnshownReplies } from '../../core/view/unshown-press'
import { signInBanner } from '../../core/view/banners'
import { endClientDrawing, startClientDrawing } from '../pane/client-copy'

/** Draws the inbox pane in the terminal and desktop looks, from the drawn session and the controller's state. */
export async function paneTree(m: Mod, e: RenderInput<'Pane'>, elements: Elements[RenderSurface]) {
  if (e.surface === 'desktop') paneDrawnOnDesktop()
  const hadKeys = paneHasKeys.get(e.surface) ?? false
  paneHasKeys.set(e.surface, e.props.isFocused)
  const isKeyboardHandedBack = hadKeys && !e.props.isFocused
  const { Box, Button, Link, Markdown, Text } = elements
  // Desktop draws every Button as a native button, and only clicks reach the pane: no letters, key hints or hidden hotkeys.
  const look = lookOf(e.surface)
  paneState.paneLook = look
  // The Claude app's pane reports `isFullscreen` too, but its `$.ui.scroll` answers "transcript not scrollable here".
  const canScrollConversation = e.surface === 'terminal' && e.viewport?.isFullscreen === true
  const hasClient = look === 'desktop' && 'Client' in elements
  // The mobile app draws no text field, so there the typed reply is not offered.
  const Input = 'Input' in elements ? elements.Input : null
  const isNarrowDesktop = look === 'desktop' && e.props.bodyColumns < DESKTOP_WIDE_AT
  const isAgeInSide = look === 'terminal'
  const isAgeDropped = isNarrowDesktop || isAgeInSide
  const isInline = e.props.placement === 'inline'
  paneState.isInlinePane = isInline
  if (e.surface === 'terminal') {
    paneState.isInlineTerminalPane = isInline
    if (!isInline && paneState.pendingUndoScroll) cancelUndoScroll()
  }
  const blankLine: 0 | 1 = isInline ? 0 : 1
  const space =
    look === 'desktop'
      ? { rowPad: 2 * DESKTOP_ROW_PAD, settledPad: 2 * DESKTOP_ROW_PAD, buttonGap: 1 }
      : { rowPad: blankLine, settledPad: 0, buttonGap: 2 }
  const [reads, theme, termProgram, , versions, askedAt] = await Promise.all([
    drawnReads(m),
    m.atoms.theme.read(),
    m.setup.terminalProgram(),
    // A redraw loop on desktop blocks clicks, so only the terminal draws running marks and Undo in frames.
    look === 'terminal' ? m.atoms.runningFrame.read() : null,
    paneVersions(m, e),
    m.clock.now(),
  ])
  const inputs = paneInputs(e, versions, reads[1])
  const isBack = isFirstDrawnBack(e.surface, askedAt)
  if (isBack) later(m, 0, () => paneReturned(m))
  const placed = isBack ? null : placedAgain(e, inputs, askedAt)
  if (placed) return placed
  const drawn = drawnOf(reads, canScrollConversation)
  const { prViews: prState, lastActions, notes, turns, stop, isDemo, showsDemoNotices, isUnread, now } = drawn
  if (hasClient) startClientDrawing()
  paneState.paintedVersions = { owner: currentOwner(), versions: drawn.view.drawnVersions }
  // The pane can draw before the controller hears that it opened, so the first frame shows the tab the open moves to.
  const { returnedFrom } = paneState
  const opened: UiEvent = returnedFrom === null ? { type: 'opened' } : { type: 'opened', leftAt: returnedFrom }
  const opening: UiEvent[] = [opened, { type: 'read', host: hostFactsOf(drawn) }]
  const isOpenUnheard = returnedFrom !== null || (paneState.isOpenUnheard && drawn.ui.shownSince === null)
  const heard = isOpenUnheard ? applyUiEvents(drawn.ui, drawn.view, opening, now).ui : drawn.ui
  // The pane can draw a session before the controller reads it, so the first frame that lists an Undo's row selects it.
  const ui = selectRestored(heard, drawn.view, now).ui
  if (paneState.isOpenWaiting) {
    paneState.isOpenWaiting = false
    later(m, 0, () => paneOpened(m))
  }
  // A collapse the person made draws at once, before its save reaches the view, and so does a reply's Send.
  const view = withUnshownReplies({ ...drawn.view, collapsed: collapsedOf(ui, drawn.view) }, ui.pressesOut)
  if (look === 'terminal') landTerminalFrame(m, ui, view, now)
  const { typing, drafts, isHelpShown, optionsShown, statusSelection, statusUnfolded } = ui
  const shownTab: ShownTab = ui.tab
  const tab: Tab = isRowTab(shownTab) ? shownTab : 'needsYou'
  const isStatusShown = shownTab === 'overview'
  const tabList = shownTabs()
  // A hot reload keeps the open field in `ui` but empties openFields, so the field takes its key and seed again here.
  if (typing !== null && !openFields.has(typing)) openFields.set(typing, openedField(typing, drafts[typing]))
  if (e.props.isFocused || typing !== paneState.fieldWithoutKeys) paneState.fieldWithoutKeys = null
  // Escape, or a click outside the pane, closes the field and keeps its draft, as Cancel does.
  if (isKeyboardHandedBack && typing !== null) later(m, 0, () => closeField(m, typing))
  if ((typing === null) !== paneState.paneClosesOnEscape) later(m, 0, () => matchPaneEscape(m))
  endFieldLeaves(typing)
  const size = isInline ? `${e.props.bodyColumns}x${e.props.scroll.bodyRows}` : null
  if (e.surface === 'terminal') paneState.terminalInlineSize = size
  if (size !== null && paneState.inlineSize !== null && size !== paneState.inlineSize) {
    const revision = paneState.undoScrollRevision
    later(m, RESIZE_SCROLL_MS, () =>
      revision === paneState.undoScrollRevision && !isStatusShown ? scrollToOpenRow(m, tab, e.surface) : undefined,
    )
  }
  paneState.inlineSize = size
  const shownPrs = view.prs.drawn
  const settledLayout = settledLayoutId(tab, view, shownPrs, lastActions, notes, now, paneState.terminalInlineSize)
  const pal = paletteFor(theme, look)
  const { inlineText, terminalText } = paneText({ Text, pal })
  const raise = {
    dimColor: false,
    backgroundColor: pal.raised,
    inverse: false,
    ...(pal.raisedText ? { color: pal.raisedText } : {}),
  }
  const raiseEdge = { dimColor: false, color: pal.raised, inverse: false }

  const client: PaneClient = hasClient ? { hasClient: true, elements } : { hasClient: false, elements }
  const handlers = paneHandlers(m, e.surface)
  const isThreadSent = threadSentIn(lastActions)
  const presses = { lastActions, turns, now }
  const shownError = footerError(shownTab, view.status, view.statusPage)
  const signIn = signInBanner(stop, 'claude-code')
  const notice = noticeOf(ui, now)
  const keyList = helpKeys(look)
  const keyColumn = Math.max(0, ...keyList.map(k => cellWidth(k.keys))) + 2
  const rowError = (id: string) => rowErrorOf(ui, id, now)
  const shared = {
    ...client,
    e,
    ui,
    Box,
    Button,
    Text,
    Link,
    Markdown,
    Input,
    look,
    release: mod.engineRelease,
    isNarrowDesktop,
    isAgeInSide,
    isAgeDropped,
    glued,
    isInline,
    blankLine,
    space,
    prState,
    lastActions,
    notes,
    rowError,
    turns,
    stop,
    view,
    isUnread,
    now,
    typing,
    goalEdit: goalEditOf(ui),
    drafts,
    statusUnfolded,
    isHelpShown,
    optionsShown,
    termProgram,
    tab,
    shownTab,
    tabList,
    settledLayout,
    pal,
    inlineText,
    terminalText,
    raise,
    raiseEdge,
    isThreadSent,
    presses,
    shownError,
    signIn,
    notice,
    keyList,
    keyColumn,
  }
  const { itemRow, findingRow } = paneAskRows(shared, handlers)
  const { prKeyAction, checkRow, threadRow } = panePrRows(shared, handlers)

  // The Status and Help draw no rows, so none are built while either shows.
  const isListShown = !isStatusShown && !isHelpShown
  const lists = drawnLists(
    view,
    () => true,
    r => (!isListShown ? null : r.type === 'finding' ? findingRow(r) : itemRow(r)),
    r =>
      isListShown
        ? shownComments(r, shownPrs, { optionsShown, collapsed: view.collapsed }, (pr, t) => threadRow(pr, t, true))
        : [],
  )
  const needsYouGroups = NEEDS_YOU_GROUPS.map(g => ({ ...g, entries: lists[g.list], rows: rowsIn(lists[g.list]) }))
  const findingEntries = lists.findings
  const prGroups = (isListShown ? shownPrs : []).map(d => ({
    ...d,
    ...prBlockRows(d.pr, d.state.is === 'settled', {
      thread: t => threadRow(d.pr, t),
      check: c => checkRow(d.pr, c),
    }),
  }))
  const prOrderKeys = (view.prs.order?.changed?.actions ?? []).map(a => prKeyAction(a, 'order'))
  const prRefreshKeys = (view.prs.refresh?.actions ?? []).map(a => prKeyAction(a, 'prs'))
  const prClearKeys = view.prs.clear.map(a => prKeyAction(a, 'prs'))
  const rows: Record<Tab, Row[]> = {
    needsYou: lists.byTab.needsYou,
    findings: lists.byTab.findings,
    prs: prGroups.flatMap(g => g.rows),
  }
  const tabCounts: Record<Tab, number> = {
    needsYou: view.needsYou.count,
    findings: view.findings.count,
    prs: view.prs.count,
  }
  const badgeOf = (id: ShownTab) => tabBadge(id, tabCounts)
  const tabTone = (id: ShownTab) => (isRowTab(id) ? pal.tone[id] : undefined)
  const tabText = (id: ShownTab, name: string) => `${name}${badgeOf(id) === null ? '' : ` ${badgeOf(id)}`}`
  const hasRail = isInline && look === 'terminal' && e.props.bodyColumns >= INLINE_RAIL_AT
  const areTabsFixed = look === 'terminal' && !hasRail && hasFixedTabs(mod.engineRelease)
  const railWidth = Math.max(...tabList.map(t => cellWidth(tabText(t.id, t.label)))) + 2 * TAB_PAD.length
  const listColumns = e.props.bodyColumns - 2 - (hasRail ? railWidth + RAIL_GUTTER : 0)
  const ids = rows[tab].map(r => r.id)
  const indexOf = new Map(ids.map((id, n) => [id, n]))
  const at = isListShown ? ids.indexOf(selectedOf(ui, drawn.view, tab) ?? '') : -1
  const isRowGuarded = (rowId: string) => !isStatusShown && isGuardedRow(ui, tab, rowId, now)
  const isStatusUnfolded = (id: string) => statusUnfolded.includes(id)
  // The empty page draws the goal's buttons alone.
  const statusPressRows = !isStatusShown
    ? []
    : stepsKeyRows(view, isStatusUnfolded, true).filter(t => t.id === GOAL_KEYS_ID || !isStatusEmpty(view))
  const statusKeyRow = stepsSelected(statusPressRows, statusSelection)

  const keyFns = paneRowKeys({ ...shared, listColumns, isRowGuarded }, handlers)
  const { keyBindings, rowActions } = keyFns
  const lineFns = paneRowLines({ ...shared, listColumns })
  const frameFns = paneRowFrame(shared)
  const base: PaneClient & PaneBase = {
    ...shared,
    lists,
    needsYouGroups,
    findingEntries,
    prGroups,
    prOrderKeys,
    prRefreshKeys,
    prClearKeys,
    badgeOf,
    tabTone,
    tabText,
    hasRail,
    areTabsFixed,
    railWidth,
    listColumns,
    indexOf,
    at,
    collapsed: new Set(view.collapsed),
    isRowGuarded,
    statusKeyRow,
  }
  const rowCtx = { ...base, ...lineFns, ...keyFns, ...frameFns }
  const rowFns = paneRows(rowCtx, handlers)
  const { banner, tabs, rail, statusBlock, isTabRowFit, desktopTabLines } = paneFrame(base, handlers)
  const partFns = paneRowParts({ ...base, ...lineFns, ...keyFns, ...frameFns }, handlers)
  const { emptyState, needsYouView, findingsView } = paneAskTabs(
    { ...base, ...lineFns, ...rowFns, ...partFns, banner, nestedRows: paneNestedRows(rowCtx, handlers) },
    handlers,
  )
  const { prsView } = panePrBlocks({
    ...base,
    ...lineFns,
    ...keyFns,
    ...frameFns,
    ...partFns,
    ...rowFns,
    prKeyAction,
    emptyState,
    banner,
  })
  const statusLines = paneStatusLines({ ...base, ...keyFns, ...lineFns })
  const { statusKeys, statusView, statusTops } = paneStatus(
    { ...rowCtx, ...statusLines, ...partFns, emptyState },
    handlers,
  )
  const { helpView } = paneHelp({ ...base, ...lineFns, ...partFns })

  const selectedId = isListShown ? (ids[at] ?? null) : null
  const viewKeys = paneViewKeys(m, {
    tabList,
    isHelpShown,
    isListShown,
    stepIds: isStatusShown ? statusPressRows.map(r => r.id) : ids,
    statusFrom: isStatusShown ? (statusKeyRow?.id ?? null) : null,
    selectedId,
    collapsed: view.collapsed,
  })

  const selectedRow = isStatusShown || isHelpShown ? undefined : rows[tab][at]
  const selectedActions = selectedRow && !view.collapsed.includes(selectedRow.id) ? rowActions(selectedRow) : null
  const statusRowKeys = statusKeyRow && !isHelpShown ? statusKeys(statusKeyRow) : []
  const rowKeys = [
    ...statusRowKeys,
    ...(selectedActions
      ? [...selectedActions.options, ...selectedActions.results, ...selectedActions.keys, ...selectedActions.more]
      : closeKeysWithoutRow(statusRowKeys)),
    ...(tab === 'prs' && !isHelpShown ? [...prOrderKeys, ...prClearKeys] : []),
    // The goal's Undo takes the undo key on the Status, where no list row closes.
    ...(statusRowKeys.some(k => k.hotkey === UNDO_KEY)
      ? []
      : [
          undoKey(isListShown ? latestUndo(tabUndos(tab, lists, shownPrs)) : null, async () => {
            await m.sendUi([{ type: 'undo-key' }])
          }),
        ]),
  ]

  const noteStatus = (scroll: SiteScroll, at: number) => {
    const tops = statusTops()
    const inView = noteStatusTop({
      look,
      hasRail,
      areTabsFixed,
      isTabRowFit,
      isInline,
      desktopTabLines,
      hasStatusBlock: Boolean(statusBlock),
      showsDemoNotices,
      blankLine,
      tops,
      scroll,
      now: at,
    })

    return inView.filter(isChoiceId)
  }
  const tabView = isHelpShown
    ? helpView()
    : isStatusShown
      ? statusView()
      : tab === 'findings'
        ? findingsView()
        : tab === 'prs'
          ? prsView()
          : needsYouView()
  // Claude Code 2.1.358 scrolls the pane to this Button as it takes the focus, and up from it to a field. So it stands at
  // the top line in view, before every field and outside a scrolling Box. Tab stops on it unseen, after the tabs.
  const restingFocus =
    look === 'desktop' ? null : (
      <Box position="absolute" top={areTabsFixed ? 0 : e.props.scroll.offset} width={1} height={0} overflow="hidden">
        <Button key={FOCUS_REST_KEY} plain label="Inbox" onPress={() => undefined} />
      </Box>
    )
  const demoNotice = showsDemoNotices ? (
    <Box flexDirection="column" paddingX={isInline && !hasRail ? 2 : 1} marginBottom={blankLine}>
      {banner(bannerOf('demo', DEMO_NOTICE), {
        action: <Button key="hide-demo" label="Hide demo" onPress={() => void setDemo(m, false)} />,
      })}
    </Box>
  ) : null
  // A scrolling Box is as tall as its rows, so an empty tab, which centres its words, is given the docked pane's height.
  const hasListRoom = areTabsFixed && !isInline && isTabRowFit && !demoNotice && !statusBlock
  const tree = (scroll: SiteScroll) => (
    <Box flexDirection="column" minHeight={scroll.bodyRows} backgroundColor={pal.body}>
      {sightClient(client)}
      {hasRail ? (
        <Box flexDirection="row" flexGrow={1}>
          {rail(scroll.offset)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            {demoNotice}
            {statusBlock}
            {restingFocus}
            <Box flexDirection="column" paddingRight={1} flexGrow={1}>
              {tabView}
            </Box>
          </Box>
        </Box>
      ) : areTabsFixed ? (
        [
          demoNotice,
          tabs,
          restingFocus,
          <Box key="list" flexDirection="column" {...SCROLL_BOX}>
            {statusBlock}
            <Box
              flexDirection="column"
              paddingX={1}
              paddingTop={blankLine}
              flexGrow={1}
              {...(hasListRoom ? { minHeight: scroll.bodyRows - DOCKED_TAB_ROWS } : {})}
            >
              {tabView}
            </Box>
          </Box>,
        ]
      ) : (
        [
          demoNotice,
          tabs,
          restingFocus,
          statusBlock,
          <Box flexDirection="column" paddingX={1} paddingTop={blankLine} flexGrow={1}>
            {tabView}
          </Box>,
        ]
      )}
      {/* Desktop takes no keys: a Button's hotkey does nothing there, so it gets neither the list of keys nor the hidden Buttons. */}
      {look === 'desktop' ? null : (
        <Box display="none">
          {keyBindings(viewKeys)}
          {keyBindings([...rowKeys, ...herdrAskKeys()], KEY_BINDING_SUFFIX)}
        </Box>
      )}
    </Box>
  )
  endClientDrawing()
  const place = (scroll: SiteScroll, at: number) => {
    const isStatusDrawn = isStatusShown && !isHelpShown && !isDemo
    tellChoicesInView(m, e.surface, isStatusDrawn ? noteStatus(scroll, at) : [])
    if (hasRail) followRailOffset(m)
    const placedTree = tree(scroll)
    if (look === 'desktop') restoreDesktopFocus(m, placedTree)

    return placedTree
  }
  keepBuild(e, inputs, askedAt, place)

  return place(e.props.scroll, now)
}
