import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { waitingMessages } from './handover'
import type { SessionState } from './state'

/** How old a mark gets before another chat's hook removes it. A chat that still needs one marks it at its next write. */
const STALE_AFTER_MS = 10 * 60_000

const folderIn = (dir: string) => join(dir, 'waiting')

/**
 * Keeps the folder `waiting` in the data folder while a running turn has a message to hand over, with one file per
 * chat. `hooks.json` starts Node after a tool call only when that folder exists, since most calls have nothing to hand
 * over and Node takes several times as long to start as the shell.
 */
export const waitingOnWrite =
  (dir: string) =>
  async (s: SessionState): Promise<void> => {
    const isWaiting = s.presence.isTurnRunning && s.endedAt === null && waitingMessages(s).length > 0
    if (!isWaiting) return removeWaitingMark(dir, s.sessionId)
    await mkdir(folderIn(dir), { recursive: true })
    await writeFile(join(folderIn(dir), s.sessionId), '', { flag: 'wx' }).catch(() => undefined)
  }

export async function removeWaitingMark(dir: string, sessionId: string): Promise<void> {
  if (!existsSync(folderIn(dir))) return
  await rm(join(folderIn(dir), sessionId), { force: true })
  await rmdir(folderIn(dir)).catch(() => undefined)
}

/** Removes the marks of chats that stopped without an end, which would start Node after every tool call. */
export async function removeStaleMarks(dir: string): Promise<void> {
  const names = await readdir(folderIn(dir)).catch(() => [])
  for (const name of names) {
    const age = await stat(join(folderIn(dir), name)).then(
      file => Date.now() - file.mtimeMs,
      () => 0,
    )
    if (age >= STALE_AFTER_MS) await removeWaitingMark(dir, name)
  }
}
