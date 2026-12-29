import type { Session } from '../../types'
import { isAgentMessage } from '../domain/conversation'
import { prsPersonNamed, withPersonPrs, workRepoTest } from '../domain/session-repos'
import { prMarkId } from './pr-rows'

/** Whether the person or the agent acted on the PR: a press on it, one of its checks or one of its threads. */
function isActedOn(lastActions: Session['lastActions'], ref: string): boolean {
  return Object.keys(lastActions).some(id => id === prMarkId(ref) || id.startsWith(`${ref} `))
}

/**
 * The session with `otherPrs` once a host has read its folder: the PRs of other repositories linked before then, by an
 * earlier build or a first reply, move off the PRs tab. One the session made, the agent ranked, the person named in a
 * message still held or anyone acted on stays, and all stay when no repository of the session is known.
 */
export function withOtherPrsApart<
  S extends Pick<Session, 'ledger' | 'prViews' | 'place' | 'lastActions' | 'turn' | 'pending'>,
>(s: S): S {
  if (s.ledger.otherPrs !== undefined || s.place === null) return s
  const messages = [...s.pending.map(p => p.ex.person), s.turn.person].filter(text => text !== null)
  const typed = messages.filter(text => !isAgentMessage(text))
  const ledger = withPersonPrs(
    s.ledger,
    typed.flatMap(text => prsPersonNamed(s, text)),
  )
  const named = new Set((ledger.personPrs ?? []).map(ref => ref.toLowerCase()))
  const isInWorkRepo = workRepoTest(s)
  const isOther = (ref: string) =>
    isInWorkRepo !== null &&
    !isInWorkRepo(ref) &&
    !named.has(ref.toLowerCase()) &&
    !ledger.prOrder?.refs.includes(ref) &&
    !isActedOn(s.lastActions, ref)

  return {
    ...s,
    ledger: { ...ledger, prs: ledger.prs.filter(ref => !isOther(ref)), otherPrs: ledger.prs.filter(isOther) },
  }
}
