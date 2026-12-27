import { PRESS_TIMEOUT_MS } from '../../core/view/session-view'
import { typedChanges, typedWords, withTypedWords } from '../../core/view/typed-words'
import type { TypedChanges, TypedWords, UiState } from '../../types'
import type { TabView as View } from './core'
import { callTool } from './tab-host'
import { instanceAbort, tabState } from './tab-state'

type TabDrafts = {
  thread: string
  draftGeneration: number
  typed: TypedWords | null
  latest: Map<string, symbol>
  retry: TypedChanges
}

let kept: TabDrafts | null = null
let seen: Pick<UiState, 'drafts' | 'sentReplies'> | null = null
let scheduled = false

const lastActionsNow = () => tabState.serverView?.source?.session.lastActions ?? {}

/**
 * Takes what the session saved from the first view of its conversation. A fresh page draws those words again. A page
 * that kept its state across a swap has its own, so a row only the session has stays there.
 */
export function takeTyped(v: View, isFreshPage: boolean) {
  const session = v.source?.session
  if (tabState.isDemo || !session || !v.thread || kept?.thread === v.thread) return
  const typed = session.typed ?? null
  if (isFreshPage) tabState.ui = withTypedWords(tabState.ui, typed)
  const isOnPage = (row: string) => tabState.ui.drafts[row] !== undefined || tabState.ui.sentReplies[row] !== undefined
  const onPage = <T>(rows: Record<string, T> = {}) =>
    Object.fromEntries(Object.entries(rows).filter(([row]) => isOnPage(row)))
  kept = {
    thread: v.thread,
    draftGeneration: tabState.draftGeneration,
    typed: { drafts: onPage(typed?.drafts), sent: onPage(typed?.sent) },
    latest: new Map(),
    retry: {},
  }
  seen = null
}

export function typedChanged() {
  const { ui } = tabState
  if (ui.drafts === seen?.drafts && ui.sentReplies === seen.sentReplies) return
  if (ui.typing === null) return saveTyped()
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    saveTyped()
  })
}

export function saveTyped() {
  if (kept === null || tabState.isDemo || !tabState.isActive || tabState.isDisposed) return
  const { ui } = tabState
  const page = kept
  const typed = typedWords(ui, lastActionsNow())
  const rows = { ...page.retry, ...typedChanges(page.typed, typed) }
  seen = { drafts: ui.drafts, sentReplies: ui.sentReplies }
  const changed = Object.entries(rows)
  if (!changed.length) return
  page.typed = typed
  page.retry = {}
  const request = Symbol()
  for (const [row] of changed) page.latest.set(row, request)
  const done = (saved: boolean) => {
    if (page !== kept) return
    for (const [row, change] of changed) {
      if (page.latest.get(row) !== request) continue
      page.latest.delete(row)
      if (saved) continue
      page.retry[row] = change
      seen = null
    }
  }
  const press = { action: 'keep-typed', rows, draftGeneration: page.draftGeneration }
  void callTool<{ isSaved?: boolean }>('inbox_press', { press, thread: page.thread }, PRESS_TIMEOUT_MS).then(
    result => done(result.isSaved !== false),
    () => done(false),
  )
}

/** Saves the words of the conversation the page leaves for another. */
export function leaveTyped() {
  saveTyped()
  kept = null
  seen = null
}

window.addEventListener('pagehide', saveTyped, { signal: instanceAbort.signal })
