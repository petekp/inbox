import type { Dialog, LastAction, Tab } from '../../types'
import { MAYBE_STALE_TEXT, NOTHING_NEEDED_TEXT } from './banners'
import type { ShownStop } from './banners'
import { deliveryLabel, replyLine, shortOutcome } from './rows'
import type { SessionView } from './session-view'
import type { LedgerSync } from './sync-state'
import { ROW_TABS } from './tabs'
import { isUnsent, runningMark } from './timing'

/** Whether the asks and findings may be missing some: an update failed or has not run, or the inbox could not be read. */
export function isMaybeStale(ledger: LedgerSync): boolean {
  return ledger.is === 'stale' || ledger.is === 'unavailable'
}

/**
 * Whether the band draws the session's stop in place of its no-count text. With nothing counted, that text would say
 * that nothing is needed over a stop that needs the person, or "May be out of date" for a cause the stop names.
 */
export function isStopOnCountLine(stop: ShownStop | null, countCount: number): boolean {
  return stop !== null && countCount === 0
}

/** The band's inbox button: it opens the pane, and while the pane shows it moves the keys to the pane. */
export function bandOpenLabel(isPaneOpen: boolean): string {
  return isPaneOpen ? 'Go to inbox' : 'Open inbox'
}

/** The band's counts: each row tab that has something waiting on the person, in tab order. */
export function bandCounts(view: Pick<SessionView, Tab>): { id: Tab; label: string; count: number }[] {
  return ROW_TABS.map(t => ({ id: t.id, label: t.label, count: view[t.id].count })).filter(c => c.count > 0)
}

/**
 * What a look reads where no row waits on the person, in the band and on an empty Asks tab. `isChecking`: an update
 * runs over asks that were not current, so the look draws a running mark after the text, in a place it keeps while
 * no mark shows.
 */
type NothingText = { text: string; isChecking: boolean }

/** What a text look draws after `nothingText`: a space, then the running mark or a space in its place. */
export function nothingMark(isChecking: boolean, now: number): string {
  return ` ${isChecking ? runningMark(now) : ' '}`
}

export function nothingText(ledger: LedgerSync, current: string = NOTHING_NEEDED_TEXT): NothingText {
  return { text: isMaybeStale(ledger) ? MAYBE_STALE_TEXT : current, isChecking: ledger.is === 'checking' }
}

/** What waits for the person's next message: its row's words, as "Yes", or "2 messages". Null with nothing. */
export function unsentWords(lastActions: Record<string, LastAction>): string | null {
  const [first, ...others] = Object.values(lastActions).filter(isUnsent)
  if (!first) return null

  return others.length > 0 ? `${others.length + 1} messages` : shortOutcome(replyLine(first.reply ?? first.text))
}

/** What waits for the person's next message, as "Not sent until you write: Yes". Null with nothing. */
export function unsentText(lastActions: Record<string, LastAction>): string | null {
  const words = unsentWords(lastActions)

  return words === null ? null : deliveryLabel('waiting', words)
}

/** What the band reads while the agent's own dialog waits on the person, and the dialog's row when it has no text. */
export function dialogWaitText(agent: string, kind: Dialog['kind']): string {
  return kind === 'question' ? `${agent} is waiting for your answer` : `${agent} is waiting for your permission`
}

/**
 * What the band reads with no counts: that the agent waits on the person while its own dialog is open, else what waits
 * for the person's next message, else `nothingText`. Only `nothingText` draws a running mark.
 */
export function bandIdleText(
  { sync, lastActions }: Pick<SessionView, 'sync' | 'lastActions'>,
  dialog: { agent: string; kind: Dialog['kind'] | null },
): NothingText {
  const waiting = dialog.kind ? dialogWaitText(dialog.agent, dialog.kind) : unsentText(lastActions)

  return waiting === null ? nothingText(sync.ledger) : { text: waiting, isChecking: false }
}
