import { FOLD_ALL_KEY } from '../../core/view/help'
import { shownTabs, type ShownTab } from '../../core/view/tabs'
import type { Block, Button } from './blocks'
import type { TabCell } from './draw'
import { keyMove } from './keys'
import type { FooterSummary, PaneScope } from './scope'

type ScopedKeyActions = {
  toggleHelp(): void
  toggleAllFolds(): void
  closeField(isDiscard: boolean): void
  pickTab(tab: ShownTab): void
  stepRow(ids: readonly string[], by: 1 | -1): void
  toggleCollapse(id: string): void
  handleButton(button: Button): void
  leave(): void
  pickSessionTab?: (tab: ShownTab) => void
  pickGroupTab?: () => void
  pickAllTab?: () => void
}

export function handleScopedKey(
  key: string,
  tabs: TabCell[],
  blocks: Block[],
  state: {
    scope: PaneScope
    isShowingZoomed: boolean
    isHelpShown: boolean
    typing: string | null
    footer: FooterSummary
  },
  actions: ScopedKeyActions,
): boolean {
  if (state.typing === null && (key === '?' || (state.isHelpShown && key === 'escape'))) {
    actions.toggleHelp()
    return true
  }
  const { footer } = state
  const hasSession = footer.showSessionTab
  const hasGroup = footer.groupRootKey !== null
  const hasAll = footer.showAllTab
  const isGroupActive = footer.isGroupActive
  const isAllActive = footer.isAllActive

  if (state.isShowingZoomed && state.typing === null) {
    if (isGroupActive && (actions.pickSessionTab || actions.pickAllTab)) {
      if (key === 'right') {
        if (hasAll && actions.pickAllTab) actions.pickAllTab()
        else if (hasSession) actions.pickSessionTab?.('overview')
        return true
      }
      if (key === 'left') {
        if (hasSession && actions.pickSessionTab) actions.pickSessionTab('prs')
        else if (hasAll && actions.pickAllTab) actions.pickAllTab()
        return true
      }
    }
    if (isAllActive && (actions.pickSessionTab || actions.pickGroupTab)) {
      const canExitToSession = hasSession || footer.exitAllLabel !== null
      if (key === 'right') {
        if (canExitToSession && actions.pickSessionTab) actions.pickSessionTab('overview')
        else if (hasGroup && actions.pickGroupTab) actions.pickGroupTab()
        return true
      }
      if (key === 'left') {
        if (hasGroup && actions.pickGroupTab) actions.pickGroupTab()
        else if (canExitToSession && actions.pickSessionTab) actions.pickSessionTab('prs')
        return true
      }
    }
    if (key === '5') {
      if (hasGroup) {
        if (isGroupActive) {
          if (state.isHelpShown) actions.toggleHelp()
        } else {
          actions.pickGroupTab?.()
        }
        return true
      }
      if (hasAll) {
        if (isAllActive) {
          if (state.isHelpShown) actions.toggleHelp()
        } else {
          actions.pickAllTab?.()
        }
        return true
      }
    }
    if (key === '6' && hasGroup && hasAll) {
      if (isAllActive) {
        if (state.isHelpShown) actions.toggleHelp()
      } else {
        actions.pickAllTab?.()
      }
      return true
    }
    if (!state.isHelpShown && key === FOLD_ALL_KEY) {
      actions.toggleAllFolds()
      return true
    }
  }

  const num = Number(key)
  if (state.typing === null && !state.isHelpShown && Number.isInteger(num) && num >= 1 && num <= 4) {
    if (!state.isShowingZoomed || hasSession) {
      const targetTab = shownTabs()[num - 1]?.id
      if (targetTab) {
        if (state.isShowingZoomed && actions.pickSessionTab) actions.pickSessionTab(targetTab)
        else actions.pickTab(targetTab)
        return true
      }
    }
  }

  const move = keyMove(key, tabs, blocks, state.typing, state.isHelpShown)
  if (move === null) return false
  if (move.is === 'leave') {
    actions.leave()
    return true
  }
  if (move.is === 'press') {
    actions.handleButton(move.button)
    return true
  }
  const ev = move.event
  if (ev.type === 'close-field') {
    actions.closeField(ev.isDiscard)
    return true
  }
  if (ev.type === 'show-tab') {
    if (state.isShowingZoomed && actions.pickSessionTab) {
      actions.pickSessionTab(ev.tab)
      return true
    }
    actions.pickTab(ev.tab)
    return true
  }
  if (ev.type === 'step') {
    actions.stepRow(ev.ids, ev.by)
    return true
  }
  if (ev.type === 'collapse') {
    actions.toggleCollapse(ev.id)
    return true
  }
  return false
}
