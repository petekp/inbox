import { readFile, stat, unlink } from 'node:fs/promises'

import type { AnswerDoc } from '../core/domain/earlier-answers'
import { followCommandRows, movedLegacyCommands } from '../core/runtime/command-store'
import { historyStep, recordMatches } from '../core/runtime/history-store'
import type { HistoryPlace } from '../core/runtime/history-store'
import { pruned } from '../core/runtime/session-presses'
import { orderedKeys } from '../core/runtime/session-host'
import type { SessionHost } from '../core/runtime/session-host'
import { missingAsNull } from '../core/view/session-files'
import { isSameTyped, withTypedChanges } from '../core/view/typed-words'
import type { Session, TypedChanges } from '../types'
import type { CommandStore } from '../core/runtime/remote-command-state'
import { commandsLockPath, commandsPath, nodeCommandStore, removeCommands } from './command-log'
import { herdrLog } from './herdr-log'
import { tryWithLock, withLock } from './lock'
import { readViewers, removeViewers, viewersLockPath } from './viewer-files'
import { atomicWritePrivateFile } from './atomic-write'
import { sessionsToPrune, statePath } from './session-files'

export { statePath }

/**
 * A session's command log for a host whose hook, update and server processes can all save one session, so each change
 * runs under the file's cross-process lock, as the state does. `onChange` runs after each change it keeps.
 */
export function lockedCommandStore(
  dir: string,
  sessionId: string,
  now: () => number,
  onChange?: () => unknown,
): CommandStore {
  return nodeCommandStore(dir, sessionId, now, (_path, fn) => withLock(commandsLockPath(dir, sessionId), fn), onChange)
}

/**
 * A host's session state files, saved by every hook, update and server process of the host, so each change runs under
 * the file's lock. `empty` is the state of a session with none saved, and `upgrade` converts a saved state, of type
 * `Saved`, from an earlier build: it throws for one it cannot read.
 */
