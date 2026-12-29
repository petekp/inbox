import { gitPlaceIn } from '../../core/domain/gh'
import type { GitPlace } from '../../core/domain/gh'
import { placed, withoutPlace } from '../../core/runtime/session-turns'
import { sessionIdOf } from './host-context'
import type { HostContext, OmpContext } from './host-context'
import type { SessionCalls } from './host-sessions'
import type { OmpState } from './state'

/**
 * The session placed in `cwd`, the folder omp runs it in now. omp's `/move` and `/wt` move a session to another
 * folder, and its place then starts over there.
 */
export function placedAt<S extends OmpState>(s: S, cwd: string, git: GitPlace): S {
  return placed(s.place?.folder === cwd ? s : withoutPlace(s), cwd, git)
}

/** The folder each session ran in at its last event, so a move between turns places it again. */
export function sessionFolders({ deps, run }: HostContext, change: SessionCalls['change']) {
  const cwds = new Map<string, string>()

  return {
    note: (id: string, cwd: string) => void cwds.set(id, cwd),
    forget: (id: string) => void cwds.delete(id),
    isIn: (id: string, cwd: string) => cwds.get(id) === cwd,
    /** omp's `/move` and `/wt` move a session between turns, and announce it with a message. */
    followMove: (ctx: OmpContext) => {
      const id = sessionIdOf(ctx)
      const cwd = ctx.cwd
      const before = cwds.get(id)
      cwds.set(id, cwd)
      if (before === undefined || before === cwd) return
      deps.background(
        gitPlaceIn(run, cwd)
          // A later move wins over an earlier one whose git read ends last.
          .then(git => change(id, s => (cwds.get(id) === cwd ? placedAt(s, cwd, git) : s)))
          .catch(() => undefined),
      )
    },
  }
}
