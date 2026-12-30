import type { Run } from '../../core/domain/gh'

const COMMAND_TIMEOUT_MS = 2000

/** Hiding an app hides its pages up to 80 ms before macOS names the next front app. */
const FRONT_SETTLE_MS = 150

async function outputOf(run: Run, args: string[]): Promise<string> {
  const r = await run(args, { cwd: '/', timeoutMs: COMMAND_TIMEOUT_MS })

  return r.code === 0 ? r.stdout : ''
}

function ancestorsOf(pid: number, processes: string): number[] {
  const parents = new Map(
    processes.split('\n').map(line => {
      const [child, parent] = line.trim().split(/\s+/).map(Number)
      return [child, parent]
    }),
  )
  const found: number[] = []
  let current = parents.get(pid)
  while (current !== undefined && current > 1 && !found.includes(current)) {
    found.push(current)
    current = parents.get(current)
  }

  return found
}

const infoArgs = (app: string) => ['lsappinfo', 'info', '-only', 'pid,ApplicationType', app]

const pidIn = (info: string): number | null => {
  const pid = /"pid"=(\d+)/.exec(info)?.[1]

  return pid === undefined ? null : Number(pid)
}

async function hostAppPid(run: Run, pid: number): Promise<number | null> {
  for (const ancestor of ancestorsOf(pid, await outputOf(run, ['ps', '-axo', 'pid=,ppid=']))) {
    const info = await outputOf(run, infoArgs(String(ancestor)))
    if (info.includes('"ApplicationType"="Foreground"')) return pidIn(info)
  }

  return null
}

/**
 * Tells whether another app is in front of the desktop app that process `pid` runs under. False when `pid` runs under
 * none, as on a remote machine, and when macOS does not name the front app.
 */
export function makeIsHostAppBehind(
  run: Run,
  pid: number,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
): () => Promise<boolean> {
  let host: number | null = null

  return async () => {
    await wait(FRONT_SETTLE_MS)
    const frontApp = (await outputOf(run, ['lsappinfo', 'front'])).trim()
    const front = frontApp ? pidIn(await outputOf(run, infoArgs(frontApp))) : null
    host ??= await hostAppPid(run, pid)

    return front !== null && host !== null && front !== host
  }
}
