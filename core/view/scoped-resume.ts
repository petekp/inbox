import type { SessionKey } from '../domain/session-tree'
import { deliveryLabel, resumeLabel } from './rows'
import type { ScopedAskRow } from './scoped-view'
import { messageEndsAt } from './message-ends'
import type { ListInput } from './timing'
import type { Resumed } from './banners'

/** The Asks group of a multi-session scope that holds its sessions an API error stopped, with Resume all on its heading. */
export const API_ERROR_STOPS = { id: 'api-error-stops', title: 'Stopped by an API error' } as const

/** Whether an ask is a stop an API error caused, which Resume can continue past. */
export const isApiErrorStop = (row: ScopedAskRow): boolean =>
  row.ask.kind === 'stop' && row.ask.stopKind === 'api-error'

/**
 * One session a Resume all press sent Resume to: its stop's time and its last Resume's time when pressed, so a later
 * read tells this press's outcome from an earlier one's without comparing two machines' clocks, and its stop row's
 * version, which the host checks so the press never continues past a later stop.
 */
type ResumedSession = { sessionKey: SessionKey; stopAt: number; lastResumeAt: number | null; rowVersion: string | null }

/** A Resume all press: the sessions it sent Resume to, and when its result first drew, or null before then. */
export type ResumeAllPress = { sessions: readonly ResumedSession[]; resultShownAt: number | null }

/**
 * What the look knows of a session's Resume before its host reports it: whether the look is still sending it, why the
 * look could not send it, or null, whether it sent it but its host did not confirm the write, and whether its last read
 * found the session still running and reachable, so a stop that is gone shows the session resumed rather than closed.
 */
export type LookResume = {
  isOut: (key: SessionKey) => boolean
  failure: (key: SessionKey) => string | null
  isUnconfirmed: (key: SessionKey) => boolean
  isLive: (key: SessionKey) => boolean
}

type ResumeOutcome = 'out' | 'resumed' | 'unconfirmed' | { failed: string | null }

const stopRowOf = (rows: readonly ScopedAskRow[], key: SessionKey): ScopedAskRow | undefined =>
  rows.find(r => r.sessionKey === key && r.ask.kind === 'stop')

/** The press a look records when Resume all sends Resume to `keys`, from the stops its rows show now. */
export function resumeAllPress(rows: readonly ScopedAskRow[], keys: readonly SessionKey[]): ResumeAllPress {
  const sessions = keys.flatMap(sessionKey => {
    const row = stopRowOf(rows, sessionKey)
    if (!row) return []
    return [
      {
        sessionKey,
        stopAt: row.ask.at,
        lastResumeAt: row.ask.lastResume?.at ?? null,
        rowVersion: row.ask.rowVersion ?? null,
      },
    ]
  })
  return { sessions, resultShownAt: null }
}

/**
 * How one session's Resume went. A turn that started clears the stop, so a stop that is newer, or gone from a session
 * a read still finds running, means it resumed. A session that closed or can no longer be read leaves it unknown. A
 * Resume the host recorded since the press, or the look still sends, holds until that turn starts, unless its message
 * failed, its host did not confirm it, or the session can no longer be read, which leaves it unknown too. What the host
 * recorded since the press wins over what the look knows of its own write.
 */
function outcomeOf(rows: readonly ScopedAskRow[], s: ResumedSession, look: LookResume): ResumeOutcome {
  const key = s.sessionKey
  const row = stopRowOf(rows, key)
  if (!row) return look.isLive(key) ? 'resumed' : 'unconfirmed'
  if (row.ask.at !== s.stopAt) return 'resumed'
  const last = row.ask.lastResume
  const isRecordedSincePress = last != null && last.at !== s.lastResumeAt
  if (isRecordedSincePress && last.failure !== null) return { failed: last.failure }
  if (isRecordedSincePress && last.isUnconfirmed) return 'unconfirmed'
  if (!isRecordedSincePress && look.isUnconfirmed(key)) return 'unconfirmed'
  const lookFailure = isRecordedSincePress ? null : look.failure(key)
  if (lookFailure !== null) return { failed: lookFailure }
  if (!isRecordedSincePress && !look.isOut(key)) return { failed: null }
  return look.isLive(key) ? 'out' : 'unconfirmed'
}

/** The sessions whose Resume from `press` is still out, so each look shows their rows' own Resume out too. */
export const resumesOut = (
  rows: readonly ScopedAskRow[],
  press: ResumeAllPress | null,
  look: LookResume,
): Set<SessionKey> => new Set(press?.sessions.filter(s => outcomeOf(rows, s, look) === 'out').map(s => s.sessionKey))

