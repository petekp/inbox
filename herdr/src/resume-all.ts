import type { RowPress } from '../../core/domain/presses'
import type { SessionKey } from '../../core/domain/session-tree'
import {
  resumeAllHeading,
  showsResumeResult,
  type LookResume,
  type ResumeAllPress,
} from '../../core/view/scoped-resume'
import type { ScopedAskRow } from '../../core/view/scoped-view'
import { SETTLED_MS } from '../../core/view/timing'
import { rowPreconditions } from './draw-scoped-buttons'
import type { HerdrProvider } from './herdr-provider'
import { NEVER_STARTED, isButtonOut, notAppliedText, notSentLine } from './out'
import type { RowLine } from './out'
import { PressStart, type UnstartedEnd } from './press-start'
import type { RowClock } from './row-clock'
import type { HomeKey } from './session-homes'
import type { RowSession } from './row-inputs'

/** The id of the Resume all button on the heading of the scoped look's API error group. */
export const RESUME_ALL_ID = 'scoped-resume-all'

const RESUME: RowPress = { action: 'resume', id: 'session' }

/** The key a session's Resume reports its failure under, the one its row's own Resume uses. */
const errorKeyOf = (key: SessionKey): string => `scoped:${key}/session`

type Starting<C> = {
  notify(): void
  timer: { after(ms: number, fn: (cx: C) => void): unknown }
  startTask(body: (cx: C) => Promise<void>, refused: (reason: string, later?: { notify(): void }) => void): void
}

/**
 * What the scoped draw needs of Resume all: the last press, what the look knows of each session's Resume, and whether
 * no press is out or shows its result.
 */
export type ResumeAllDraw = { press: ResumeAllPress | null; look: LookResume; isIdle: boolean }

/** Whether the last press's result has yet to show or still shows. */
export const isResumeResultDue = (resumeAll: ResumeAllDraw | undefined, clock: RowClock): boolean =>
  resumeAll?.press != null && showsResumeResult(resumeAll.press, clock.now())

/** The heading of the API error group. With no press it says nothing of the time, so it takes none. */
export const resumeHeadingOf = (rows: readonly ScopedAskRow[], { press, look }: ResumeAllDraw, clock: RowClock) =>
  resumeAllHeading(rows, press, look, press === null ? 0 : clock.now())

/** What the last finished draw showed of Resume all: the press its button sends, and the last press sent. */
export type DrawnResume = { offered: ResumeAllPress | null; press: ResumeAllPress | null }

export const NO_RESUME: DrawnResume = { offered: null, press: null }

/**
 * What the look keeps of a draw that had `press` and offered `offered`, and when the press's result has shown its time,
 * for the look to draw again then.
 */
export function resumeAfter(
  press: ResumeAllPress | null,
  offered: ResumeAllPress | null,
  isResultShown: boolean,
  clock: RowClock,
): { resume: DrawnResume; wakeAt: number | null } {
  if (press !== null && isResultShown) {
    const resultShownAt = press.resultShownAt ?? clock.now()
    return { resume: { offered, press: { ...press, resultShownAt } }, wakeAt: resultShownAt + SETTLED_MS }
  }
  return { resume: { offered, press: press?.resultShownAt === null ? press : null }, wakeAt: null }
}

/**
 * The scoped look's Resume all: it sends each session's own Resume, as its row's button does, and keeps the press
 * until its result has shown for `SETTLED_MS`.
 */
export class ResumeAll {
  private drawn: DrawnResume = NO_RESUME
  /** The last press when a draw was last worked out. One made since stays the last. */
  private workedOutWith: ResumeAllPress | null = null
  /** Sessions whose Resume the look has not finished writing. */
  private readonly sending = new Set<SessionKey>()
  /** Sessions whose Resume the look wrote but whose host did not confirm the write. */
  private readonly unconfirmed = new Set<SessionKey>()
  /** Each session's own Resume line when the look sent Resume all, so a line its queue wrote since is told apart. */
  private readonly lineAtSend = new Map<SessionKey, RowLine | undefined>()

