import type { SessionKey } from '../../core/domain/session-tree'
import { unreadableOf } from '../../core/remote/unreadable'
import { isQuiet, type DegradedSource } from '../../core/view/degraded'
import type { CachedSession } from './cached-session'

/** Whether the pane's last usable read of the session listed nothing that waits on the person. */
function wasQuiet({ readable, summary }: CachedSession): boolean {
  return isQuiet(readable === null ? undefined : { asks: summary.counts.needsYou, prs: summary.counts.prs })
}

/** The machines that do not answer and the files this build cannot read, one source for each machine and cause. */
export function degradedSourcesOf(entries: Iterable<CachedSession>): DegradedSource[] {
  type Source = DegradedSource & { quietSessionKeys: SessionKey[] }
  const bySource = new Map<string, Source>()
  const add = (d: Pick<DegradedSource, 'host' | 'cause' | 'why' | 'since'>, entry: CachedSession) => {
    const id = `${d.host}\0${d.cause}`
    const source = bySource.get(id) ?? { provider: 'herdr', ...d, affectedSessionKeys: [], quietSessionKeys: [] }
    source.since = Math.min(source.since, d.since)
    source.affectedSessionKeys.push(entry.sessionKey)
    if (wasQuiet(entry)) source.quietSessionKeys.push(entry.sessionKey)
    bySource.set(id, source)
  }

  for (const entry of entries) {
    const host = entry.machine ?? 'local'
    const { unreachable } = entry.held
    const unreadable = unreadableOf(entry.held.read)
    if (unreachable) add({ host, cause: 'unreachable', why: unreachable.why, since: unreachable.since }, entry)
    else if (unreadable !== null && !entry.ended) add({ host, ...unreadable, since: 0 }, entry)
  }

  return [...bySource.values()]
}
