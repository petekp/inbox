import { stat } from 'node:fs/promises'

import { openTurn, undecidedTurn } from '../../core/domain/presence'
import { THIS_MACHINE } from '../../node-host/pid'
import { readStopLog } from './app-log'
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
  const stoppedAt = (await readStopLog(home, s.sessionId, now()))?.lastStopAt ?? null
  const isStopped =
    stoppedAt !== null && turnStartedAt !== null && stoppedAt >= turnStartedAt && now() - stoppedAt >= SETTLE_MS
  if (isStopped) return true

  if (otherOwner && (turnStartedAt === null || info.mtimeMs < turnStartedAt)) return false
  return didTranscriptTurnEnd(s.transcriptPath, s.turnStartStep ?? s.lastStepCount ?? 0, log)
}

/**
 * Whether the app's log shows that the person did not stop the turn, asked as the app closes this server. The next app
 * starts a new log, so only this server can say.
 */
export async function hasNoLoggedStop(s: AgyState, home: string, now: number): Promise<boolean> {
  const turn = openTurn(s.presence) ?? undecidedTurn(s.presence)
  const stops = turn && (await readStopLog(home, s.sessionId, now))
  if (!turn || !stops || stops.since === null) return false
  const coversTurn = stops.since <= turn.at
  const isStopped = stops.lastStopAt !== null && stops.lastStopAt >= turn.at - SETTLE_MS

  return coversTurn && !isStopped
}

/**
 * Whether a turn an earlier server kept undecided was lost: its app has ended and its transcript has no end. Null when
 * there is no such turn, its app still runs, or it ran on another machine or in a container.
 */
export async function undecidedTurnLost(
  s: AgyState,
  { process, ownerEnded, log }: Pick<Parameters<typeof unreportedTurnEnded>[1], 'process' | 'ownerEnded' | 'log'>,
): Promise<boolean | null> {
  const owner = s.turnProcess
  if (undecidedTurn(s.presence) === null || owner === undefined || owner === process) return null
  if (s.turnMachine !== THIS_MACHINE) return null
  if (!(await ownerEnded(owner))) return null
  if (!s.transcriptPath) return false

  return !(await didTranscriptTurnEnd(s.transcriptPath, s.turnStartStep ?? s.lastStepCount ?? 0, log))
}
