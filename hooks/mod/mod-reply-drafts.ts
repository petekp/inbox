import { replyDraftWriter } from '../../core/runtime/reply-draft-writer'
import {
  applyReplyEdit,
  draftChanges,
  draftSave,
  readReplyDrafts,
  type DraftSave,
  withReplyDrafts,
} from '../../core/view/reply-drafts'
import type { LastAction, UiState } from '../../types'
import type { SaveEngine } from './mod-saves'
import { changeKey } from './mod-store'

export const draftKey = (id: string) => `drafts:${id}`

export async function restoreReplyDrafts(
  e: SaveEngine,
  id: string,
  ui: UiState,
  writer: ReturnType<typeof desktopDraftWriter>,
  lastActions?: Record<string, LastAction>,
): Promise<UiState> {
  try {
    const drafts = readReplyDrafts(await e.store.get(draftKey(id)))
    const restored = withReplyDrafts(ui, drafts, lastActions)
    void writer.update({ ...ui, drafts, sentReplies: {} }, restored)
    return restored
  } catch {
    e.log('inbox: could not read reply drafts')
    return ui
  }
}

export function desktopDraftWriter(e: SaveEngine, id: string) {
  const changes = draftChanges()
  return replyDraftWriter(async next => {
    const edit = changes.prepare(next)
    try {
      let result: DraftSave | undefined
      await changeKey(e, draftKey(id), raw => {
        const saved = readReplyDrafts(raw)
        const value = applyReplyEdit(saved, edit)
        result = draftSave(value, edit)
        return value === saved ? null : { value }
      })
      if (result) changes.received(edit.row, result)
    } catch (error) {
      e.log('inbox: could not save reply drafts')
      throw error
    }
  })
}
