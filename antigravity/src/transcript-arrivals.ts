import { stat } from 'node:fs/promises'

import type { UpdateHost } from '../../core/runtime/session-host'
import { withSentArrived } from '../../core/runtime/session-turns'
import { applyTurnEvent } from './session'
import type { AgyState } from './state'
import { isTranscriptTurnEnded, userMessagesSince } from './transcript'
import type { TranscriptStep } from './transcript'
import { readTranscriptSteps } from './transcript-file'

const TRANSCRIPT_SETTLE_MS = 5_000
const TRANSCRIPT_TAIL_BYTES = 256 * 1024
/**
 * How long a steered user message sits in `transcript_full.jsonl` before the transcript, not `PreInvocation`, settles
 * its press. Antigravity steers mid-turn `ui/message` calls without firing `PreInvocation`.
 */
const TRANSCRIPT_ARRIVAL_AFTER_MS = 3_000

/** Antigravity's `created_at` timestamps have 1-second resolution, so floor `pressedAt` to match. */
const floorSecond = (ms: number) => Math.floor(ms / 1000) * 1000

const hasAcceptedLocalSend = (s: AgyState) =>
  s.sent.some(
    x => x.row !== null && x.pressedAt !== null && x.phase === 'accepted' && (x.commandIds?.length ?? 0) === 0,
  )

/**
 * Marks arrived each accepted local press message that `transcript_full.jsonl` recorded as a `USER_INPUT` step at or
 * after its press, matching Codex's `withRolloutArrivals` for mid-turn steered messages that fire no `PreInvocation`.
 */
export function withTranscriptArrivals(
  s: AgyState,
  steps: readonly TranscriptStep[],
  now: number,
  afterMs = TRANSCRIPT_ARRIVAL_AFTER_MS,
): AgyState {
  const remoteTexts = new Set(s.sent.filter(send => (send.commandIds?.length ?? 0) > 0).map(send => send.text.trim()))
  const waiting = s.sent.filter(
    x => x.row !== null && x.pressedAt !== null && x.phase === 'accepted' && !remoteTexts.has(x.text.trim()),
  )
  if (waiting.length === 0) return s
  const minSince = Math.min(...waiting.map(x => floorSecond(x.pressedAt ?? now)))
  const saved = userMessagesSince(steps, minSince).filter(m => now - m.at >= afterMs)

  return waiting.reduce((acc, x) => {
    const isSaved = saved.some(m => m.text === x.text.trim() && m.at >= floorSecond(x.pressedAt ?? 0))

    return isSaved ? withSentArrived(acc, x.text) : acc
  }, s)
}

/**
 * Reconciles desktop turn state and steered mid-turn message arrivals against the running process id and
 * `transcript_full.jsonl`.
 */
export async function reconcileDesktopTranscript(
  id: string,
  {
    store,
    processId,
    now,
    log,
  }: {
    store: Pick<UpdateHost<AgyState>, 'read' | 'update'>
    processId: string
    now: () => number
    log: (text: string) => void
  },
): Promise<void> {
  const s = await store.read()
  const needsArrivalCheck = hasAcceptedLocalSend(s)
  if (!s.presence.isTurnRunning && !needsArrivalCheck) return
  if (s.presence.isTurnRunning && s.turnProcess !== undefined && s.turnProcess !== processId) {
    await store.update(x =>
      x.presence.isTurnRunning && x.turnProcess === s.turnProcess
        ? applyTurnEvent(x, { kind: 'turn-cut-off', session: id }, { now: now(), isOpen: false, reply: '' }).state
        : x,
    )
    return
  }
  if (!s.transcriptPath) return
  const info = await stat(s.transcriptPath).catch(() => null)
  if (!info) return
  const shouldCheckTurnEnd = s.presence.isTurnRunning && now() - info.mtimeMs >= TRANSCRIPT_SETTLE_MS
  if (!needsArrivalCheck && !shouldCheckTurnEnd) return
  const steps = await readTranscriptSteps(s.transcriptPath, TRANSCRIPT_TAIL_BYTES, log)
  if (!steps) return
  const hasRunningChild = s.ledger.overview?.children.some(c => c.endedAt === null) === true
  const minStep = s.turnStartStep ?? s.lastStepCount ?? 0
  const turnEnded = shouldCheckTurnEnd && isTranscriptTurnEnded(steps, minStep, hasRunningChild)
  const at = now()
  await store.update(x => {
    let next = needsArrivalCheck ? withTranscriptArrivals(x, steps, at) : x
    if (turnEnded && next.presence.isTurnRunning && next.presence.turnsStarted === s.presence.turnsStarted)
      next = applyTurnEvent(next, { kind: 'turn-cut-off', session: id }, { now: at, isOpen: false, reply: '' }).state
    return next
  })
}
