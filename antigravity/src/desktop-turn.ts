import { stat } from 'node:fs/promises'

import { lastStopAt } from './app-log'
import type { AgyState } from './state'
import { didTranscriptTurnEnd } from './transcript-file'

/** How long a stop and the transcript stay quiet before the turn counts as ended: the app takes 1.5 s to cancel a command. */
const SETTLE_MS = 5_000

export async function unreportedTurnEnded(
  s: AgyState,
  {
    process,
    ownerEnded,
    home,
    now,
    log,
  }: {
    process: string
    ownerEnded(owner: string): Promise<boolean>
    home: string
    now: () => number
    log: (text: string) => void
  },
): Promise<boolean> {
  if (!s.presence.isTurnRunning) return false
  const owner = s.turnProcess
  const otherOwner = owner !== undefined && owner !== process
  if (otherOwner && (await ownerEnded(owner))) return true
  if (!s.transcriptPath) return false
  const info = await stat(s.transcriptPath).catch(() => null)
  if (!info || now() - info.mtimeMs < SETTLE_MS) return false
  const { turnStartedAt } = s.presence
  const stoppedAt = await lastStopAt(home, s.sessionId, now())
  const isStopped =
    stoppedAt !== null && turnStartedAt !== null && stoppedAt >= turnStartedAt && now() - stoppedAt >= SETTLE_MS
  if (isStopped) return true

  if (otherOwner && (turnStartedAt === null || info.mtimeMs < turnStartedAt)) return false
  return didTranscriptTurnEnd(s.transcriptPath, s.turnStartStep ?? s.lastStepCount ?? 0, log)
}
