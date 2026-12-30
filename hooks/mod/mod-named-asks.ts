import { localStateFolder } from '../../core/remote/local-provider'
import { runningSessionReads } from '../../core/remote/running-sessions'
import { closeNamedAsks } from '../../core/runtime/close-named-asks'
import { currentTarget } from './mod-herdr'
import type { Mod } from './mod-ports'
import { currentOwner } from './mod-sessions'
import { findSummaryPid, summaryFiles } from './mod-summary'

/** Closes the asks of the conversation on screen that only sent the person to another session, as `closeNamedAsks` says. */
export async function closeModNamedAsks(m: Mod): Promise<void> {
  const owner = currentOwner()
  if (owner.id === '') return
  await closeNamedAsks(m.hostOf(owner), owner.id, async () => {
    const [{ target }, env, ownPid] = await Promise.all([
      currentTarget(m.herdr),
      m.history.stateEnv(),
      findSummaryPid(m, owner.id),
    ])

    return runningSessionReads(target, m.herdr.run, summaryFiles(m, ownPid), localStateFolder(env))()
  })
}
