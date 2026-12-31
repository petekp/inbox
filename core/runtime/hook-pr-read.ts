import { ghFinder, ghIn } from '../domain/gh'
import type { Run } from '../domain/gh'
import type { Session } from '../../types'
import { fetchPrs } from './host-prs'
import type { SessionHost } from './session-host'

/** How long each command of the read may take, since the person's prompt waits for it. */
const HOOK_READ_MS = 5_000

/** `refreshPrs` for a host's hook, which runs in a process of its own. It reads the PRs the session tracks with `exec`. */
export function hookPrRead<S extends Session & { root: string | null }>(
  host: Pick<SessionHost<S>, 'now' | 'read' | 'update'>,
  exec: Run,
): () => Promise<void> {
  const run: Run = (args, options) => exec(args, { ...options, timeoutMs: Math.min(options.timeoutMs, HOOK_READ_MS) })
  const gh = {
    ...ghFinder(run),
    run: (s: S, bin: string, onUnstartable: () => void) => ghIn(run, bin, s.root ?? '', onUnstartable),
    noteMissing: () => undefined,
  }

  return () => fetchPrs({ ...host, gh, glab: ghFinder(run, 'glab') }, false, true)
}
