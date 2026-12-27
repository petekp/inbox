import { readUi } from './mod-drawn'
import { changeSession } from './mod-session-write'
import { currentOwner, isCurrent, type Owner } from './mod-sessions'
import { paneState } from './mod-state'
import { heldReplies } from '../../core/view/timing'
import { isSameTyped, TYPED_SAVE_MS, typedWords } from '../../core/view/typed-words'
import { withoutDemo } from '../../core/view/ui-controller'
import type { UiState } from '../../types'

type TypedCalls = Parameters<typeof changeSession>[0]

async function saveDesktopEdits(m: TypedCalls) {
  const owner = currentOwner()
  do {
    paneState.desktopSaveAgain = false
    await saveTyped(m).catch(() => undefined)
  } while (paneState.desktopSaveAgain && isCurrent(owner))
  paneState.desktopSave = undefined
}

export function typedChanged(m: TypedCalls, before: UiState, after: UiState, isDesktop: boolean) {
  if (before.drafts === after.drafts && before.sentReplies === after.sentReplies) return
  if (isDesktop) {
    if (paneState.desktopSave) paneState.desktopSaveAgain = true
    else paneState.desktopSave = saveDesktopEdits(m)
    return
  }
  if (after.typing === null) return void saveTyped(m).catch(() => undefined)
  if (paneState.typedSave !== null) return
  try {
    paneState.typedSave = m.clock.after(TYPED_SAVE_MS, () => void saveTyped(m).catch(() => undefined))
  } catch {
    // An earlier mod can refuse the timer. The next edit or the field's close then saves.
  }
}

function endTypedSave() {
  paneState.typedSave?.cancel()
  paneState.typedSave = null
}

/** The drawn pane's state when it holds typed words the drawn session lacks, or null. The demo's words are never saved. */
async function unsavedTyped(m: TypedCalls): Promise<UiState | null> {
  const [drawn, session] = await Promise.all([readUi(m), m.atoms.session.read()])
  const ui = withoutDemo(drawn)

  return isSameTyped(session.typed ?? null, typedWords(ui, session.lastActions)) ? null : ui
}

async function saveTyped(m: TypedCalls) {
  endTypedSave()
  const owner = currentOwner()
  const ui = await unsavedTyped(m)
  if (ui !== null && owner.id !== '' && isCurrent(owner)) await saveTypedOf(m, owner, ui)
}

function saveTypedOf(m: TypedCalls, owner: Owner, ui: UiState) {
  const held = new Set(Object.keys(heldReplies(ui.typing, ui.drafts)))

  return changeSession(m, owner, s => ({ ...s, typed: typedWords(ui, s.lastActions) }), held)
}

/**
 * Starts the save of what the person typed in `owner`'s conversation as it ends, before the pane starts over. The
 * result ends with the save, which a process that exits waits for.
 */
export async function typedAtEnd(m: TypedCalls, owner: Owner): Promise<{ saving: Promise<unknown> }> {
  endTypedSave()
  const ui = owner.id === '' ? null : await unsavedTyped(m)

  return { saving: ui === null ? Promise.resolve() : saveTypedOf(m, owner, ui).catch(() => undefined) }
}
