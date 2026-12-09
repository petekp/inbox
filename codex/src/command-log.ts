import type { CommandStore } from '../../core/runtime/remote-command-state'
import { nodeCommandStore } from '../../node-host/command-log'
import { withLock } from '../../node-host/lock'

/**
 * A session's command log, in a file beside its state. Codex's hook, update and server processes can all save one
 * session, so each change runs under the file's lock. Its problems go to `herdr.log`. `onChange` runs after each
 * change it keeps.
 */
export function codexCommandStore(
  dir: string,
  sessionId: string,
  now: () => number,
  onChange?: () => unknown,
): CommandStore {
  return nodeCommandStore(dir, sessionId, now, (path, fn) => withLock(`${path}.lock`, fn), onChange)
}
