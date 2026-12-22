import type { UiPressArgument } from 'claude-code'

import type { Tab } from '../../types'
import { withCollapse } from '../../core/view/collapse'
import { foldOf } from '../pane/fold-keys'
import { drawnState, later, readUi } from './mod-drawn'
import { focusField } from './mod-pane-open'
import { scrollToKey, scrollToTabStart } from './mod-pane-scroll'
import type { Mod } from './mod-ports'
import { currentOwner } from './mod-sessions'
import { paneState } from './mod-state'
import { type Action, openFields } from '../pane/pane-keys'
import { collapsedOf, isGuardedPress, openRowOf, selectRestored } from '../../core/view/ui-controller-selection'
import type { UiEvent } from '../../core/view/ui-controller-types'

type PaneInputCalls = Pick<
  Mod,
  | 'atoms'
  | 'clock'
  | 'pane'
  | 'saves'
  | 'history'
  | 'commands'
  | 'herdr'
  | 'pluginRoot'
  | 'commit'
  | 'sendUi'
  | 'publishStatus'
  | 'syncLook'
  | 'hostOf'
  | 'fetchPrs'
>

/**
 * Send's press, which gives whether it started a press and calls `onStarted` with its id as soon as it did. The Claude
 * app spins its Button while the press is out, then draws its label again, and the draw without the field can come
 * later. So on desktop a press that started lasts until that draw, and Send never reads as not sent.
 */
export async function sendDraft(
  m: PaneInputCalls,
  id: string,
  surface: UiPressArgument['surface'],
  onStarted: (pressId: number) => void = () => {},
) {
  const text = (await readUi(m)).drafts[id]?.text ?? ''
  const left = surface === 'desktop' && text.trim() ? fieldLeft(m, id) : null
  const hasStartedPress = await sendTyped(m, id, text, surface, onStarted)
  if (hasStartedPress) await left
  else left?.cancel()

  return hasStartedPress
}

/**
 * Sends `text` as row `id`'s reply, or focuses its field when it has no words. Gives whether it started a press, and
 * calls `onStarted` with the press's id when it did.
 */
export async function sendTyped(
  m: PaneInputCalls,
  id: string,
  text: string,
  surface: UiPressArgument['surface'],
  onStarted: (pressId: number) => void = () => {},
): Promise<boolean> {
  if (!text.trim()) {
    await focusField(m, id)
    return false
  }
  const started = await m.sendUi([{ type: 'press', press: { action: 'type', id, text }, by: 'click' }], surface)
  const pressed = started.find(c => c.kind === 'press')
  if (pressed) onStarted(pressed.pressId)

  return pressed !== undefined
}

/** Longest a desktop Send waits for the draw without its field, as when the pane closes first. */
const FIELD_LEAVE_WAIT_MS = 1000

function fieldLeft(m: PaneInputCalls, id: string): Promise<void> & { cancel: () => void } {
  let cancel = () => {}
  const left = new Promise<void>(resolve => {
    cancel = () => {
      const rest = (paneState.fieldLeaves.get(id) ?? []).filter(end => end !== resolve)
      if (rest.length > 0) paneState.fieldLeaves.set(id, rest)
      else paneState.fieldLeaves.delete(id)
      resolve()
    }
    paneState.fieldLeaves.set(id, [...(paneState.fieldLeaves.get(id) ?? []), resolve])
    later(m, FIELD_LEAVE_WAIT_MS, cancel)
  })

  return Object.assign(left, { cancel })
}

/** Ends each desktop Send whose field this draw leaves out, after the draw returns its tree. */
export function endFieldLeaves(typing: string | null) {
  for (const [id, waiting] of paneState.fieldLeaves) {
    if (id === typing) continue
    paneState.fieldLeaves.delete(id)
    void Promise.resolve().then(() => waiting.forEach(end => end()))
  }
}

export async function discardReply(m: PaneInputCalls, id: string) {
  openFields.delete(id)
  await m.sendUi([{ type: 'close-field', id, isDiscard: true }])
}

/** Opens `id`'s field with its draft, or with `seed` as a fresh one. */
export async function startTyping(m: PaneInputCalls, id: string, seed?: string) {
  await m.sendUi([{ type: 'open-field', id, ...(seed === undefined ? {} : { seed }) }])
}

