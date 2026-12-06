import type { CommandStore } from '../../core/runtime/remote-command-state'
import { orderedKeys } from '../../core/runtime/session-host'
import { nodeCommandStore } from '../../node-host/command-log'

/** omp saves each session in one process, so a change to its log waits only for the changes before it here. */
const changes = orderedKeys()

/**
 * A session's command log, in a file beside its state. Its problems go to `herdr.log`. `onChange` runs after each
 * change it keeps.
 */
export function ompCommandStore(
  dir: string,
  sessionId: string,
  now: () => number,
  onChange?: () => unknown,
): CommandStore {
  return nodeCommandStore(dir, sessionId, now, (path, fn) => changes.run(path, fn), onChange)
}
