import type { SessionKey } from '../../core/domain/session-tree'
import type { CachedSession } from './cached-session'
import type { HomeKey } from './session-homes'

type Owner = Pick<CachedSession, 'sessionKey' | 'homeKey'>

/** The session each draft of a list was typed for, under the app home it had then. */
export class DraftOwners {
  private readonly owners = new Map<string, { sessionKey: SessionKey; homeKey: HomeKey }>()

  typed(blockId: string, { sessionKey, homeKey }: Owner): void {
    this.owners.set(blockId, { sessionKey, homeKey })
  }

  /** Forgets each draft whose session id is now listed under another app home, which is another session. Gives their rows. */
  takeStray(entryOf: (key: SessionKey) => Owner | undefined): string[] {
    const stray = [...this.owners].filter(([, { sessionKey, homeKey }]) => {
      const listed = entryOf(sessionKey)
      return listed !== undefined && listed.homeKey !== homeKey
    })
    for (const [blockId] of stray) this.owners.delete(blockId)

    return stray.map(([blockId]) => blockId)
  }
}
