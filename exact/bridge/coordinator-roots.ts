import type { SessionKey, SessionState, SessionSummary, TreeNode } from '../../core/domain/session-tree'
import { buildSessionTree, sessionDisplayName, sessionKeyOf } from '../../core/domain/session-tree'
import { parentClaims, type ParentClaims } from '../../core/remote/session-parent'
import type { Result } from '../app.contract'
import type { SessionBinding } from './binding'
import type { Terminal } from './core'
import { desktopKeyOf } from './desktop'
import { emptyFederatedSummary } from './empty-summary'
import { onePerSession } from './one-per-session'
import { isReadable, scopeLabel, type RecordOf } from './scope-label'
import { withParents, type HerdrMember } from './session-parents'

type DirectoryEntry = Result<'loadSessions'>['entries'][number]

/** A Fleet of the session list. The opened Fleet draws an ended or unreachable member with no asks, so `asks` leaves it out. */
type CoordinatorRoot = { catalogId: string; name: string } & Pick<
  DirectoryEntry,
  'asks' | 'state' | 'attention' | 'fresh'
>

/** A catalog entry's state as the session tree reads it, to tell a live session from an ended or unreachable one. */
function treeState(state: DirectoryEntry['state']): SessionState {
  if (state === 'ended') return 'ended'
  if (state === 'disconnected' || state === 'unavailable' || state === 'unsupported') return 'unreachable'

  return state === 'waiting' ? 'waiting' : state === 'working' ? 'running' : 'idle'
}

/**
 * The sessions the picker lists as Fleets, with their asks and state counted over each one's members. The members are
 * the sessions `core/domain/session-tree.ts:buildSessionTree` places under it, as opening the Fleet shows them, so a
 * live session under one that ended moves to a live ancestor or a root of its own here too. Each member's parents
 * come from `withParents`, which places the opened Fleet's sessions too: a Herdr terminal's from its claims, and a
 * local session's from its summary, which the tree matches by session id when no session has it as its key. A root is
 * a Fleet when a live member other than itself is no delegate. `herdrOf` gives a Herdr entry's binding and its place in
 * the order the helper first found sessions, and `localSummaryById` a local session's summary; any other entry is a
 * Codex desktop session.
 */
export function findCoordinatorRoots(
  listed: readonly DirectoryEntry[],
  metaById: ReadonlyMap<string, ParentClaims>,
  herdrOf: (catalogId: string) => { binding: SessionBinding; discoveryOrder: number; hasInbox?: boolean } | undefined,
  localSummaryById?: (catalogId: string) => SessionSummary | undefined,
  terminals: readonly Terminal[] = [],
  recordOf: RecordOf = () => undefined,
  hasUnreadSource = false,
): CoordinatorRoot[] {
  const withInbox = listed.filter(entry => herdrOf(entry.id)?.hasInbox !== false)
  const keyOf = (entry: DirectoryEntry): SessionKey => {
    const binding = herdrOf(entry.id)?.binding
    if (binding) return sessionKeyOf('herdr', binding.machine ?? 'local', binding.session || binding.terminal)
    return localSummaryById?.(entry.id)?.sessionKey ?? desktopKeyOf(entry)
  }
  const combined = onePerSession(
    withInbox,
    keyOf,
    entry => entry.state,
    entry => herdrOf(entry.id)?.discoveryOrder ?? 0,
  )
  const entryByKey = new Map(combined.map(e => [keyOf(e), e]))
  const herdrMembers = new Map<SessionKey, HerdrMember>()
  for (const entry of combined) {
    const herdr = herdrOf(entry.id)
    const claims = metaById.get(entry.id) ?? parentClaims(null)
    if (herdr) herdrMembers.set(keyOf(entry), { ...herdr, claims, hasEnded: entry.state === 'ended' })
  }
  const roleOf = (entry: DirectoryEntry) =>
    herdrMembers.get(keyOf(entry))?.claims.role ?? localSummaryById?.(entry.id)?.role ?? null
  const unplaced = combined.map(entry => {
    const local = herdrMembers.has(keyOf(entry)) ? undefined : localSummaryById?.(entry.id)
    return emptyFederatedSummary({
      ...{ sessionKey: keyOf(entry), sessionId: entry.session, provider: 'herdr', client: '', host: entry.host },
      ...{ name: entry.name, agent: '', role: roleOf(entry), state: treeState(entry.state), reason: '', now: 0 },
      ...{ explicitParentKey: local?.explicitParentKey ?? null, nativeParentKey: local?.nativeParentKey ?? null },
    })
  })
  const tree = buildSessionTree(withParents(unplaced, key => herdrMembers.get(key), terminals))
  const membersOf = (node: TreeNode): DirectoryEntry[] => {
    const own = entryByKey.get(node.summary.sessionKey)
    return [...(own ? [own] : []), ...node.children.flatMap(membersOf)]
  }
  const roots: CoordinatorRoot[] = []
  for (const node of tree.roots) {
    const entry = entryByKey.get(node.summary.sessionKey)
    if (!entry) continue
    const members = membersOf(node)
    const isSupervisor = members.some(m => m.id !== entry.id && m.state !== 'ended' && roleOf(m) !== 'delegate')
    if (isSupervisor) {
      const readable = members.filter(isReadable)
      const asks = readable.reduce((sum, m) => sum + m.asks, 0)
      const state: DirectoryEntry['state'] =
        asks > 0 || readable.some(m => m.state === 'waiting')
          ? 'waiting'
          : readable.some(m => m.state === 'working')
            ? 'working'
            : entry.state
      const own = isReadable(entry) ? entry.attention : ''
      const label = scopeLabel(members, { asks, state, own }, recordOf, hasUnreadSource)
      roots.push({ catalogId: entry.id, name: sessionDisplayName(entry.name), asks, state, ...label })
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
