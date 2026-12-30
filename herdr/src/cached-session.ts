import type { RowPress } from '../../core/domain/presses'
import { isResponse } from '../../core/domain/responses'
import type { SessionKey, SessionRole, SessionSummary } from '../../core/domain/session-tree'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import type { SessionView } from '../../core/view/session-view'
import { askedIn } from '../../core/view/ui-controller-sent-reply'
import type { ShownPress } from '../../core/view/shown-press'
import type { PressKind } from '../../types'
import { outAction } from './out'
import { CutTries } from './own-step'
import type { Place } from './place'
import type { PressQueue } from './press-queue'
import { emptySummary, summarize, type Read } from './provider-summary'
import type { Held } from './reads'
import type { HomeKey } from './session-homes'
import type { StoredSession } from './session-store'

/** What a pane has heard of a session: how often its file had changed, and the marks the pane drew on it. */
type Heard = { heldChanges: number; isUnreachable: boolean; marks: string | null }

const NOTHING_HEARD: Heard = { heldChanges: 0, isUnreachable: false, marks: null }

/** What Herdr's terminals say of a session, and where this pane reads and presses it. */
type Listed = {
  readonly sessionKey: SessionKey
  readonly sessionId: string
  readonly homeKey: HomeKey
  terminal: string
  machine: string | null
  name: string
  /** The agent the session's terminal reports. Its summary names this agent until a read of its file names one. */
  agent: string
  role: SessionRole | null
  explicitParentKey: SessionKey | null
  nativeParentKey: SessionKey | null
  ended: boolean
  place: Place
  queue: PressQueue
}

export interface CachedSession extends Listed {}

/**
 * What row `rowId` of a session asks as last read: when it stopped for its stop's row, else as `askedIn` gives. Null for
 * a row that asks nothing an agent can change, such as a permission.
 */
export function askedNow({ view, readable }: Pick<CachedSession, 'view' | 'readable'>, rowId: string): string | null {
  if (rowId === 'session') return readable?.session.stop?.at.toString() ?? null

  return view ? (askedIn(view, rowId) ?? null) : null
}

/**
 * One pane's entry for a session. `stored` is the session as last read, which every pane shares. The rest is the
 * pane's own: its presses, what it has heard, and the summary it drew.
 */
export class CachedSession {
  heard = NOTHING_HEARD
  /** When the pane may hear of the session again after Herdr cut it off, by the `revision` of `stored` it heard of. */
  readonly tries = new CutTries<number>()
  summary: SessionSummary
  /** The `revision` of `stored` that `summary` is of. */
  summarized = 0
  /** The presses drawn applied that `summary` shows. */
  summarizedPresses: readonly ShownPress[]
  /** The view of `read` with the presses the pane's queue draws applied, which `summary` shows, or null when it draws none. */
  pressed: { read: Read; presses: readonly ShownPress[]; view: SessionView } | null = null

  /**
   * What each row asked when the person last responded to it in this pane, as `askedNow` gives, in a new record after
   * each press. A row they have not responded to, or took their response back from, has none.
   */
  askedAtResponse: Readonly<Record<string, string | null | undefined>> = {}

  /** The entry shows at once what another pane's read of the session gave. */
  constructor(
    listed: Listed,
    public stored: StoredSession,
    now: number,
  ) {
    Object.assign(this, listed)
    this.summary = emptySummary({ ...listed, unreachable: null })
    this.summarizedPresses = listed.queue.shown
    if (stored.revision > 0) summarize(this, now)
  }

  /**
   * Keeps what the row of `press` asks, as the person responds to it. `drawn` is the version of the row they pressed.
   * When the agent has changed the row since, `drawn` itself is kept, which no later ask equals.
   */
  keepAsked(press: RowPress | PrPress, kind: PressKind | null, drawn: string | undefined): void {
    const rowId = pressRowId(press)
    const isUndo = press.action === 'undo'
    if (!isUndo && (kind === 'local' || !isResponse(outAction(press)))) return
    const isChanged = drawn !== undefined && drawn !== this.view?.drawnVersions.rows[rowId]
    const asked = isChanged ? drawn : askedNow(this, rowId)
    this.askedAtResponse = { ...this.askedAtResponse, [rowId]: isUndo ? undefined : asked }
  }

  /** Whether the presses the pane draws applied changed since `summary` was built. */
  get isPressedSince(): boolean {
    return this.summarizedPresses !== this.queue.shown
  }

  get held(): Held {
    return this.stored.held
  }

  /** The last read of the session's file that the look could use, which `view` shows. */
  get readable(): Read | null {
    return this.stored.readable
  }

  get view(): SessionView | null {
    return this.stored.view
  }
}
