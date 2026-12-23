import type { SessionSummary } from '../../core/domain/session-tree'
import type { SessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import { readWakeAt } from '../../core/view/ui-controller-clock'
import { freshUi } from '../../core/view/ui-controller-types'
import { HERDR_LOOK } from './controller'
import { CutTries } from './own-step'
import type { PlaceRead } from './place'
import type { Read, SummaryFacts } from './provider-summary'
import { heldAfter, type Held, type Unreachable } from './reads'
import { readView } from './screen'

type Viewed = Pick<StoredSession, 'readable' | 'view' | 'viewEndsAt'>

const NO_VIEW: Viewed = { readable: null, view: null, viewEndsAt: null }

/** One session's file under one app home, as last read, and what every pane draws from that read. */
export class StoredSession {
  held: Held = { read: null, unreachable: null }
  /** The last read of the file that the look could use, which `view` shows. */
  readable: Read | null = null
  /** The view of `readable` as its host published it, which the clock can still change. */
  view: SessionView | null = null
  /** When the clock next changes `view`, or null when it has none to change. */
  viewEndsAt: number | null = null
  /** How often `held` changed, by which a pane tells whether it has heard of the last read. */
  heldChanges = 0
  /** How often `held` or `view` changed, by which a pane tells whether its summary is of both. */
  revision = 0
  /** The last summary made of `view`, and what it was made from. */
  summary: { view: SessionView; unreachable: Unreachable | null; facts: SummaryFacts; summary: SessionSummary } | null =
    null
  /** When the file may be read again after Herdr cut off the work on it. The file is named as `fileNameOf` names it. */
  readonly tries = new CutTries<string | null>()
  private started = 0
  private newest = 0

  constructor(private readonly machine: string | null) {}

  /** Numbers a read that starts now. */
  startRead(): number {
    return ++this.started
  }

  /** Keeps what read `number` gave, unless a read that started after it has ended. */
  endRead(number: number, got: PlaceRead, now: number): void {
    if (number < this.newest) return
    this.newest = number
    this.take(got, now)
  }

  /** Whether `take` builds the view for `got`. */
  buildsView(got: PlaceRead, now: number): boolean {
    return got.is === 'read' || (this.readable !== null && this.isViewOver(now))
  }

  private isViewOver(now: number): boolean {
    return this.viewEndsAt !== null && this.viewEndsAt <= now
  }

  /** Changes nothing until the view is built, since Herdr can stop a build that takes too long. */
  take(got: PlaceRead, now: number): void {
    const next = heldAfter(this.held, got, this.machine, now)
    if (next === null && !this.isViewOver(now)) return
    const read = next?.read ?? this.readable
    const built = read?.is === 'read' ? this.built(read, now) : read?.is === 'missing' ? NO_VIEW : {}
    Object.assign(this, built)
    this.revision++
    if (next === null) return
    this.held = next
    this.heldChanges++
  }

  private built(read: Read, now: number): Viewed {
    const view = readView(read, now, NO_HOLDS, {}, this.machine)
    return { readable: read, view, viewEndsAt: readWakeAt(freshUi(HERDR_LOOK), view, now) }
  }

  /** Shows what `other` holds until its own first read, as when a label first names the app home of a session. */
  startFrom(other: StoredSession): void {
    this.held = other.held
    this.readable = other.readable
    this.view = other.view
    this.viewEndsAt = other.viewEndsAt
    this.revision++
    this.heldChanges++
  }
}

/** Names the file of session `sessionId` on `machine`, under the app home its terminal's label names. */
export const fileKeyOf = (machine: string | null, labelledHome: string | null, sessionId: string): string =>
  `${machine ?? ''}\0${labelledHome ?? ''}\0${sessionId}`

/**
 * The sessions every inbox pane in the app draws, each read and kept once. All mods share one script memory, and a
 * script that finds it full fails in every pane.
 *
 * It holds a session only while a pane lists it. No pane owns a read here: each runs its own, so a pane that closes
 * stops none that another waits for.
 */
export class SessionStore {
  private readonly sessions = new Map<string, WeakRef<StoredSession>>()

  /** The session of file `fileKey`, which shows what `before` holds until its first read. */
  at(fileKey: string, machine: string | null, before: StoredSession | null = null): StoredSession {
    const stored = this.sessions.get(fileKey)?.deref() ?? this.add(fileKey, machine)
    if (before !== null && stored.held.read === null) stored.startFrom(before)
    return stored
  }

  private add(fileKey: string, machine: string | null): StoredSession {
    for (const [key, ref] of this.sessions) if (ref.deref() === undefined) this.sessions.delete(key)
    const stored = new StoredSession(machine)
    this.sessions.set(fileKey, new WeakRef(stored))
    return stored
  }
}
