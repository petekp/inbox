import { localStateFolder } from '../../core/remote/local-provider'
import { runningSessionReads } from '../../core/remote/running-sessions'
import { closeNamedAsks, newNamedAsksLook } from '../../core/runtime/close-named-asks'
import { currentTarget } from './mod-herdr'
import type { Mod } from './mod-ports'
import { currentOwner } from './mod-sessions'
import { findSummaryPid, summaryFiles } from './mod-summary'

type Look = typeof closeNamedAsks

/** Runs `look` on the conversation on screen. */
async function lookWith(m: Mod, look: Look): Promise<void> {
  const owner = currentOwner()
  if (owner.id === '') return
  await look(m.hostOf(owner), owner.id, async () => {
    const [{ target }, env, ownPid] = await Promise.all([
      currentTarget(m.herdr),
      m.history.stateEnv(),
      findSummaryPid(m, owner.id),
    ])

    return runningSessionReads(target, m.herdr.run, summaryFiles(m, ownPid), localStateFolder(env))()
  })
}

const lookForNew = newNamedAsksLook()

/** Closes the asks of the conversation on screen that only sent the person to another session, as `closeNamedAsks` says. */
export const closeModNamedAsks = (m: Mod): Promise<void> => lookWith(m, closeNamedAsks)

/** Looks at once for what a new ask of the conversation on screen means in the session it names. */
export const lookForNewNamedAsks = (m: Mod): Promise<void> => lookWith(m, lookForNew)
