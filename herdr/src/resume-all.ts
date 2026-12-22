import type { RowPress } from '../../core/domain/presses'
import { scopeKeyOf, type Scope, type SessionKey } from '../../core/domain/session-tree'
import type { LookResume, ResumeAllPress } from '../../core/view/scoped-resume'
import { SETTLED_MS } from '../../core/view/timing'
import { rowPreconditions } from './draw-scoped-buttons'
import type { CachedSession, HerdrProvider } from './herdr-provider'
import { isButtonOut, notAppliedText } from './out'
import type { RowLine } from './out'

/** The id of the Resume all button on the heading of the scoped look's API error group. */
export const RESUME_ALL_ID = 'scoped-resume-all'

const RESUME: RowPress = { action: 'resume', id: 'session' }

/** The key a session's Resume reports its failure under, the one its row's own Resume uses. */
const errorKeyOf = (key: SessionKey): string => `scoped:${key}/session`

type Spawning<C> = { notify(): void; spawn(body: (cx: C) => Promise<void>): unknown }

/** What the scoped draw needs of Resume all: the last press, and what the look knows of each session's Resume. */
export type ResumeAllDraw = { press: ResumeAllPress | null; look: LookResume }

/**
 * The scoped look's Resume all: it sends each session's own Resume, as its row's button does, and keeps the press
 * until its result has shown for `SETTLED_MS`.
 */
export class ResumeAll {
  private scope = ''
  private pressScope: string | null = null
  private press: ResumeAllPress | null = null
  /** The press the last draw offered, which a press of the button sends. */
  private offered: ResumeAllPress | null = null
  /** Sessions whose Resume the look has not finished writing. */
  private readonly sending = new Set<SessionKey>()
  /** Sessions whose Resume the look wrote but whose host did not confirm the write. */
  private readonly unconfirmed = new Set<SessionKey>()
  /** Each session's own Resume line when the look sent Resume all, so a line its queue wrote since is told apart. */
  private readonly lineAtSend = new Map<SessionKey, RowLine | undefined>()

  drawInput(
    scope: Scope,
    lookup: (key: SessionKey) => CachedSession | undefined,
    errors: ReadonlyMap<string, string>,
  ): ResumeAllDraw {
    this.scope = scopeKeyOf(scope)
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
    return { press: this.scope === this.pressScope ? this.press : null, look }
  }

  /** Takes what a draw offered and showed. Returns when the result's time ends, for the look to draw again then. */
  drew(offered: ResumeAllPress | null, isResultShown: boolean, now: number): number | null {
    this.offered = offered
    if (!this.press || this.scope !== this.pressScope) return null
    if (isResultShown) {
      const resultShownAt = this.press.resultShownAt ?? now
      this.press = { ...this.press, resultShownAt }
      return resultShownAt + SETTLED_MS
    }
    if (this.press.resultShownAt !== null) this.press = null
    return null
  }

  /** Sends Resume to every session the last draw offered, in one task, with each failure on its own row. */
  send<C>(
    provider: HerdrProvider,
    errors: Map<string, string>,
    nextPressId: () => number,
    afterSend: (cx: C) => Promise<void>,
    cx: Spawning<C>,
  ): void {
    const press = this.offered
    if (!press || press.sessions.length === 0) return
    const keys = press.sessions.map(s => s.sessionKey)
    const versions = new Map(press.sessions.map(s => [s.sessionKey, s.rowVersion]))
    for (const key of keys) {
      errors.delete(errorKeyOf(key))
      this.unconfirmed.delete(key)
      this.sending.add(key)
    }
    this.pressScope = this.scope
    this.press = press
    this.lineAtSend.clear()
    for (const key of keys) this.lineAtSend.set(key, provider.entryOf(key)?.queue.lines.session)
    this.offered = null
    const sendOne = async (key: SessionKey) => {
      const outcome = await provider
        .apply(key, RESUME, {
          preconditions: rowPreconditions(RESUME.id, versions.get(key), provider.entryOf(key)),
          label: 'Resume',
          uiPressId: nextPressId(),
          now: Date.now(),
        })
        .catch((e: unknown) => ({ is: 'not-taken' as const, reason: notAppliedText(String(e)).text }))
      if (outcome.is === 'not-taken' || outcome.is === 'unknown') errors.set(errorKeyOf(key), outcome.reason)
      if (outcome.is === 'unknown') this.unconfirmed.add(key)
      this.sending.delete(key)
    }
    try {
      cx.spawn(async runCx => {
        await Promise.all(keys.map(sendOne))
        await afterSend(runCx)
      })
    } catch (e) {
      for (const key of keys) {
        errors.set(errorKeyOf(key), notAppliedText(String(e)).text)
        this.sending.delete(key)
      }
    }
    cx.notify()
  }
}
