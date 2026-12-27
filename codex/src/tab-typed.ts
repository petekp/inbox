import { PRESS_TIMEOUT_MS } from '../../core/view/session-view'
import { TYPED_SAVE_MS, typedChanges, typedWords, withTypedChanges, withTypedWords } from '../../core/view/typed-words'
import type { TypedWords, UiState } from '../../types'
import type { TabView as View } from './core'
import { callTool, cancelTimer, later } from './tab-host'
import { instanceAbort, tabState } from './tab-state'

/** The conversation whose words this page saves, and its words as the server last took them, or null before a read. */
let kept: { thread: string; typed: TypedWords | null } | null = null
let seen: Pick<UiState, 'drafts' | 'sentReplies'> | null = null
let timer: number | null = null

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
  kept = { thread: v.thread, typed: { drafts: onPage(typed?.drafts), sent: onPage(typed?.sent) } }
  seen = null
}

/** Saves an edit: at once when no field is open, else `TYPED_SAVE_MS` after the first one since the last save. */
export function typedChanged() {
  const { ui } = tabState
  if (ui.drafts === seen?.drafts && ui.sentReplies === seen.sentReplies) return
  if (ui.typing === null) saveTyped()
  else timer ??= later(saveTyped, TYPED_SAVE_MS)
}

export function saveTyped() {
  if (timer !== null) cancelTimer(timer)
  timer = null
  if (kept === null || tabState.isDemo || !tabState.isActive || tabState.isDisposed) return
  const { ui } = tabState
  const before = kept
  const typed = typedWords(ui, lastActionsNow())
  const rows = typedChanges(before.typed, typed)
  seen = ui
  if (rows === null) return
  const saving = { thread: before.thread, typed }
  kept = saving
  void callTool(
    'inbox_press',
    { press: { action: 'keep-typed', rows }, thread: before.thread },
    PRESS_TIMEOUT_MS,
  ).catch(() => {
    if (kept?.thread !== saving.thread) return
    // A later save can be out by now, so only the rows of this one count as unsaved again.
    kept = { ...kept, typed: withTypedChanges(kept.typed, typedChanges(typed, before.typed) ?? {}) }
    seen = null
  })
}

/** Saves the words of the conversation the page leaves for another. */
export function leaveTyped() {
  saveTyped()
  kept = null
  seen = null
}

window.addEventListener('pagehide', saveTyped, { signal: instanceAbort.signal })
