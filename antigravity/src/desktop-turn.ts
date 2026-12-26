import { stat } from 'node:fs/promises'

import type { UpdateHost } from '../../core/runtime/session-host'
import { lastStopAt } from './app-log'
import { applyTurnEvent } from './session'
import type { AgyState } from './state'
import { isTranscriptTurnEnded } from './transcript'
import { readTranscriptSteps } from './transcript-file'

/** How long a stop and the transcript stay quiet before the turn counts as ended: the app takes 1.5 s to cancel a command. */
const SETTLE_MS = 5_000
const TRANSCRIPT_TAIL_BYTES = 256 * 1024

/** Ends a turn whose Stop hook never comes: one from an earlier process of the app, or one the person stopped. */
export async function endUnreportedTurn(
  id: string,
  {
    store,
    process,
    home,
    now,
    log,
  }: {
    store: Pick<UpdateHost<AgyState>, 'read' | 'update'>
    process: string
    home: string
    now: () => number
    log: (text: string) => void
  },
): Promise<void> {
  const s = await store.read()
  if (!s.presence.isTurnRunning) return
  const endTurnIf = (isSameTurn: (x: AgyState) => boolean) =>
    store.update(x =>
      x.presence.isTurnRunning && isSameTurn(x)
        ? applyTurnEvent(x, { kind: 'turn-cut-off', session: id }, { now: now(), isOpen: false, reply: '' }).state
        : x,
    )
  if (s.turnProcess !== undefined && s.turnProcess !== process) {
    await endTurnIf(x => x.turnProcess === s.turnProcess)
    return
  }
  if (!s.transcriptPath) return
  const info = await stat(s.transcriptPath).catch(() => null)
  if (!info || now() - info.mtimeMs < SETTLE_MS) return
  const { turnStartedAt } = s.presence
  const stoppedAt = await lastStopAt(home, id, now())
  const isStopped =
    stoppedAt !== null && turnStartedAt !== null && stoppedAt >= turnStartedAt && now() - stoppedAt >= SETTLE_MS
  if (!isStopped) {
    const steps = await readTranscriptSteps(s.transcriptPath, TRANSCRIPT_TAIL_BYTES, log)
    if (!steps || !isTranscriptTurnEnded(steps, s.turnStartStep ?? s.lastStepCount ?? 0)) return
  }
  await endTurnIf(
    x => x.presence.turnsStarted === s.presence.turnsStarted && x.presence.turnStartedAt === s.presence.turnStartedAt,
  )
}
