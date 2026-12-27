import {
  draftChanges,
  readReplyDrafts,
  replyEdits,
  sameDraft,
  withReplyDrafts,
  type DraftSave,
  type ReplyEdit,
} from '../../core/view/reply-drafts'
import type { UiState } from '../../core/view/ui-controller-types'
import type { TabView } from './core'
import { callTool, READ_TIMEOUT_MS } from './tab-host'
import { tabState } from './tab-state'

let owner: ReturnType<typeof paneDrafts> | undefined

function paneDrafts(thread: string, draftGeneration: number) {
  const changes = draftChanges()
  const pending = new Map<string, ReplyEdit[]>()
  const retry = new Map<string, ReplyEdit>()
  async function send(edit: ReplyEdit) {
    const { row } = edit
    const writes = pending.get(row) ?? []
    writes.push(edit)
    pending.set(row, writes)
    retry.delete(row)
    const result = await callTool<DraftSave>(
      'inbox_save_draft',
      { thread, draftGeneration, edit },
      READ_TIMEOUT_MS,
    ).catch(() => undefined)
    if (owner !== pane || tabState.isDisposed || pending.get(row) !== writes) return
    if (writes.at(-1) !== edit) {
      const index = writes.indexOf(edit)
      if (result?.saved) writes.splice(0, index + 1)
      else if (index > 0) writes.splice(index, 1)
      return
    }
    if (!result) {
      if (writes.length === 1) pending.delete(row)
      else writes.splice(1)
      retry.set(row, edit)
      return
    }
    pending.delete(row)
    if (!result.saved) {
      const missedWrite = writes.some(prior => prior !== edit && sameDraft(prior.before, result.current))
      if (missedWrite) return void send({ ...edit, before: result.current })
    }
    changes.received(row, result)
  }
  const pane = {
    thread,
    update(before: UiState, after: UiState) {
      for (const edit of retry.values()) void send(edit)
      for (const edit of replyEdits(before, after)) void send(changes.prepare(edit))
    },
  }
  return pane
}

export function draftsFor(): string {
  return owner?.thread ?? ''
}

export function resetDrafts() {
  owner = undefined
}

export function restoreDrafts(view: TabView) {
  if (tabState.isDemo || !view.thread || owner || !view.replyDrafts) return
  const saved = readReplyDrafts(view.replyDrafts)
  tabState.ui = withReplyDrafts(tabState.ui, saved, view.lastActions)
  owner = paneDrafts(view.thread, tabState.draftGeneration)
  if (tabState.isActive) owner.update({ ...tabState.ui, drafts: saved, sentReplies: {} }, tabState.ui)
}

export function saveDrafts(before: UiState, after: UiState) {
  if (tabState.isActive && !tabState.isDemo) owner?.update(before, after)
}
