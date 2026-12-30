import {
  buildSessionTree,
  sessionDisplayName,
  type Scope,
  type SessionKey,
  type SessionTree,
} from '../../core/domain/session-tree'
import { unreadableOf } from '../../core/remote/unreadable'
import { buildScopedView, type ScopedView } from '../../core/view/scoped-view'
import type { SameFindings } from '../../core/view/same-findings'
import type { HerdrProvider } from './herdr-provider'
import type { LiveSessions } from './nav-stack'
import { readFailedIn } from './same-finds'
import type { SettledBySession } from './settled-views'

/** Every session the look lists, with the tree that says which runs which. */
export type Sessions = LiveSessions &
  ReturnType<HerdrProvider['list']> & {
    /** The findings of two of them that name the same fault. */
    same: SameFindings
    readFailed: readonly SessionKey[]
  }

/** The sessions `provider` holds, with `followedKey` the one on the terminal the look follows. It changes nothing. */
export function sessionsAt(provider: HerdrProvider, followedKey: SessionKey | null, now: number): Sessions {
  const listed = provider.list(now)
  const isUnreadable = (key: SessionKey): boolean => {
    const held = provider.entryOf(key)?.held
    return (
      held !== undefined && held.read?.is !== 'read' && (held.unreachable !== null || unreadableOf(held.read) !== null)
    )
  }

  return {
    ...listed,
    tree: buildSessionTree(listed.summaries),
    followedKey,
    isUnreadable,
    same: provider.store.same.pairs,
    readFailed: readFailedIn(provider),
  }
}

/** What All, or the page of one coordinator, shows of `sessions`. */
export const scopedViewOf = (
  sessions: Omit<Sessions, 'isUnreadable'>,
  scope: Scope,
  settled?: SettledBySession,
): ScopedView =>
  buildScopedView(
    {
      summaries: sessions.summaries,
      scope,
      degradedSources: sessions.degraded,
      unreadSessionKeys: sessions.unread,
      terminals: sessions.terminals,
      mode: 'desktop',
      focusedSessionKey: sessions.followedKey,
      settled,
      sameFindings: sessions.same,
      readFailedKeys: sessions.readFailed,
    },
    sessions.tree,
  )

/** A session's name as the look shows it, or null for one it does not list. */
export function sessionNameOf(tree: SessionTree, key: SessionKey): string | null {
  const node = tree.byKey.get(key)
  return node === undefined ? null : sessionDisplayName(node.summary.name)
}
