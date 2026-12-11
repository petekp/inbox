import type { CommandStore } from '../../core/runtime/remote-command-state'
import { lockedCommandStore } from '../../node-host/session-state'

/**
 * A session's command log, in a file beside its state. Codex's hook, update and server processes can all save one
 * session, so it is the shared store under the file's cross-process lock. Its problems go to `herdr.log`. `onChange`
 * runs after each change it keeps.
 */
export function codexCommandStore(
  dir: string,
  sessionId: string,
  now: () => number,
  onChange?: () => unknown,
): CommandStore {
  return lockedCommandStore(dir, sessionId, now, onChange)
}
