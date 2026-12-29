import { existsSync } from 'node:fs'
import { mkdir, rm, rmdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { waitingMessages } from './handover'
import type { SessionState } from './state'

/**
 * Keeps the folder `waiting` in the data folder while a running turn has a message to hand over, with one file per
 * chat. `hooks.json` starts Node after a tool call only when that folder exists, since most calls have nothing to hand
 * over and Node takes several times as long to start as the shell.
 */
export const waitingOnWrite =
  (dir: string) =>
  async (s: SessionState): Promise<void> => {
    const folder = join(dir, 'waiting')
    const mark = join(folder, s.sessionId)
    const isWaiting = s.presence.isTurnRunning && s.endedAt === null && waitingMessages(s).length > 0
    if (isWaiting) {
      await mkdir(folder, { recursive: true })
      await writeFile(mark, '', { flag: 'wx' }).catch(() => undefined)
    } else if (existsSync(folder)) {
      await rm(mark, { force: true })
      await rmdir(folder).catch(() => undefined)
    }
  }