  drawInput(lookup: (key: SessionKey) => RowSession | undefined, errors: ReadonlyMap<string, string>): ResumeAllDraw {
    const look: LookResume = {
      isOut: key => this.sending.has(key) || isButtonOut(lookup(key)?.queue.outs ?? [], RESUME),
      failure: key => {
        if (this.sending.has(key)) return null
        const line = lookup(key)?.queue.lines.session
        return errors.get(errorKeyOf(key)) ?? (line?.tone === 'error' ? line.text : null)
      },
      isUnconfirmed: key => {
        const line = lookup(key)?.queue.lines.session
        const isGivenUpSinceSent = line?.source.is === 'unconfirmed' && line !== this.lineAtSend.get(key)
        return !this.sending.has(key) && (this.unconfirmed.has(key) || isGivenUpSinceSent)
      },
      isLive: key => {
        const entry = lookup(key)
        return entry?.held.read?.is === 'read' && entry.held.unreachable === null && !entry.ended
      },
    }
    const { press } = this.drawn
    this.workedOutWith = press
    return { press, look, isIdle: press === null && this.sending.size === 0 }
  }

  /** Keeps what a finished draw showed. */
  drew(drawn: DrawnResume): void {
    if (this.drawn.press === this.workedOutWith) this.drawn = drawn
  }

  /**
   * Sends Resume to every session `press` offered when the person clicked it, in one task, with each failure on its own
   * row. It sends nothing once the look offers none, as after a first click.
   */
  send<C extends { notify(): void }>(
    press: ResumeAllPress | null,
    homes: ReadonlyMap<SessionKey, HomeKey>,
    provider: HerdrProvider,
    errors: Map<string, string>,
    nextPressId: () => number,
    afterSend: (cx: C) => Promise<void>,
    cx: Starting<C>,
  ): void {
    if (!press || press.sessions.length === 0 || this.drawn.offered === null) return
    const keys = press.sessions.map(s => s.sessionKey)
    const versions = new Map(press.sessions.map(s => [s.sessionKey, s.rowVersion]))
    const starts = keys.map(key => {
      const uiPressId = nextPressId()
      const queue = provider.entryOf(key)?.queue
      const checked = (later: C, end: UnstartedEnd) => {
        this.sending.delete(key)
        if (end !== 'went-out') queue?.forget('scoped', uiPressId)
        if (end === 'not-sent') errors.set(errorKeyOf(key), notSentLine(NEVER_STARTED).text)
        later.notify()
      }
      const sent = { queue, sender: 'scoped', uiPressId, press: RESUME } as const
      return { key, uiPressId, start: new PressStart(sent, cx, checked) }
    })
    for (const key of keys) {
      errors.delete(errorKeyOf(key))
      this.unconfirmed.delete(key)
      this.sending.add(key)
    }
    this.drawn = { press, offered: null }
    this.lineAtSend.clear()
    for (const key of keys) this.lineAtSend.set(key, provider.entryOf(key)?.queue.lines.session)
    const sendOne = async ({ key, uiPressId, start }: (typeof starts)[number]) => {
      if (start.isOver) return
      const outcome = await provider
        .apply(key, RESUME, {
          homeKey: homes.get(key),
          preconditions: rowPreconditions(RESUME.id, versions.get(key), provider.entryOf(key)),
          label: 'Resume',
          uiPressId,
          now: Date.now(),
          onTaken: start.taken,
        })
        .catch((e: unknown) => ({ is: 'not-taken' as const, reason: notAppliedText(String(e)).text }))
      if (outcome.is === 'not-taken' || outcome.is === 'unknown') errors.set(errorKeyOf(key), outcome.reason)
      if (outcome.is === 'unknown') this.unconfirmed.add(key)
      this.sending.delete(key)
    }
    const sendAll = async (runCx: C) => {
      await Promise.all(starts.map(sendOne))
      await afterSend(runCx)
    }
    cx.startTask(sendAll, (reason, later) => {
      for (const { key, start } of starts) {
        start.taken()
        errors.set(errorKeyOf(key), notAppliedText(reason).text)
        this.sending.delete(key)
      }
      later?.notify()
    })
    cx.notify()
  }
}
