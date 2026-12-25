import { sessionKeyOf, type SessionKey } from '../../core/domain/session-tree'
import type { Followed } from './follow'
import { hostOf } from './machine'

/** The session that ran last on the terminal the look follows, whose page stays once it ended. */
export class LastSession {
  private last: { terminal: string; key: SessionKey } | null = null

  /** The session on the followed terminal, or the one that ended there while the look followed it, or null. */
  get key(): SessionKey | null {
    return this.last?.key ?? null
  }

  follow(at: Followed): void {
    const terminal = at.is === 'no-terminal' ? null : at.terminal
    const isOtherAgent = at.is === 'no-inbox' && at.isCodexOnSharedDaemon === true
    if (at.is === 'session')
      this.last = { terminal: at.terminal, key: sessionKeyOf('herdr', hostOf(at.machine), at.sessionId) }
    else if (terminal !== this.last?.terminal || isOtherAgent) this.last = null
  }
}
