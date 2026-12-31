import { hostname } from 'node:os'
import type { Result } from '../app.contract'
import type { ListedSessions } from './federation'
import { visitTo } from './page-visits'
import { projectsOnPage } from './project-list'
import { bridgeSameFinds } from './same-finds'
import { settledOn } from './scoped-settled'
import { registerScopedActions } from './scoped-targets'
import { projectScopedSnapshot } from './scoped-view'
import { readEverySession } from './sessions-read'
import { fleetScopeId } from '../view-limits'

/** The opened Fleet. */
export async function federatedScopedView({
  scopeId,
  mode,
  folds,
  viewer = '',
  openRow = '',
  now = Date.now(),
  ...listed
}: ListedSessions & {
  scopeId: string
  mode: 'mobile' | 'desktop'
  folds?: readonly string[]
  viewer?: string
  /** The row the person has open in the list of projects, or ''. */
  openRow?: string
  now?: number
}): Promise<Result<'loadInbox'>> {
  const { withoutInboxKeys, herdrHomes, ...read } = await readEverySession(listed, now)
  const uncertain = [...read.degraded.flatMap(d => d.affectedSessionKeys), ...read.readFailedKeys]
  const sameFindings = await bridgeSameFinds.after(
    { summaries: read.summaries, unread: read.unreadSessionKeys, uncertain, withoutInbox: withoutInboxKeys },
    herdrHomes,
    now,
  )
  const root = read.summaries.find(s => fleetScopeId(read.idOfSessionKey(s.sessionKey)) === scopeId)
  const visit = visitTo({ id: scopeId, viewer }, now)
  const { view, actions } = projectScopedSnapshot({
    ...read,
    others: await projectsOnPage(read, root?.sessionKey ?? null, { id: scopeId, viewer, openRow }, now),
    sameFindings,
    visit,
    settled: settledOn(read.settledSources, visit, now),
    scopeId,
    mode,
    folds,
    localHost: hostname(),
    now,
  })
  registerScopedActions(actions)
  return view
}
