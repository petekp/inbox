import { sessionGaps } from '../../core/view/scoped-nothing'
import type { Result } from '../app.contract'

type DirectoryEntry = Result<'loadSessions'>['entries'][number]

/** What the helper knows of a listed session beside its entry. `unsent` is as `SessionSummary.unsent`. */
export type RecordOf = (catalogId: string) => { unsent?: string | null; hasInbox?: boolean } | undefined

/** Whether the session's own rows can be read now. */
export const isReadable = ({ state }: Pick<DirectoryEntry, 'state'>): boolean =>
  state === 'active' || state === 'working' || state === 'waiting'

/**
 * What the session list says on one entry for several sessions: their asks, else what waits for the person's next
 * message, else `own`. With none of them the list reads "Nothing needed" from a fresh idle entry, so `fresh` is false
 * there while one of the sessions may have more than the list shows, or `hasUnreadSource`: a source of sessions was never
 * read, so the list lacks them.
 */
export function scopeLabel(
  members: readonly DirectoryEntry[],
  { asks, state, own }: { asks: number; state: DirectoryEntry['state']; own: string },
  recordOf: RecordOf,
  hasUnreadSource = false,
): Pick<DirectoryEntry, 'attention' | 'fresh'> {
  const unsent = members.filter(isReadable).flatMap(({ id, name }) => {
    const words = recordOf(id)?.unsent
    return words ? [{ sessionKey: id, name, words }] : []
  })
  const isBehind = members.some(m => m.state !== 'ended' && !m.fresh && recordOf(m.id)?.hasInbox !== false)
  const mayMissRows = isBehind || hasUnreadSource
  const attention = asks > 0 ? `Asks ${asks}` : (sessionGaps({ unsent, mayMissRows }).unsent ?? own)

  return { attention, fresh: attention !== '' || state !== 'active' || !mayMissRows }
}