export function sessionFileStore<S extends Session & { writtenAt?: number; draftGeneration?: number }, Saved>({
  empty,
  upgrade,
}: {
  empty: (sessionId: string) => S
  upgrade: (saved: Saved, sessionId: string) => S
}) {
  async function readSaved(dir: string, sessionId: string): Promise<{ state: S; isSaved: boolean }> {
    const saved = await readFile(statePath(dir, sessionId), 'utf8').catch(missingAsNull)

    return saved === null
      ? { state: empty(sessionId), isSaved: false }
      : { state: upgrade(JSON.parse(saved), sessionId), isSaved: true }
  }

  /** A session's saved state. A missing file is a new session; a file that cannot be read or converted throws. */
  async function readState(dir: string, sessionId: string): Promise<S> {
    return (await readSaved(dir, sessionId)).state
  }

  let questionHistory: HistoryPlace | null = null

  /**
   * Turns on the question history for this process's saves: each save then searches it for the questions it adds and
   * records the questions it closes. Only the entry points turn it on, so a test never reaches the person's history.
   */
  function useQuestionHistory(place: HistoryPlace | null): void {
    questionHistory = place
  }

  /** The earlier answers the `record` answer lists for a call, from this process's question history. */
  function recordMatchesNow(input: Record<string, unknown>, now: number): Promise<AnswerDoc[]> {
    return recordMatches(questionHistory, input, now)
  }

  /** Changes a session under its lock. Every save prunes it with `pruned`. */
  async function updateState(
    dir: string,
    sessionId: string,
    change: (s: S) => S | Promise<S>,
    now: () => number = Date.now,
    mode: 'create' | 'existing' = 'create',
  ): Promise<S> {
    const path = statePath(dir, sessionId)

    return withLock(`${path}.lock`, async () => {
      const { state: current, isSaved } = await readSaved(dir, sessionId)
      if (!isSaved && mode === 'existing') return current
      const { session: changed, record } = await historyStep(
        questionHistory,
        sessionId,
        current,
        await change(current),
        Date.now(),
      )
      if (isSaved && changed === current) return current
      const commands = lockedCommandStore(dir, sessionId, now)
      const log = herdrLog(dir)
      const next = await movedLegacyCommands(
        commands,
        pruned(changed, now(), (await readViewers(dir, sessionId)).leases),
        log,
      )
      await atomicWritePrivateFile(path, JSON.stringify(next))
      await record?.(changed)
      await followCommandRows(commands, commandsPath(dir, sessionId), next, log)

      return next
    })
  }

  /**
   * Deletes the oldest saved sessions beyond the newest `KEPT_SESSIONS`, ranked by when the file was last saved.
   * Only readable files of a version this build supports count and can go, and the `keep` session never does. A session
   * stays when it has changed since ranking or any of its locks is held. A Status call outlives the update lock,
   * so pruning must also hold the results lock until the files are gone.
   */
  async function pruneSessions(dir: string, keep: string): Promise<void> {
    for (const { sessionId, path, mtimeMs } of await sessionsToPrune(dir, keep, upgrade)) {
      try {
        await tryWithLock(`${path}.updating`, () =>
          tryWithLock(`${path}.results`, () =>
            tryWithLock(`${path}.lock`, () =>
              tryWithLock(commandsLockPath(dir, sessionId), () =>
                tryWithLock(viewersLockPath(dir, sessionId), async () => {
                  if ((await stat(path)).mtimeMs !== mtimeMs) return
                  await unlink(path)
                  await removeViewers(dir, sessionId)
                  await removeCommands(dir, sessionId)
                }),
              ),
            ),
          ),
        )
      } catch {
        continue
      }
    }
  }

  /**
   * The members that read and change one session's file. The update lock is a `.updating` file beside it. With
   * `onWrite`, each change sets the state's `writtenAt` for the report, even a change that changes nothing else.
   * Background work uses `existing` to leave a pruned file absent and to skip publishing unchanged state.
   */
  function sessionStore(
    dir: string,
    sessionId: string,
    now: () => number,
    onWrite?: (s: S) => Promise<void>,
    mode: 'create' | 'existing' = 'create',
  ): Pick<SessionHost<S>, 'now' | 'read' | 'readDurable' | 'update' | 'exclusive'> {
    const read = () => readState(dir, sessionId)

    return {
      now,
      read,
      readDurable: read,
      update: async change => {
        let publish = false
        const s = await updateState(
          dir,
          sessionId,
          async current => {
            const changed = await change(current)
            if (!onWrite || (mode === 'existing' && changed === current)) return changed
            publish = true
            return { ...changed, writtenAt: Math.max(now(), (current.writtenAt ?? 0) + 1) }
          },
          now,
          mode,
        )
        if (publish) await onWrite?.(s)

        return s
      },
      exclusive: fn => tryWithLock(`${statePath(dir, sessionId)}.updating`, fn),
    }
  }

  const typedWrites = orderedKeys()
  type Batch = { rows: TypedChanges; saved: Promise<boolean> }
  const waiting = new Map<string, Batch>()

  function saveTyped(dir: string, id: string, rows: TypedChanges, now: () => number, generation = 0) {
    const path = statePath(dir, id)
    const key = path + ':' + generation
    const pending = waiting.get(key)
    if (pending) {
      pending.rows = { ...pending.rows, ...rows }
      return pending.saved
    }

    const saved = typedWrites.run(path, async () => {
      let accepted = false
      try {
        await updateState(
          dir,
          id,
          state => {
            waiting.delete(key)
            if ((state.draftGeneration ?? 0) !== generation) return state
            accepted = true
            const typed = withTypedChanges(state.typed, batch.rows)
            return isSameTyped(state.typed, typed) ? state : { ...state, typed }
          },
          now,
          'existing',
        )
        return accepted
      } finally {
        if (waiting.get(key) === batch) waiting.delete(key)
      }
    })
    const batch: Batch = { rows, saved }
    waiting.set(key, batch)
    return saved
  }

  return { readState, updateState, saveTyped, pruneSessions, useQuestionHistory, recordMatchesNow, sessionStore }
}

const resultsOrder = orderedKeys()

/**
 * Runs `fn` once the session's earlier Status calls have finished: in this process in the order they arrived, and in
 * any other under the session's results lock, which it waits on for up to `waitMs`.
 */
export const statusCallsInOrder =
  (dir: string, sessionId: string, waitMs: number) =>
  <T>(fn: () => Promise<T>): Promise<T> =>
    resultsOrder.run(statePath(dir, sessionId), () => withLock(`${statePath(dir, sessionId)}.results`, fn, waitMs))
