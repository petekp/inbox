import type { NamedSession } from '../../core/domain/named-session'
import type { SessionKey } from '../../core/domain/session-tree'
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { Pane } from './follow'
import type { SharedValues } from './put-away'

/** The shared value that names the session, and its ask, the person last went to from a row that names it. */
const GO_TO_KEY = 'inbox.go-to-ask'

/** How long the inbox beside that session has to show the ask. One just opened first reads the session's file. */
export const GO_TO_MS = 30_000

type GoneTo = { key: SessionKey; askId: string | null; at: number }

/** The Herdr app's calls it uses. Older Herdr apps have no shared values. */
type App = SharedValues & { panes?(): readonly Pane[]; run?(command: string, args: Record<string, unknown>): unknown }

const isGoneTo = (x: unknown): x is GoneTo => {
  if (typeof x !== 'object' || x === null) return false
  const { key, askId, at } = x as Record<string, unknown>
  return typeof key === 'string' && (askId === null || typeof askId === 'string') && typeof at === 'number'
}

const onlyAsk = ({ askIds }: NamedSession): string | null => (askIds.length === 1 ? (askIds[0] ?? null) : null)

/** Shows Asks, with ask `id` open when there is one. */
const showAsk = (id: string | null): UiEvent[] =>
  id === null ? [{ type: 'show-tab', tab: 'needsYou' }] : [{ type: 'show-row', tab: 'needsYou', id, by: 'click' }]

/** What opens the page of session `to` in this pane on what the person has to answer there. */
export const showNamed = (to: NamedSession): UiEvent[] => showAsk(onlyAsk(to))

/**
 * Takes the person from a row to the session it names. Each tab has its own copy of the look, so the one the person
 * presses in leaves word in a shared value for the one in the session's tab.
 */
export class GoToAsk {
  private shownAt = 0

  constructor(private readonly app: App) {}

  /**
   * Brings `terminal` to the front with the inbox beside it, opening one when its tab has none. Gives false when the
   * terminal has no pane, or this Herdr can't tell the other copy, and then does nothing.
   */
  go(to: NamedSession, terminal: string, now: number): boolean {
    const panes = this.app.panes?.() ?? []
    const own = panes.find(p => p.terminal === terminal)
    const canTell = this.app.setShared !== undefined && this.app.run !== undefined
    if (own === undefined || !canTell) return false
    this.app.setShared?.(GO_TO_KEY, { key: to.key, askId: onlyAsk(to), at: now })
    this.app.run?.('pane.focus', { terminal })
    const hasInbox = panes.some(p => p.tab === own.tab && p.mod === 'inbox')
    if (!hasInbox)
      this.app.run?.('pane.split', { direction: 'right', pane: own.pane, mod: 'inbox', props: { beside: terminal } })

    return true
  }

  /** What shows the ask the person just came to session `key` for, or null when they did not or it was shown. */
  waitingFor(key: SessionKey | null, now: number): UiEvent[] | null {
    const gone = this.app.shared?.(GO_TO_KEY)
    const isDue = isGoneTo(gone) && gone.key === key && gone.at > this.shownAt && now - gone.at < GO_TO_MS

    return isDue ? showAsk(gone.askId) : null
  }

  /** Runs once the page of that session has it to show. */
  shown(now: number): void {
    this.shownAt = now
  }
}
