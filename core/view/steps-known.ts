import type { Dialog, Session } from '../../types'
import { splitLinked } from '../domain/pr-fetch'
import { shownStopOf } from './banners'
import type { SessionView } from './session-view'
import type { StepsTeam } from './steps-team'

/** What the Status page knows beyond the session's Status. */
export type StepsKnown = {
  isTurnFresh: boolean
  /** The agent's own dialog that waits on the person, or null. */
  openDialog: Dialog['kind'] | null
  /** Whether nothing needs the person, by `needsNothing`. */
  isNothingNeeded: boolean
}

type KnownParts = Pick<SessionView, 'sync'> & {
  needsYou: Pick<SessionView['needsYou'], 'count'>
  prs: Pick<SessionView['prs'], 'count'>
}

/** Everything in a session that can need the person. */
type NeedSource = 'asks' | 'replies' | 'dialog' | 'stop' | 'turn' | 'status' | 'prs' | 'delegates'

/** Whether every PR the session tracks is merged, closed, or open and read lately. A PR it leaves out is not known. */
function isEveryPrKnown(s: Session, sync: SessionView['sync']): boolean {
  const { branchRef, views } = s.prViews
  const { tracked, older } = splitLinked(s.prViews, s.ledger)
  const refs = branchRef === null ? tracked : [...tracked, branchRef]
  const isKnown = (ref: string) => {
    const view = views[ref]
    if (view === undefined || view.error) return false
    const isFinished = view.state !== 'OPEN'
    const isReadNow = sync.gh.is === 'fresh' && sync.prs[ref]?.is === 'fresh'
    return isFinished || isReadNow
  }

  return older.length === 0 && refs.every(isKnown)
}

/**
 * Whether the inbox model has read every turn that ended. Until then a question in the last reply is no ask yet. The mod
 * saves a turn as ended before its reply joins `pending`, so the count of turns read decides too.
 */
function isEveryReplyRead({ pending, presence }: Session): boolean {
  const { isTurnRunning, turnsStarted, turnsApplied } = presence
  const turnsEnded = isTurnRunning ? turnsStarted - 1 : turnsStarted

  return pending.length === 0 && turnsApplied >= turnsEnded
}

/**
 * Whether the session has no delegate and is none. A delegate's questions go to the session that runs it, and one it
 * only wrote in its reply shows in no inbox, so neither page can say that nothing needs the person.
 */
function isWithoutDelegates(s: Session, team: StepsTeam | null): boolean {
  const hasDelegate = s.ledger.overview?.children.some(c => c.kind === 'delegate') === true
  const mayRunSessions = team !== null && team.mayRunSessions

  return s.presence.isDelegate === false && !hasDelegate && !mayRunSessions
}

/**
 * Whether nothing in the session needs the person. "Nothing needs you now" is a promise, so a source counts only once
 * it was read, is current and holds nothing for them.
 */
function needsNothing(s: Session, { sync, needsYou, prs }: KnownParts, team: StepsTeam | null): boolean {
  const isClear: Record<NeedSource, boolean> = {
    asks: sync.ledger.is === 'fresh' && needsYou.count === 0,
    replies: isEveryReplyRead(s),
    dialog: sync.openDialog === null,
    stop: shownStopOf(s) === null,
    turn: sync.turn.is === 'fresh',
    status: !s.overviewFailure,
    prs: prs.count === 0 && isEveryPrKnown(s, sync),
    delegates: isWithoutDelegates(s, team),
  }

  return Object.values(isClear).every(Boolean)
}

/** What the page of session `s` knows. `team` is what the sessions it runs hold, or null in a look that does not read them. */
export function stepsKnown(s: Session, view: KnownParts, team: StepsTeam | null = null): StepsKnown {
  const { sync } = view

  return {
    isTurnFresh: sync.turn.is === 'fresh',
    openDialog: sync.openDialog,
    isNothingNeeded: needsNothing(s, view, team),
  }
}
