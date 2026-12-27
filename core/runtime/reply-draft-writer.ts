import { replyEdits, type ReplyEdit } from '../view/reply-drafts'
import type { UiState } from '../../types'

export function replyDraftWriter(write: (edit: ReplyEdit) => Promise<unknown>) {
  const pending = new Map<string, ReplyEdit>()
  let unconfirmed: ReplyEdit | undefined
  let saving: Promise<void> | undefined

  async function drain() {
    while (unconfirmed || pending.size) {
      if (!unconfirmed) {
        const next = pending.values().next()
        if (next.done) return
        unconfirmed = next.value
        pending.delete(unconfirmed.row)
      }
      await write(unconfirmed)
      unconfirmed = undefined
    }
  }

  function save() {
    if (!saving && (unconfirmed || pending.size)) {
      saving = drain().then(
        () => {
          saving = undefined
          if (pending.size) void save()
        },
        () => {
          saving = undefined
        },
      )
    }
    return saving
  }

  function update(before: UiState, after: UiState) {
    for (const edit of replyEdits(before, after)) {
      const prior = pending.get(edit.row)
      pending.set(edit.row, prior ? { ...edit, before: prior.before } : edit)
    }
    return save()
  }

  async function flush() {
    await saving
    await save()
  }

  return { update, flush }
}
