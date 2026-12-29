// What an update takes from the sessions under this one.

import { pathOfRepo } from '../domain/gh'
import { type RepoSession, withReplyLinks, withWorkIn, workRepoTest } from '../domain/session-repos'
import { NO_SESSIONS_BELOW, type SessionsBelow } from '../domain/ask-match'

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
 * The session, whose own PRs now include those of the repositories the sessions under it work in. A linked PR that was
 * left off the PRs tab for its repository goes on it. A session that knows none of its own repositories stays as it is,
 * since it already lists every PR.
 */
export function withReposBelow<S extends RepoSession>(s: S, { repos }: SessionsBelow): S {
  if (workRepoTest(s) === null) return s
  const known = withWorkIn(s, repos.map(pathOfRepo))

  return known === s ? s : { ...known, ledger: withReplyLinks(known, []) }
}
