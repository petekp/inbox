import type { Run } from '../../core/domain/gh'

const PS_TIMEOUT_MS = 5000

const INIT_PID = 1

/** How many parent processes to look through. A hook or server runs a few levels under Codex's app server. */
const MAX_ANCESTORS = 6

/** The command lines of `pid` and its ancestors, nearest first. It ends at the first one `ps` cannot read. */
export async function* commandsAbove(run: Run, pid: number): AsyncGenerator<string> {
  let current = pid
  for (let level = 0; level < MAX_ANCESTORS && current > INIT_PID; level++) {
    const r = await run(['ps', '-ww', '-o', 'ppid=,command=', '-p', String(current)], {
      cwd: '/',
      timeoutMs: PS_TIMEOUT_MS,
    })
    const [, parent, command = ''] = (r.code === 0 && /^\s*(\d+)\s+(.*)$/.exec(r.stdout.trim())) || []
    if (parent === undefined) return
    yield command
    current = Number(parent)
  }
}
