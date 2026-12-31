import type { RowPress } from '../../core/domain/presses'
import type { SessionKey } from '../../core/domain/session-tree'
import type { PrPress } from '../../core/view/pr-press'
import { settledRowsOf, type SettledRow } from '../../core/view/scoped-settled'
import type { SessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS, withListInput, type Holds } from '../../core/view/timing'
import { holdsOf } from '../../core/view/ui-controller-reply'
import { closed, opened } from '../../core/view/ui-controller-tabs'
import { freshUi, type UiState } from '../../core/view/ui-controller-types'
import type { CachedSession } from './cached-session'
import { HERDR_LOOK } from './controller'
import type { LookContext } from './look-presses'
import type { Read } from './provider-summary'
import { ViewCache } from './view-cache'
import { LIST_INPUT_STEP_MS, placingTimes } from './view-inputs'

/** The rows a press settled, by session, for the sessions that have any. */
export type SettledBySession = ReadonlyMap<SessionKey, readonly SettledRow[]>

const rowsIn = new WeakMap<SessionView, readonly SettledRow[]>()

/** `settledRowsOf`, with the same list for the same view, so a draw can tell that nothing changed. */
function rowsOf(view: SessionView | null): readonly SettledRow[] {
  if (view === null) return []
  const rows = rowsIn.get(view) ?? settledRowsOf(view)
  rowsIn.set(view, rows)
  return rows
}

/** The rows of a session that a press settled and whose message is on its way, wherever the press was made. */
export const rowsOnTheirWay = (entry: Pick<CachedSession, 'pressed' | 'view'>): readonly SettledRow[] =>
  rowsOf(entry.pressed?.view ?? entry.view)

const lastPlaced = new WeakMap<Read, number>()

/** When a row of `read` last settled. */
function lastPlacedAt(read: Read): number {
  const at = lastPlaced.get(read) ?? placingTimes(read.session).reduce((last, t) => Math.max(last, t.at), 0)
  lastPlaced.set(read, at)
  return at
}

type Kept = { entry: CachedSession; cache: ViewCache }

/**
 * The settled rows a list of several sessions keeps in place. The view of a row's own session says which stay and for
 * how long, built as that session's page builds it, for a page open since the list came on screen. Only a session with
 * a row that can still keep its place has a view here.
 */
export class SettledViews {
  /** Since when the list shows, when the person could not see it, and their use of it, as a session's page keeps them. */
  ui: UiState = freshUi(HERDR_LOOK)
  /** The rows an Undo brought back since the list came on screen, which All shows past a goal's three rows. */
  broughtBack: ReadonlySet<string> = new Set()
  private readonly kept = new Map<SessionKey, Kept>()

  /** The list left the screen. */
  leave(): void {
    if (this.ui.shownSince === null) return
    this.ui = { ...closed(this.ui, Date.now()), isVisible: true }
    this.broughtBack = new Set()
    for (const key of [...this.kept.keys()]) this.drop(key)
  }

  /** The person pressed a key, clicked or moved the pointer on the list. */
  use(now: number): void {
    if (now - (this.ui.listInput?.last ?? 0) < LIST_INPUT_STEP_MS) return
    this.ui = { ...this.ui, listInput: withListInput(this.ui.listInput, now) }
  }

  /** An Undo pressed on the list opened row `blockId` again. */
  bringBack(blockId: string): void {
    this.broughtBack = new Set([...this.broughtBack, blockId])
  }

  /** What `press` is sent with: for an Undo, the rows the list holds in place, so its host finds the row. */
  holdsFor(press: RowPress | PrPress, now: number): Holds {
    return press.action === 'undo' ? holdsOf(this.ui, now) : NO_HOLDS
  }

  /** Runs one part of building the views the list's next draw shows, when one is due. Gives whether it ran one. */
  buildPart(entries: readonly CachedSession[], cx: LookContext): boolean {
    const now = Date.now()
    if (this.ui.shownSince === null) this.ui = opened(this.ui, now)
    const listed = new Set(entries.filter(e => this.mayHold(e, now)))
    for (const [key, { entry }] of [...this.kept]) if (!listed.has(entry)) this.drop(key)
    for (const entry of listed) {
      const { cache } = this.kept.get(entry.sessionKey) ?? this.start(entry)
      if (cache.buildPart(cx)) return true
      cache.prepare(cx)
    }

    return false
  }

  rowsBySession(entries: Iterable<CachedSession>): SettledBySession {
    return new Map(
      [...entries].flatMap((entry): [SessionKey, readonly SettledRow[]][] => {
        const rows = this.rowsFor(entry)
        return rows.length > 0 ? [[entry.sessionKey, rows]] : []
      }),
    )
  }

  /**
   * The rows of the view built for what the session holds now. While that build waits, those whose message is on its way,
   * and the others of the last view, as a session's own page shows its last view then.
   */
  private rowsFor(entry: CachedSession): readonly SettledRow[] {
    const kept = this.kept.get(entry.sessionKey)
    const shown = this.shownOf(entry)
    const onTheirWay = rowsOnTheirWay(entry)
    if (kept?.entry !== entry || shown === null) return onTheirWay
    const view = kept.cache.keptView(shown)
    if (view !== null) return rowsOf(view)
    const sentIds = new Set(onTheirWay.map(({ row }) => row.id))
    const others = rowsOf(kept.cache.lastView).filter(({ row }) => !sentIds.has(row.id))
    return others.length === 0 ? onTheirWay : [...onTheirWay, ...others]
  }

  private shownOf({ readable: read, queue, machine }: CachedSession) {
    return read === null ? null : { read, ui: this.ui, shown: queue.shown, machine }
  }

  private start(entry: CachedSession): Kept {
    const kept = { entry, cache: new ViewCache(() => this.shownOf(entry)) }
    this.kept.set(entry.sessionKey, kept)
    return kept
  }

  private drop(key: SessionKey): void {
    this.kept.get(key)?.cache.rest()
    this.kept.delete(key)
  }

  private mayHold(entry: CachedSession, now: number): boolean {
    const { readable, queue, sessionKey } = entry
    if (readable === null || entry.ended) return false
    const isKept = this.kept.get(sessionKey)?.entry === entry && this.rowsFor(entry).length > 0
    const isJustSettled = now - lastPlacedAt(readable) < SETTLED_MS

    return isKept || isJustSettled || queue.shown.length > 0 || rowsOnTheirWay(entry).length > 0
  }
}
