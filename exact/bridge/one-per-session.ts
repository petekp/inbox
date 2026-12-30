import type { SessionKey } from '../../core/domain/session-tree'
import type { Result } from '../app.contract'

type DirectoryEntry = Result<'loadSessions'>['entries'][number]

const standInRank = (state: DirectoryEntry['state']): number =>
  state === 'ended' ? 2 : state === 'disconnected' || state === 'unavailable' || state === 'unsupported' ? 1 : 0

/**
 * One entry per session key. A catalog id includes the terminal, so a session resumed in a new terminal also keeps its
 * ended entry in the old one. The entry that can still answer stands for the session: a live one before an unreachable
 * one before an ended one, and among equals the one `discoveryOrderOf` puts last, the one the helper found last.
 */
export function onePerSession<E>(
  entries: Iterable<E>,
  keyOf: (entry: E) => SessionKey,
  stateOf: (entry: E) => DirectoryEntry['state'],
  discoveryOrderOf: (entry: E) => number,
): E[] {
  const kept = new Map<SessionKey, E>()
  for (const entry of entries) {
    const key = keyOf(entry)
    const held = kept.get(key)
    const rank = held === undefined ? 0 : standInRank(stateOf(entry)) - standInRank(stateOf(held))
    const isLater = held !== undefined && discoveryOrderOf(entry) > discoveryOrderOf(held)
    if (held === undefined || rank < 0 || (rank === 0 && isLater)) kept.set(key, entry)
  }
  return [...kept.values()]
}
