import { parseScopeKey, type Scope, type SessionKey } from '../../core/domain/session-tree'
import type { ScopedView } from '../../core/view/scoped-view'

export type PaneScope = { kind: 'follow' } | { kind: 'all' } | { kind: 'fleet'; rootKey: SessionKey }

type ScopeBarChip = {
  id: string
  scope: PaneScope
  label: string
  isActive: boolean
  badge: string | null
}

export type ScopeBarModel = {
  showBar: boolean
  chips: ScopeBarChip[]
  elsewhereAsks: number
}

/** Reads `{ scope: 'all' | 'fleet:<rootKey>' }` from Herdr pane props, defaulting to `follow`. */
export function initialPaneScope(paneProps: unknown): PaneScope {
  if (!paneProps || typeof paneProps !== 'object' || Array.isArray(paneProps)) return { kind: 'follow' }
  const raw = (paneProps as Record<string, unknown>).scope
  if (raw === 'all') return { kind: 'all' }
  if (typeof raw === 'string') {
    const parsed = parseScopeKey(raw.startsWith('scope:') ? raw : `scope:${raw}`)
    if (parsed?.kind === 'fleet') return { kind: 'fleet', rootKey: parsed.rootKey }
    if (parsed?.kind === 'all') return { kind: 'all' }
  }
  return { kind: 'follow' }
}

export function isPinnedScope(scope: PaneScope): boolean {
  return scope.kind !== 'follow'
}

export function toCoreScope(scope: PaneScope, focusedKey: SessionKey | null): Scope {
  if (scope.kind === 'all') return { kind: 'all' }
  if (scope.kind === 'fleet') return { kind: 'fleet', rootKey: scope.rootKey }
  return { kind: 'session', sessionKey: focusedKey ?? '' }
}

/**
 * Builds the Herdr Scope bar model (`All`, `Fleet: <root>`, `Follow: <label>`, `+N elsewhere`).
 * Stays hidden in single-session Follow panes when at most one Inbox session exists so single-session
 * panes preserve their exact resting layout.
 */
export function scopeChipsOf(
  view: ScopedView | null,
  scope: PaneScope,
  followedName: string | null,
  focusedKey: SessionKey | null,
  totalSessions: number,
): ScopeBarModel {
  const showBar = scope.kind !== 'follow' || totalSessions > 1
  if (!showBar) return { showBar: false, chips: [], elsewhereAsks: 0 }

  if (!view) {
    const chips: ScopeBarChip[] = [
      { id: 'all', scope: { kind: 'all' }, label: 'All', isActive: scope.kind === 'all', badge: null },
      {
        id: 'follow',
        scope: { kind: 'follow' },
        label: followedName ? `Follow: ${followedName}` : 'Follow',
        isActive: scope.kind === 'follow',
        badge: null,
      },
    ]
    return { showBar: true, chips, elsewhereAsks: 0 }
  }

  const chips: ScopeBarChip[] = []
  for (const chip of view.chips) {
    if (chip.scope.kind === 'all') {
      chips.push({
        id: 'all',
        scope: { kind: 'all' },
        label: 'All',
        isActive: scope.kind === 'all',
        badge: chip.asks > 0 ? String(chip.asks) : null,
      })
    } else if (chip.scope.kind === 'fleet') {
      const rootKey = chip.scope.rootKey
      chips.push({
        id: chip.id,
        scope: { kind: 'fleet', rootKey },
        label: chip.label,
        isActive: scope.kind === 'fleet' && scope.rootKey === rootKey,
        badge: chip.asks > 0 ? String(chip.asks) : null,
      })
    }
  }

  if (scope.kind === 'fleet' && !chips.some(c => c.isActive)) {
    chips.push({
      id: `fleet:${scope.rootKey}`,
      scope,
      label: 'Fleet (ended)',
      isActive: true,
      badge: null,
    })
  }

  const focusedChip = view.chips.find(c => c.scope.kind === 'session' && c.scope.sessionKey === focusedKey)
  chips.push({
    id: 'follow',
    scope: { kind: 'follow' },
    label: followedName ? `Follow: ${followedName}` : 'Follow',
    isActive: scope.kind === 'follow',
    badge: focusedChip && focusedChip.asks > 0 ? String(focusedChip.asks) : null,
  })

  return {
    showBar: true,
    chips,
    elsewhereAsks: scope.kind === 'follow' || scope.kind === 'fleet' ? view.elsewhereAsks : 0,
  }
}
