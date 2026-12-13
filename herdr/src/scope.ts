import { parseScopeKey, sessionDisplayName, type Scope, type SessionKey } from '../../core/domain/session-tree'
import type { ScopedView } from '../../core/view/scoped-view'

export type PaneScope = { kind: 'follow' } | { kind: 'all' } | { kind: 'fleet'; rootKey: SessionKey }

type ScopeBarChip = {
  id: string
  scope: PaneScope
  label: string
  isActive: boolean
  badge: string | null
}

export type ScopeMenuItem = {
  id: string
  section: 'views' | 'needsYou' | 'fleets'
  label: string
  detail?: string | null
  scope: PaneScope
  asksCount: number
  sessionsCount: number
  isActive: boolean
}

export type ScopeBarModel = {
  showBar: boolean
  triggerLabel: string
  triggerDetail: string | null
  triggerAsks: number
  menuItems: ScopeMenuItem[]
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

function cleanFleetLabel(raw: string): string {
  return sessionDisplayName(raw.replace(/^Fleet:\s*/i, ''))
}

/**
 * Builds the calm single-line Scope trigger + floating scope menu items (`All`, `Current session`,
 * and active Fleets sorted by open asks then session count).
 * Stays hidden in single-session Follow panes when at most one Inbox session exists.
 */
export function scopeChipsOf(
  view: ScopedView | null,
  scope: PaneScope,
  followedName: string | null,
  focusedKey: SessionKey | null,
  totalSessions: number,
): ScopeBarModel {
  const showBar = scope.kind !== 'follow' || totalSessions > 1
  if (!showBar) {
    return {
      showBar: false,
      triggerLabel: 'All',
      triggerDetail: null,
      triggerAsks: 0,
      menuItems: [],
      chips: [],
      elsewhereAsks: 0,
    }
  }

  const cleanFollowed = followedName ? sessionDisplayName(followedName) : null
  const followLabel = 'Current session'

  if (!view) {
    const chips: ScopeBarChip[] = [
      { id: 'all', scope: { kind: 'all' }, label: 'All', isActive: scope.kind === 'all', badge: null },
      { id: 'follow', scope: { kind: 'follow' }, label: followLabel, isActive: scope.kind === 'follow', badge: null },
    ]
    const menuItems: ScopeMenuItem[] = [
      {
        id: 'all',
        section: 'views',
        label: 'All fleets',
        scope: { kind: 'all' },
        asksCount: 0,
        sessionsCount: totalSessions,
        isActive: scope.kind === 'all',
      },
      {
        id: 'follow',
        section: 'views',
        label: followLabel,
        detail: cleanFollowed,
        scope: { kind: 'follow' },
        asksCount: 0,
        sessionsCount: 1,
        isActive: scope.kind === 'follow',
      },
    ]
    return {
      showBar: true,
      triggerLabel:
        scope.kind === 'all' ? 'All' : scope.kind === 'fleet' ? 'Fleet' : (cleanFollowed ?? 'Current session'),
      triggerDetail:
        scope.kind === 'follow' ? (cleanFollowed ? 'Current' : null) : scope.kind === 'fleet' ? 'Fleet' : null,
      triggerAsks: 0,
      menuItems,
      chips,
      elsewhereAsks: 0,
    }
  }

  const allChip = view.chips.find(c => c.scope.kind === 'all')
  const focusedChip = view.chips.find(c => c.scope.kind === 'session' && c.scope.sessionKey === focusedKey)
  const fleetEntries = view.chips
    .filter((c): c is typeof c & { scope: { kind: 'fleet'; rootKey: SessionKey } } => c.scope.kind === 'fleet')
    .map(c => ({
      id: c.id,
      rootKey: c.scope.rootKey,
      label: cleanFleetLabel(c.label),
      asks: c.asks,
      sessions: c.sessions,
      isActive: scope.kind === 'fleet' && scope.rootKey === c.scope.rootKey,
    }))
    .sort((a, b) => {
      if (a.asks > 0 !== b.asks > 0) return a.asks > 0 ? -1 : 1
      if (a.asks !== b.asks) return b.asks - a.asks
      if (a.sessions !== b.sessions) return b.sessions - a.sessions
      return a.label.localeCompare(b.label)
    })

  if (scope.kind === 'fleet' && !fleetEntries.some(f => f.isActive)) {
    fleetEntries.push({
      id: `fleet:${scope.rootKey}`,
      rootKey: scope.rootKey,
      label: 'Fleet (ended)',
      asks: view.counts.asks,
      sessions: view.counts.sessions,
      isActive: true,
    })
  }

  const allAsks = allChip?.asks ?? 0
  const followAsks = focusedChip?.asks ?? 0
  const chips: ScopeBarChip[] = [
    {
      id: 'all',
      scope: { kind: 'all' },
      label: 'All',
      isActive: scope.kind === 'all',
      badge: allAsks > 0 ? String(allAsks) : null,
    },
    ...fleetEntries.map(f => ({
      id: f.id,
      scope: { kind: 'fleet' as const, rootKey: f.rootKey },
      label: f.label,
      isActive: f.isActive,
      badge: f.asks > 0 ? String(f.asks) : null,
    })),
    {
      id: 'follow',
      scope: { kind: 'follow' },
      label: followLabel,
      isActive: scope.kind === 'follow',
      badge: followAsks > 0 ? String(followAsks) : null,
    },
  ]

  const menuItems: ScopeMenuItem[] = [
    {
      id: 'all',
      section: 'views',
      label: 'All fleets',
      scope: { kind: 'all' },
      asksCount: allAsks,
      sessionsCount: allChip?.sessions ?? totalSessions,
      isActive: scope.kind === 'all',
    },
    {
      id: 'follow',
      section: 'views',
      label: followLabel,
      detail: cleanFollowed,
      scope: { kind: 'follow' },
      asksCount: followAsks,
      sessionsCount: 1,
      isActive: scope.kind === 'follow',
    },
    ...fleetEntries.map(f => ({
      id: f.id,
      section: (f.asks > 0 ? 'needsYou' : 'fleets') as 'needsYou' | 'fleets',
      label: f.label,
      scope: { kind: 'fleet' as const, rootKey: f.rootKey },
      asksCount: f.asks,
      sessionsCount: f.sessions,
      isActive: f.isActive,
    })),
  ]

  const activeFleet = scope.kind === 'fleet' ? (fleetEntries.find(f => f.isActive) ?? null) : null
  const triggerLabel =
    scope.kind === 'all'
      ? 'All'
      : scope.kind === 'fleet'
        ? (activeFleet?.label ?? 'Fleet')
        : (cleanFollowed ?? 'Current session')
  const triggerDetail =
    scope.kind === 'all'
      ? totalSessions > 0
        ? `${totalSessions} active`
        : null
      : scope.kind === 'fleet'
        ? activeFleet && activeFleet.sessions > 1
          ? `Fleet · ${activeFleet.sessions}`
          : 'Fleet'
        : cleanFollowed
          ? 'Current'
          : null
  const triggerAsks =
    scope.kind === 'all'
      ? allAsks
      : scope.kind === 'fleet'
        ? (activeFleet?.asks ?? view.counts.asks)
        : (focusedChip?.asks ?? view.counts.asks)

  const elsewhereAsks = scope.kind === 'follow' || scope.kind === 'fleet' ? view.elsewhereAsks : 0

  return {
    showBar: true,
    triggerLabel,
    triggerDetail,
    triggerAsks,
    menuItems,
    chips,
    elsewhereAsks,
  }
}

/**
 * What a key does while the scope menu is open: escape or s closes it, ↑ k and ↓ j step through its `count` items from
 * `index`, wrapping, and enter picks the item. Every other key does nothing, so the list behind the menu takes none.
 */
export function scopeMenuMove(
  key: string,
  index: number,
  count: number,
): { is: 'close' } | { is: 'pick' } | { is: 'step'; index: number } | { is: 'none' } {
  if (key === 'escape' || key === 's') return { is: 'close' }
  if (key === 'enter' || key === 'return') return { is: 'pick' }
  const by = key === 'up' || key === 'k' ? -1 : key === 'down' || key === 'j' ? 1 : 0
  if (by === 0 || count === 0) return { is: 'none' }
  return { is: 'step', index: (index + by + count) % count }
}
