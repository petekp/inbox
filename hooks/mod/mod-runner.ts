import type { ActiveTurn } from '../../types'
import { RUNNER_START_SLACK_MS } from '../../core/domain/presence'
import { etimeSeconds } from '../../core/remote/ps-etime'
import { configFolder } from './mod-engine-calls'
import type { Mod } from './mod-ports'
import { hasSessionFile } from './running-sessions'

type Runner = NonNullable<ActiveTurn['runner']>
type RunnerCalls = Pick<Mod, 'commands' | 'history'>

const PS_TIMEOUT_MS = 5_000

/** The first process, which always runs, so a `ps` answer without it cannot be trusted. */
const FIRST_PID = 1

/** The host's name, and on Linux the set of process ids a process sees, which is a container's own. */
const MACHINE_LOOKUP = 'uname -n; readlink /proc/self/ns/pid || true'

let own: Runner | null = null
let machine: string | null = null

/** This Claude Code process, or null until `findRunner` found it. */
export const ownRunner = () => own

/** The machine or container whose process ids this process sees, or null when it cannot be read. */
async function thisMachine({ commands }: Pick<RunnerCalls, 'commands'>): Promise<string | null> {
  if (machine !== null) return machine
  const r = await commands.run(['sh', '-c', MACHINE_LOOKUP], { cwd: '/', timeoutMs: PS_TIMEOUT_MS }).catch(() => null)
  const name = r?.exitCode === 0 ? r.stdout.trim().split(/\s+/).join(' ') : ''
  machine = name || null

  return machine
}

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

/**
 * This process's pid: the parent of a command it runs, once a session file says that pid is a Claude Code process. The
 * file alone cannot tell, since two processes can have one conversation open.
 */
async function ownPid({ commands, history }: RunnerCalls): Promise<number | null> {
  const r = await commands.run(['sh', '-c', 'echo $PPID'], { cwd: '/', timeoutMs: PS_TIMEOUT_MS }).catch(() => null)
  const pid = r?.exitCode === 0 ? Number(r.stdout.trim()) : NaN
  if (!Number.isSafeInteger(pid) || pid <= FIRST_PID) return null
  const files = { configFolder: () => configFolder(commands), read: (path: string) => history.fs.read(path) }

  return (await hasSessionFile(files, pid)) ? pid : null
}

/** Finds this process, once. While it cannot tell, a later call looks again. */
export async function findRunner(m: RunnerCalls): Promise<void> {
  if (own !== null) return
  const pid = await ownPid(m)
  if (pid === null) return
  const [starts, name] = await Promise.all([startsOf(m, [pid]), thisMachine(m)])
  if (name === null) return
  own ??= { pid, startedAt: starts?.get(pid) ?? null, machine: name }
}

/**
 * Whether the process that ran a saved turn has ended. False when it is not known, when it ran on another machine or in
 * a container, or when `ps` cannot tell.
 */
export async function isRunnerGone(m: Pick<RunnerCalls, 'commands'>, runner: ActiveTurn['runner']): Promise<boolean> {
  if (!runner?.machine || runner.machine !== (await thisMachine(m))) return false
  const starts = await startsOf(m, [runner.pid])
  if (starts === null) return false
  if (!starts.has(runner.pid)) return true
  const startedAt = starts.get(runner.pid) ?? null
  if (startedAt === null || runner.startedAt === null) return false

  return startedAt > runner.startedAt + RUNNER_START_SLACK_MS
}
