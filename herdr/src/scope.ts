import {
  buildSessionTree,
  sessionDisplayName,
  type Scope,
  type SessionKey,
  type SessionTree,
  type TreeNode,
} from '../../core/domain/session-tree'
import { unreadableOf } from '../../core/remote/unreadable'
import { buildScopedView, type ScopedView } from '../../core/view/scoped-view'
import type { HerdrProvider } from './herdr-provider'
import type { LiveSessions } from './nav-stack'

/** Every session the look lists, with the tree that says which runs which. */
export type Sessions = LiveSessions & ReturnType<HerdrProvider['list']>

/** The sessions `provider` holds, with `followedKey` the one on the terminal the look follows. It changes nothing. */
export function sessionsAt(provider: HerdrProvider, followedKey: SessionKey | null, now: number): Sessions {
  const listed = provider.list(now)
  const isUnreadable = (key: SessionKey): boolean => {
    const held = provider.entryOf(key)?.held
    return (
      held !== undefined && held.read?.is !== 'read' && (held.unreachable !== null || unreadableOf(held.read) !== null)
    )
  }

  return { ...listed, tree: buildSessionTree(listed.summaries), followedKey, isUnreadable }
}

/** What All, or the Group of one session, shows of `sessions`. */
export const scopedViewOf = (sessions: Sessions, scope: Scope): ScopedView =>
  buildScopedView(
    {
      summaries: sessions.summaries,
      scope,
      degradedSources: sessions.degraded,
      unreadSessionKeys: sessions.unread,
      mode: 'desktop',
      focusedSessionKey: sessions.followedKey,
    },
    sessions.tree,
  )

const asksAt = ({ summary }: TreeNode): number => (summary.state === 'ended' ? 0 : summary.asks.length)

const subtreeAsks = (node: TreeNode): number =>
  asksAt(node) + node.children.reduce((sum, child) => sum + subtreeAsks(child), 0)

/** The asks of a session and of every session it runs. */
export function groupAsks(tree: SessionTree, key: SessionKey): number {
  const node = tree.byKey.get(key)
  return node === undefined ? 0 : subtreeAsks(node)
}

/** The asks of a session alone. */
export function ownAsks(tree: SessionTree, key: SessionKey): number {
  const node = tree.byKey.get(key)
  return node === undefined ? 0 : asksAt(node)
}

export const allAsks = ({ summaries }: Sessions): number =>
  summaries.reduce((sum, s) => sum + (s.state === 'ended' ? 0 : s.asks.length), 0)

/** A session's name as the look shows it, or null for one it does not list. */
export function sessionNameOf(tree: SessionTree, key: SessionKey): string | null {
  const node = tree.byKey.get(key)
  return node === undefined ? null : sessionDisplayName(node.summary.name)
}
