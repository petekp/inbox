// What an update takes from the sessions under this one.

import { pathOfRepo } from '../domain/gh'
import { withWorkIn } from '../domain/session-repos'
import { NO_SESSIONS_BELOW, type SessionsBelow } from '../domain/ask-match'
import type { Session } from '../../types'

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

/** The session, whose own PRs now include those of the repositories the sessions under it work in. */
export const withReposBelow = <S extends Pick<Session, 'ledger'>>(s: S, { repos }: SessionsBelow): S =>
  withWorkIn(s, repos.map(pathOfRepo))
