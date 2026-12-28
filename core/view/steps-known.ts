import type { Child, Dialog, NothingNeeded, Session } from '../../types'
import { openPrViews, splitLinked } from '../domain/pr-fetch'
import { isDelegateSettled } from '../domain/status-children'
import { shownStopOf } from './banners'
import type { SessionView } from './session-view'
import type { StepsTeam } from './steps-team'
import { PR_HIDDEN_FRESH_MS } from './sync-state'

/** What the Status page knows beyond the session's Status. */
export type StepsKnown = {
  isTurnFresh: boolean
  /** The agent's own dialog that waits on the person, or null. */
  openDialog: Dialog['kind'] | null
  /** Whether nothing needs the person in the session or in one it runs, by `needsNothing`. */
  isNothingNeeded: boolean
}

type KnownParts = Pick<SessionView, 'sync'> & {
  needsYou: Pick<SessionView['needsYou'], 'count'>
  prs: Pick<SessionView['prs'], 'count'>
}

/** Everything in a session that can need the person. */
type NeedSource = 'asks' | 'dialog' | 'stop' | 'turn' | 'status' | 'prs'

/** Which page says that nothing is needed: the session's own, or the one of the session that runs it. */
type SaidOn = 'own-page' | 'coordinator-page'

/** Whether every PR the session tracks is merged, closed, or open and read lately. A PR it leaves out is not known. */
function isEveryPrKnown(s: Session, sync: SessionView['sync'], on: SaidOn): boolean {
  const reads = on === 'own-page' ? sync.prs : sync.prsWhileHidden
  const { branchRef, views } = s.prViews
  const { tracked, older } = splitLinked(s.prViews, s.ledger)
  const refs = branchRef === null ? tracked : [...tracked, branchRef]
  const isKnown = (ref: string) => {
    const view = views[ref]
    if (view === undefined || view.error) return false
    const isFinished = view.state !== 'OPEN'
    const isReadNow = sync.gh.is === 'fresh' && reads[ref]?.is === 'fresh'
    return isFinished || isReadNow
  }

  return older.length === 0 && refs.every(isKnown)
}

/**
 * Whether nothing in the session itself needs the person. "Nothing needs you now" is a promise, so a source counts only
 * once it was read, is current and holds nothing for them. What its delegates hold is not here. A coordinator's page
 * takes PRs read as rarely as a hidden session's are.
 */
export function needsNothing(s: Session, { sync, needsYou, prs }: KnownParts, on: SaidOn): boolean {
  const isClear: Record<NeedSource, boolean> = {
    asks: sync.ledger.is === 'fresh' && needsYou.count === 0,
    dialog: sync.openDialog === null,
    stop: shownStopOf(s) === null,
    turn: sync.turn.is === 'fresh',
    status: !s.overviewFailure,
    prs: prs.count === 0 && isEveryPrKnown(s, sync, on),
  }

  return Object.values(isClear).every(Boolean)
}

const delegatesOf = (s: Session): Child[] => s.ledger.overview?.children.filter(c => c.kind === 'delegate') ?? []

/**
 * What session `s` tells the session that runs it: that nothing in it or in its own delegates needs the person, and
 * until when that holds, or null when it cannot say so. A running turn takes the word back, so that word is never one
 * from before the turn's last reply was read.
 */
export function nothingNeeded(s: Session, view: KnownParts, now: number): NothingNeeded | null {
  const delegates = delegatesOf(s)
  const isClear =
    !s.presence.isTurnRunning &&
    needsNothing(s, view, 'coordinator-page') &&
    delegates.every(c => isDelegateSettled(c, now))
  if (!isClear) return null
  const ends = [
    ...openPrViews(s).map(pr => (pr.fetchedAt ?? 0) + PR_HIDDEN_FRESH_MS),
    ...delegates.flatMap(c => c.nothingNeeded?.until ?? []),
  ]

  return { until: ends.length === 0 ? null : Math.min(...ends) }
}

/**
 * What the page of session `s` knows. `team` is what the sessions it runs hold, or null in a look that does not read
 * them, where each delegate must be settled before the page can say that nothing is needed.
 */
export function stepsKnown(s: Session, view: KnownParts, now: number, team: StepsTeam | null = null): StepsKnown {
  const { sync } = view
  const areDelegatesClear = team === null ? delegatesOf(s).every(c => isDelegateSettled(c, now)) : team.needsNothing

  return {
    isTurnFresh: sync.turn.is === 'fresh',
    openDialog: sync.openDialog,
    isNothingNeeded: needsNothing(s, view, 'own-page') && areDelegatesClear,
  }
}
