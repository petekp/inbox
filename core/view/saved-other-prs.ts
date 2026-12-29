import type { Session } from '../../types'
import { workRepoTest } from '../domain/session-repos'
import { prMarkId } from './pr-rows'

/** Whether the person or the agent acted on the PR: a press on it, one of its checks or one of its threads. */
function isActedOn(lastActions: Session['lastActions'], ref: string): boolean {
  return Object.keys(lastActions).some(id => id === prMarkId(ref) || id.startsWith(`${ref} `))
}

/**
 * The session with the PRs of other repositories that earlier builds linked moved to `otherPrs`, off the PRs tab. One
 * the session made, the agent ranked or anyone acted on stays, and all stay when no repository of the session is known.
 */
export function withOtherPrsApart<S extends Pick<Session, 'ledger' | 'prViews' | 'place' | 'lastActions'>>(s: S): S {
  const isInWorkRepo = workRepoTest(s)
  if (isInWorkRepo === null) return s
  const { ledger, lastActions } = s
  const isOther = (ref: string) =>
    !isInWorkRepo(ref) && !ledger.prOrder?.refs.includes(ref) && !isActedOn(lastActions, ref)
  const otherPrs = ledger.prs.filter(isOther)
  if (otherPrs.length === 0) return s

  return { ...s, ledger: { ...ledger, prs: ledger.prs.filter(ref => !isOther(ref)), otherPrs } }
}
