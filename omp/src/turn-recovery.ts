import { childrenCutOff } from '../../core/domain/children'
import { openTurn, RUNNER_START_SLACK_MS } from '../../core/domain/presence'
import { withQueueLost } from '../../core/runtime/session-presses'
import { statusChanged } from '../../core/runtime/session-status'
import { cutOffTurn } from '../../core/runtime/session-turns'
import { sendsOf } from '../../core/view/press-reducer'
import { isProcessRunning } from '../../node-host/pid'
import { keptUi } from './host-panel'
import { OWN_PROCESS } from './own-process'
import type { OmpState } from './state'

type Change = (s: OmpState) => OmpState

/**
 * What a session's first start in this process changes in `saved`, or null for nothing. omp keeps its queue in its
 * process, so what an ended process was sending or had queued may never arrive.
 */
export function queueRecovery(saved: OmpState): Change | null {
  const needsRecovery =
    saved.shownSince !== null ||
    saved.ledger.overview?.look ||
    saved.sent.some(x => x.phase === 'attempting') ||
    Object.values(saved.lastActions).some(a => sendsOf(a).some(sent => sent.delivery?.state === 'queued'))
  if (!needsRecovery) return null

  return s => {
    const lost = withQueueLost(s)
    const stopped = statusChanged(lost, o => (o?.look ? { ...o, look: null } : o))

    return { ...stopped, ...keptUi(s.ui), shownSince: null }
  }
}

/**
 * What a session's start changes in the turn and subagents `saved` lists running, or null for nothing. No turn runs as
 * a session starts, and subagents run in the process that started them. A turn whose process has ended is lost. omp
 * ends a turn in every other case, such as at Escape or a switch to another session.
 */
export async function turnCutOff(saved: OmpState, now: () => number): Promise<Change | null> {
  const hasRunningChild = saved.ledger.overview?.children.some(c => c.endedAt === null) === true
  const isWorkLeft = saved.presence.workLeftIn != null
  if (!saved.presence.isTurnRunning && !hasRunningChild && !isWorkLeft) return null
  const runner = openTurn(saved.presence)?.runner
  const isRunnerHere = runner?.machine === OWN_PROCESS.machine
  const isRunnerGone = isRunnerHere && !(await isProcessRunning(runner.pid, runner.startedAt, RUNNER_START_SLACK_MS))

  return s => statusChanged(cutOffTurn(s, now(), isRunnerGone), o => childrenCutOff(o, now()))
}
