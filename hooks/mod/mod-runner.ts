import type { ActiveTurn } from '../../types'
import { RUNNER_START_SLACK_MS } from '../../core/domain/presence'
import { etimeSeconds } from '../../core/remote/ps-etime'
import type { Mod } from './mod-ports'
import { findSummaryPid } from './mod-summary'

type Runner = NonNullable<ActiveTurn['runner']>
type RunnerCalls = Pick<Mod, 'commands' | 'history' | 'herdr'>

const PS_TIMEOUT_MS = 5_000

/** The first process, which always runs, so a `ps` answer without it cannot be trusted. */
const FIRST_PID = 1

let own: Runner | null = null

/** This Claude Code process, or null until `findRunner` found it. */
export const ownRunner = () => own

/** When each of `pids` started, by pid, without the ones that do not run. Null when `ps` cannot tell. */
async function startsOf(m: Pick<RunnerCalls, 'commands'>, pids: number[]): Promise<Map<number, number | null> | null> {
  const argv = ['ps', '-p', [...pids, FIRST_PID].join(','), '-o', 'pid=', '-o', 'etime=']
  const [r, now] = await Promise.all([
    m.commands.run(argv, { cwd: '/', timeoutMs: PS_TIMEOUT_MS }).catch(() => null),
    m.commands.now(),
  ])
  if (r === null || r.exitCode !== 0) return null
  const starts = new Map(
    r.stdout
      .split('\n')
      .map(line => line.trim().split(/\s+/))
      .filter(([pid]) => Number(pid) > 0)
      .map(([pid, etime = '']) => {
        const seconds = etimeSeconds(etime)
        return [Number(pid), seconds === null ? null : now - seconds * 1000] as const
      }),
  )

  return starts.has(FIRST_PID) ? starts : null
}

/** Finds this process from the session file that names conversation `id`, once. */
export async function findRunner(m: RunnerCalls, id: string): Promise<void> {
  if (own !== null) return
  const pid = await findSummaryPid(m, id)
  if (pid === null) return
  const starts = await startsOf(m, [pid])
  own ??= { pid, startedAt: starts?.get(pid) ?? null }
}

/** Whether the process that ran a saved turn has ended. False when it is not known, or when `ps` cannot tell. */
export async function isRunnerGone(m: Pick<RunnerCalls, 'commands'>, runner: ActiveTurn['runner']): Promise<boolean> {
  if (runner === null) return false
  const starts = await startsOf(m, [runner.pid])
  if (starts === null) return false
  if (!starts.has(runner.pid)) return true
  const startedAt = starts.get(runner.pid) ?? null
  if (startedAt === null || runner.startedAt === null) return false

  return startedAt > runner.startedAt + RUNNER_START_SLACK_MS
}
