import { runningSessionReads } from '../../core/remote/running-sessions'
import { closeNamedAsks, newNamedAsksLook } from '../../core/runtime/close-named-asks'
import { AWAY_CHECK_MS } from '../../node-host/away-watch'
import { summaryFiles } from '../../node-host/summary-files'
import { sessionOwner } from './host-context'
import type { HostContext, OmpContext } from './host-context'
import type { SessionCalls } from './host-sessions'
import type { OmpState } from './state'

/**
 * Tells the person who is away from the session omp shows, or just came back to it, what changed. It checks after each
 * change of the session and once a minute, until omp shows another session or shuts down. It also closes the asks that
 * another session was given the answers to.
 */
export function followAway(ctx: OmpContext, context: HostContext, sessions: SessionCalls): void {
  const { deps, listeners, memory } = context
  const { id, signal, isCurrent } = sessionOwner(ctx, memory)
  const heard = listeners.get(id) ?? new Set()
  let timer: unknown = null

  const runningSessions = runningSessionReads(
    deps.herdrTarget,
    context.run,
    summaryFiles(context.logHerdr),
    deps.stateFolder ?? null,
  )
  const lookForNew = newNamedAsksLook()
  const check = () => {
    if (!isCurrent()) return
    deps.background(sessions.tellAwayWhenDue(ctx))
    deps.background(lookForNew<OmpState>(sessions.hostFor(ctx), id, runningSessions))
  }
  const checkEachMinute = () => {
    timer = ctx.setTimeout(() => {
      check()
      if (isCurrent()) deps.background(closeNamedAsks<OmpState>(sessions.hostFor(ctx), id, runningSessions))
      if (!signal.aborted) checkEachMinute()
    }, AWAY_CHECK_MS)
  }

  heard.add(check)
  listeners.set(id, heard)
  checkEachMinute()
  check()
  signal.addEventListener(
    'abort',
    () => {
      ctx.clearTimer?.(timer)
      heard.delete(check)
      if (heard.size === 0 && listeners.get(id) === heard) listeners.delete(id)
    },
    { once: true },
  )
}
