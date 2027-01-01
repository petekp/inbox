import type { RenderElement, RenderSurface } from 'claude-code'

import type { PressKind } from '../../types'

import { COLLAPSE_KEY, FOLD_ALL_KEY } from '../../core/view/help'
import { GOAL_KEYS_ID } from '../../core/view/status-keys'
import { pressSending } from './mod-consent'
import { later, readUi } from './mod-drawn'
import { readAgain } from './mod-load'
import {
  closeField,
  discardReply,
  pressTitle,
  sendDraft,
  sendTyped,
  showRow,
  startTyping,
  stepCursor,
  toggleHelp,
  unlessGuarded,
} from './mod-pane-input'
import { showTab } from './mod-pane-open'
import { selectStatusRow } from './mod-pane-scroll'
import type { Mod } from './mod-ports'
import { paneState } from './mod-state'
import { resume } from './mod-turns'
import { untoldInView } from './mod-ui-loop'
import { lookOf } from '../pane/palettes'
import type { PaneHandlers } from '../pane/pane-context'
import { fieldKey, focusKeys, type KeyAction, pressedBy, type PressVia } from '../pane/pane-keys'
import { DESKTOP_OFFSET_ROUNDING, DOCKED_TAB_ROWS, INLINE_TAB_ROWS, REST_COUNT_ROWS } from '../pane/pane-sizes'
import { noteStatusDrawn } from '../pane/pane-status-shown'
import { desktopSpaceLines } from '../pane/pane-status-tops'
import { isPrPress, pressRowId, type PrPress } from '../../core/view/pr-press'
import type { RowPress } from '../../core/domain/presses'
import { rowKeyActions } from '../pane/row-key-actions'
import { shownTabs } from '../../core/view/tabs'
import type { UiEvent } from '../../core/view/ui-controller-types'

type Look = ReturnType<typeof lookOf>
type StatusDrawn = Parameters<typeof noteStatusDrawn>[0]

/** What the pane's rows and buttons do when pressed: each sends its event to the controller or runs its step. */
export function paneHandlers(m: Mod, surface: RenderSurface): PaneHandlers {
  const runButtonPress = (p: RowPress | PrPress, via: PressVia, kind?: PressKind) =>
    pressSending(m, { kind, rowId: pressRowId(p), isUndo: !isPrPress(p) && p.action === 'undo' }, async onStarted => {
      const started = await m.sendUi([{ type: 'press', press: p, by: pressedBy(via) }], via.surface)
      const pressed = started.find(c => c.kind === 'press')
      if (pressed) onStarted(pressed.pressId)

      return pressed !== undefined
    })
  const sendEvent = async (event: UiEvent) => {
    await m.sendUi([event], surface)
  }
  /** A typed reply sends a message, and the goal's field sets the goal. */
  const typedKind = (id: string): PressKind | undefined => (id === GOAL_KEYS_ID ? undefined : 'talk')

  return {
    rowKeyActions: (r, isAllShown) =>
      rowKeyActions(
        {
          runPress: runButtonPress,
          startTyping: id => startTyping(m, id),
          discardReply: id => discardReply(m, id),
          showAllOptions: id => void m.sendUi([{ type: 'show-options', id }]),
        },
        r,
        isAllShown,
      ),
    unlessGuarded: (rowId, press, onPress) => unlessGuarded(m, rowId, press, onPress),
    sendDraft: (id, surface) =>
      pressSending(m, { kind: typedKind(id), rowId: id, isUndo: false }, onStarted =>
        sendDraft(m, id, surface, onStarted),
      ),
    discardReply: id => discardReply(m, id),
    startTyping: (id, seed) => startTyping(m, id, seed),
    selectStatusRow: (id, focusKey) => selectStatusRow(m, id, focusKey),
    sendTyped: (id, text, surface) =>
      pressSending(m, { kind: typedKind(id), rowId: id, isUndo: false }, onStarted =>
        sendTyped(m, id, text, surface, onStarted),
      ),
    pressTitle: id => pressTitle(m, id),
    showTab: tab => showTab(m, tab),
    closeField: id => closeField(m, id),
    editDraft: (id, text) => sendEvent({ type: 'edit-draft', id, text }),
    toggleHelp: () => toggleHelp(m),
    toggleStatusFold: id => sendEvent({ type: 'status-fold', id, isOpen: null }),
    runPress: runButtonPress,
    readAgain: () => readAgain(m),
    resume: () => resume(m),
    showRow: (tab, id) => showRow(m, tab, id),
  }
}

/**
 * The keys that move in the pane: a key for each tab, j and k, Collapse and Fold all. A pane takes a key only as a
 * Button's hotkey, so the look draws these as Buttons in a hidden Box.
 */
