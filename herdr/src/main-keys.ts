import type { SessionKey } from '../../core/domain/session-tree'
import type { ShownTab } from '../../core/view/tabs'
import type { UiEvent, UiState } from '../../core/view/ui-controller-types'
import type { Block, Button } from './blocks'
import { buttonEvents } from './controller'
import type { TabCell } from './draw'
import { keyMove } from './keys'
import type { FooterSummary } from './scope'
import type { HereIo } from './run-here'
import type { ScopeContext } from './scope-context'
import type { ScopeController } from './scope-controller'

/** The session page whose draw took the key. */
type KeyedPage<C> = {
  ui: UiState
  viewAt(now: number): unknown
  apply(events: UiEvent[], cx: C, button?: Button): void
}

type MainKeyHost<C> = {
  scopes: ScopeController
  showSessionTab: (tab: ShownTab | null, cx: C) => void
  showGroupTab: (rootKey: SessionKey, cx: C) => void
  showAllTab: (cx: C) => void
  focusTerminal: (terminal?: string) => void
  hereIo: (projectFolder: string | null, machine: string | null, cx: C) => HereIo
}

export function handleMainKey<C extends ScopeContext & { stop_propagation(): void }>(
  key: string,
  tabs: TabCell[],
  blocks: Block[],
  h: MainKeyHost<C>,
  page: KeyedPage<C>,
  cx: C,
  isShowingZoomed: boolean,
  footer: FooterSummary,
): void {
  const group = footer.groupRootKey
  const hasGroup = group !== null
  const hasAll = footer.showAllTab
  if (isShowingZoomed) {
    const handled = h.scopes.handleKey(key, tabs, blocks, cx, {
      isShowingZoomed: true,
      footer,
      leave: () => h.focusTerminal(),
      focusTerminal: terminal => h.focusTerminal(terminal),
      hereIo: (folder, machine) => h.hereIo(folder, machine, cx),
      pickSessionTab: tab => h.showSessionTab(tab, cx),
      pickGroupTab: group ? () => h.showGroupTab(group, cx) : undefined,
      pickAllTab: () => h.showAllTab(cx),
    })
    if (handled) cx.stop_propagation()
    return
  }
  if (!page.viewAt(Date.now()) && (key === '?' || (page.ui.isHelpShown && key === 'escape'))) {
    cx.stop_propagation()
    page.apply([{ type: 'show-help', isShown: !page.ui.isHelpShown }], cx)
    return
  }
  const isPlainTyping = page.ui.typing !== null && !page.ui.isHelpShown
  if (!isPlainTyping && (hasGroup || hasAll)) {
    if (key === '5') {
      cx.stop_propagation()
      if (hasGroup) h.showGroupTab(group, cx)
      else h.showAllTab(cx)
      return
    }
    if (key === '6' && hasGroup && hasAll) {
      cx.stop_propagation()
      h.showAllTab(cx)
      return
    }
    const activeIdx = tabs.findIndex(t => t.isSelected)
    const onLastTabRight = key === 'right' && (tabs.length === 0 || activeIdx === tabs.length - 1)
    const onFirstTabLeft = key === 'left' && (tabs.length === 0 || activeIdx === 0)
    if (onLastTabRight) {
      cx.stop_propagation()
      if (hasGroup) h.showGroupTab(group, cx)
      else h.showAllTab(cx)
      return
    }
    if (onFirstTabLeft) {
      cx.stop_propagation()
      if (hasAll) h.showAllTab(cx)
      else if (group) h.showGroupTab(group, cx)
      return
    }
  }
  const move = keyMove(key, tabs, blocks, page.ui.typing, page.ui.isHelpShown)
  if (move === null) return
  cx.stop_propagation()
  if (move.is === 'event') page.apply([move.event], cx)
  else if (move.is === 'press') page.apply(buttonEvents(move.button.does, page.ui, 'key'), cx, move.button)
  else h.focusTerminal()
}
