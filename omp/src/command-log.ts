import { commandsPath, nodeCommandStore } from '../../node-host/command-log'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import { orderedKeys } from '../../core/runtime/session-host'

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

/** True while a change to the session's command log is waiting or running in this process. */
export function isCommandLogChanging(dir: string, sessionId: string): boolean {
  return changes.isHeld(commandsPath(dir, sessionId))
}

/** Runs `fn` alone among the changes to the session's command log, after those already waiting. */
export function withCommandLog<T>(dir: string, sessionId: string, fn: () => Promise<T>): Promise<T> {
  return changes.run(commandsPath(dir, sessionId), fn)
}