type ResumeAllHeading = {
  /** Resume all, or null when no session in the group can resume now or a result shows in its place. */
  button: { label: string; labels: string[]; isOut: boolean; sessionKeys: SessionKey[] } | null
  /** How the last press went, once every session it resumed has started a turn, failed or gone unconfirmed. */
  result: { text: string; tone: 'done' | 'error' | 'muted' }[] | null
  /** Whether the press's result drew in this heading, so the look stamps `resultShownAt` once. */
  isResultShown: boolean
}

/** Whether a press's result has yet to show or still shows, so its heading stays after its last stop has gone. */
export const showsResumeResult = (
  press: ResumeAllPress | null,
  now: number,
  listInput: ListInput | null = null,
): boolean =>
  press !== null &&
  press.sessions.length > 0 &&
  (press.resultShownAt === null || messageEndsAt(press.resultShownAt, listInput, now) !== null)

/** Resume all's labels for `count` sessions, before and while its press is out. */
const labelsOf = (count: number): string[] => [`Resume ${count}`, `Resuming ${count}…`]

function resultOf(outcomes: readonly ResumeOutcome[]): NonNullable<ResumeAllHeading['result']> {
  const resumed = outcomes.filter(o => o === 'resumed').length
  const unconfirmed = outcomes.filter(o => o === 'unconfirmed').length
  const failed = outcomes.length - resumed - unconfirmed
  return [
    ...(resumed > 0 ? [{ text: `✓ Resumed ${resumed}`, tone: 'done' as const }] : []),
    ...(failed > 0 ? [{ text: `${failed} failed`, tone: 'error' as const }] : []),
    ...(unconfirmed > 0 ? [{ text: `${unconfirmed} not confirmed`, tone: 'muted' as const }] : []),
  ]
}

/**
 * The heading of the API error group. While a press is out, its button reads "Resuming 3…" and takes no press. Once
 * every session has resumed or failed, the result reads "✓ Resumed 2" and "1 failed" until `messageEndsAt`. Then the
 * button counts the sessions that can resume now, leaving out any whose own Resume the look is still sending.
 */
export function resumeAllHeading(
  rows: readonly ScopedAskRow[],
  press: ResumeAllPress | null,
  look: LookResume,
  now: number,
  listInput: ListInput | null = null,
): ResumeAllHeading {
  if (press && press.sessions.length > 0) {
    const outcomes = press.sessions.map(s => outcomeOf(rows, s, look))
    if (outcomes.includes('out'))
      return {
        button: {
          label: `Resuming ${press.sessions.length}…`,
          labels: labelsOf(press.sessions.length),
          isOut: true,
          sessionKeys: [],
        },
        result: null,
        isResultShown: false,
      }
    if (showsResumeResult(press, now, listInput))
      return { button: null, result: resultOf(outcomes), isResultShown: true }
  }
  const sessionKeys = rows
    .filter(r => r.ask.actions.includes('Resume') && !look.isOut(r.sessionKey))
    .map(r => r.sessionKey)
  return {
    button:
      sessionKeys.length > 0
        ? { label: `Resume ${sessionKeys.length}`, labels: labelsOf(sessionKeys.length), isOut: false, sessionKeys }
        : null,
    result: null,
    isResultShown: false,
  }
}

/** A Resume press whose result its look could not save: the stop it was for, when it was pressed, and why. */
export type UnsavedResume = { stopAt: number; at: number; text: string }

/**
 * The note under the Resume of the stop at `stopAt`: why a press that could not be saved failed, when no later press is
 * saved, else why the saved press was not sent, else that its host could not confirm its message arrived.
 */
export function resumeNote(
  stopAt: number,
  resumed: Resumed,
  unsaved: UnsavedResume | null,
): { text: string; tone: 'error' | 'muted' } | null {
  const isUnsavedLatest =
    unsaved !== null &&
    unsaved.stopAt === stopAt &&
    !resumed.isSent &&
    (resumed.pressedAt === null || unsaved.at > resumed.pressedAt)
  if (isUnsavedLatest) return { text: unsaved.text, tone: 'error' }
  if (resumed.failure !== null) return { text: `Not sent: ${resumed.failure}`, tone: 'error' }
  return resumed.isUnconfirmed ? { text: deliveryLabel('unconfirmed', resumeLabel(false)), tone: 'muted' } : null
}

/**
 * The line a stop's row reads from its last Resume: "Resuming…" until its turn starts, why its message failed, or that
 * its host could not confirm the message arrived.
 */
export function stopResumeLine(row: ScopedAskRow): { text: string; tone: 'muted' | 'error' } | null {
  const last = row.ask.lastResume
  if (!last) return null
  if (last.failure !== null) return { text: `Not sent: ${last.failure}`, tone: 'error' }
  return last.isUnconfirmed
    ? { text: deliveryLabel('unconfirmed', resumeLabel(false)), tone: 'muted' }
    : { text: resumeLabel(true), tone: 'muted' }
}
