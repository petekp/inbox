import type { SessionSummary } from '../../core/domain/session-tree'
import type { SessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import { readWakeAt } from '../../core/view/ui-controller-clock'
import { freshUi } from '../../core/view/ui-controller-types'
import { isStillCurrent } from './ages'
import { HERDR_LOOK } from './controller'
import { CutTries, ownStep } from './own-step'
import { fileNameOf, UNCHANGED, type PlaceRead, type ReadClock } from './place'
import type { Read, SummaryFacts } from './provider-summary'
import { heldAfter, type Held, type HeldRead, type Unreachable } from './reads'
import { drawableReadView, undrawableReadView } from './screen'
import { SameFinds, type SameIo } from './same-finds'
import { TypedFiles, type TypedIo } from './typed-files'

type Viewed = Pick<StoredSession, 'readable' | 'view' | 'viewedAt' | 'viewEndsAt'>

const NO_VIEW: Viewed = { readable: null, view: null, viewedAt: 0, viewEndsAt: null }

/** One session's file under one app home, as last read, and what every pane draws from that read. */
export class StoredSession {
  held: Held = { read: null, unreachable: null }
  /** The last read of the file that the look could use, which `view` shows. */
  readable: Read | null = null
  /** The view of `readable` as its host published it, which the clock can still change. */
  view: SessionView | null = null
  /** The time `view` was built for. */
  viewedAt = 0
  /** When the clock next changes `view`, or null when it has none to change. */
  viewEndsAt: number | null = null
  /** How often `held` changed, by which a pane tells whether it has heard of the last read. */
  heldChanges = 0
  /** How often `held` or `view` changed, by which a pane tells whether its summary is of both. */
  revision = 0
  /** The last summary made of `view`, and what it was made from. */
  summary: { view: SessionView; unreachable: Unreachable | null; facts: SummaryFacts; summary: SessionSummary } | null =
    null
  /** When a new file may be tried again after Herdr cut off the work on it, by the name `fileNameOf` gives it. */
  readonly tries = new CutTries<string | null>()
  /** The same for building the view of `readable` again. */
  private readonly agedViewTries = new CutTries<string | null>()
  private started = 0
  private newest = 0

  constructor(private readonly machine: string | null) {}

  /** Numbers a read that starts now. */
  startRead(): number {
    return ++this.started
  }

  /**
   * Keeps what read `number` gave, unless a read that started after it has ended, or `isNewest` says no. `held` gives
   * the read the caller compares with, since another pane can have kept the same file meanwhile. A new file is kept once
   * its view is built. Any other answer needs no build, so it is kept at once. Then it builds the kept view again when
   * the clock has changed it.
   */
  async endRead(
    number: number,
    got: PlaceRead,
    clock: ReadClock,
    held: () => HeldRead | null,
    isNewest: () => boolean,
  ): Promise<void> {
    const isCurrent = () => number >= this.newest && isNewest()
    const keep = (answer: PlaceRead, viewed: Partial<Viewed> = {}) => {
      if (!isCurrent()) return
      this.newest = number
      this.hold(answer, viewed)
    }
    const file = got.is === 'read' ? fileNameOf(got) : null
    const isHeldAlready = () => file !== null && file === fileNameOf(held())
    if (!isCurrent()) return
    if (got.is !== 'read') keep(got)
    else if (isHeldAlready()) keep(UNCHANGED)
    else if (this.isViewCurrent(file)) keep(got, { readable: got })
    else
      await this.buildView(got, this.tries, clock, isCurrent, viewed =>
        isHeldAlready() ? keep(UNCHANGED) : keep(got, viewed),
      )
    const { readable, viewEndsAt } = this
    const isViewOver = viewEndsAt !== null && viewEndsAt <= Date.now()
    if (readable === null || !isViewOver || !isCurrent()) return
    await this.buildView(
      readable,
      this.agedViewTries,
      clock,
      () => isCurrent() && this.readable === readable,
      viewed => {
        Object.assign(this, viewed)
        this.revision++
      },
    )
  }

  /** Whether `view` is of `file` and a build now would give the same. */
  private isViewCurrent(file: string | null): boolean {
    const { readable, view, viewedAt, viewEndsAt } = this
    const now = Date.now()
    if (file === null || readable === null || view === null || fileNameOf(readable) !== file) return false
    const isViewOver = viewEndsAt !== null && viewEndsAt <= now

    return !isViewOver && isStillCurrent(readable.session, view, viewedAt, now)
  }

  /**
   * Builds the view of `read` and makes its text drawable, each in a step of its own. The second step ends with `keep`,
   * so a build Herdr cuts off changes nothing. `tries` says when the file is due again.
   */
  private async buildView(
    read: Read,
    tries: CutTries<string | null>,
    clock: ReadClock,
    isCurrent: () => boolean,
    keep: (viewed: Viewed) => void,
  ): Promise<void> {
    const file = fileNameOf(read)
    const cut = tries.onCutIfDue(file, Date.now())
    if (!cut) return
    const started = await ownStep(() => {
      const now = Date.now()
      return { now, undrawable: undrawableReadView(read, now, NO_HOLDS, {}, this.machine) }
    }, clock)
    if (!isCurrent()) return
    const finished =
      started &&
      (await ownStep(() => {
        if (!isCurrent()) return
        const { now, undrawable } = started.value
        const view = drawableReadView(read, undrawable)
        keep({ readable: read, view, viewedAt: now, viewEndsAt: readWakeAt(freshUi(HERDR_LOOK), view, now) })
      }, clock))
    if (!isCurrent()) return
    if (finished === null) cut(Date.now())
    else tries.finished()
  }

  private hold(got: PlaceRead, viewed: Partial<Viewed>): void {
    const next = heldAfter(this.held, got, this.machine, Date.now())
    if (next === null) return
    if (next.read?.is === 'missing') {
      this.tries.finished()
      this.agedViewTries.finished()
      this.summary = null
      Object.assign(this, NO_VIEW)
    } else {
      if (viewed.readable) this.agedViewTries.finished()
      Object.assign(this, viewed)
    }
    this.held = next
    this.revision++
    this.heldChanges++
  }

  /** Shows what `other` holds until its own first read, as when a label first names the app home of a session. */
  startFrom(other: StoredSession): void {
    this.held = other.held
    this.readable = other.readable
    this.view = other.view
    this.viewedAt = other.viewedAt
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
  /** What the person typed in any pane and has not sent, or null for a look that saves none. */
  readonly typed: TypedFiles | null

  readonly same: SameFinds

  constructor(typedIo: TypedIo | null = null, sameIo: SameIo | null = null) {
    this.typed = typedIo && new TypedFiles(typedIo)
    this.same = new SameFinds(sameIo)
  }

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
