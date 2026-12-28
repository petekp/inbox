import { readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'

import { commandLogPath, fileCommandStore } from '../core/runtime/command-store'
import type { CommandFiles } from '../core/runtime/command-store'
import type { CommandRunner, CommandStore } from '../core/runtime/remote-command-state'
import { missingAsNull } from '../core/view/session-files'
import { removeFile, writePrivateFile } from './atomic-write'
import { herdrLog } from './herdr-log'
import { isProcessRunning } from './pid'

const RUNNER: CommandRunner = { id: String(process.pid), startedAt: Date.now() }

const isRunning = (runner: CommandRunner) => isProcessRunning(Number(runner.id), runner.startedAt)

/** Where a session's command log is kept: beside its state. */
export function commandsPath(dir: string, sessionId: string): string {
  return commandLogPath(join(dir, 'sessions'), sessionId)
}

/** The lock each change to a session's command log runs under, in a host whose processes share the log. */
export function commandsLockPath(dir: string, sessionId: string): string {
  return `${commandsPath(dir, sessionId)}.lock`
}

/** A session's command log in a file beside its state, using Node's private file calls and `lock` to serialize updates. */
export function nodeCommandStore(
  dir: string,
  sessionId: string,
  now: () => number,
  lock: CommandFiles['lock'],
  onChange?: () => unknown,
): CommandStore {
  const files: CommandFiles = {
    read: path => readFile(path, 'utf8').catch(missingAsNull),
    write: writePrivateFile,
    move: (from, to) => rename(from, to),
    remove: removeFile,
    lock,
  }

  return fileCommandStore(
    files,
    commandsPath(dir, sessionId),
    { runner: RUNNER, isRunning },
    {
      now,
      log: herdrLog(dir),
      onChange,
    },
  )
}

/** Deletes a session's command log, when its state is deleted. */
export function removeCommands(dir: string, sessionId: string): Promise<void> {
  return removeFile(commandsPath(dir, sessionId))
}
