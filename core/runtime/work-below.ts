// What an update takes from the sessions under this one.

import type { Session } from '../../types'
import { NO_SESSIONS_BELOW, type SessionsBelow } from '../domain/ask-match'
import { pathOfRepo } from '../domain/gh'
import { linkedPrs } from '../domain/pr-fetch'
import { prRefs } from '../domain/pr-refs'
import { pathOfRef, type RepoSession, withOwnPrsNewest } from '../domain/session-repos'

/**
 * The sessions under this one for an update, none when the read fails. A delegate session gets no asks, since its
 * update adds no question or task that could repeat one.
 */
export async function belowForUpdate(
  host: { sessionsBelow?(): Promise<SessionsBelow> },
  isDelegate: boolean,
): Promise<SessionsBelow> {
  const below = (await host.sessionsBelow?.().catch(() => null)) ?? NO_SESSIONS_BELOW

  return isDelegate ? { ...below, asks: [] } : below
}

/**
 * The session with the PRs that the replies of `exchanges` linked in a repository a running session under it works in
 * moved from `otherPrs` to the PRs tab. A PR only an earlier reply linked stays off the tab.
 */
export function withPrsBelow<S extends RepoSession>(s: S, exchanges: Session['pending'], { repos }: SessionsBelow): S {
  const paths = new Set(repos.map(pathOfRepo))
  const linked = new Set(exchanges.flatMap(({ ex }) => prRefs(ex.reply)))
  const others = s.ledger.otherPrs ?? []
  const joining = others.filter(ref => linked.has(ref) && paths.has(pathOfRef(ref)))
  if (joining.length === 0) return s
  const ledger = {
    ...s.ledger,
    prs: linkedPrs(s.ledger.prs, joining),
    otherPrs: others.filter(ref => !joining.includes(ref)),
  }

  return { ...s, ledger: withOwnPrsNewest({ ...s, ledger }) }
}
