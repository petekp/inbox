import type { SessionKey, SessionState, SessionSummary, TreeNode } from '../../core/domain/session-tree'
import { buildSessionTree, sessionDisplayName } from '../../core/domain/session-tree'
import {
  addressesOf,
  domainCoordinatorFinder,
  parentClaims,
  sessionParent,
  type ParentClaims,
} from '../../core/remote/session-parent'
import type { Result } from '../app.contract'
import type { Terminal } from './core'
import { emptyFederatedSummary } from './federation'

type DirectoryEntry = Result<'loadSessions'>['entries'][number]

/** A catalog entry's state as the session tree reads it, to tell a live session from an ended or unreachable one. */
function treeState(state: DirectoryEntry['state']): SessionState {
  if (state === 'ended') return 'ended'
  if (state === 'disconnected' || state === 'unavailable') return 'unreachable'

  return state === 'waiting' ? 'waiting' : state === 'working' ? 'running' : 'idle'
}

/**
 * A catalog entry's parent claims. A Herdr app terminal's come from its labels and Herdr parent only, as routing its
 * asks reads them. Any other session's come from the `INBOX_PARENT` and `INBOX_ROLE` its own summary carries.
 */
function entryClaims(meta: ParentClaims | undefined, local: SessionSummary | undefined): ParentClaims {
  if (meta) return meta
  const claims = parentClaims(null)

  return { ...claims, labels: local?.explicitParentKey ? [local.explicitParentKey] : [], role: local?.role ?? null }
}

/**
 * The sessions the picker lists as Fleets, with their asks and state counted over each one's members. The members are
 * the sessions `core/domain/session-tree.ts:buildSessionTree` places under it, as opening the Fleet shows them, so a
 * live session under one that ended moves to a live ancestor or a root of its own here too. A root is a Fleet when a
 * live member other than itself is no delegate.
 */
export function findCoordinatorRoots(
  combined: readonly DirectoryEntry[],
  metaById: ReadonlyMap<string, ParentClaims>,
  terminalsByAddress: ReadonlyMap<string, Terminal>,
  localSummaryById?: (catalogId: string) => SessionSummary | undefined,
): { catalogId: string; name: string; asks: number; state: DirectoryEntry['state']; attention: string }[] {
  const idByKey = new Map<SessionKey, string>()
  const idsBySession = new Map<string, string[]>()
  for (const entry of combined) {
    if (entry.state === 'ended') continue
    const list = idsBySession.get(entry.session)
    if (list) list.push(entry.id)
    else idsBySession.set(entry.session, [entry.id])
    const local = localSummaryById?.(entry.id)
    if (local) idByKey.set(local.sessionKey, entry.id)
  }
  const idByAddress = new Map<string, string>()
  for (const [address, t] of terminalsByAddress) {
    const sid = t.labels['inbox.session']
    const ids = sid ? idsBySession.get(sid) : undefined
    if (ids?.length === 1) idByAddress.set(address, ids[0]!)
  }
  const claimsById = new Map(combined.map(e => [e.id, entryClaims(metaById.get(e.id), localSummaryById?.(e.id))]))
  const domainCoordinator = domainCoordinatorFinder(
    combined.flatMap(entry => {
      const claims = claimsById.get(entry.id)
      const isRunningCoordinator = entry.state !== 'ended' && claims?.role === 'coordinator'
      return isRunningCoordinator && claims.domain !== null
        ? [{ key: entry.id, machine: entry.host, domain: claims.domain }]
        : []
    }),
  )
  const addressById = new Map([...idByAddress].map(([address, id]) => [id, address]))
  const resolveRef = (ref: string, selfId: string, from: 'label' | 'herdr'): string | null => {
    const own = addressById.get(selfId) ?? ''
    const machine = own.includes('/') ? own.slice(0, own.indexOf('/')) : null
    const herdrParent = claimsById.get(selfId)?.herdr ?? null
    const byAddress = (from === 'label' ? addressesOf(ref, machine, herdrParent) : [ref])
      .map(a => idByAddress.get(a))
      .find(id => id !== undefined)
    const direct = idByKey.get(ref) ?? byAddress
    if (direct && direct !== selfId) return direct
    const parts = ref.split(':')
    const candidate = parts.length >= 3 ? parts.slice(2).join(':') : ref
    const matches = (idsBySession.get(candidate) ?? []).filter(id => id !== selfId)
    return matches.length === 1 ? (matches[0] ?? null) : null
  }
  const parentOf = new Map<string, string>()
  for (const entry of combined) {
    const id = entry.id
    const claims = claimsById.get(id) ?? parentClaims(null)
    const parent = sessionParent(
      claims,
      (ref, from) => resolveRef(ref, id, from),
      domain => domainCoordinator(domain, entry.host),
      id,
    )
    if (parent) parentOf.set(id, parent.key)
  }
  const entryById = new Map(combined.map(e => [e.id, e]))
  const tree = buildSessionTree(
    combined.map(entry =>
      emptyFederatedSummary({
        ...{ sessionKey: entry.id, sessionId: entry.session, provider: 'herdr', client: '', host: entry.host },
        ...{ name: entry.name, agent: '', role: claimsById.get(entry.id)?.role ?? null, nativeParentKey: null },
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
    const isSupervisor = members.some(
      m => m.id !== entry.id && m.state !== 'ended' && claimsById.get(m.id)?.role !== 'delegate',
    )
    if (isSupervisor) {
      const asks = members.reduce((sum, m) => sum + m.asks, 0)
      const state: DirectoryEntry['state'] =
        asks > 0 || members.some(m => m.state === 'waiting')
          ? 'waiting'
          : members.some(m => m.state === 'working')
            ? 'working'
            : entry.state
      const attention = asks > 0 ? `Asks ${asks}` : entry.attention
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
