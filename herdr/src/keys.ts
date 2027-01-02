import type { SessionKey } from '../../core/domain/session-tree'
import { COLLAPSE_KEY, FOLD_ALL_KEY, HERE_KEY, UNDO_KEY } from '../../core/view/help'
import { shownTabs, type ShownTab } from '../../core/view/tabs'
import type { UiEvent } from '../../core/view/ui-controller-types'
import { isKeyStop, type Block, type Button, type RowBlock } from './blocks'
import { moreId } from './control-lines'
import { isLockable } from './row-lock'

/** A tab as the keys see it. */
export type KeyTab = { id: ShownTab; isSelected: boolean }

/**
 * What a key does in the look: an event for the shared controller, a press of a drawn button, a move between pages or
 * tabs, giving focus back to the terminal, scrolling to the selected row, or nothing.
 */
type KeyMove =
  | { is: 'event'; event: UiEvent }
  | { is: 'press'; button: Button; rowId: string | null }
  | { is: 'help' }
  | { is: 'back' }
  | { is: 'here' }
  | { is: 'open'; key: SessionKey; line: string }
  | { is: 'tab'; tab: ShownTab }
  | { is: 'leave' }
  | { is: 'show-selected' }
  | { is: 'show-button'; button: Button; rowId: string }
  | null

const TAB_KEYS: ReadonlyMap<string, ShownTab> = new Map(shownTabs().map(t => [t.hotkey, t.id]))

/** Which way a key moves over the rows, or null for another key. */
export const rowStepOf = (key: string): 1 | -1 | null => (key === 'j' ? 1 : key === 'k' ? -1 : null)

function stepTab(tabs: KeyTab[], by: 1 | -1): ShownTab | null {
  const at = tabs.findIndex(t => t.isSelected)

  return tabs[(at + by + tabs.length) % tabs.length]?.id ?? null
}

const event = (e: UiEvent): KeyMove => ({ is: 'event', event: e })

/**
 * The move a key makes, as the Herdr look's Help lists: backspace goes back to the page above, . presses All's button for
 * the terminal's inbox, enter opens the session of the selected row or header, ? opens or closes Help, ← → and the number
 * keys switch tabs, j k move between rows, z collapses or expands the selected row, w folds or opens every fold, u presses
 * the Undo of the row that closed last, a selected row's hotkeys press its buttons, the tab's own keys such as g press its
 * line's buttons, and escape leaves the look.
 * While a text field is open, `typing` names its row: the keys type into it, and escape closes it. Under Help, only
 * ?, backspace and escape do anything, and each closes it. A key that acts on a row does nothing while `isBehind` says
 * the screen shows something else than `blocks` holds for it, or lacks a move the person made. One for the selected row
 * or header shows it instead while `isOutOfView` says it is out of the list's window. So does a key that answers, sends
 * or settles while its own button is out of it, so nobody sends an answer they can't see. For a
 * button that waits behind "Something else", that one is the one to see.
 */
export function keyMove(
  key: string,
  tabs: KeyTab[],
  blocks: Block[],
  typing: string | null,
  isHelpShown = false,
  isBehind: (blockId?: string) => boolean = () => false,
  isOutOfView: (blockId: string, button?: Button) => boolean = () => false,
): KeyMove {
  if (isHelpShown) return key === '?' || key === 'backspace' || key === 'escape' ? { is: 'help' } : null
  if (typing !== null) return key === 'escape' ? event({ type: 'close-field', id: typing, isDiscard: false }) : null
  if (key === 'escape') return { is: 'leave' }
  if (key === '?') return { is: 'help' }
  if (key === 'backspace') return { is: 'back' }
  if (key === HERE_KEY) return { is: 'here' }
  if (key === 'left' || key === 'right') {
    const tab = stepTab(tabs, key === 'right' ? 1 : -1)
    return tab ? { is: 'tab', tab } : null
  }
  const numbered = tabs.find(t => t.id === TAB_KEYS.get(key))
  if (numbered) return { is: 'tab', tab: numbered.id }
  const rowStep = rowStepOf(key)
  if (rowStep !== null) {
    const ids = blocks.filter(isKeyStop).map(r => r.id)
    return ids.length > 0 ? event({ type: 'step', by: rowStep, ids }) : null
  }
  if (key === FOLD_ALL_KEY) return event({ type: 'fold-all', isOpening: null })
  if (key === UNDO_KEY) return isBehind() ? null : event({ type: 'undo-key' })
  const selected = blocks.find((b): b is RowBlock => b.kind === 'row' && b.isSelected)
  const onShown = (stop: { id: string }, move: KeyMove): KeyMove => {
    if (isBehind(stop.id)) return null
    return isOutOfView(stop.id) ? { is: 'show-selected' } : move
  }
  if (key === 'enter') {
    const stop = blocks.find(b => isKeyStop(b) && b.isSelected)
    if (!stop || !isKeyStop(stop)) return null
    if (stop.kind === 'work' && stop.toggle) return onShown(stop, { is: 'press', button: stop.toggle, rowId: null })
    return stop.opens ? onShown(stop, { is: 'open', key: stop.opens, line: stop.id }) : null
  }
  if (key === COLLAPSE_KEY && selected?.isSelectable)
    return onShown(selected, event({ type: 'collapse', id: selected.id, isCollapsed: !selected.isCollapsed }))
  const lineButtons = (b: Block): readonly Button[] =>
    b.kind === 'line' || b.kind === 'banner' || b.kind === 'heading'
      ? b.buttons
      : b.kind === 'empty'
        ? (b.under?.buttons ?? [])
        : []
  const pressedOf = (buttons: readonly Button[]) => buttons.find(b => b.hotkey === key && !b.isOut)
  const pressed = pressedOf(selected?.buttons ?? [])
  if (selected && pressed) {
    const shown = pressed.isFolded ? selected.buttons.find(b => b.id === moreId(selected.id)) : pressed
    const isUnseen = isLockable(pressed) && !isBehind(selected.id) && isOutOfView(selected.id, shown ?? pressed)
    return isUnseen
      ? { is: 'show-button', button: shown ?? pressed, rowId: selected.id }
      : onShown(selected, { is: 'press', button: pressed, rowId: selected.id })
  }
  const line = blocks.find(b => pressedOf(lineButtons(b)))
  const linePressed = line && !isBehind(line.id) ? pressedOf(lineButtons(line)) : undefined

  return linePressed ? { is: 'press', button: linePressed, rowId: null } : null
}