/** Closes `id`'s field and keeps its draft, as Cancel and Escape do. */
export async function closeField(m: PaneInputCalls, id: string) {
  await m.sendUi([{ type: 'close-field', id, isDiscard: false }])
}

/**
 * j or k: the cursor steps among `ids`, from the Status row the pane draws selected when one is given, picked or not.
 * On the Status, the row it lands on scrolls into view.
 */
export async function stepCursor(m: PaneInputCalls, by: 1 | -1, ids: string[], statusFrom: string | null = null) {
  const pick: UiEvent[] = statusFrom === null ? [] : [{ type: 'select', tab: 'overview', id: statusFrom, by: 'key' }]
  await m.sendUi([...pick, { type: 'step', by, ids }])
  const ui = await readUi(m)
  if (ui.tab === 'overview' && ui.statusSelection !== null)
    await scrollToKey(m, `status-${ui.statusSelection}`, 'nearest')
}

/** A Status row's View press: `tab` shows with its row `id` selected and in view. */
export async function showRow(m: PaneInputCalls, tab: Tab, id: string) {
  await m.sendUi([{ type: 'show-row', tab, id, by: 'click' }])
}

/** A set, not a toggle: a second click before the redraw posts the same state, so a double-click leaves it unfolded. */
export async function setFold(m: PaneInputCalls, key: string, isUnfolded: unknown, isAll?: unknown) {
  const fold = foldOf(key)
  if (!fold || typeof isUnfolded !== 'boolean') return
  if (isAll) {
    await m.sendUi([{ type: 'fold-all', isOpening: isUnfolded }])
    return
  }
  await m.sendUi([
    'kind' in fold
      ? { type: 'fold', fold: fold.kind, isOpen: isUnfolded }
      : { type: 'status-fold', id: fold.statusId, isOpen: isUnfolded },
  ])
}

export async function unlessGuarded(
  m: PaneInputCalls,
  rowId: string,
  press: UiPressArgument,
  onPress: Action['onPress'],
) {
  const { ui: read, view, now } = await drawnState(m)
  const ui = selectRestored(read, view, now).ui
  if (!isGuardedPress(ui, ui.tab, rowId, 'click', now)) await onPress(press)
}

/**
 * A click on row `id`'s title. With `isAll` on the open row or a collapsed one, it folds or opens every fold of the
 * tab, as the row would go. On another row it is a plain title press.
 */
export async function pressTitle(m: PaneInputCalls, id: string, isAll?: unknown) {
  const title: UiEvent = { type: 'title-press', id, by: 'click' }
  if (!isAll) {
    await m.sendUi([title])
    return
  }
  const { ui: read, view, now } = await drawnState(m)
  const ui = selectRestored(read, view, now).ui
  const isOpen = openRowOf(ui, view, ui.tab) === id
  const isCollapsed = collapsedOf(ui, view).includes(id)
  if (isOpen && isGuardedPress(ui, ui.tab, id, 'click', now)) return
  await m.sendUi([isOpen || isCollapsed ? { type: 'fold-all', isOpening: !isOpen } : title])
}

/** Shows Help at its start, or closes it and opens the tab under it as a switch to that tab does. */
export async function toggleHelp(m: PaneInputCalls) {
  const { tab, isHelpShown } = await readUi(m)
  await m.sendUi([{ type: 'show-help', isShown: !isHelpShown }])
  if (isHelpShown) await scrollToTabStart(m, tab)
  else await m.pane.scrollToStart().catch(() => undefined)
}

/** A press on a Status parent's name or its Fold key. With `isAll`, every fold of the page goes the same way. */
export async function toggleParent(m: PaneInputCalls, id: string, isAll?: unknown) {
  const { view } = await drawnState(m)
  const isOpening = view.collapsed.includes(id)
  await m.sendUi([isAll ? { type: 'fold-all', isOpening } : { type: 'collapse', id, isCollapsed: !isOpening }])
}

/** Saves row `id` collapsed or open, in the sample copy while the sample shows. */
export async function saveCollapse(m: PaneInputCalls, id: string, isCollapsed: boolean) {
  const at = await m.clock.now()
  if (await m.atoms.demo.read()) await m.atoms.demo.update(d => d && withCollapse(d, id, isCollapsed, at))
  else await m.commit(currentOwner(), s => withCollapse(s, id, isCollapsed, at))
}
