import { NO_SESSIONS_BELOW, type SessionsBelow } from '../../core/domain/ask-match'
import { sessionsBelowReads } from '../../core/remote/asks-below'
import { delegateReadOf } from '../../core/remote/delegate-routing'
import { DELEGATE_UNREAD, delegateOf, type DelegateRead, type DelegateSession } from '../../core/remote/hc-terminals'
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
  return delegateOf(await modDelegateRead(calls, local, sessionId))
}

/** Whether the session is a delegate, telling a lookup that could not read apart from no delegate. */
export async function modDelegateRead(
  calls: HerdrCalls,
  local: Pick<Mod, 'history' | 'commands'>,
  sessionId: string,
): Promise<DelegateRead> {
  try {
    const [HERDR_PANE_ID, HC_TERMINAL_ID, HERDR_APP_HOME, HOME, INBOX_PARENT, INBOX_ROLE, USERPROFILE] =
      await calls.env()
    const target = herdrTarget({ HERDR_PANE_ID, HC_TERMINAL_ID, HERDR_APP_HOME, HOME, USERPROFILE })
    const stateEnv = INBOX_ROLE === 'delegate' && target?.kind !== 'terminal' ? await local.history.stateEnv() : {}
    return await delegateReadOf({
      env: { INBOX_PARENT, INBOX_ROLE },
      herdrTarget: target,
      run: calls.run,
      stateFolder: localStateFolder(stateEnv),
      localFiles: {
        list: folder => calls.list(folder).then(entries => entries.map(e => e.name)),
        read: path => calls.read(path),
        livePids: pids => livePids({ run: (argv, init) => local.commands.run(argv, init) }, [...pids]),
      },
    })(sessionId)
  } catch {
    return DELEGATE_UNREAD
  }
}

/** The sessions under this one that still run, as `sessionsBelow` reads them. None when the read fails. */
export async function modSessionsBelow(m: Pick<Mod, 'commands' | 'history' | 'herdr'>): Promise<SessionsBelow> {
  try {
    const [{ target }, env, ownPid] = await Promise.all([
      currentTarget(m.herdr),
      m.history.stateEnv(),
      findSummaryPid(m, conversation.id),
    ])
    return await sessionsBelowReads(target, m.herdr.run, summaryFiles(m, ownPid), localStateFolder(env))()
  } catch {
    return NO_SESSIONS_BELOW
  }
}