export function paneViewKeys(
  m: Mod,
  p: {
    tabList: ReturnType<typeof shownTabs>
    isHelpShown: boolean
    isListShown: boolean
    /** The ids j and k step among, and on the Status the row they step from. */
    stepIds: string[]
    statusFrom: string | null
    selectedId: string | null
    collapsed: string[]
  },
): KeyAction[] {
  const moveBy = (by: 1 | -1) => (p.isHelpShown ? undefined : void stepCursor(m, by, p.stepIds, p.statusFrom))
  const { selectedId } = p
  // Claude Code sends a key no Button binds to the prompt and gives it the keyboard, so the keys
  // stay bound when there is nothing to move to or close.
  const moveKeys: KeyAction[] = [
    { key: 'next', label: 'Next', hotkey: 'j', kind: 'view', onPress: () => moveBy(1) },
    { key: 'previous', label: 'Previous', hotkey: 'k', kind: 'view', onPress: () => moveBy(-1) },
    {
      key: 'collapse',
      label: 'Collapse',
      hotkey: COLLAPSE_KEY,
      kind: 'view',
      onPress: () =>
        p.isListShown && selectedId !== null
          ? void m.sendUi([{ type: 'collapse', id: selectedId, isCollapsed: !p.collapsed.includes(selectedId) }])
          : undefined,
    },
    {
      key: 'fold-all',
      label: 'Fold all',
      hotkey: FOLD_ALL_KEY,
      kind: 'view',
      onPress: () => (p.isHelpShown ? undefined : void m.sendUi([{ type: 'fold-all', isOpening: null }])),
    },
  ]
  const tabKeys: KeyAction[] = p.tabList.map(({ id, label, hotkey }) => ({
    key: `tab-key-${id}`,
    label,
    hotkey,
    kind: 'view',
    onPress: () => void showTab(m, id),
  }))

  return [...tabKeys, ...moveKeys]
}

/**
 * Notes where the drawn Status starts in the pane, when the lines above it are known, for the Status look. Gives the
 * rows surely in view.
 */
export function noteStatusTop(p: {
  look: Look
  hasRail: boolean
  /** The tabs stay in place, and `scroll.offset` counts the rows under them alone. */
  areTabsFixed: boolean
  isTabRowFit: boolean
  isInline: boolean
  desktopTabLines: number | null
  hasStatusBlock: boolean
  showsDemoNotices: boolean
  blankLine: 0 | 1
  tops: StatusDrawn['tops']
  scroll: StatusDrawn['scroll']
  now: number
}): string[] {
  const { look, hasRail, blankLine } = p
  // The lines above the Status: the tabs, unless the rail draws them beside it, and the space under them, which
  // desktop counts in half lines.
  const terminalTabLines = hasRail ? 0 : p.isTabRowFit ? (p.isInline ? INLINE_TAB_ROWS : DOCKED_TAB_ROWS) : null
  const tabLines = look === 'desktop' ? (hasRail ? null : p.desktopTabLines) : terminalTabLines
  const isChromeKnown = tabLines !== null && !p.hasStatusBlock && !p.showsDemoNotices
  const spaceLines = hasRail ? 0 : look === 'desktop' ? desktopSpaceLines(blankLine) : blankLine
  const top = isChromeKnown ? (p.areTabsFixed ? 0 : tabLines) + spaceLines : null
  const rowsAbove = p.areTabsFixed ? (tabLines ?? 0) + REST_COUNT_ROWS : 0
  const scroll = { ...p.scroll, bodyRows: p.scroll.bodyRows - rowsAbove }
  const rounding = look === 'desktop' ? DESKTOP_OFFSET_ROUNDING : 0
  const pageTop = top === null ? null : { least: top - rounding, most: top + rounding }
  return noteStatusDrawn({ pageTop, tops: p.tops, scroll, now: p.now, isUnplacedShown: look === 'terminal' })
}

/**
 * Notes that `surface` has the rows `inView` in view, and tells the controller which choices the agent made alone are in
 * view on any surface, when that changed. The surfaces share one controller, so each telling only of its own rows would
 * undo what another told.
 */
export function tellChoicesInView(m: Mod, surface: RenderSurface, inView: readonly string[]) {
  const hadNone = (paneState.choicesInView.get(surface) ?? []).length === 0
  if (hadNone && inView.length === 0) return
  paneState.choicesInView.set(surface, inView)
  later(m, 0, async () => {
    const events = untoldInView(await readUi(m))
    if (events.length > 0) await m.sendUi(events)
  })
}

/** On desktop, moves the focus to the hint once the focused key is gone from `tree`, or once a field opened. */
export function restoreDesktopFocus(m: Mod, tree: RenderElement) {
  if (paneState.focusedKey === null) return
  const keys = focusKeys(tree)
  const hint = paneState.focusHint?.startsWith('type-')
    ? fieldKey(paneState.focusHint.slice('type-'.length))
    : paneState.focusHint
  const opensField = hint?.startsWith('type-') && keys.has(hint)
  if (keys.has(paneState.focusedKey) && !opensField) return
  const focusKey = hint && keys.has(hint) ? hint : null
  paneState.focusedKey = focusKey
  paneState.focusHint = null
  // After this hook returns, since a focus asked from inside a drawing's own hook cannot wait on it.
  if (focusKey) later(m, 0, () => m.pane.focus(focusKey))
}
