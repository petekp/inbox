import type { ActiveTurn } from '../../types'
import type { Run } from '../../core/domain/gh'
import { lostTurn, openTurn, RUNNER_START_SLACK_MS } from '../../core/domain/presence'
import { childrenCutOff } from '../../core/domain/children'
import { turnSeen } from '../../core/runtime/session-presence'
import { statusChanged } from '../../core/runtime/session-status'
import { cutOffTurn, turnEnded } from '../../core/runtime/session-turns'
import { isPidRunning, isProcessRunning, processStartedAt, THIS_MACHINE } from '../../node-host/pid'
import { ancestorCodex } from './cli'
import type { TurnEvent } from './rollout-turns'
import { POLL_MS } from './settle'
import type { SessionState } from './state'
import { newestTurnEvent } from './transcript'

type Runner = ActiveTurn['runner']

/** The Codex process that runs the turn of a hook whose parent is `parentPid`, or null when none is found. */
export async function turnRunner(run: Run, parentPid: number): Promise<Runner> {
  const codex = await ancestorCodex(run, parentPid)

  return codex && { pid: codex.pid, startedAt: await processStartedAt(codex.pid), machine: THIS_MACHINE }
}

/** Saves that the turn a prompt began is still active. */
export function turnStillSeen(s: SessionState, now: number): SessionState {
  const open = openTurn(s.presence)

  return open ? turnSeen(s, open.runner, now, open.id) : s
}

/**
 * The saved turn when the rollout has its start and not its end, or null. Codex writes a `turn_aborted` row at Escape
 * and at a quit, so only a crash leaves the start as the newest row once Codex has ended.
 */
function unendedTurn(s: SessionState, newest: TurnEvent | null | 'unread'): ActiveTurn | null {
  const open = openTurn(s.presence)
  const isUnended = newest !== null && newest !== 'unread' && newest.kind === 'started' && newest.id === open?.id

  return isUnended ? open : null
}

/** The process of `turn`, or null when it is not known or runs on another machine or in a container. */
const runnerHere = (turn: ActiveTurn | null): Runner => (turn?.runner?.machine === THIS_MACHINE ? turn.runner : null)

/** Whether the process of the turn that reads as running is known and has ended. */
export function hasRunnerEnded(s: SessionState): boolean {
  const runner = runnerHere(openTurn(s.presence))

  return runner !== null && !isPidRunning(runner.pid)
}

/** The id of the turn a Codex that has ended left without its end, or null. */
async function lostTurnId(s: SessionState, newest: TurnEvent | null): Promise<string | null> {
  const turn = unendedTurn(s, newest)
  const runner = runnerHere(turn)
  if (runner === null) return null
  const isRunning = await isProcessRunning(runner.pid, runner.startedAt, RUNNER_START_SLACK_MS)

  return isRunning ? null : (turn?.id ?? null)
}

/** How the last turn ended, as a chat opens again: whether its Codex crashed, and whether the person stopped it. */
export async function lastTurnEnd(saved: SessionState, rolloutPath: string | null) {
  const event = rolloutPath === null ? null : await newestTurnEvent(rolloutPath)
  const newest = event === 'unread' ? null : event
  const lostId = await lostTurnId(saved, newest)
  const isLost = (s: SessionState) => lostId !== null && s.presence.activeTurn?.id === lostId

  return {
    isLost,
    /** A turn that was running, with no end the log can show, may have been stopped, so it counts as stopped. */
    isStopped: (s: SessionState) =>
      newest?.kind === 'aborted' || (s.presence.isTurnRunning && newest?.kind !== 'completed' && !isLost(s)),
  }
}

/**
 * A chat as a new run of Codex opens it: the turn it was saved in and the helpers of that turn no longer run. `saved`
 * is the chat before `/clear` emptied it.
 */
export function chatReopened(
  s: SessionState,
  lastTurn: Awaited<ReturnType<typeof lastTurnEnd>>,
  now: number,
  saved = s,
): SessionState {
  const noted = lastTurn.isStopped(saved) ? { ...s, stopped: true as const } : s
  const ended = noted.presence.isTurnRunning
    ? cutOffTurn(noted, now, lastTurn.isLost(noted))
    : turnEnded(noted, null, now)

  return statusChanged(ended, o => childrenCutOff(o, now))
}

/**
 * Whether the rollout's `newest` row ends a turn before the running one, whose start Codex has not logged yet. After
 * `POLL_MS` with no start the row counts, since a prompt another plugin's hook blocked leaves none.
 */
export function isEarlierTurnEnd(s: SessionState, newest: TurnEvent, now: number): boolean {
  const open = openTurn(s.presence)
  const isOfAnotherTurn = open?.id !== undefined && open.id !== newest.id
  const isJustStarted = now - (s.presence.turnStartedAt ?? 0) < POLL_MS

  return newest.kind !== 'started' && isOfAnotherTurn && isJustStarted
}

/**
 * Whether the turn of the rollout's `newest` row runs, and whether it just turned out lost. The tab asks each time it
 * draws, so this only signals the turn's process and never runs `ps`.
 */
export function turnNow(s: SessionState, newest: TurnEvent): { isRunning: boolean; isLost: boolean } {
  const isStarted = newest.kind === 'started'
  const isKnownLost = isStarted && lostTurn(s.presence)?.id === newest.id
  const runner = runnerHere(unendedTurn(s, newest))
  const isLost = runner ? !isPidRunning(runner.pid) : false

  return { isRunning: isStarted && !isKnownLost && !isLost, isLost }
}
