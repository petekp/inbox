import type { SessionState, SessionSummary, TreeNode } from '../../core/domain/session-tree'
import { buildSessionTree, sessionDisplayName, sessionKeyOf } from '../../core/domain/session-tree'
import {
  domainCoordinatorFinder,
  parentClaims,
  sessionParent,
  type ParentClaims,
} from '../../core/remote/session-parent'
import type { Result } from '../app.contract'
import type { SessionBinding } from './binding'
import { emptyFederatedSummary, herdrCandidate, parentFinder, type ParentCandidate } from './federation'

type DirectoryEntry = Result<'loadSessions'>['entries'][number]

/** A catalog entry's state as the session tree reads it, to tell a live session from an ended or unreachable one. */
function treeState(state: DirectoryEntry['state']): SessionState {
  if (state === 'ended') return 'ended'
  if (state === 'disconnected' || state === 'unavailable' || state === 'unsupported') return 'unreachable'

  return state === 'waiting' ? 'waiting' : state === 'working' ? 'running' : 'idle'
}

/** Whether the opened Fleet reads a member's asks: it draws an ended or unreachable one with none. */
const isReadable = (entry: DirectoryEntry): boolean => {
  const state = treeState(entry.state)
  return state !== 'ended' && state !== 'unreachable'
}

/**
 * The sessions the picker lists as Fleets, with their asks and state counted over each one's members. The members are
 * the sessions `core/domain/session-tree.ts:buildSessionTree` places under it, as opening the Fleet shows them, so a
 * live session under one that ended moves to a live ancestor or a root of its own here too. Each member's parent is
 * found as `federatedScopedView` finds it: a Herdr terminal's from its claims, and a local session's from the
 * `INBOX_PARENT` its summary carries, which the tree matches by session id when no session has it as its key. A root is
 * a Fleet when a live member other than itself is no delegate. `herdrBindingOf` gives a Herdr entry's binding, and
 * `localSummaryById` a local session's summary; any other entry is a Codex desktop session.
 */
export function findCoordinatorRoots(
  combined: readonly DirectoryEntry[],
  metaById: ReadonlyMap<string, ParentClaims>,
  herdrBindingOf: (catalogId: string) => SessionBinding | undefined,
  localSummaryById?: (catalogId: string) => SessionSummary | undefined,
): { catalogId: string; name: string; asks: number; state: DirectoryEntry['state']; attention: string }[] {
  const candidateOf = (entry: DirectoryEntry): ParentCandidate<string> => {
    const binding = herdrBindingOf(entry.id)
    if (binding) return herdrCandidate(entry.id, binding, entry.state === 'ended')
    const local = localSummaryById?.(entry.id)
    const sessionKey = local?.sessionKey ?? sessionKeyOf('codex-desktop', entry.host, entry.session)
    return { key: entry.id, sessionKey, herdr: null }
  }
  const findParent = parentFinder(combined.map(candidateOf))
  const claimsById = new Map(
    combined.flatMap(e => (herdrBindingOf(e.id) ? [[e.id, metaById.get(e.id) ?? parentClaims(null)] as const] : [])),
  )
  const roleOf = (id: string) => claimsById.get(id)?.role ?? localSummaryById?.(id)?.role ?? null
  const machineOf = (id: string) => herdrBindingOf(id)?.machine ?? 'local'
  const domainCoordinator = domainCoordinatorFinder(
    combined.flatMap(entry => {
      const claims = claimsById.get(entry.id)
      const isRunningCoordinator = entry.state !== 'ended' && claims?.role === 'coordinator'
      return isRunningCoordinator && claims.domain !== null
        ? [{ key: entry.id, machine: machineOf(entry.id), domain: claims.domain }]
        : []
    }),
  )
  const parentOf = new Map<string, string>()
  for (const entry of combined) {
    const id = entry.id
    const claims = claimsById.get(id)
    const raw = claims ? null : (localSummaryById?.(id)?.explicitParentKey ?? null)
    const parent = claims
      ? (sessionParent(
          claims,
          (ref, from) => findParent.running(ref, herdrBindingOf(id)?.machine ?? null, from, claims.herdr),
          domain => domainCoordinator(domain, machineOf(id)),
          id,
          (ref, from) => findParent.ended(ref, herdrBindingOf(id)?.machine ?? null, from, claims.herdr),
        )?.key ?? null)
      : raw && (findParent.running(raw, null, 'label', null) ?? findParent.ended(raw, null, 'label', null) ?? raw)
    if (parent) parentOf.set(id, parent)
  }
  const entryById = new Map(combined.map(e => [e.id, e]))
  const tree = buildSessionTree(
    combined.map(entry =>
      emptyFederatedSummary({
        ...{ sessionKey: entry.id, sessionId: entry.session, provider: 'herdr', client: '', host: entry.host },
        ...{ name: entry.name, agent: '', role: roleOf(entry.id), nativeParentKey: null },
        ...{ explicitParentKey: parentOf.get(entry.id) ?? null, state: treeState(entry.state), reason: '', now: 0 },
      }),
    ),
  )
  const membersOf = (node: TreeNode): DirectoryEntry[] => {
    const own = entryById.get(node.summary.sessionKey)
    return [...(own ? [own] : []), ...node.children.flatMap(membersOf)]
  }
  const roots: { catalogId: string; name: string; asks: number; state: DirectoryEntry['state']; attention: string }[] =
    []
  for (const node of tree.roots) {
    const entry = entryById.get(node.summary.sessionKey)
    if (!entry) continue
    const members = membersOf(node)
    const isSupervisor = members.some(m => m.id !== entry.id && m.state !== 'ended' && roleOf(m.id) !== 'delegate')
    if (isSupervisor) {
      const readable = members.filter(isReadable)
      const asks = readable.reduce((sum, m) => sum + m.asks, 0)
      const state: DirectoryEntry['state'] =
        asks > 0 || readable.some(m => m.state === 'waiting')
          ? 'waiting'
          : readable.some(m => m.state === 'working')
            ? 'working'
            : entry.state
      const attention = asks > 0 ? `Asks ${asks}` : isReadable(entry) ? entry.attention : ''
      roots.push({ catalogId: entry.id, name: sessionDisplayName(entry.name), asks, state, attention })
    }
  }
  return roots.sort((a, b) => {
    if (a.asks > 0 !== b.asks > 0) return a.asks > 0 ? -1 : 1
    if (a.asks !== b.asks) return b.asks - a.asks
    const aWork = a.state === 'working' ? 1 : 0
    const bWork = b.state === 'working' ? 1 : 0
    if (aWork !== bWork) return bWork - aWork
    return a.name.localeCompare(b.name)
  })
}
