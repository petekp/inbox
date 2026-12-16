import type { AskBelow } from '../../core/domain/ask-match'
import { asksBelowReads } from '../../core/remote/asks-below'
import { resolveDelegateSession } from '../../core/remote/delegate-routing'
import type { DelegateSession } from '../../core/remote/hc-terminals'
import { herdrTarget } from '../../core/remote/herdr'
import { localStateFolder } from '../../core/remote/local-provider'
import { currentTarget, type HerdrCalls } from './mod-herdr'
import { findSummaryPid, summaryFiles } from './mod-summary'
import { conversation } from './mod-sessions'
import type { Mod } from './mod-ports'
import { livePids } from './running-sessions'

export async function modDelegate(
  calls: HerdrCalls,
  local: Pick<Mod, 'history' | 'commands'>,
  sessionId: string,
): Promise<DelegateSession | null> {
  try {
    const [HERDR_PANE_ID, HC_TERMINAL_ID, HERDR_APP_HOME, HOME, INBOX_PARENT, INBOX_ROLE, USERPROFILE] =
      await calls.env()
    const target = herdrTarget({ HERDR_PANE_ID, HC_TERMINAL_ID, HERDR_APP_HOME, HOME, USERPROFILE })
    const stateEnv = INBOX_ROLE === 'delegate' && target?.kind !== 'terminal' ? await local.history.stateEnv() : {}
    return await resolveDelegateSession(
      {
        env: { INBOX_PARENT, INBOX_ROLE },
        herdrTarget: target,
        run: calls.run,
        stateFolder: localStateFolder(stateEnv),
        localFiles: {
          list: folder => calls.list(folder).then(entries => entries.map(e => e.name)),
          read: path => calls.read(path),
          livePids: pids => livePids({ run: (argv, init) => local.commands.run(argv, init) }, [...pids]),
        },
      },
      sessionId,
    )
  } catch {
    return null
  }
}

/**
 * The open questions and tasks of the sessions under this one that still run, as `asksBelow` reads them. None when the
 * read fails.
 */
export async function modAsksBelow(m: Pick<Mod, 'commands' | 'history' | 'herdr'>): Promise<AskBelow[]> {
  try {
    const [{ target }, env, ownPid] = await Promise.all([
      currentTarget(m.herdr),
      m.history.stateEnv(),
      findSummaryPid(m, conversation.id),
    ])
    return await asksBelowReads(target, m.herdr.run, summaryFiles(m, ownPid), localStateFolder(env))()
  } catch {
    return []
  }
}
