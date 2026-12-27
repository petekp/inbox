import type { Dialog, Session } from '../../types'
import { splitLinked } from '../domain/pr-fetch'
import type { SessionView } from './session-view'
import type { StepsTeam } from './steps-team'

/** What the Status page knows beyond the session's Status. */
export type StepsKnown = {
  isTurnFresh: boolean
  /** The agent's own dialog that waits on the person, or null. */
  openDialog: Dialog['kind'] | null
  /**
   * Whether all that could need the person is current, and none of it that the page draws elsewhere does. "Nothing
   * needs you now" is a promise, so the page leaves it out otherwise.
   */
  isNothingElsewhere: boolean
}

type KnownParts = Pick<SessionView, 'sync'> & { prs: Pick<SessionView['prs'], 'count'> }

/** Whether the last fetch read every PR the session tracks. */
function isEveryPrRead(s: Session, gh: SessionView['sync']['gh']): boolean {
  const { branchRef, views } = s.prViews
  const { tracked } = splitLinked(s.prViews, s.ledger)
  const refs = branchRef === null ? tracked : [...tracked, branchRef]
  const isRead = (ref: string) => views[ref] !== undefined && !views[ref].error

  return refs.length === 0 || (gh.is === 'fresh' && refs.every(isRead))
}

/** What `view` knows, with what the sessions in `team` hold for the page of the coordinator that runs them. */
export function stepsKnown(s: Session, { sync, prs }: KnownParts, team: StepsTeam | null = null): StepsKnown {
  const isTurnFresh = sync.turn.is === 'fresh'
  const isUpdateFailed = sync.status.is === 'stale' && sync.status.why === 'failed'
  const isInboxCurrent = sync.ledger.is === 'fresh' && !isUpdateFailed && isTurnFresh
  const isTeamClear = team === null || (team.isAllRead && !team.hasPrForPerson)
  const isPrsClear = prs.count === 0 && isEveryPrRead(s, sync.gh)

  return {
    isTurnFresh,
    openDialog: sync.openDialog,
    isNothingElsewhere: isInboxCurrent && isPrsClear && isTeamClear,
  }
}
