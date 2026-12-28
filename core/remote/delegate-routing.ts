import type { Run } from '../domain/gh'
import { topologyFromEnv } from '../domain/session-role'
import { sessionKeyOf } from '../domain/session-tree'
import type { HerdrTarget } from './herdr'
import {
  DELEGATE_UNREAD,
  delegateOf,
  readDelegateSession,
  type DelegateRead,
  type DelegateSession,
} from './hc-terminals'
import { localSummariesFolder, readLocalSummary } from './local-provider'
import { isSessionFile } from '../view/session-files'
import type { SummaryFiles } from './session-summary'

type DelegateSource = {
  env: Readonly<Record<string, string | undefined>>
  herdrTarget: HerdrTarget | null
  run: Run
  stateFolder: string | null
  localFiles: Pick<SummaryFiles, 'list' | 'read' | 'livePids'>
}

/** The delegate session `sessionId` runs as, with a lookup that could not read counted as no delegate. */
export async function resolveDelegateSession(
  source: DelegateSource,
  sessionId: string,
): Promise<DelegateSession | null> {
  return delegateOf(await readDelegate(source, sessionId).catch(() => DELEGATE_UNREAD))
}

/**
 * Whether `sessionId` runs as a delegate: in a Herdr app terminal as `readDelegateSession` reads it, and elsewhere
 * from `INBOX_ROLE` and the summary its `INBOX_PARENT` names, when that session still runs.
 */
async function readDelegate(source: DelegateSource, sessionId: string): Promise<DelegateRead> {
  const { env, herdrTarget, run, stateFolder, localFiles } = source
  if (herdrTarget?.kind === 'terminal') return readDelegateSession(herdrTarget, run)
  const { explicitParentKey: parent, role } = topologyFromEnv(env)
  if (role !== 'delegate' || !parent || !stateFolder) return null

  const localPrefix = sessionKeyOf('local', 'local', '')
  const id = parent.startsWith(localPrefix) ? parent.slice(localPrefix.length) : parent
  const file = id + '.json'
  if (id === sessionId || !isSessionFile(file)) return null
  const suffix = '-' + file
  const folder = localSummariesFolder(stateFolder)
  const names = await localFiles.list(folder)
  const matches = []
  for (const name of names) {
    if (!name.endsWith(suffix)) continue
    const summary = readLocalSummary(await localFiles.read(`${folder}/${name}`))
    if (!summary || summary.host !== 'local' || summary.provider !== 'local') continue
    if (summary.sessionKey !== sessionKeyOf('local', 'local', summary.sessionId)) continue
    if (parent !== summary.sessionKey && parent !== summary.sessionId) continue
    if (summary.state !== 'ended' && summary.state !== 'unreachable') matches.push(summary)
  }
  const owner = matches[0]
  if (
    !owner ||
    matches.length !== 1 ||
    owner.sessionId === sessionId ||
    owner.role === 'delegate' ||
    owner.pid === null
  )
    return null
  const live = await localFiles.livePids([owner.pid])
  if (!live) return DELEGATE_UNREAD
  return live.has(owner.pid) ? { parent: null } : null
}

export function resolveDelegateReader(source: DelegateSource) {
  return (sessionId: string) => resolveDelegateSession(source, sessionId)
}

/** Reads whether a session is a delegate, telling a lookup that could not read apart from no delegate. */
export function delegateReadOf(source: DelegateSource) {
  return (sessionId: string): Promise<DelegateRead> => readDelegate(source, sessionId).catch(() => DELEGATE_UNREAD)
}
