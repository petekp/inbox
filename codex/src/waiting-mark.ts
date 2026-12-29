import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, rmdir, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { waitingMessages } from './handover'
import { hasRunnerEnded } from './lost-turn'
import { readState } from './state'
import type { SessionState } from './state'

/** How old a mark gets before another chat's hook checks whether its chat still needs it. */
const STALE_AFTER_MS = 10 * 60_000

/** Whether a running turn has a message to hand over, now or once an earlier send has had its time to land. */
const isWaiting = (s: SessionState): boolean =>
  s.presence.isTurnRunning && s.endedAt === null && waitingMessages(s, Number.POSITIVE_INFINITY).length > 0

const folderIn = (dir: string) => join(dir, 'waiting')

/**
 * Keeps the folder `waiting` in the data folder while a running turn has a message to hand over, with one file per
 * chat. `hooks.json` starts Node after a tool call only when that folder exists, since most calls have nothing to hand
 * over and Node takes several times as long to start as the shell.
 */
export const waitingOnWrite =
  (dir: string) =>
  async (s: SessionState): Promise<void> => {
    if (!isWaiting(s)) return removeWaitingMark(dir, s.sessionId)
    await mkdir(folderIn(dir), { recursive: true })
    await writeFile(join(folderIn(dir), s.sessionId), '', { flag: 'wx' }).catch(() => undefined)
  }

export async function removeWaitingMark(dir: string, sessionId: string): Promise<void> {
  if (!existsSync(folderIn(dir))) return
  await rm(join(folderIn(dir), sessionId), { force: true })
  await rmdir(folderIn(dir)).catch(() => undefined)
}

/**
 * Removes the marks of chats that stopped without an end, which would start Node after every tool call. A chat whose
 * turn still runs, as during a long command, keeps its mark for as long again.
 */
export async function removeStaleMarks(dir: string): Promise<void> {
  const names = await readdir(folderIn(dir)).catch(() => [])
  for (const name of names) {
    const mark = join(folderIn(dir), name)
    const age = await stat(mark).then(
      file => Date.now() - file.mtimeMs,
      () => 0,
    )
    if (age < STALE_AFTER_MS) continue
    const s = await readState(dir, name)
    const isNeeded = isWaiting(s) && !hasRunnerEnded(s)
    if (isNeeded) await utimes(mark, new Date(), new Date()).catch(() => undefined)
    else await removeWaitingMark(dir, name)
  }
}
